// The rows of the full mix and of every track: controls, waveform and sections.
import { FLOOR_DB } from './engine.js';
import { closedLanes, ownSections, zoomLevel } from './store.js';
import { Strip } from './strip.js';
import { powerOf } from './waveform.js';

export const clock = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const HOLD = 3000; // ms before the tracks follow the playhead again after someone scrolled them
const calm = matchMedia('(prefers-reduced-motion: reduce)');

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
  #view;
  #on;
  #lanes = [];     // { track, el, strip, fold, wave, list, add, buttons }; the first is the full mix, without a track
  #song = null;
  #powers = null;  // per track, once the audio is loaded
  #own = [];       // sections named on this device, { name, start, end, track }; no track means the full mix
  #closed = new Set();
  #selected = null; // { start, end }
  #start = 0;       // of the part of the tracks in view, in seconds
  #position = 0;
  #playing = false;
  #heldUntil = 0;

  /**
   * view: the elements { bar, foldAll, zoom, scroll }
   * on: { change(track number or null, control, value), seek(seconds), select(part or null), open(section), error(message) }
   */
  constructor(root, template, view, on) {
    this.#root = root;
    this.#template = template;
    this.#view = view;
    this.#on = on;
    view.foldAll.addEventListener('click', () => this.#fold(this.#allClosed ? [] : this.#lanes.map(foldKey)));
    view.scroll.addEventListener('input', () => this.#scrollTo(view.scroll.valueAsNumber));
    const zoom = zoomLevel.get();
    if ([...view.zoom.options].some(option => option.value === zoom)) view.zoom.value = zoom;
    view.zoom.addEventListener('change', () => {
      zoomLevel.put(view.zoom.value);
      this.#start = this.#position - Number(view.zoom.value) / 2;
    });
  }

  /** Shows the lanes of a song before its audio is loaded, or none. */
  open(song) {
    this.#song = song;
    this.#powers = null;
    this.#own = [];
    this.#closed = song ? closedLanes.get(song.id) : new Set();
    this.#lanes = song ? [undefined, ...song.tracks.map(t => t.name)].map((track, i) => this.#create(track, i - 1)) : [];
    this.#root.replaceChildren(...this.#lanes.map(lane => lane.el));
    this.#showFolds();
    this.#view.bar.hidden = !song;
    this.#start = this.#heldUntil = 0;
  }

  load(buffers, duration, own) {
    this.#powers = buffers.map(buffer => powerOf(buffer, duration));
    this.#own = own;
    this.#lanes.slice(1).forEach((lane, i) => lane.wave.setStems([this.#powers[i]], [1]));
    this.#renderSections();
  }

  /** Puts the values of a mix on the controls: { master, strips[] }. */
  showMix({ master, strips }) {
    this.#lanes[0].strip.show({ fader: master });
    this.#lanes.slice(1).forEach((lane, i) => lane.strip.show(strips[i]));
  }

  /** In dB. There are no tracks yet while a song loads. */
  setLevels(master, tracks) {
    this.#lanes.forEach(({ strip }, i) => { strip.level = (i ? tracks[i - 1] : master) ?? FLOOR_DB; });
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

  /** Called every frame. The full mix shows the whole song, and the tracks the part around the playhead. */
  setPosition(position, duration, text, playing) {
    const length = Math.min(Number(this.#view.zoom.value), duration);
    if (playing && !this.#playing) this.#heldUntil = 0;
    const held = (playing && performance.now() < this.#heldUntil) || this.#lanes.some(lane => lane.wave.held);
    if (position !== this.#position && !held) {
      const centered = position - length / 2;
      if (position < this.#start || position > this.#start + length) this.#start = centered;
      // The playhead runs to the middle. From there it stays in place, and the tracks scroll.
      else if (playing && !calm.matches) this.#start += Math.max(0, centered - this.#start) * 0.1;
    }
    const end = duration - length;
    this.#start = Math.max(0, Math.min(end, this.#start));
    this.#position = position;
    this.#playing = playing;

    const { scroll } = this.#view;
    scroll.hidden = end <= 0;
    scroll.max = end;
    scroll.value = this.#start;
    scroll.ariaValueText = clock(this.#start);
    const view = { start: this.#start, length };
    this.#lanes.forEach(({ wave }, i) => {
      if (i) wave.setView(view);
      else wave.setView(null, end > 0 ? view : null);
      wave.setPosition(position, duration, text);
    });
  }

  #scrollTo(start) {
    this.#start = start;
    this.#heldUntil = performance.now() + HOLD;
  }

  /** i is the number of the track. */
  #create(track, i) {
    const el = this.#template.content.firstElementChild.cloneNode(true);
    const isMix = track === undefined;
    if (isMix) for (const part of el.querySelectorAll('.track-only')) part.remove();
    el.classList.add(isMix ? 'mix' : 'track');
    const lane = {
      track, el, buttons: [],
      strip: new Strip(el, track ?? 'Master', (control, value) => this.#on.change(isMix ? null : i, control, value)),
      fold: el.querySelector('.fold'), wave: el.querySelector('wave-form'),
      list: el.querySelector('ul'), add: el.querySelector('.add-section'),
    };
    const name = track ?? 'Full mix';
    el.setAttribute('aria-label', name);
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
    if (!isMix) {
      lane.wave.setAttribute('role', 'img'); // the keyboard needs only one of them to seek with
      lane.wave.addEventListener('wheel', e => {
        const pixels = e.deltaX || (e.shiftKey ? e.deltaY : 0);
        if (!pixels) return;
        e.preventDefault();
        this.#scrollTo(this.#start + pixels / lane.wave.clientWidth * Number(this.#view.zoom.value));
      }, { passive: false });
    }
    lane.wave.setAttribute('aria-label', isMix ? 'Position' : `Waveform of ${name}`);
    lane.wave.addEventListener('seek', e => { this.#heldUntil = 0; this.#on.seek(e.detail); });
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
    this.#view.foldAll.textContent = this.#allClosed ? 'Unfold all' : 'Fold all';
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
