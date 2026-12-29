export const FLOOR_DB = -60;
export const dbToGain = db => (db <= FLOOR_DB ? 0 : 10 ** (db / 20));

export const defaultStrip = () => ({
  high: 0, mid: 0, midFreq: 1000, low: 0, pan: 0, fader: 0,
  mute: false, solo: false, hpf: false,
});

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

/** Master fader and output, shared by live playback and rendering. */
function masterBus(ctx) {
  const master = new GainNode(ctx);
  // Safety limiter so that boosted mixes do not clip harshly.
  const limiter = new DynamicsCompressorNode(ctx, {
    threshold: -1, knee: 0, ratio: 20, attack: 0.003, release: 0.1,
  });
  master.connect(limiter).connect(ctx.destination);
  return master;
}

/** One channel strip: HPF -> low -> mid -> high -> pan -> fader -> master. */
class Channel {
  peak = 0;

  constructor(ctx, buffer, destination) {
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
      .connect(this.panner).connect(this.gain).connect(destination);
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
    const audible = !s.mute && (!anySolo || s.solo);
    ramp(this.gain.gain, audible ? dbToGain(s.fader) : 0, ctx);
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

  static async create() {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule(new URL('./meter-worklet.js', import.meta.url));
    return new Engine(ctx);
  }

  constructor(ctx) {
    this.ctx = ctx;
    this.master = masterBus(ctx);
    meter(ctx, this.master, p => { this.masterPeak = p; });
  }

  get position() {
    if (!this.playing) return this.#offset;
    const elapsed = Math.max(0, this.ctx.currentTime - this.#startedAt);
    return Math.min(this.duration, this.#offset + elapsed);
  }

  load(buffers) {
    this.unload();
    this.channels = buffers.map(b => new Channel(this.ctx, b, this.master));
    this.duration = Math.max(0, ...buffers.map(b => b.duration));
  }

  unload() {
    this.stop();
    this.channels.forEach(c => c.dispose());
    this.channels = [];
    this.duration = 0;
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
    if (this.#offset >= this.duration) this.#offset = 0;
    // Schedule every track for the same instant: sample-accurate sync.
    this.#startedAt = this.ctx.currentTime + 0.05;
    this.#sources = this.channels
      .filter(c => this.#offset < c.buffer.duration)
      .map(c => {
        const source = new AudioBufferSourceNode(this.ctx, { buffer: c.buffer });
        source.connect(c.input);
        source.start(this.#startedAt, this.#offset);
        return source;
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
    this.#offset = 0;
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
    const ctx = new OfflineAudioContext(2, Math.ceil(this.duration * sampleRate), sampleRate);
    const master = masterBus(ctx);
    master.gain.value = dbToGain(masterDb);
    const anySolo = strips.some(s => s.solo);
    this.channels.forEach(({ buffer }, i) => {
      const channel = new Channel(ctx, buffer, master);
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
