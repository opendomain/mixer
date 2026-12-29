// <wave-form>: song overview. Click to seek, drag to choose a section, double-click to clear it.
// With role="img" it works the same for the mouse, but it is not a keyboard control.
// Fires "seek" (detail: seconds) and "section" (detail: { start, end } or null).

const BUCKETS = 1000;
const SAMPLES_PER_BUCKET = 256; // enough for a drawing, and fast on long songs
const DRAG = 4; // pixels before a click becomes a drag
const MIN_SECTION = 0.1; // seconds

/** Average signal power of one stem in each time slice of the song. */
export function powerOf(buffer, duration) {
  const power = new Float32Array(BUCKETS);
  const size = duration * buffer.sampleRate / BUCKETS;
  const step = Math.max(1, Math.floor(size / SAMPLES_PER_BUCKET));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const samples = buffer.getChannelData(c);
    for (let b = 0; b < BUCKETS; b++) {
      const end = Math.min(samples.length, (b + 1) * size);
      let sum = 0;
      let count = 0;
      for (let i = Math.floor(b * size); i < end; i += step, count++) sum += samples[i] ** 2;
      if (count) power[b] += sum / count / buffer.numberOfChannels;
    }
  }
  return power;
}

class WaveForm extends HTMLElement {
  #canvas = document.createElement('canvas');
  #levels = new Float32Array(BUCKETS); // 0..1
  #duration = 0;
  #position = 0;
  #section = null;
  #dragged = null; // section being chosen
  #looping = false;
  #isSlider = true;
  #drawn = '';     // what is on the canvas, to skip needless redraws

  connectedCallback() {
    if (this.#canvas.isConnected) return;
    this.append(this.#canvas);
    this.#isSlider = this.getAttribute('role') !== 'img';
    if (this.#isSlider) {
      this.tabIndex = 0;
      this.setAttribute('role', 'slider');
      this.setAttribute('aria-valuemin', 0);
    }
    this.accent = getComputedStyle(this).getPropertyValue('--accent').trim();
    new ResizeObserver(() => this.#redraw()).observe(this);

    let startX = null;
    const timeAt = x => {
      const { left, width } = this.getBoundingClientRect();
      return Math.min(1, Math.max(0, (x - left) / width)) * this.#duration;
    };
    const finish = () => { startX = this.#dragged = null; this.#redraw(); };
    this.addEventListener('pointerdown', e => {
      if (e.button || !this.#duration) return;
      startX = e.clientX;
      this.setPointerCapture(e.pointerId);
    });
    this.addEventListener('pointermove', e => {
      if (startX === null || (!this.#dragged && Math.abs(e.clientX - startX) < DRAG)) return;
      const [start, end] = [timeAt(startX), timeAt(e.clientX)].sort((a, b) => a - b);
      this.#dragged = { start, end };
      this.#redraw();
    });
    this.addEventListener('pointerup', e => {
      if (startX === null) return;
      const section = this.#dragged;
      finish();
      if (section?.end - section?.start >= MIN_SECTION) this.#fire('section', section);
      else this.#fire('seek', timeAt(e.clientX));
    });
    this.addEventListener('pointercancel', finish); // the browser took over, e.g. to scroll
    this.addEventListener('dblclick', () => this.#duration && this.#fire('section', null));
    this.addEventListener('keydown', e => {
      if (!this.#duration || e.ctrlKey || e.metaKey || e.altKey) return;
      const to = {
        ArrowLeft: this.#position - 5, ArrowRight: this.#position + 5, Home: 0, End: this.#duration,
      }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      this.#position = Math.min(this.#duration, Math.max(0, to)); // the next key may come before the next frame
      this.#fire('seek', this.#position);
    });
  }

  /** Shows the stems as they sound together: gains are linear, one per stem. */
  setStems(powers, gains) {
    let max = 0;
    for (let b = 0; b < BUCKETS; b++) {
      const power = powers.reduce((sum, p, i) => sum + p[b] * gains[i] ** 2, 0);
      this.#levels[b] = Math.sqrt(power);
      max = Math.max(max, this.#levels[b]);
    }
    if (max) this.#levels.forEach((level, b) => { this.#levels[b] = level / max; });
    this.#redraw();
  }

  setSection(section, looping) {
    this.#section = section;
    this.#looping = looping;
    this.#redraw();
  }

  /** Called every frame; draws only when something visible changed. */
  setPosition(position, duration, text) {
    this.#position = position;
    this.#duration = duration;
    const second = Math.floor(position);
    if (this.#isSlider && Number(this.getAttribute('aria-valuenow') ?? -1) !== second) {
      this.setAttribute('aria-valuenow', second);
      this.setAttribute('aria-valuemax', Math.floor(duration));
      this.setAttribute('aria-valuetext', text);
    }
    this.#draw();
  }

  #fire(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  #redraw() {
    this.#drawn = '';
    this.#draw();
  }

  #draw() {
    const scale = devicePixelRatio;
    const width = Math.round(this.clientWidth * scale);
    const height = Math.round(this.clientHeight * scale);
    const toX = seconds => (this.#duration ? Math.round(seconds / this.#duration * width) : 0);
    const playhead = toX(this.#position);
    const state = [width, height, playhead, this.#duration].join();
    if (state === this.#drawn || !width) return;
    this.#drawn = state;

    if (this.#canvas.width !== width) this.#canvas.width = width;
    if (this.#canvas.height !== height) this.#canvas.height = height;
    const g = this.#canvas.getContext('2d');
    g.clearRect(0, 0, width, height);
    if (!this.#duration) return;

    const section = this.#dragged ?? this.#section;
    if (section) {
      const [x, end] = [toX(section.start), toX(section.end)];
      g.fillStyle = this.accent;
      g.globalAlpha = this.#dragged || this.#looping ? 0.25 : 0.1;
      g.fillRect(x, 0, end - x, height);
      g.globalAlpha = 1;
      g.fillRect(x, 0, scale, height);
      g.fillRect(end - scale, 0, scale, height);
    }

    const pitch = 3 * scale; // a 2 px bar and a 1 px gap
    for (let x = 0; x < width; x += pitch) {
      const from = Math.floor(x / width * BUCKETS);
      const to = Math.max(from + 1, Math.floor((x + pitch) / width * BUCKETS));
      const bar = Math.max(scale, Math.max(...this.#levels.subarray(from, to)) * (height - 4 * scale));
      g.fillStyle = x < playhead ? this.accent : '#6b737e';
      g.fillRect(x, (height - bar) / 2, 2 * scale, bar);
    }
    g.fillStyle = '#fff';
    g.fillRect(Math.min(playhead, width - scale), 0, scale, height);
  }
}

customElements.define('wave-form', WaveForm);
