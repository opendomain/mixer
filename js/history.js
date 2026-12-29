const STEPS = 100;
const PAUSE = 1000; // ms without a change that ends a step

/** One version of a mix, with its own undo and redo steps. */
export class MixHistory {
  #last; // copy of the mix after the latest recorded change
  #undo = [];
  #redo = [];
  #control;
  #time = 0;

  constructor(mix) {
    this.mix = mix;
    this.#last = structuredClone(mix);
  }

  get canUndo() { return this.#undo.length > 0; }
  get canRedo() { return this.#redo.length > 0; }

  /** Call after changing this.mix. One drag of a named control is one step; without a name, every call is a step. */
  record(control) {
    const now = performance.now();
    const sameStep = control && control === this.#control && now - this.#time < PAUSE;
    if (!sameStep) this.#undo = [...this.#undo, this.#last].slice(-STEPS);
    this.#redo = [];
    this.#last = structuredClone(this.mix);
    this.#control = control;
    this.#time = now;
  }

  replace(mix) {
    this.mix = mix;
    this.record();
  }

  /** These replace this.mix, and return false when there is no step to take. */
  undo() { return this.#move(this.#undo, this.#redo); }
  redo() { return this.#move(this.#redo, this.#undo); }

  #move(from, to) {
    if (!from.length) return false;
    to.push(this.#last);
    this.#last = from.pop();
    this.mix = structuredClone(this.#last);
    this.#control = undefined;
    return true;
  }
}
