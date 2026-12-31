// The "Match" panel: what this song is, what it should become, and the bars of it. Kept on this device for each song.
import { KEYS, METERS, estimateBeat, estimateKey, mixDown, phrases, plan } from './match.js';
import { clean } from './engine.js';
import { matches } from './store.js';

const $ = selector => document.querySelector(selector);

/** A valid { bpm, key, meter, downbeat } from stored settings or songs.json, which may hold anything. */
export const cleanInfo = saved => ({
  bpm: clean(saved?.bpm, undefined, [20, 400]),
  key: KEYS.includes(saved?.key) ? saved.key : undefined,
  meter: METERS.includes(saved?.meter) ? saved.meter : undefined,
  downbeat: clean(saved?.downbeat, 0, [0, 3600]),
});

/** What is known of a song: what was filled in on this device, or else what songs.json says. */
export const infoOf = song => cleanInfo(matches.get(song.id)?.song ?? song.match);

/** Adds the keys and meters to choose from. */
export function fillChoices(root) {
  for (const select of root.querySelectorAll('select[data-field="key"]')) {
    select.append(...KEYS.map(k => new Option(k.endsWith('m') ? `${k.slice(0, -1)} minor` : `${k} major`, k)));
  }
  for (const select of root.querySelectorAll('select[data-field="meter"]')) {
    select.append(...METERS.map(m => new Option(m, m)));
  }
}

export class MatchPanel {
  #on;
  #song = null;
  #library = [];
  #duration = 0;
  #data; // { song, target, bars, applied, fromBar1 }

  /**
   * on: { tempo(speed, pitch), phrases(sections), buffers(), playhead() }
   */
  constructor(on) {
    this.#on = on;
    this.root = $('#match');
    fillChoices(this.root);
    this.root.addEventListener('change', e => this.#change(e.target));
    $('#match-apply').addEventListener('click', () => this.#apply());
    $('#match-off').addEventListener('click', () => this.release(true));
    $('#match-detect').addEventListener('click', () => this.#detect());
    $('#match-here').addEventListener('click', () => {
      this.#data.song.downbeat = Math.round(this.#on.playhead() * 100) / 100;
      this.#changed();
    });
  }

  /** How long to leave out at the start of an export, in seconds of the song. */
  get exportFrom() {
    return this.#data?.fromBar1 ? this.#data.song.downbeat : 0;
  }

  /** Shows a song once its audio is loaded, or nothing. Applies the match that it was left with. */
  open(song, duration = 0, library = []) {
    this.#song = song;
    this.#duration = duration;
    this.#library = library;
    this.root.hidden = !song;
    if (!song) { this.#data = undefined; return; }
    const saved = matches.get(song.id);
    this.#data = {
      song: infoOf(song),
      target: cleanInfo(saved?.target),
      bars: [4, 8, 16].includes(saved?.bars) ? saved.bars : 0,
      applied: saved?.applied === true,
      fromBar1: saved?.fromBar1 === true,
    };
    const others = library.filter(s => s.id !== song.id && infoOf(s).bpm);
    $('#match-from').replaceChildren(new Option('type it in', ''), ...others.map(s => new Option(s.title, s.id)));
    this.#show();
    this.#on.phrases(this.#phrases());
    if (this.#data.applied) this.#apply();
  }

  /** The speed or pitch no longer is that of the match: a slider was moved, or the match was turned off. */
  release(reset) {
    if (!this.#data) return;
    this.#data.applied = false;
    this.#store();
    this.#show();
    if (reset) this.#on.tempo(1, 0);
  }

  #phrases() {
    return phrases(this.#data.song, this.#data.bars, this.#duration);
  }

  #change(input) {
    const { of, field } = input.dataset;
    const data = this.#data;
    if (of) {
      const value = input.type === 'number' ? input.valueAsNumber : input.value;
      data[of] = cleanInfo({ ...data[of], [field]: value });
    } else if (input.id === 'match-bars') data.bars = Number(input.value);
    else if (input.id === 'match-bar1') data.fromBar1 = input.checked;
    else if (input.id === 'match-from' && input.value) {
      data.target = { ...infoOf(this.#library.find(s => s.id === input.value)), downbeat: 0 };
    }
    this.#changed();
  }

  /** Saves and shows a change. A match that is on follows it. */
  #changed() {
    this.#store();
    this.#show();
    this.#on.phrases(this.#phrases());
    if (this.#data.applied) this.#apply();
  }

  #apply() {
    const { speed, pitch } = plan(this.#data.song, this.#data.target);
    this.#data.applied = true;
    this.#store();
    this.#show();
    this.#on.tempo(speed, pitch);
  }

  #store() {
    matches.put(this.#song.id, this.#data);
  }

  #show() {
    const data = this.#data;
    for (const input of this.root.querySelectorAll('[data-of]')) {
      input.value = data[input.dataset.of][input.dataset.field] ?? '';
    }
    $('#match-bars').value = String(data.bars);
    $('#match-bar1').checked = data.fromBar1;
    const { lines } = plan(data.song, data.target);
    $('#match-report').replaceChildren(...lines.map(({ good, text }) =>
      Object.assign(document.createElement('li'), { textContent: `${good ? '✓' : '!'} ${text}`, className: good ? 'good' : '' })));
    $('#match-apply').setAttribute('aria-pressed', String(data.applied));
    $('#match-off').disabled = !data.applied;
  }

  async #detect() {
    const song = this.#song;
    const button = $('#match-detect');
    button.disabled = true;
    button.textContent = 'Listening…';
    await new Promise(resolve => setTimeout(resolve, 30)); // let the page show that
    const buffers = song === this.#song && await this.#on.buffers();
    if (buffers && song === this.#song) {
      const { samples, rate } = mixDown(buffers);
      const { bpm, downbeat } = estimateBeat(samples, rate);
      // Drums have pitches of their own, which would mislead about the key.
      const pitched = buffers.filter((_, i) => !/drum|perc/i.test(song.tracks[i].name));
      const tonal = pitched.length ? mixDown(pitched) : { samples, rate };
      const key = estimateKey(tonal.samples, tonal.rate);
      this.#data.song = cleanInfo({ ...this.#data.song, ...bpm && { bpm, downbeat }, ...key && { key } });
      this.#changed();
    }
    button.disabled = false;
    button.textContent = 'Estimate from audio';
  }
}
