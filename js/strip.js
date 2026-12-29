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

  /** Call before el is on the page. onChange gets the name and the new value of a control. */
  constructor(el, name, onChange) {
    this.#fader = el.querySelector('.level input');
    this.#output = el.querySelector('output');
    this.#meter = el.querySelector('meter');
    this.#knobs = [...el.querySelectorAll('rotary-knob')];
    this.#switches = [...el.querySelectorAll('button[data-key]')];
    this.#expand = el.querySelector('.expand');
    this.#more = el.querySelector('.more');

    this.#fader.setAttribute('aria-label', `${name} level`);
    this.#fader.addEventListener('input', () => {
      onChange('fader', this.#fader.valueAsNumber);
      this.#showLevel();
    });
    this.#fader.addEventListener('dblclick', () => {
      this.#fader.value = 0;
      this.#fader.dispatchEvent(new Event('input'));
    });
    for (const knob of this.#knobs) {
      const { key } = knob.dataset;
      knob.setAttribute('aria', `${name} ${key}`);
      knob.addEventListener('input', () => { onChange(key, knob.value); this.#showChanged(); });
    }
    for (const button of this.#switches) {
      const { key } = button.dataset;
      button.setAttribute('aria-label', `${name} ${key}`);
      button.addEventListener('click', () => {
        onChange(key, !this.#values[key]);
        this.#showSwitches();
        this.#showChanged();
      });
    }
    this.#expand?.setAttribute('aria-label', `More controls of ${name}`);
    this.#expand?.addEventListener('click', () => {
      this.#more.hidden = !this.#more.hidden;
      this.#expand.setAttribute('aria-expanded', String(!this.#more.hidden));
    });
    this.#enable(false);
  }

  /** Shows these values, and keeps following them: the owner stores each change in the same object. */
  show(values) {
    this.#values = values;
    this.#fader.value = values.fader;
    for (const knob of this.#knobs) knob.value = values[knob.dataset.key];
    this.#showLevel();
    this.#showSwitches();
    this.#showChanged();
    this.#enable(true);
  }

  set level(db) {
    this.#meter.value = db;
  }

  #enable(on) {
    for (const control of [this.#fader, ...this.#switches]) control.disabled = !on;
    if (this.#more) this.#more.inert = !on;
  }

  #showLevel() {
    this.#output.textContent = this.#fader.ariaValueText = decibels(this.#fader.valueAsNumber);
  }

  #showSwitches() {
    for (const button of this.#switches) button.setAttribute('aria-pressed', String(this.#values[button.dataset.key]));
  }

  /** Marks the expander when a control behind it changes the sound. */
  #showChanged() {
    if (!this.#expand) return;
    const initial = defaultStrip();
    const changed = MORE.some(key => this.#values[key] !== initial[key]);
    this.#expand.classList.toggle('changed', changed);
    this.#expand.title = changed ? 'EQ, effects and pan (changed)' : 'EQ, effects and pan';
  }
}
