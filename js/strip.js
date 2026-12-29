// The controls of one track. The full mix has only the fader.
import { FLOOR_DB, defaultStrip } from './engine.js';

const MORE = ['high', 'mid', 'low', 'comp', 'reverb', 'pan', 'hpf']; // FREQ does nothing without MID

const decibels = v => (v <= FLOOR_DB ? '-∞ dB' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`);

export class Strip {
  #fader;
  #output;
  #meter;
  #knobs;
  #switches;
  #expand;
  #more;
  #values = null;

  /**
   * Call before el is on the page. onChange gets the name and the new value of a control, and then the owner calls
   * show() with the result.
   */
  constructor(el, name, onChange) {
    this.#fader = el.querySelector('.level input');
    this.#output = el.querySelector('output');
    this.#meter = el.querySelector('meter');
    this.#knobs = [...el.querySelectorAll('rotary-knob')];
    this.#switches = [...el.querySelectorAll('button[data-key]')];
    this.#expand = el.querySelector('.expand');
    this.#more = el.querySelector('.more');

    this.#fader.setAttribute('aria-label', `${name} level`);
    this.#fader.addEventListener('input', () => onChange('fader', this.#fader.valueAsNumber));
    this.#fader.addEventListener('dblclick', () => {
      this.#fader.value = 0;
      this.#fader.dispatchEvent(new Event('input'));
    });
    for (const knob of this.#knobs) {
      const { key } = knob.dataset;
      knob.setAttribute('aria', `${name} ${key}`);
      knob.addEventListener('input', () => onChange(key, knob.value));
    }
    for (const button of this.#switches) {
      const { key } = button.dataset;
      button.setAttribute('aria-label', `${name} ${key}`);
      button.addEventListener('click', () => onChange(key, !this.#values[key]));
    }
    this.#expand?.setAttribute('aria-label', `More controls of ${name}`);
    this.#expand?.addEventListener('click', () => {
      this.#more.hidden = !this.#more.hidden;
      this.#expand.setAttribute('aria-expanded', String(!this.#more.hidden));
    });
    this.#enable(false);
  }

  show(values) {
    if (values === this.#values) return;
    this.#values = values;
    this.#fader.value = values.fader;
    this.#output.textContent = this.#fader.ariaValueText = decibels(values.fader);
    for (const knob of this.#knobs) knob.value = values[knob.dataset.key];
    for (const button of this.#switches) button.setAttribute('aria-pressed', String(values[button.dataset.key]));
    this.#showChanged();
    this.#enable(true);
  }

  /** The value of a control as text, such as "PAN 0.5". */
  describe(control, value) {
    if (control === 'fader') return `volume ${decibels(value)}`;
    if (typeof value === 'boolean') return `${control.toUpperCase()} ${value ? 'on' : 'off'}`;
    const knob = this.#knobs.find(k => k.dataset.key === control);
    return `${knob.getAttribute('label')} ${knob.textOf(value)}`;
  }

  set level(db) {
    this.#meter.value = db;
  }

  #enable(on) {
    for (const control of [this.#fader, ...this.#switches]) control.disabled = !on;
    if (this.#more) this.#more.inert = !on;
  }

  /** Marks the expander when a control behind it changes the sound. */
  #showChanged() {
    if (!this.#expand) return;
    const initial = defaultStrip();
    const changed = MORE.some(key => this.#values[key] !== initial[key]);
    this.#expand.classList.toggle('changed', changed);
    this.#expand.title = `Show or hide the EQ, effects, pan and high-pass filter.${changed ? ' Green: in use now' : ''}`;
  }
}
