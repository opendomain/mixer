// Peak meter running on the audio thread; reports about 30 times a second.
class PeakMeter extends AudioWorkletProcessor {
  #peak = 0;
  #frames = 0;
  #alive = true;

  constructor() {
    super();
    this.port.onmessage = () => { this.#alive = false; };
  }

  process([input]) {
    for (const channel of input) {
      for (const sample of channel) this.#peak = Math.max(this.#peak, Math.abs(sample));
    }
    this.#frames += 128;
    if (this.#frames >= sampleRate / 30) {
      this.port.postMessage(this.#peak);
      this.#peak = 0;
      this.#frames = 0;
    }
    return this.#alive;
  }
}

registerProcessor('peak-meter', PeakMeter);
