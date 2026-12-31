import { Feeder } from './stream.js';

export const FLOOR_DB = -60;
export const dbToGain = db => (db <= FLOOR_DB ? 0 : 10 ** (db / 20));

export const defaultStrip = () => ({
  high: 0, mid: 0, midFreq: 1000, low: 0, comp: 0, reverb: 0, pan: 0, fader: 0,
  mute: false, solo: false, hpf: false,
});

// The ranges of the controls in index.html.
const LIMITS = {
  high: [-20, 20], mid: [-20, 20], midFreq: [100, 10000], low: [-20, 20],
  comp: [0, 100], reverb: [0, 100], pan: [-1, 1], fader: [FLOOR_DB, 6],
};

/** A number within its limits, or the default when it is not a number. */
export const clean = (value, initial, [min, max]) =>
  (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : initial);

/** A valid value for a control of a strip, or undefined when there is no such control. */
export function cleanSetting(key, value) {
  const initial = Object.entries(defaultStrip()).find(([name]) => name === key)?.[1];
  return typeof initial === 'number' ? clean(value, initial, LIMITS[key]) : initial === undefined ? undefined : value === true;
}

/** A complete, valid strip from stored or shared settings, which may lack keys or hold bad values. */
export const cleanStrip = saved =>
  Object.fromEntries(Object.keys(defaultStrip()).map(key => [key, cleanSetting(key, saved?.[key])]));

const RAMP = 0.015; // time constant that avoids zipper noise and clicks
const AHEAD = 0.2;  // seconds that changes are scheduled in advance, to be exactly on time
const FEED = 4;     // seconds of audio that are read from storage in advance
const RENDER_STEP = 5; // seconds between the stops of a render, to read more from storage

/** Whether a track is in storage (see stream.js) and not in an AudioBuffer. */
const isStored = buffer => typeof buffer.piece === 'function';

/** Sets audio parameters, now or at a later time of the context. */
class Params {
  #targets = new Map(); // the latest value of each parameter

  constructor(ctx) {
    this.ctx = ctx;
  }

  set(param, value, when) {
    if (this.#targets.get(param) === value) return;
    this.#targets.set(param, value);
    if (when === undefined && this.ctx instanceof OfflineAudioContext) param.value = value; // a render starts like this
    else param.setTargetAtTime(value, when ?? this.ctx.currentTime, RAMP);
  }

  /** Drops the changes that are still to come. */
  cancel() {
    for (const param of this.#targets.keys()) param.cancelScheduledValues(this.ctx.currentTime);
    this.#targets.clear();
  }
}

function meter(ctx, source, onPeak) {
  const node = new AudioWorkletNode(ctx, 'peak-meter', { numberOfOutputs: 0 });
  node.port.onmessage = e => onPeak(e.data);
  source.connect(node);
  return node;
}

/** Linear gain of a strip, or 0 when its mute or another strip's solo silences it. */
export const stripGain = (s, anySolo) => (s.mute || (anySolo && !s.solo) ? 0 : dbToGain(s.fader));

const REVERB_SECONDS = 2;

/** A synthetic room: noise that fades by 60 dB and gets duller. The same every time, so exports match playback. */
function roomImpulse(ctx) {
  const { sampleRate } = ctx;
  const room = new AudioBuffer({ length: REVERB_SECONDS * sampleRate, numberOfChannels: 2, sampleRate });
  let seed = 1;
  const noise = () => { seed = seed * 16807 % 2147483647; return seed / 1073741823 - 1; };
  for (let c = 0; c < 2; c++) {
    const samples = room.getChannelData(c);
    let smooth = 0;
    for (let i = Math.round(0.012 * sampleRate); i < samples.length; i++) { // 12 ms before the first echo
      const t = i / samples.length;
      smooth += (0.08 + 0.6 * (1 - t) ** 3) * (noise() - smooth);
      samples[i] = smooth * 10 ** (-3 * t);
    }
  }
  return room;
}

/** The sum of the songs, and the output. Shared by live playback and rendering. */
function outputBus(ctx) {
  const sum = new GainNode(ctx);
  // Safety limiter so that boosted mixes do not clip harshly.
  const limiter = new DynamicsCompressorNode(ctx, {
    threshold: -1, knee: 0, ratio: 20, attack: 0.003, release: 0.1,
  });
  sum.connect(limiter).connect(ctx.destination);
  return { sum, limiter };
}

/**
 * The bus of one song: its channels and reverb go into input, which has the level of the master fader. From there it goes
 * to the sum, straight, through a pitch shifter of its own, or delayed to stay in time with a shifted song.
 */
function deckBus(ctx, sum, { useReverb = true } = {}) {
  const input = new GainNode(ctx);
  input.connect(sum);
  const bus = { input, output: sum, delay: new DelayNode(ctx, { maxDelayTime: 1 }) };
  bus.delay.connect(sum);
  if (useReverb) {
    bus.reverb = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 180 }); // keeps the bass clear
    bus.reverb.connect(new ConvolverNode(ctx, { buffer: roomImpulse(ctx) })).connect(input);
  }
  return bus;
}

