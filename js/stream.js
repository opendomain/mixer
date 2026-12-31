// Playing from storage, to save memory: each track is decoded once, kept in IndexedDB in short pieces, and only the
// pieces around the playhead are in memory.
import { powerOf } from './waveform.js';

const CHUNK = 5;       // seconds in a piece
const KEPT = 4;        // pieces of a track that stay in memory
const SLICES = 50;     // of the waveform per second, as in waveform.js
const FULL = 32767;    // the largest 16-bit sample

let dbPromise;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('mixer-pieces', 1); // apart from the mixes: it can be emptied at any time
    req.onupgradeneeded = () => req.result.createObjectStore('pieces');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(mode, operation) {
  const transaction = (await db()).transaction('pieces', mode);
  const request = operation(transaction.objectStore('pieces'));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

export const clearPieces = () => tx('readwrite', s => s.clear());
/** Removes the pieces of all tracks whose key starts with this. */
export const removePieces = prefix => tx('readwrite', s => s.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`)));

/** A track in storage. It stands in for an AudioBuffer where the engine and the page need one. */
class Stem {
  #key;
  #meta;
  #pieces = new Map(); // the latest ones used, as promises of AudioBuffers

  constructor(key, meta) {
    this.#key = key;
    this.#meta = meta;
    const { length, sampleRate, channels } = meta;
    Object.assign(this, { length, sampleRate, numberOfChannels: channels, duration: length / sampleRate });
  }

  /** The number of the piece that has this time, and where in it that is. */
  locate(seconds) {
    const size = CHUNK * this.sampleRate;
    const index = Math.floor((seconds * this.sampleRate + 0.001) / size);
    return { index, within: Math.max(0, seconds - index * CHUNK) };
  }

  piece(index) {
    let piece = this.#pieces.get(index);
    this.#pieces.delete(index); // to put it at the end, as the latest one used
    if (!piece) {
      piece = this.#read(index);
      piece.catch(() => this.#pieces.delete(index)); // allow another try
    }
    this.#pieces.set(index, piece);
    if (this.#pieces.size > KEPT) this.#pieces.delete(this.#pieces.keys().next().value);
    return piece;
  }

  async #read(index) {
    const stored = await tx('readonly', s => s.get(`${this.#key}#${index}`));
    if (!stored) throw new Error('A piece of a track is no longer in storage. Open the song again.');
    const piece = new AudioBuffer({ length: stored[0].length, numberOfChannels: stored.length, sampleRate: this.sampleRate });
    stored.forEach((samples, c) => {
      const data = piece.getChannelData(c);
      for (let i = 0; i < data.length; i++) data[i] = samples[i] * this.#meta.scale;
    });
    return piece;
  }

  /** The first part of the track in one buffer, for estimates from the audio. */
  async head(seconds) {
    const length = Math.min(this.length, Math.ceil(seconds * this.sampleRate));
    const head = new AudioBuffer({ length, numberOfChannels: this.numberOfChannels, sampleRate: this.sampleRate });
    for (let i = 0; i * CHUNK * this.sampleRate < length; i++) {
      const piece = await this.#read(i);
      const at = i * CHUNK * this.sampleRate;
      for (let c = 0; c < head.numberOfChannels; c++) {
        head.copyToChannel(piece.getChannelData(c).subarray(0, length - at), c, at);
      }
    }
    return head;
  }

  /** As powerOf() in waveform.js, for the track at this place and speed on the timeline. */
  power(duration, rate = 1, start = 0) {
    const stored = this.#meta.power;
    return Float32Array.from({ length: Math.ceil(duration * SLICES) },
      (_, s) => stored[Math.floor((s / SLICES - start) * rate * SLICES)] ?? 0);
  }
}

/** Splits decoded audio into pieces of 16-bit samples, which take half the space of the decoded ones. */
async function store(key, buffer) {
  const { length, numberOfChannels, sampleRate, duration } = buffer;
  const channels = Array.from({ length: numberOfChannels }, (_, c) => buffer.getChannelData(c));
  // Decoded audio can go a little over full scale.
  let peak = 1;
  for (const data of channels) for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const size = CHUNK * sampleRate;
  for (let i = 0; i * size < length; i++) {
    const piece = channels.map(data => {
      const part = data.subarray(i * size, (i + 1) * size);
      const samples = new Int16Array(part.length);
      for (let j = 0; j < part.length; j++) samples[j] = Math.round(part[j] / peak * FULL);
      return samples;
    });
    await tx('readwrite', s => s.put(piece, `${key}#${i}`));
  }
  const meta = { length, sampleRate, channels: numberOfChannels, scale: peak / FULL, power: powerOf(buffer, duration) };
  await tx('readwrite', s => s.put(meta, key)); // last, so that a track that has it is complete
  return meta;
}

/** A track from storage. load() decodes it, and is called only when it is not stored yet. */
export async function openStem(key, load) {
  return new Stem(key, await tx('readonly', s => s.get(key)) ?? await store(key, await load()));
}

/**
 * Schedules the pieces of one track, one after another on the audio clock, as far ahead as asked. Positions are on the
 * timeline, and "elapsed" is how much of it has been played since the start, also through repeats of a loop.
 */
export class Feeder {
  #options;
  #place;
  #fed = 0;   // elapsed seconds that are scheduled
  #wanted = 0;
  #running = null;
  #stopped = false;

  /**
   * options: { ctx, stem, input, start: of the track on the timeline, rate: of its song, speed: of the whole mix,
   * startedAt: context time, from: position, loop: { start, end } or null, end: of the timeline, sources: a Set }
   */
  constructor(options) {
    this.#options = options;
    this.#place = options.from;
  }

  stop() {
    this.#stopped = true;
  }

  /** Resolves when everything up to there is scheduled. */
  until(elapsed) {
    this.#wanted = Math.max(this.#wanted, elapsed);
    this.#running ??= this.#run()
      .catch(error => console.warn('Could not read a track from storage:', error.message))
      .finally(() => { this.#running = null; });
    return this.#running;
  }

  async #run() {
    const { ctx, stem, input, start, rate, speed, startedAt, loop, end, sources } = this.#options;
    while (!this.#stopped && this.#fed < this.#wanted) {
      const limit = loop ? loop.end : end;
      const place = loop && this.#place >= limit - 1e-7 ? loop.start : this.#place;
      if (place >= limit - 1e-7) return;
      const time = (place - start) * rate; // in the track
      let span; // of the timeline
      if (time < -1e-7) span = Math.min(start, limit) - place; // the song has not started yet
      else if (time >= stem.duration - 1e-7) span = limit - place;
      else {
        const { index, within } = stem.locate(Math.max(0, time));
        const buffer = await stem.piece(index);
        if (this.#stopped) return;
        const take = Math.min(buffer.duration - within, (limit - place) * rate); // of the track
        span = take / rate;
        const playbackRate = speed * rate;
        let at = startedAt + this.#fed / speed;
        // A piece that is read too late starts further on, to stay in time with the others.
        const late = ctx instanceof AudioContext ? Math.max(0, ctx.currentTime - at) : 0;
        at += late;
        const skipped = late * playbackRate;
        if (take > skipped) {
          const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate });
          source.connect(input);
          source.start(at, within + skipped, take - skipped);
          sources.add(source);
          source.onended = () => { sources.delete(source); source.disconnect(); };
        }
      }
      span = Math.max(span, 1e-6);
      this.#fed += span;
      this.#place = place + span;
    }
  }
}
