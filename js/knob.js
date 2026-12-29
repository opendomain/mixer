// <rotary-knob label min max value [log] [unit]>: drag, wheel, arrows, double-click to reset.
class RotaryKnob extends HTMLElement {
  #pos = 0; // 0..1 along the travel

  connectedCallback() {
    if (this.dial) return;
    this.min = Number(this.getAttribute('min'));
    this.max = Number(this.getAttribute('max'));
    this.log = this.hasAttribute('log');
    this.initial = Number(this.getAttribute('default') ?? 0);
    const label = this.getAttribute('label');
    this.tip = this.title;

    this.dial = Object.assign(document.createElement('div'), { className: 'dial', tabIndex: 0 });
    this.dial.setAttribute('role', 'slider');
    this.dial.setAttribute('aria-label', this.getAttribute('aria') ?? label);
    this.dial.setAttribute('aria-valuemin', this.min);
    this.dial.setAttribute('aria-valuemax', this.max);
    const caption = Object.assign(document.createElement('span'), { textContent: label });
    this.append(this.dial, caption);
    this.value = Number(this.getAttribute('value') ?? this.initial);

    let lastY;
    this.dial.addEventListener('pointerdown', e => {
      lastY = e.clientY;
      this.dial.setPointerCapture(e.pointerId);
    });
    this.dial.addEventListener('pointermove', e => {
      if (!this.dial.hasPointerCapture(e.pointerId)) return;
      this.#move((lastY - e.clientY) / (e.shiftKey ? 800 : 160));
      lastY = e.clientY;
    });
    this.dial.addEventListener('wheel', e => {
      e.preventDefault();
      this.#move(-Math.sign(e.deltaY) * 0.025);
    }, { passive: false });
    this.dial.addEventListener('dblclick', () => this.#set(this.initial));
    this.dial.addEventListener('keydown', e => {
      const step = { ArrowUp: .025, ArrowRight: .025, ArrowDown: -.025, ArrowLeft: -.025 }[e.key];
      if (step) this.#move(step);
      else if (e.key === 'Home') this.#set(this.initial);
      else return;
      e.preventDefault();
    });
  }

  get value() {
    return this.log
      ? this.min * (this.max / this.min) ** this.#pos
      : this.min + (this.max - this.min) * this.#pos;
  }

  set value(v) {
    const pos = this.log
      ? Math.log(v / this.min) / Math.log(this.max / this.min)
      : (v - this.min) / (this.max - this.min);
    this.#pos = Math.min(1, Math.max(0, pos));
    this.#render();
  }

  #move(delta) {
    this.#pos = Math.min(1, Math.max(0, this.#pos + delta));
    this.#changed();
  }

  #set(v) {
    this.value = v;
    this.#changed();
  }

  #changed() {
    this.#render();
    this.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /** A value as text, with the unit. */
  textOf(v) {
    return `${Math.abs(v) < 10 ? v.toFixed(1) : Math.round(v)} ${this.getAttribute('unit') ?? ''}`.trim();
  }

  #render() {
    if (!this.dial) return;
    const v = this.value;
    const text = this.textOf(v);
    this.dial.style.setProperty('--angle', `${-135 + this.#pos * 270}deg`);
    this.dial.setAttribute('aria-valuenow', v.toFixed(2));
    this.dial.setAttribute('aria-valuetext', text);
    this.title = `${this.getAttribute('label')} ${text}\n${this.tip}\nDrag up or down, with Shift for fine control. Double-click resets`;
  }
}

customElements.define('rotary-knob', RotaryKnob);
