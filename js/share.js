// Mixes in links: #mix=<base64url JSON>. The part after # is never sent to the server.
import { FLOOR_DB, clean, cleanStrip, defaultStrip } from './engine.js';

const PREFIX = '#mix=';

export const hasMix = hash => hash.startsWith(PREFIX);

/** Only settings that differ from the defaults, to keep the link short. */
export function toHash(song, mix) {
  const defaults = defaultStrip();
  const strips = {};
  song.tracks.forEach((track, i) => {
    const changed = Object.entries(mix.strips[i])
      .filter(([key, value]) => value !== defaults[key])
      .map(([key, value]) => [key, typeof value === 'number' ? Number(value.toFixed(3)) : value]);
    if (changed.length) strips[track.name] = Object.fromEntries(changed);
  });
  const { master, count } = mix;
  const sections = mix.sections.map(s => ({
    ...s, points: s.points.map(([at, key, value]) => [at, key, typeof value === 'number' ? Number(value.toFixed(3)) : value]),
  }));
  const bytes = new TextEncoder().encode(JSON.stringify({
    id: song.id, master, strips, ...sections.length && { sections, count },
  }));
  const base64 = btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
  return PREFIX + base64.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/**
 * Returns { id, master, strips, sections, count }, or null if the link is damaged. Anyone can edit a link, so its values
 * are checked: the sections by cleanSections(), once the song is loaded.
 */
export function fromHash(hash) {
  try {
    const base64 = hash.slice(PREFIX.length).replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const { id, master, strips, sections, count } = JSON.parse(new TextDecoder().decode(bytes));
    return {
      id,
      master: clean(master, 0, [FLOOR_DB, 6]),
      strips: Object.fromEntries(Object.entries(strips ?? {}).map(([name, s]) => [name, cleanStrip(s)])),
      sections,
      count,
    };
  } catch {
    return null;
  }
}