/** Connects a bus to what it needs now. latency: of the shifters that are in use, or 0 without any. */
function route(bus, shifted, latency) {
  bus.delay.delayTime.value = latency;
  const output = shifted ? bus.shifter.node : latency ? bus.delay : bus.sum;
  if (output === bus.output) return;
  bus.input.disconnect(bus.output);
  bus.input.connect(output);
  bus.output = output;
}

/** Loads the pitch shifter, which is needed only when the speed or pitch is changed. */
async function createShifter(ctx, sum) {
  const { default: SignalsmithStretch } = await import('./vendor/signalsmith-stretch.js');
  const node = await SignalsmithStretch(ctx);
  node.connect(sum);
  return { node, latency: await node.latency() }; // seconds
}

/** The speed and pitch of one song: those of the whole mix together with its own, from a match. */
const combine = (tempo, deck) => ({ speed: tempo.speed * deck.rate, pitch: tempo.pitch + deck.pitch });
const isShifted = ({ speed, pitch }) => speed !== 1 || pitch !== 0;

/** Stems played faster or slower also change pitch. A shifter for each song undoes that and adds the chosen pitch. */
const tune = ({ node }, { speed, pitch }) => node.schedule({
  active: true,
  semitones: pitch - 12 * Math.log2(speed),
  tonalityHz: speed === 1 ? 8000 : 0, // above this, treble keeps its character; a speed change needs all of it shifted
});

const LITE_RATE = 32000; // keeps sounds up to 16 kHz

/** Louder by 3 dB, because the panner takes that off a mono signal and not off a stereo one. */
function toMono(buffer) {
  const { length, numberOfChannels, sampleRate } = buffer;
  const mono = new AudioBuffer({ length, numberOfChannels: 1, sampleRate });
  const out = mono.getChannelData(0);
  const scale = Math.SQRT2 / numberOfChannels;
  for (let c = 0; c < numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) out[i] += data[i] * scale;
  }
  return mono;
}

const ONE_DECK = [{ rate: 1, pitch: 0 }];

function trimStart(buffer, samples) {
  const { length, numberOfChannels, sampleRate } = buffer;
  const trimmed = new AudioBuffer({ length: length - samples, numberOfChannels, sampleRate });
  for (let c = 0; c < numberOfChannels; c++) trimmed.copyToChannel(buffer.getChannelData(c).subarray(samples), c);
  return trimmed;
}

const LOW_FREQ = 90;
const HIGH_FREQ = 10000;

/** One channel strip: HPF -> low -> mid -> high -> pan -> compressor -> fader -> master, and fader -> reverb. */
class Channel {
  peak = 0;

