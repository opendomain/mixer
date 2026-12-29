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

/** A complete, valid strip from stored or shared settings, which may lack keys or hold bad values. */
export const cleanStrip = saved => Object.fromEntries(Object.entries(defaultStrip()).map(([key, initial]) =>
  [key, typeof initial === 'boolean' ? saved?.[key] === true : clean(saved?.[key], initial, LIMITS[key])]));

const RAMP = 0.015; // time constant that avoids zipper noise and clicks
const ramp = (param, value, ctx) => {
  if (ctx instanceof OfflineAudioContext) param.value = value; // a render starts at its final settings
  else param.setTargetAtTime(value, ctx.currentTime, RAMP);
};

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

/** Master fader and output, and the reverb that channels send to. Shared by live playback and rendering. */
function masterBus(ctx, { useReverb = true } = {}) {
  const master = new GainNode(ctx);
  // Safety limiter so that boosted mixes do not clip harshly.
  const limiter = new DynamicsCompressorNode(ctx, {
    threshold: -1, knee: 0, ratio: 20, attack: 0.003, release: 0.1,
  });
  master.connect(limiter).connect(ctx.destination);
  if (!useReverb) return { master, limiter };
  const reverb = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 180 }); // keeps the bass clear
  reverb.connect(new ConvolverNode(ctx, { buffer: roomImpulse(ctx) })).connect(master);
  return { master, limiter, reverb };
}

/** Loads the pitch shifter, which is needed only when the speed or pitch is changed. */
async function createShifter(ctx, limiter) {
  const { default: SignalsmithStretch } = await import('./vendor/signalsmith-stretch.js');
  const node = await SignalsmithStretch(ctx);
  node.connect(limiter);
  return { node, latency: await node.latency() }; // seconds
}

