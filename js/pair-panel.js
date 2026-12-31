// The panel for a second song: which one, when it starts, and which of the two is matched to the other.
import { estimateBeat, estimateKey, mixDown } from './match.js';
import { fillChoices, cleanInfo, infoOf } from './match-panel.js';
import { grid, layout, lineUp } from './pair.js';
import { clean } from './engine.js';
import { matches } from './store.js';

const $ = selector => document.querySelector(selector);

export class PairPanel {
  #on;
  #pair = null;
  #data; // { direction, offset, bar, bars, layout, songs }
  #hold = false; // settings from a link are not stored until the visitor changes something
  #infos;

  /** on: { second(id or ''), arrange(), grid(), buffers(deck) } */
  constructor(on) {
    this.#on = on;
    this.root = $('#pair');
    const template = $('#pair-song');
    $('#pair-songs').replaceChildren(...[0, 1].map(deck => {
      const fields = template.content.firstElementChild.cloneNode(true);
      fields.dataset.deck = deck;
      return fields;
    }));
    fillChoices(this.root);
    $('#second').addEventListener('change', e => on.second(e.target.value));
    $('#pair-settings').addEventListener('change', e => this.#change(e.target));
    $('#pair-settings').addEventListener('click', e => this.#click(e.target));
  }

  /** The songs that can be added to the first one. */
  list(library, song) {
    const first = song?.parts?.[0] ?? song;
    const others = library.filter(s => s.id !== first?.id);
    $('#second').replaceChildren(new Option('none', ''), ...others.map(s => new Option(s.title, s.id)));
    $('#second').value = song?.parts?.[1].id ?? '';
    this.root.hidden = !first;
  }

  /**
   * Shows the settings of a pair, or nothing for a single song. linked: those of a shared link, which replace the stored
   * ones. With hold, they are not stored before commit().
   */
  open(pair, linked, hold = false) {
    this.#pair = pair?.pair ? pair : null;
    $('#pair-settings').hidden = !this.#pair;
    if (!this.#pair) return;
    const stored = matches.get(pair.id);
    // The times in the stored mix belong to the stored layout, also when the settings come from a link.
    const saved = linked ? { ...linked, layout: stored?.layout } : stored;
    this.#hold = hold;
    // A link brings what its sender knew of the songs, for this pair only.
    this.#infos = pair.parts.map((song, i) => (saved?.songs?.[i] ? cleanInfo(saved.songs[i]) : infoOf(song)));
    this.#data = {
      direction: ['2to1', '1to2'].includes(saved?.direction) ? saved.direction : 'none',
      offset: clean(saved?.offset, 0, [-3600, 3600]),
      bar: clean(saved?.bar, 1, [1, 999]),
      bars: [4, 8, 16].includes(saved?.bars) ? saved.bars : 0,
      layout: Array.isArray(saved?.layout) ? saved.layout : undefined,
      songs: saved?.songs && this.#infos,
    };
    this.#show();
  }

  get decks() {
    return layout(this.#infos, this.#data).decks;
  }

  /** The decks that the times in the saved mix belong to. */
  get savedDecks() {
    return this.#data.layout;
  }

  /** Call when the times of the mix belong to the current decks. */
  keep() {
    this.#data.layout = this.decks.map(({ start, rate }) => ({ start, rate }));
    this.#store();
  }

  /** Call when the visitor changes something. */
  commit() {
    this.#hold = false;
    if (this.#pair) this.keep();
  }

  /** What a link needs to set up these two songs in the same way. */
  get shared() {
    const { direction, offset, bar, bars } = this.#data;
    return { direction, offset, bar, bars, songs: this.#infos };
  }

  #store() {
    if (!this.#hold) matches.put(this.#pair.id, this.#data);
  }

  grid(duration) {
    return grid(this.#infos, this.decks, this.#data.direction, this.#data.bars, duration);
  }

  #change(input) {
    if (input.id === 'lite') return; // the app loads the songs again
    const data = this.#data;
    const deck = input.closest('[data-deck]')?.dataset.deck;
    if (deck !== undefined) {
      const value = input.type === 'number' ? input.valueAsNumber : input.value;
      this.#setInfo(Number(deck), { [input.dataset.field]: value });
    } else if (input.id === 'direction') data.direction = input.value;
    else if (input.id === 'offset') data.offset = clean(input.valueAsNumber, 0, [-3600, 3600]);
    else if (input.id === 'entry') data.bar = clean(Math.round(input.valueAsNumber), 1, [1, 999]);
    else if (input.id === 'pair-bars') {
      data.bars = Number(input.value);
      this.#store();
      this.#on.grid();
      return;
    }
    this.#changed();
  }

  async #click(button) {
    const data = this.#data;
    if (button.id === 'line-up') {
      const offset = lineUp(this.#infos, this.decks, data.bar);
      if (offset === undefined) {
        $('#pair-note').textContent = 'Fill in the BPM and meter of song 1 to count its bars.';
        return;
      }
      data.offset = offset;
    } else if (button.dataset.nudge) {
      data.offset = Math.round((data.offset + Number(button.dataset.nudge)) * 1000) / 1000;
    } else if (button.classList.contains('detect')) {
      return this.#detect(button);
    } else return;
    this.#changed();
  }

  #setInfo(deck, values) {
    const song = this.#pair.parts[deck];
    this.#infos[deck] = cleanInfo({ ...this.#infos[deck], ...values });
    matches.put(song.id, { ...matches.get(song.id), song: this.#infos[deck] });
    if (this.#data.songs) this.#data.songs = this.#infos;
  }

  #changed() {
    this.#show();
    this.#on.arrange();
  }

  #show() {
    const data = this.#data;
    this.#pair.parts.forEach((song, i) => {
      const fields = this.root.querySelector(`[data-deck="${i}"]`);
      fields.querySelector('legend').textContent = `Song ${i + 1}: ${song.title}`;
      for (const input of fields.querySelectorAll('[data-field]')) input.value = this.#infos[i][input.dataset.field] ?? '';
    });
    $('#direction').value = data.direction;
    $('#offset').value = data.offset;
    $('#entry').value = data.bar;
    $('#pair-bars').value = String(data.bars);
    $('#pair-note').textContent = '';
    $('#pair-report').replaceChildren(...layout(this.#infos, data).lines.map(({ good, text }) =>
      Object.assign(document.createElement('li'), { textContent: `${good ? '✓' : '!'} ${text}`, className: good ? 'good' : '' })));
  }

  async #detect(button) {
    const pair = this.#pair;
    const deck = Number(button.closest('[data-deck]').dataset.deck);
    button.disabled = true;
    button.textContent = 'Listening…';
    await new Promise(resolve => setTimeout(resolve, 30)); // let the page show that
    const buffers = pair === this.#pair && await this.#on.buffers(deck);
    if (buffers && pair === this.#pair) {
      const pitched = buffers.filter((_, i) => !/drum|perc/i.test(pair.parts[deck].tracks[i].name));
      const { samples, rate } = mixDown(buffers);
      const { bpm, downbeat } = estimateBeat(samples, rate);
      const tonal = mixDown(pitched.length ? pitched : buffers);
      const key = estimateKey(tonal.samples, tonal.rate);
      this.#setInfo(deck, { ...bpm && { bpm, downbeat }, ...key && { key } });
      this.#changed();
    }
    button.disabled = false;
    button.textContent = 'Estimate from audio';
  }
}