  constructor(ctx, buffer, { input: master, reverb }, { useComp = true, deck = 0, start = 0 } = {}) {
    this.ctx = ctx;
    this.start = start; // on the timeline, for a track in storage; a buffer has silence before it instead
    this.deck = deck;
    this.buffer = buffer;
    const filter = (type, frequency) => new BiquadFilterNode(ctx, { type, frequency });
    this.hpf = filter('highpass', 10); // 10 Hz = effectively bypassed
    this.low = filter('lowshelf', LOW_FREQ);
    this.mid = filter('peaking', 1000);
    this.high = filter('highshelf', HIGH_FREQ);
    this.panner = new StereoPannerNode(ctx);
    this.gain = new GainNode(ctx);
    this.input = this.hpf;
    this.hpf.connect(this.low).connect(this.mid).connect(this.high)
      .connect(this.panner);
    if (useComp) {
      // In every channel or in none: a compressor delays the sound a little, and the stems must stay in sync.
      // It follows the panner because it can turn mono into stereo, which would change the panning.
      this.comp = new DynamicsCompressorNode(ctx, { threshold: 0, knee: 0, ratio: 1, attack: 0.01, release: 0.2 });
      this.panner.connect(this.comp).connect(this.gain);
    } else this.panner.connect(this.gain);
    this.gain.connect(master);
    if (reverb) {
      this.send = new GainNode(ctx, { gain: 0 });
      this.gain.connect(this.send).connect(reverb);
    }
    if (ctx instanceof AudioContext) this.meter = meter(ctx, this.gain, p => { this.peak = p; });
  }

  /** At another speed, the stem reaches the EQ with its frequencies multiplied by that speed, so the EQ follows. */
  apply(s, gain, speed, params, when) {
    const set = (param, value) => params.set(param, value, when);
    set(this.hpf.frequency, (s.hpf ? 80 : 10) * speed);
    set(this.low.frequency, LOW_FREQ * speed);
    set(this.low.gain, s.low);
    set(this.mid.gain, s.mid);
    set(this.mid.frequency, s.midFreq * speed);
    set(this.high.frequency, HIGH_FREQ * speed);
    set(this.high.gain, s.high);
    set(this.panner.pan, s.pan);
    const comp = s.comp / 100; // one knob: more means a lower threshold and a higher ratio
    if (this.comp) {
      set(this.comp.threshold, -30 * comp);
      set(this.comp.knee, 10 * comp);
      set(this.comp.ratio, 1 + 3 * comp);
    }
    if (this.send) set(this.send.gain, 2.5 * (s.reverb / 100) ** 2); // finer control of small amounts
    // Browsers raise the level after compression; take part of that back, so the balance of the mix holds.
    set(this.gain.gain, gain * dbToGain(-5 * comp));
  }

  /** Adds silence at the end, so that a loop is equally long in every stem. */
  padTo(length) {
    const { buffer } = this;
    if (buffer.length >= length) return;
    const { numberOfChannels, sampleRate } = buffer;
    this.buffer = new AudioBuffer({ length, numberOfChannels, sampleRate });
    for (let c = 0; c < numberOfChannels; c++) this.buffer.copyToChannel(buffer.getChannelData(c), c);
  }

  dispose() {
    this.meter.port.postMessage('stop');
    this.gain.disconnect();
  }
}

/** Sets everything to one state of a score. */
function applyState({ master, strips, gains }, { channels, buses, decks, speed, params }, when) {
  channels.forEach((c, i) => c.apply(strips[i], gains[i], speed * decks[c.deck].rate, params, when));
  for (const bus of buses) params.set(bus.input.gain, dbToGain(master), when);
}

export class Engine {
  channels = [];
  duration = 0;
  playing = false;
  masterPeak = 0;
  tempo = { speed: 1, pitch: 0 }; // a factor, and semitones
  #sources = [];
  #feeders = [];  // for the tracks in storage
  #fedSources = new Set();
  #run = 0;       // tells a start that was waiting for storage that playback has stopped since
  #startedAt = 0;
  #offset = 0;
  #loop = null;   // { start, end } in seconds
  #wraps = false; // whether the current playback repeats the loop
  #score = null;  // what the controls are at every moment, see automation.js
  #params;
  #scheduled = 0; // how far the changes of the score are scheduled, in seconds of song played since the start
  #place = 0;     // the position in the song at that point
  decks = ONE_DECK; // for each song: its speed as a factor, and its pitch in semitones
  #buses = [];    // one for each song, kept for the next
  #latency = 0;   // seconds that the shifters delay the sound
  #nextTempo;     // the latest tempo asked for

  static async create() {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule(new URL('./meter-worklet.js', import.meta.url));
    return new Engine(ctx);
  }

