// Changes of the controls, remembered in sections of the song and made again when the song gets there.
//
// A mix keeps them as { sections, count }, and a section is { name, track, start, points }. Without a track, it belongs
// to the full mix. The points are [seconds, control, value]: one for a click, and more for a drag, to repeat its movement.
// A section ends where the next one of its track starts.
import { cleanSetting, stripGain } from './engine.js';

const SAME_PLACE = 0.05; // seconds: changes this close together share a section
const STEP = 0.05;       // seconds between the points of a drag
const ROUNDING = 0.001;  // tolerance
export const MIN_SECTION = 0.1;

/**
 * Remembers a change in the mix. It starts a new section, unless a section starts here (so that a paused song collects
 * its changes in one, and a section can be edited) or it is the next part of a drag.
 */
export function rememberChange(mix, { track, control, value, position, dragging }) {
  const at = Math.round(position * 1000) / 1000;
  const earlier = mix.sections.filter(s => s.track === track && s.start <= at + ROUNDING);
  // An earlier drag of this control ends here.
  for (const s of earlier) s.points = s.points.filter(([time, key]) => key !== control || time <= at);

  let section = earlier.at(-1);
  const joins = section && (at - section.start < SAME_PLACE || (dragging && section.points.at(-1)?.[1] === control));
  if (!joins) {
    section = { name: String(++mix.count).padStart(3, '0'), track, start: at, points: [] };
    mix.sections = [...mix.sections, section].sort((a, b) => a.start - b.start);
  }
  const last = section.points.findLast(([, key]) => key === control);
  if (last && at - last[0] < STEP) last[2] = value;
  else section.points.push([at, control, value]);
}

const list = value => (Array.isArray(value) ? value : []);

/** Valid sections from a stored or shared mix, which may hold anything. */
export function cleanSections(saved, tracks, duration) {
  const inSong = seconds => Number.isFinite(seconds) && seconds >= 0 && seconds <= duration;
  return list(saved).flatMap(s => {
    const { name, track, start } = s ?? {};
    if (!inSong(start) || (track !== undefined && !tracks.includes(track))) return [];
    const points = list(s.points).map(list).flatMap(([at, control, value]) => {
      const clean = track === undefined && control !== 'fader' ? undefined : cleanSetting(control, value);
      return inSong(at) && clean !== undefined ? [[at, control, clean]] : [];
    });
    return points.length ? [{ name: String(name).slice(0, 20), track, start, points }] : [];
  }).sort((a, b) => a.start - b.start);
}

/** Valid sections that people named, { name, track, start, end }, from a link. */
export function cleanNamed(shared, tracks, duration) {
  return list(shared).flatMap(({ name, track, start, end }) => {
    const part = { name: String(name).trim().slice(0, 100), track, start, end: Math.min(end, duration) };
    const valid = part.name && (track === undefined || tracks.includes(track))
      && start >= 0 && part.end - start >= MIN_SECTION - 2 * ROUNDING;
    return valid ? [part] : [];
  });
}

/** Whether two named sections are the same. Times in links are rounded. */
export const isSameSection = (a, b) => a.name === b.name && a.track === b.track
  && Math.abs(a.start - b.start) <= ROUNDING && Math.abs(a.end - b.end) <= ROUNDING;

/** What the controls are at every moment of the song: { master, strips[], gains[] }, with a linear gain per track. */
export class Score {
  sections; // those of the mix, with their end
  #times = [];
  #states;

  /** tracks: their names, in the order of the strips. */
  constructor({ master, strips, sections }, tracks, duration) {
    this.sections = sections.map(s => {
      const next = sections.find(other => other.track === s.track && other.start > s.start);
      return { ...s, end: Math.max(next?.start ?? duration, s.start + MIN_SECTION) };
    });
    const withGains = state => {
      const anySolo = state.strips.some(s => s.solo);
      return { ...state, gains: state.strips.map(s => stripGain(s, anySolo)) };
    };
    let state = withGains({ master, strips });
    this.#states = [state];
    const points = sections.flatMap(s => s.points.map(point => [...point, tracks.indexOf(s.track)]));
    for (const [at, control, value, track] of points.sort((a, b) => a[0] - b[0])) {
      state = withGains(track < 0 ? { ...state, master: value } : {
        ...state, strips: state.strips.map((s, i) => (i === track ? { ...s, [control]: value } : s)),
      });
      this.#times.push(at);
      this.#states.push(state);
    }
  }

  /** The same object until something changes. */
  at(position) {
    return this.#states[this.#count(position)];
  }

  /** The time of the first change after a position, or Infinity. */
  next(position) {
    return this.#times[this.#count(position)] ?? Infinity;
  }

  some(test) {
    return this.#states.some(test);
  }

  /** The number of changes up to a position. */
  #count(position) {
    let [low, high] = [0, this.#times.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.#times[middle] <= position + ROUNDING) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}
