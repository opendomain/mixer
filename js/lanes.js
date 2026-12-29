// The waveforms of the full mix and of every track, each with its own sections.
import { closedLanes, ownSections } from './store.js';
import { powerOf } from './waveform.js';

export const clock = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const createButton = (textContent, title, onClick) => {
  const button = Object.assign(document.createElement('button'), { textContent, title });
  button.addEventListener('click', onClick);
  return button;
};
const foldKey = ({ track }) => track ?? ''; // the full mix has no track
const samePart = (a, b) => a.start === b.start && a.end === b.end;

export class Lanes {
  #root;
  #template;
  #foldAll;
  #on;
  #lanes = [];     // { track, el, fold, wave, list, add, buttons }; the first is the full mix, without a track
  #song = null;
  #powers = null;  // per track, once the audio is loaded
  #own = [];       // sections named on this device, { name, start, end, track }; no track means the full mix
  #closed = new Set();
  #selected = null; // { start, end }

  /** on: { seek(seconds), select(part or null), open(section), error(message) } */
  constructor(root, template, foldAll, on) {
    this.#root = root;
    this.#template = template;
    this.#foldAll = foldAll;
    this.#on = on;
    foldAll.addEventListener('click', () => this.#fold(this.#allClosed ? [] : this.#lanes.map(foldKey)));
  }

  /** Shows the lanes of a song before its audio is loaded, or none. */
  open(song) {
    this.#song = song;
    this.#powers = null;
    this.#own = [];
    this.#closed = song ? closedLanes.get(song.id) : new Set();
    this.#lanes = song ? [undefined, ...song.tracks.map(t => t.name)].map(track => this.#create(track)) : [];
    this.#root.replaceChildren(...this.#lanes.map(lane => lane.el));
    this.#showFolds();
  }

  load(buffers, duration, own) {
    this.#powers = buffers.map(buffer => powerOf(buffer, duration));
    this.#own = own;
    this.#lanes.slice(1).forEach((lane, i) => lane.wave.setStems([this.#powers[i]], [1]));
    this.#renderSections();
  }

  /** Follows the faders, mutes and solos: linear gains, one per track. */
  setGains(gains) {
    this.#lanes[0].wave.setStems(this.#powers, gains);
    this.#lanes.slice(1).forEach((lane, i) => lane.el.classList.toggle('silent', gains[i] === 0));
  }

  setSelected(part, looping) {
    this.#selected = part;
    for (const lane of this.#lanes) lane.wave.setSection(part, looping);
    this.#updateSections();
  }

  setPosition(position, duration, text) {
    for (const lane of this.#lanes) lane.wave.setPosition(position, duration, text);
  }

  #create(track) {
    const el = this.#template.content.firstElementChild.cloneNode(true);
    const lane = {
      track, el, buttons: [],
      fold: el.querySelector('.fold'), wave: el.querySelector('wave-form'),
      list: el.querySelector('ul'), add: el.querySelector('.add-section'),
    };
    const name = track ?? 'Full mix';
    lane.fold.textContent = name;
    lane.fold.title = `Show or hide the waveform: ${name}`;
    lane.fold.addEventListener('click', () => {
      const closed = new Set(this.#closed);
      if (!closed.delete(foldKey(lane))) closed.add(foldKey(lane));
      this.#fold(closed);
    });
    lane.add.setAttribute('aria-label', `Name the selected part, in ${name}`);
    lane.add.addEventListener('click', () => this.#nameSection(lane));
    lane.list.setAttribute('aria-label', `Sections of ${name}`);
    if (track === undefined) el.classList.add('mix');
    else lane.wave.setAttribute('role', 'img'); // the keyboard needs only one of them to seek with
    lane.wave.setAttribute('aria-label', track === undefined ? 'Position' : `Waveform of ${name}`);
    lane.wave.addEventListener('seek', e => this.#on.seek(e.detail));
    lane.wave.addEventListener('section', e => this.#on.select(e.detail));
    return lane;
  }

  get #allClosed() {
    return this.#lanes.every(lane => this.#closed.has(foldKey(lane)));
  }

  /** Folds exactly these waveforms, and remembers it. */
  #fold(keys) {
    this.#closed = new Set(keys);
    closedLanes.put(this.#song.id, this.#closed);
    this.#showFolds();
  }

  #showFolds() {
    for (const lane of this.#lanes) {
      const closed = this.#closed.has(foldKey(lane));
      lane.el.classList.toggle('closed', closed);
      lane.fold.setAttribute('aria-expanded', String(!closed));
    }
    this.#foldAll.hidden = !this.#lanes.length;
    this.#foldAll.textContent = this.#allClosed ? 'Unfold all' : 'Fold all';
  }

  /** Lists the sections in songs.json and those named on this device, in the order of the song. */
  #renderSections() {
    const all = [...this.#song.sections ?? [], ...this.#own].sort((a, b) => a.start - b.start || a.end - b.end);
    for (const lane of this.#lanes) {
      lane.buttons = all.filter(s => s.track === lane.track).map(section => ({
        section,
        button: createButton(section.name, `Loop ${clock(section.start)} to ${clock(section.end)}`,
          () => this.#on.open(section)),
      }));
      lane.list.replaceChildren(...lane.buttons.map(({ section, button }) => {
        const item = document.createElement('li');
        item.append(button);
        if (this.#own.includes(section)) {
          const remove = createButton('×', 'Remove this section', () => this.#save(this.#own.filter(s => s !== section)));
          remove.setAttribute('aria-label', `Remove section ${section.name}`);
          item.append(remove);
        }
        return item;
      }));
    }
    this.#updateSections();
  }

  #updateSections() {
    const selected = section => this.#selected !== null && samePart(section, this.#selected);
    for (const { buttons, add } of this.#lanes) {
      for (const { section, button } of buttons) button.setAttribute('aria-pressed', String(selected(section)));
      add.disabled = !this.#powers || !this.#selected || buttons.some(b => selected(b.section));
    }
  }

  #nameSection({ track }) {
    const example = track === undefined ? 'the song, for example "Chorus"' : `${track}, for example "Solo"`;
    const name = prompt(`Name this part of ${example}`)?.trim();
    if (name) this.#save([...this.#own, { name, ...this.#selected, track }]);
  }

  #save(own) {
    this.#own = own;
    this.#renderSections();
    ownSections.put(this.#song.id, own)
      .catch(error => this.#on.error(`Could not save the section: ${error?.message ?? 'storage is full'}`));
  }
}
