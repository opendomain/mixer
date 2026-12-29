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
  if (!useReverb) return { master };
  const reverb = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 180 }); // keeps the bass clear
  reverb.connect(new ConvolverNode(ctx, { buffer: roomImpulse(ctx) })).connect(master);
  return { master, reverb };
}

/** One channel strip: HPF -> low -> mid -> high -> pan -> compressor -> fader -> master, and fader -> reverb. */
class Channel {
  peak = 0;

  constructor(ctx, buffer, { master, reverb }, { useComp = true } = {}) {
    this.ctx = ctx;
    this.buffer = buffer;
    const filter = (type, frequency) => new BiquadFilterNode(ctx, { type, frequency });
    this.hpf = filter('highpass', 10); // 10 Hz = effectively bypassed
    this.low = filter('lowshelf', 90);
    this.mid = filter('peaking', 1000);
    this.high = filter('highshelf', 10000);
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

  apply(s, anySolo) {
    const { ctx } = this;
    ramp(this.hpf.frequency, s.hpf ? 80 : 10, ctx);
    ramp(this.low.gain, s.low, ctx);
    ramp(this.mid.gain, s.mid, ctx);
    ramp(this.mid.frequency, s.midFreq, ctx);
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
  #sources = [];
  #startedAt = 0;
  #offset = 0;
  #loop = null;   // { start, end } in seconds
  #wraps = false; // whether the current playback repeats the loop

  static async create() {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule(new URL('./meter-worklet.js', import.meta.url));
    return new Engine(ctx);
  }

  constructor(ctx) {
    this.ctx = ctx;
    this.bus = masterBus(ctx);
    this.master = this.bus.master;
    meter(ctx, this.master, p => { this.masterPeak = p; });
  }

  get position() {
    if (!this.playing) return this.#offset;
    const elapsed = Math.max(0, this.ctx.currentTime - this.#startedAt);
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
    this.#offset = 0;
  }

  setMix(strips, masterDb) {
    const anySolo = strips.some(s => s.solo);
    this.channels.forEach((c, i) => c.apply(strips[i], anySolo));
    ramp(this.master.gain, dbToGain(masterDb), this.ctx);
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
      const source = new AudioBufferSourceNode(this.ctx, { buffer: c.buffer, ...options });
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

  /** Renders the whole song through the given mix, faster than real time. */
  render(strips, masterDb) {
    const { sampleRate } = this.ctx;
    const anySolo = strips.some(s => s.solo);
    // Effects that no strip uses are left out, because they take time to render.
    const useComp = strips.some(s => s.comp);
    const useReverb = strips.some(s => s.reverb && stripGain(s, anySolo));
    const tail = useReverb ? REVERB_SECONDS : 0;
    const ctx = new OfflineAudioContext(2, Math.ceil((this.duration + tail) * sampleRate), sampleRate);
    const bus = masterBus(ctx, { useReverb });
    bus.master.gain.value = dbToGain(masterDb);
    this.channels.forEach(({ buffer }, i) => {
      const channel = new Channel(ctx, buffer, bus, { useComp });
      channel.apply(strips[i], anySolo);
      const source = new AudioBufferSourceNode(ctx, { buffer });
      source.connect(channel.input);
      source.start();
    });
    return ctx.startRendering();
  }

  decode(data) {
    return this.ctx.decodeAudioData(data);
  }
}
