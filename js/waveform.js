// <wave-form>: a song, or the part of it in view. Click to seek, drag to choose a section, double-click to clear it.
// With role="img" it works the same for the mouse, but it is not a keyboard control.
// Fires "seek" (detail: seconds) and "section" (detail: { start, end } or null).

const SLICES = 50; // per second
const SAMPLES_PER_SLICE = 64; // enough for a drawing, and fast on long songs
const DRAG = 4; // pixels before a click becomes a drag
const MIN_SECTION = 0.1; // seconds

/** Average signal power of one stem in each time slice of the song. */
export function powerOf(buffer, duration, rate = 1) { // rate: of the stem on the timeline
  const power = new Float32Array(Math.ceil(duration * SLICES));
  const size = buffer.sampleRate / SLICES * rate;
  const step = Math.max(1, Math.floor(size / SAMPLES_PER_SLICE));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const samples = buffer.getChannelData(c);
    for (let s = 0; s < power.length; s++) {
      const end = Math.min(samples.length, (s + 1) * size);
      let sum = 0;
      let count = 0;
      for (let i = Math.floor(s * size); i < end; i += step, count++) sum += samples[i] ** 2;
      if (count) power[s] += sum / count / buffer.numberOfChannels;
    }
  }
  return power;
}

class WaveForm extends HTMLElement {
  #canvas = document.createElement('canvas');
  #levels = new Float32Array(0); // 0..1, per slice
  #duration = 0;
  #position = 0;
  #view = null;    // the part to show, { start, length } in seconds, or null for the whole song
  #marked = null;  // a part to outline, { start, length }
  #ticks = [];     // seconds
  #startX = null;  // where the pointer went down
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

    const timeAt = x => {
      const { left, width } = this.getBoundingClientRect();
      const { start, length } = this.#shown;
      return start + Math.min(1, Math.max(0, (x - left) / width)) * length;
    };
    const finish = () => { this.#startX = this.#dragged = null; this.#redraw(); };
    this.addEventListener('pointerdown', e => {
      if (e.button || !this.#duration) return;
      this.#startX = e.clientX;
      this.setPointerCapture(e.pointerId);
    });
    this.addEventListener('pointermove', e => {
      if (this.#startX === null || (!this.#dragged && Math.abs(e.clientX - this.#startX) < DRAG)) return;
      const [start, end] = [timeAt(this.#startX), timeAt(e.clientX)].sort((a, b) => a - b);
      this.#dragged = { start, end };
      this.#redraw();
    });
    this.addEventListener('pointerup', e => {
      if (this.#startX === null) return;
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

  /** True while the pointer is down, when the view must not move. */
  get held() {
    return this.#startX !== null;
  }

  get #shown() {
    return this.#view ?? { start: 0, length: this.#duration };
  }

  /** Shows the stems as they sound together: gainsAt(seconds) returns the linear gain of each stem. */
  setStems(powers, gainsAt) {
    const levels = powers[0].map((_, s) => {
      const gains = gainsAt(s / SLICES);
      let sum = 0;
      for (let i = 0; i < powers.length; i++) sum += powers[i][s] * gains[i] ** 2;
      return sum;
    });
    const max = Math.sqrt(levels.reduce((a, b) => Math.max(a, b), 0)) || 1;
    this.#levels = levels.map(power => Math.sqrt(power) / max);
    this.#redraw();
  }

  /** Marks places with a line. */
  setTicks(seconds) {
    this.#ticks = seconds;
    this.#redraw();
  }

  setSection(section, looping) {
    this.#section = section;
    this.#looping = looping;
    this.#redraw();
  }

  /** Both are { start, length } in seconds, or null. The next setPosition() draws them. */
  setView(view, marked = null) {
    this.#view = view;
    this.#marked = marked;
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
    const { start, length } = this.#shown;
    const perSecond = length ? width / length : 0; // pixels
    const offset = Math.round(start * perSecond);
    const toX = seconds => Math.round(seconds * perSecond) - offset;
    const playhead = Math.round((this.#position - start) * perSecond);
    const marked = this.#marked && [toX(this.#marked.start), Math.round(this.#marked.length * perSecond)];
    const state = [width, height, playhead, this.#duration, offset, perSecond, marked].join();
    if (state === this.#drawn || !width) return;
    this.#drawn = state;

    if (this.#canvas.width !== width) this.#canvas.width = width;
    if (this.#canvas.height !== height) this.#canvas.height = height;
    const g = this.#canvas.getContext('2d');
    g.clearRect(0, 0, width, height);
    if (!length) return;

    if (marked) {
      g.fillStyle = '#ffffff1c';
      g.fillRect(marked[0], 0, marked[1], height);
    }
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

    // The bars belong to the song, not to the screen, so that they keep their shape while they scroll.
    const pitch = Math.round(3 * scale); // a bar and a gap
    const barWidth = pitch - Math.max(1, Math.round(scale));
    const slices = pitch / perSecond * SLICES; // per bar
    for (let bar = Math.floor(offset / pitch); bar * pitch < offset + width; bar++) {
      const from = Math.floor(bar * slices);
      const to = Math.max(from + 1, Math.floor((bar + 1) * slices));
      const size = Math.max(scale, Math.max(0, ...this.#levels.subarray(from, to)) * (height - 4 * scale));
      const x = bar * pitch - offset;
      g.fillStyle = x < playhead ? this.accent : '#6b737e';
      g.fillRect(x, (height - size) / 2, barWidth, size);
    }
    g.fillStyle = '#b48cff';
    for (const tick of this.#ticks) g.fillRect(toX(tick), 0, scale, height);
    g.fillStyle = '#fff';
    g.fillRect(Math.min(playhead, width - scale), 0, scale, height);
  }
}

customElements.define('wave-form', WaveForm);
