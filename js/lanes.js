// The rows of the full mix and of every track: controls, waveform and sections.
import { FLOOR_DB } from './engine.js';
import { closedLanes, zoomLevel } from './store.js';
import { Strip } from './strip.js';
import { powerOf } from './waveform.js';

const WAVE_TIP = 'Click to jump. Drag to select and loop a part. Double-click clears the selection.';
const MIX_TIPS = { // these differ from the tips for a track
  '.fold': 'Show or hide the waveform of the full mix. The volume stays visible',
  '.level input': 'Volume of the full mix. Double-click for 0 dB',
  meter: 'How loud the full mix is now. Yellow is loud, and red is close to the maximum',
  'wave-form': `The whole song, as it sounds with this mix. The lighter part is what the tracks show.\n${WAVE_TIP}`,
};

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
  #named = [];     // sections that people named, { name, start, end, track }; no track means the full mix
  #remembered = []; // sections with changes of the controls, see automation.js
  #bars = [];       // parts of the full mix of equal length, see match.js
  #closed = new Set();
  #selected = null; // { start, end }
  #start = 0;       // of the part of the tracks in view, in seconds
  #position = 0;
  #playing = false;
  #heldUntil = 0;

  /**
   * view: the elements { bar, foldAll, zoom, scroll }
   * on: { change(track name or undefined, control, value), seek(seconds), select(part or null), open(section),
   *   name(section), forget(section) }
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
    this.#named = [];
    this.#remembered = [];
    this.#bars = [];
    this.#closed = song ? closedLanes.get(song.id) : new Set();
    this.#lanes = song ? [undefined, ...song.tracks.map(t => t.name)].map(track => this.#create(track)) : [];
    this.#root.replaceChildren(...this.#lanes.map(lane => lane.el));
    this.#showFolds();
    this.#view.bar.hidden = !song;
    this.#start = this.#heldUntil = 0;
  }

  /** rates and starts: of each track on the timeline. A track in storage has its waveform with it. */
  load(buffers, duration, rates = [], starts = []) {
    this.#powers = buffers.map((buffer, i) => (buffer.power
      ? buffer.power(duration, rates[i], starts[i]) : powerOf(buffer, duration, rates[i])));
    this.#lanes.slice(1).forEach((lane, i) => lane.wave.setStems([this.#powers[i]], () => [1]));
  }

  /** Shows the sections of a score and the named ones, and what the full mix sounds like. */
  setMix(score, named, bars = []) {
    this.#bars = bars;
    this.#remembered = score.sections;
    this.#named = named;
    this.#lanes[0].wave.setStems(this.#powers, seconds => score.at(seconds).gains);
    for (const { track, wave } of this.#lanes) {
      wave.setTicks(score.sections.filter(s => s.track === track).map(s => s.start));
    }
    this.#renderSections();
  }

  /** Puts the controls as they are at one moment of a score. */
  showControls({ master, strips, gains }) {
    this.#lanes[0].strip.show({ fader: master });
    this.#lanes.slice(1).forEach(({ strip, el }, i) => {
      strip.show(strips[i]);
      el.classList.toggle('silent', gains[i] === 0);
    });
  }

  /** In dB. There are no tracks yet while a song loads. */
  setLevels(master, tracks) {
    this.#lanes.forEach(({ strip }, i) => { strip.level = (i ? tracks[i - 1] : master) ?? FLOOR_DB; });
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
    this.#markCurrent();
  }

  /** Marks the buttons of the sections whose changes are in effect, and keeps them in view. */
  #markCurrent() {
    for (const lane of this.#lanes) {
      const current = lane.buttons.findLast(({ section }) => section.points && section.start <= this.#position + 0.001)?.button;
      if (current === lane.current) continue;
      lane.current?.removeAttribute('aria-current');
      lane.current = current;
      current?.setAttribute('aria-current', 'true');
      lane.list.scrollLeft = current ? current.offsetLeft - lane.list.clientWidth / 2 : 0;
    }
  }

  #scrollTo(start) {
    this.#start = start;
    this.#heldUntil = performance.now() + HOLD;
  }

  #create(track) {
    const el = this.#template.content.firstElementChild.cloneNode(true);
    const isMix = track === undefined;
    if (isMix) for (const part of el.querySelectorAll('.track-only')) part.remove();
    el.classList.add(isMix ? 'mix' : 'track');
    if (this.#song.tracks.find(t => t.name === track)?.deck === 1) el.classList.add('second');
    const lane = {
      track, el, buttons: [],
      strip: new Strip(el, track ?? 'Master', (control, value) => this.#on.change(track, control, value)),
      fold: el.querySelector('.fold'), wave: el.querySelector('wave-form'),
      list: el.querySelector('ul'), add: el.querySelector('.add-section'),
    };
    const name = track ?? 'Full mix';
    el.setAttribute('aria-label', name);
    lane.fold.textContent = name;
    lane.fold.title = `Show or hide the waveform of ${name}. The controls stay visible`;
    lane.fold.addEventListener('click', () => {
      const closed = new Set(this.#closed);
      if (!closed.delete(foldKey(lane))) closed.add(foldKey(lane));
      this.#fold(closed);
    });
    lane.add.setAttribute('aria-label', `Name the selected part, in ${name}`);
    lane.add.addEventListener('click', () => this.#nameSection(lane));
    lane.list.setAttribute('aria-label', `Sections of ${name}`);
    lane.list.title = `Sections of ${name}: the parts that have a name, and numbered ones that remember a change of a control`;
    lane.list.addEventListener('wheel', e => {
      if (e.deltaX || lane.list.scrollWidth <= lane.list.clientWidth) return;
      e.preventDefault();
      lane.list.scrollLeft += e.deltaY;
    }, { passive: false });
    if (isMix) for (const [selector, tip] of Object.entries(MIX_TIPS)) el.querySelector(selector).title = tip;
    else {
      lane.wave.title = `${name}. Violet lines are changes of its controls.\n${WAVE_TIP} Shift and the mouse wheel scroll`;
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

  /** Lists the sections in songs.json, those that people named and those with changes, in the order of the song. */
  #renderSections() {
    const listed = [...this.#song.sections ?? [], ...this.#named];
    // A bar section is left out where the full mix already has a name for that part.
    const bars = this.#bars.filter(bar => !listed.some(s => s.track === undefined
      && Math.abs(s.start - bar.start) < 0.05 && Math.abs(s.end - bar.end) < 0.05));
    const all = [...listed, ...bars, ...this.#remembered]
      .sort((a, b) => a.start - b.start || a.end - b.end);
    for (const lane of this.#lanes) {
      lane.buttons = all.filter(s => s.track === lane.track).map(section => {
        let title = `Loop ${clock(section.start)} to ${clock(section.end)}`;
        if (section.points) {
          const values = new Map(section.points.map(([, control, value]) => [control, value])); // the last of each
          title += `\nSets ${[...values].map(([control, value]) => lane.strip.describe(control, value)).join(', ')} when the song gets here`;
        }
        const button = createButton(section.name, title, () => this.#on.open(section));
        button.classList.toggle('remembered', Boolean(section.points));
        return { section, button };
      });
      lane.list.replaceChildren(...lane.buttons.map(({ section, button }) => {
        const item = document.createElement('li');
        item.append(button);
        if (section.points || this.#named.includes(section)) {
          const remove = createButton('×', section.points ? 'Remove this section and its change' : 'Remove this section',
            () => this.#on.forget(section));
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
    if (name) this.#on.name({ name, ...this.#selected, track });
  }
}