/** Stems played faster or slower also change pitch. One shifter on the whole mix undoes that and adds the chosen pitch. */
const tune = ({ node }, { speed, pitch }) => node.schedule({
  active: true,
  semitones: pitch - 12 * Math.log2(speed),
  tonalityHz: speed === 1 ? 8000 : 0, // above this, treble keeps its character; a speed change needs all of it shifted
});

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

  constructor(ctx, buffer, { master, reverb }, { useComp = true } = {}) {
    this.ctx = ctx;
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
  apply(s, anySolo, speed) {
    const { ctx } = this;
    ramp(this.hpf.frequency, (s.hpf ? 80 : 10) * speed, ctx);
    ramp(this.low.frequency, LOW_FREQ * speed, ctx);
    ramp(this.low.gain, s.low, ctx);
    ramp(this.mid.gain, s.mid, ctx);
    ramp(this.mid.frequency, s.midFreq * speed, ctx);
    ramp(this.high.frequency, HIGH_FREQ * speed, ctx);
    ramp(this.high.gain, s.high, ctx);
    ramp(this.panner.pan, s.pan, ctx);
    const comp = s.comp / 100; // one knob: more means a lower threshold and a higher ratio
    if (this.comp) {
      ramp(this.comp.threshold, -30 * comp, ctx);
      ramp(this.comp.knee, 10 * comp, ctx);
      ramp(this.comp.ratio, 1 + 3 * comp, ctx);
    }
    if (this.send) ramp(this.send.gain, 2.5 * (s.reverb / 100) ** 2, ctx); // finer control of small amounts
    // Browsers raise the level after compression; take part of that back, so the balance of the mix holds.
    ramp(this.gain.gain, stripGain(s, anySolo) * dbToGain(-5 * comp), ctx);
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

export class Engine {
  channels = [];
  duration = 0;
  playing = false;
  masterPeak = 0;
  tempo = { speed: 1, pitch: 0 }; // a factor, and semitones
  #sources = [];
  #startedAt = 0;
  #offset = 0;
  #loop = null;   // { start, end } in seconds
  #wraps = false; // whether the current playback repeats the loop
  #mix = null;    // the latest arguments of setMix
  #shifter;       // promise of the pitch shifter
  #output;        // what the master fader is connected to
  #latency = 0;   // seconds that the shifter delays the sound
  #nextTempo;     // the latest tempo asked for

  static async create() {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule(new URL('./meter-worklet.js', import.meta.url));
    return new Engine(ctx);
  }

  constructor(ctx) {
    this.ctx = ctx;
    this.bus = masterBus(ctx);
    this.master = this.bus.master;
    this.#output = this.bus.limiter;
    meter(ctx, this.master, p => { this.masterPeak = p; });
  }

  /** The place in the song that is heard now, in seconds at normal speed. */
  get position() {
    if (!this.playing) return this.#offset;
    const elapsed = Math.max(0, this.ctx.currentTime - this.#startedAt - this.#latency) * this.tempo.speed;
    const position = this.#offset + elapsed;
    if (!this.#wraps) return Math.min(this.duration, position);
    const { start, end } = this.#loop;
    return position < end ? position : start + (position - start) % (end - start);
  }

  load(buffers) {
    this.unload();
    this.channels = buffers.map(b => new Channel(this.ctx, b, this.bus));
    this.duration = Math.max(0, ...buffers.map(b => b.duration));
  }

  unload() {
    this.stop();
    this.channels.forEach(c => c.dispose());
    this.channels = [];
    this.duration = 0;
    this.#loop = null;
    this.#mix = null;
    this.#offset = 0;
  }

  setMix(strips, masterDb) {
    this.#mix = [strips, masterDb];
    const anySolo = strips.some(s => s.solo);
    this.channels.forEach((c, i) => c.apply(strips[i], anySolo, this.tempo.speed));
    ramp(this.master.gain, dbToGain(masterDb), this.ctx);
  }

  /** Changes the speed (a factor) without the pitch, and the pitch (in semitones) without the speed. */
  async setTempo(speed, pitch) {
    const tempo = { speed, pitch };
    this.#nextTempo = tempo;
    let shifter = null;
    if (speed !== 1 || pitch !== 0) {
      this.ctx.resume(); // the shifter may not start in a suspended context
      this.#shifter ??= createShifter(this.ctx, this.bus.limiter);
      try {
        shifter = await this.#shifter;
      } catch (error) {
        this.#shifter = undefined; // allow another try
        throw error;
      }
      await tune(shifter, tempo);
    }
    if (this.#nextTempo !== tempo) return; // changed again in the meantime

    const resume = this.playing;
    this.pause();
    this.tempo = tempo;
    this.#latency = shifter?.latency ?? 0;
    const output = shifter?.node ?? this.bus.limiter;
    if (output !== this.#output) {
      this.master.disconnect(this.#output);
      this.master.connect(output);
      this.#output = output;
    }
    if (this.#mix) this.setMix(...this.#mix);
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
    const loops = c => this.#wraps && c.buffer.duration > loopStart;
    const looped = this.channels.map(loops); // decided before padding changes the durations
    this.channels.forEach((c, i) => looped[i] && c.padTo(Math.round(loopEnd * this.ctx.sampleRate)));
    // Schedule every track for the same instant: sample-accurate sync.
    this.#startedAt = this.ctx.currentTime + 0.05;
    this.#sources = this.channels.flatMap((c, i) => {
      if (this.#offset >= c.buffer.duration) return [];
      const options = looped[i] ? { loop: true, loopStart, loopEnd } : {};
      const source = new AudioBufferSourceNode(this.ctx, {
        buffer: c.buffer, playbackRate: this.tempo.speed, ...options,
      });
      source.connect(c.input);
      source.start(this.#startedAt, this.#offset);
      return [source];
    });
    this.playing = true;
  }

  pause() {
    if (!this.playing) return;
    this.#offset = this.position;
    this.playing = false;
    this.#sources.forEach(s => { s.stop(); s.disconnect(); });
    this.#sources = [];
  }

  stop() {
    this.pause();
    this.#offset = this.#loop?.start ?? 0;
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
      this.#offset = this.#loop.start;
    }
    if (resume) await this.play();
  }

  async seek(seconds) {
    const resume = this.playing;
    this.pause();
    this.#offset = Math.min(Math.max(0, seconds), this.duration);
    if (resume) await this.play();
  }

  /** Renders the whole song through the given mix and the current tempo, faster than real time. */
  async render(strips, masterDb) {
    const { sampleRate } = this.ctx;
    const { tempo } = this;
    // Copies, because the song or mix can change while the shifter loads.
    const stems = this.channels.map(({ buffer }, i) => ({ buffer, strip: { ...strips[i] } }));
    const anySolo = strips.some(s => s.solo);
    // Effects that no strip uses are left out, because they take time to render.
    const useComp = strips.some(s => s.comp);
    const useReverb = strips.some(s => s.reverb && stripGain(s, anySolo));
    const tail = useReverb ? REVERB_SECONDS : 0;
    const lead = Math.round(this.#latency * sampleRate); // silence while the shifter starts
    const length = lead + Math.ceil((this.duration / tempo.speed + tail) * sampleRate);
    const ctx = new OfflineAudioContext(2, length, sampleRate);
    const bus = masterBus(ctx, { useReverb });
    bus.master.gain.value = dbToGain(masterDb);
    if (lead) {
      const shifter = await createShifter(ctx, bus.limiter);
      await tune(shifter, tempo);
      bus.master.disconnect(bus.limiter);
      bus.master.connect(shifter.node);
    }
    for (const { buffer, strip } of stems) {
      const channel = new Channel(ctx, buffer, bus, { useComp });
      channel.apply(strip, anySolo, tempo.speed);
      const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: tempo.speed });
      source.connect(channel.input);
      source.start();
    }
    const rendered = await ctx.startRendering();
    return lead ? trimStart(rendered, lead) : rendered;
  }

  decode(data) {
    return this.ctx.decodeAudioData(data);
  }
}