  constructor(ctx) {
    this.ctx = ctx;
    this.bus = outputBus(ctx);
    this.master = this.bus.sum;
    this.#params = new Params(ctx);
    // The meter also is the clock for the changes. Unlike a timer, it keeps running in a hidden tab.
    meter(ctx, this.master, p => { this.masterPeak = p; this.#feed(); this.#schedule(); });
  }

  /** The place in the song that is heard now, in seconds at normal speed. */
  get position() {
    return this.playing ? this.#placeAfter(this.#elapsed(this.#latency)) : this.#offset;
  }

  /** Seconds of the song that the stems have played, or that have come out of the shifter after a delay. */
  #elapsed(delay = 0) {
    return Math.max(0, this.ctx.currentTime - this.#startedAt - delay) * this.tempo.speed;
  }

  #placeAfter(elapsed) {
    const position = this.#offset + elapsed;
    if (!this.#wraps) return Math.min(this.duration, position);
    const { start, end } = this.#loop;
    return position < end ? position : start + (position - start) % (end - start);
  }

  #moveTo(offset) {
    this.#offset = offset;
    this.#applyMix();
  }

  /**
   * Buffers of one or two songs, or tracks in storage. deckOf: the song of each. A later song already has its silence
   * before it in its buffers; a track in storage starts at the start of its deck.
   */
  load(buffers, deckOf = [], decks = ONE_DECK) {
    this.unload();
    this.decks = decks.map(({ rate, pitch }) => ({ rate, pitch }));
    this.channels = buffers.map((b, i) => {
      const deck = deckOf[i] ?? 0;
      return new Channel(this.ctx, b, this.#bus(deck), { deck, start: isStored(b) ? decks[deck].start ?? 0 : 0 });
    });
    this.duration = Math.max(0, ...this.channels.map(c => c.start + c.buffer.duration / this.decks[c.deck].rate));
  }

  #bus(deck) {
    this.#buses[deck] ??= Object.assign(deckBus(this.ctx, this.bus.sum), { sum: this.bus.sum });
    return this.#buses[deck];
  }

  unload() {
    this.stop();
    this.channels.forEach(c => c.dispose());
    this.channels = [];
    this.decks = ONE_DECK;
    this.duration = 0;
    this.#loop = null;
    this.#score = null;
    this.#params.cancel();
    this.#offset = 0;
  }

  setMix(score) {
    this.#score = score;
    this.#applyMix();
  }

  get #target() {
    const { channels, decks } = this;
    return { channels, decks, buses: this.#buses.slice(0, decks.length), speed: this.tempo.speed, params: this.#params };
  }

  /** Sets everything as it is at this place in the song, and starts scheduling from here. */
  #applyMix() {
    if (!this.#score) return;
    // The stems are ahead of what is heard by the delay of the shifter.
    this.#scheduled = this.playing ? this.#elapsed() : 0;
    this.#place = this.playing ? this.#placeAfter(this.#scheduled) : this.#offset;
    this.#params.cancel();
    applyState(this.#score.at(this.#place), this.#target);
    this.#schedule();
  }

  /** Schedules the next changes, and the return to the start of the loop. */
  #schedule() {
    if (!this.playing || !this.#score || this.#startedAt === Infinity) return;
    const { speed } = this.tempo;
    const until = this.#elapsed() + AHEAD * speed;
    for (;;) {
      const end = this.#wraps ? this.#loop.end : this.duration;
      const next = Math.min(end, this.#score.next(this.#place));
      if (this.#scheduled + next - this.#place > until || (next === end && !this.#wraps)) return;
      this.#scheduled += next - this.#place;
      this.#place = next === end ? this.#loop.start : next;
      applyState(this.#score.at(this.#place), this.#target, this.#startedAt + this.#scheduled / speed);
    }
  }

  /** Changes the speed (a factor) without the pitch, and the pitch (in semitones) without the speed. */
  async setTempo(speed, pitch) {
    const tempo = { speed, pitch };
    this.#nextTempo = tempo;
    const { decks } = this;
    const wanted = decks.map(deck => combine(tempo, deck));
    const shifters = await Promise.all(wanted.map(async (own, i) => {
      if (!isShifted(own)) return null;
      this.ctx.resume(); // the shifter may not start in a suspended context
      const bus = this.#bus(i);
      bus.loading ??= createShifter(this.ctx, this.bus.sum);
      try {
        bus.shifter = await bus.loading;
      } catch (error) {
        bus.loading = undefined; // allow another try
        throw error;
      }
      await tune(bus.shifter, own);
      return bus.shifter;
    }));
    if (this.#nextTempo !== tempo || this.decks !== decks) return; // changed again in the meantime

    const resume = this.playing;
    this.pause();
    this.tempo = tempo;
    this.#latency = shifters.find(Boolean)?.latency ?? 0;
    shifters.forEach((shifter, i) => route(this.#bus(i), Boolean(shifter), this.#latency));
    this.#applyMix();
    if (resume) await this.play();
  }

  async play() {
    if (this.playing || !this.channels.length) return;
    await this.ctx.resume(); // browsers require a user gesture
    if (this.playing) return;
    if (this.#offset >= this.duration) this.#offset = this.#loop?.start ?? 0;
    const { start: loopStart, end: loopEnd } = this.#loop ?? {};
    // Playback that starts after the loop runs on to the end of the song.
    this.#wraps = this.#loop !== null && this.#offset < loopEnd;
    // Playing from here on, though the clock starts only when the first pieces are read from storage.
    const run = ++this.#run;
    this.playing = true;
    this.#startedAt = Infinity;
    const stored = this.channels.filter(c => isStored(c.buffer));
    if (stored.length) {
      await Promise.all(stored.map(c => {
        const time = Math.max(0, (this.#offset - c.start) * this.decks[c.deck].rate);
        return time < c.buffer.duration && c.buffer.piece(c.buffer.locate(time).index);
      })).catch(console.warn);
      if (run !== this.#run) return;
    }
    // Times are of the timeline. A song at another speed is that much further into its buffers.
    const rate = c => this.decks[c.deck].rate;
    const loops = c => this.#wraps && !isStored(c.buffer) && c.buffer.duration > loopStart * rate(c);
    const looped = this.channels.map(loops); // decided before padding changes the durations
    this.channels.forEach((c, i) => looped[i] && c.padTo(Math.round(loopEnd * rate(c) * c.buffer.sampleRate)));
    // Schedule every track for the same instant: sample-accurate sync.
    this.#startedAt = this.ctx.currentTime + 0.05;
    this.#sources = this.channels.flatMap((c, i) => {
      if (isStored(c.buffer)) return [];
      const at = this.#offset * rate(c);
      if (at >= c.buffer.duration) return [];
      const options = looped[i] ? { loop: true, loopStart: loopStart * rate(c), loopEnd: loopEnd * rate(c) } : {};
      const source = new AudioBufferSourceNode(this.ctx, {
        buffer: c.buffer, playbackRate: this.tempo.speed * rate(c), ...options,
      });
      source.connect(c.input);
      source.start(this.#startedAt, at);
      return [source];
    });
    this.#feeders = stored.map(c => new Feeder({
      ctx: this.ctx, stem: c.buffer, input: c.input, start: c.start, rate: rate(c), speed: this.tempo.speed,
      startedAt: this.#startedAt, from: this.#offset, loop: this.#wraps ? this.#loop : null, end: this.duration,
      sources: this.#fedSources,
    }));
    this.#feed();
    this.#applyMix();
  }

  /** Keeps the tracks in storage scheduled a few seconds ahead. */
  #feed() {
    if (!this.playing || this.#startedAt === Infinity) return;
    const until = this.#elapsed() + FEED * this.tempo.speed;
    for (const feeder of this.#feeders) feeder.until(until);
  }

  pause() {
    if (!this.playing) return;
    const { position } = this;
    this.playing = false;
    this.#run++;
    this.#feeders.forEach(f => f.stop());
    this.#feeders = [];
    this.#fedSources.forEach(s => { s.onended = null; s.stop(); s.disconnect(); });
    this.#fedSources.clear();
    this.#sources.forEach(s => { s.stop(); s.disconnect(); });
    this.#sources = [];
    this.#moveTo(position);
  }

  stop() {
    this.pause();
    this.#moveTo(this.#loop?.start ?? 0);
  }

  /** Repeats a section ({ start, end } in seconds), or plays normally when null. */
  async setLoop(loop) {
    const resume = this.playing;
    this.pause();
    // Whole samples: a loop point between two samples would be interpolated.
    const { sampleRate } = this.ctx;
    const snap = seconds => Math.round(Math.min(seconds, this.duration) * sampleRate) / sampleRate;
    this.#loop = loop && { start: snap(loop.start), end: snap(loop.end) };
    if (loop && (this.#offset < this.#loop.start || this.#offset >= this.#loop.end)) {
      this.#moveTo(this.#loop.start);
    }
    if (resume) await this.play();
  }

  async seek(seconds) {
    const resume = this.playing;
    this.pause();
    this.#moveTo(Math.min(Math.max(0, seconds), this.duration));
    if (resume) await this.play();
  }

  /** Renders the whole song with a score and the current tempo, faster than real time. */
  async render(score, from = 0) { // from: seconds of the result to leave out at its start
    const { sampleRate } = this.ctx;
    const { tempo, duration, decks } = this;
    // Now, because the song can change while the shifters load.
    const stems = this.channels.map(({ buffer, deck, start }) => ({ buffer, deck, start }));
    // Effects that are never used are left out, because they take time to render.
    const useComp = score.some(({ strips }) => strips.some(s => s.comp));
    const useReverb = score.some(({ strips, gains }) => strips.some((s, i) => s.reverb && gains[i]));
    const tail = useReverb ? REVERB_SECONDS : 0;
    const lead = Math.round(this.#latency * sampleRate); // silence while the shifter starts
    const length = lead + Math.ceil((duration / tempo.speed + tail) * sampleRate);
    const ctx = new OfflineAudioContext(2, length, sampleRate);
    const { sum } = outputBus(ctx);
    const buses = [];
    for (const deck of decks) {
      const bus = Object.assign(deckBus(ctx, sum, { useReverb }), { sum });
      const own = combine(tempo, deck);
      const shifted = lead > 0 && isShifted(own);
      if (shifted) {
        bus.shifter = await createShifter(ctx, sum);
        await tune(bus.shifter, own);
      }
      route(bus, shifted, this.#latency);
      buses.push(bus);
    }
    const channels = stems.map(({ buffer, deck, start }) => new Channel(ctx, buffer, buses[deck], { useComp, deck, start }));
    const feeders = [];
    for (const { buffer, input, deck, start } of channels) {
      if (isStored(buffer)) {
        feeders.push(new Feeder({
          ctx, stem: buffer, input, start, rate: decks[deck].rate, speed: tempo.speed, startedAt: 0, from: 0,
          loop: null, end: duration, sources: new Set(),
        }));
        continue;
      }
      const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: tempo.speed * decks[deck].rate });
      source.connect(input);
      source.start();
    }
    const target = { channels, buses, decks, speed: tempo.speed, params: new Params(ctx) };
    applyState(score.at(0), target);
    for (let time = score.next(0); time < duration; time = score.next(time)) {
      applyState(score.at(time), target, time / tempo.speed);
    }
    if (feeders.length) {
      const feed = seconds => Promise.all(feeders.map(f => f.until(seconds * tempo.speed)));
      // Stopping a render to read more keeps the memory low. Without that, everything is read at the start.
      if (ctx.suspend && ctx.resume) {
        await feed(RENDER_STEP * 2);
        for (let at = RENDER_STEP; at < length / sampleRate; at += RENDER_STEP) {
          ctx.suspend(at).then(() => feed(at + RENDER_STEP * 2)).finally(() => ctx.resume());
        }
      } else await feed(Infinity);
    }
    const rendered = await ctx.startRendering();
    const skip = lead + Math.min(Math.round(from * sampleRate), length - lead - 1);
    return skip ? trimStart(rendered, skip) : rendered;
  }

  /** With lite, the audio takes about a third of the memory: it is decoded at a lower sample rate, and in mono. */
  async decode(data, lite = false) {
    if (!lite) return this.ctx.decodeAudioData(data);
    const buffer = await new OfflineAudioContext(2, 1, LITE_RATE).decodeAudioData(data);
    return buffer.numberOfChannels > 1 ? toMono(buffer) : buffer;
  }
}
