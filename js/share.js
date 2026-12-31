// Mixes in links: #song=<title>&mix=<data>. The part after # is never sent to the server.
//
// The data is a row of whole numbers and texts, compressed with zlib and written in base64url. Times are in milliseconds
// and settings in thousandths. Within a drag, both are the difference from the point before, because small numbers take
// less space. In order:
//   format (2), song id, names of the tracks, master volume, counter of the sections,
//   for each track: the controls that differ from the defaults, as control and value,
//   the sections: track number (0 is the full mix), name, start (from the start of the section before), length, and for
//   each control that it changes: control and points, as time and value. Sections that people named have no points.
import { FLOOR_DB, clean, cleanStrip, defaultStrip } from './engine.js';

const FORMAT = 2; // the first one was JSON, without a title in the link
const CONTROLS = [ // links hold the position in this list, so only add to its end
  'fader', 'mute', 'solo', 'high', 'mid', 'midFreq', 'low', 'comp', 'reverb', 'pan', 'hpf',
];
const MAX_BYTES = 1e6; // of data, because a small link could unpack to much more

const defaults = defaultStrip();
const thousandths = value => Math.round(value * 1000);
const toNumber = value => (typeof value === 'boolean' ? Number(value) : thousandths(value));
const toSetting = (control, number) => (typeof defaults[control] === 'boolean' ? number === 1 : number / 1000);

class Writer {
  bytes = [];

  /** 7 bits per byte, the lowest first. The highest bit says that more bytes follow. */
  number(n) {
    for (; n > 127; n = Math.floor(n / 128)) this.bytes.push(n % 128 + 128);
    this.bytes.push(n);
  }

  /** Also negative numbers: 0, -1, 1, -2 and so on become 0, 1, 2, 3. */
  signed(n) {
    this.number(n < 0 ? -2 * n - 1 : 2 * n);
  }

  text(text) {
    this.list([...new TextEncoder().encode(text)], byte => this.bytes.push(byte));
  }

  list(items, write) {
    this.number(items.length);
    items.forEach(write);
  }
}

/** Reads what a Writer wrote, and throws when there is nothing left to read. */
class Reader {
  #bytes;
  #at = 0;

  constructor(bytes) {
    this.#bytes = bytes;
  }

  byte() {
    if (this.#at >= this.#bytes.length) throw new RangeError('The data ends too early');
    return this.#bytes[this.#at++];
  }

  number() {
    let n = 0;
    for (let scale = 1; scale <= 128 ** 6; scale *= 128) {
      const byte = this.byte();
      n += byte % 128 * scale;
      if (byte < 128) return n;
    }
    throw new RangeError('The number is too large');
  }

  signed() {
    const n = this.number();
    return n % 2 ? -(n + 1) / 2 : n / 2;
  }

  text() {
    return new TextDecoder().decode(Uint8Array.from(this.list(() => this.byte())));
  }

  list(read) {
    const items = [];
    for (let left = this.number(); left > 0; left--) items.push(read());
    return items;
  }
}

function write(song, { master, strips, sections, count }) {
  const names = song.tracks.map(t => t.name);
  const out = new Writer();
  out.number(FORMAT);
  out.text(song.id);
  out.list(names, name => out.text(name));
  out.signed(toNumber(master));
  out.number(count);
  for (const strip of strips) {
    out.list(CONTROLS.filter(control => strip[control] !== defaults[control]), control => {
      out.number(CONTROLS.indexOf(control));
      out.signed(toNumber(strip[control]));
    });
  }
  let previous = 0;
  const known = sections.filter(s => s.track === undefined || names.includes(s.track)).sort((a, b) => a.start - b.start);
  out.list(known, ({ name, track, start, end, points = [] }) => {
    let at = thousandths(start);
    out.number(names.indexOf(track) + 1);
    out.text(name);
    out.number(at - previous);
    out.number(thousandths(end) - at);
    previous = at;
    const runs = []; // points of the same control in a row
    for (const point of points) {
      if (runs.at(-1)?.[0][1] === point[1]) runs.at(-1).push(point);
      else runs.push([point]);
    }
    out.list(runs, run => {
      out.number(CONTROLS.indexOf(run[0][1]));
      let last = 0;
      out.list(run, ([seconds, , value]) => {
        out.signed(thousandths(seconds) - at);
        out.signed(toNumber(value) - last);
        at = thousandths(seconds);
        last = toNumber(value);
      });
    });
  });
  return Uint8Array.from(out.bytes);
}

function read(bytes) {
  const data = new Reader(bytes);
  if (data.number() !== FORMAT) throw new RangeError('The format is unknown');
  const id = data.text();
  const names = data.list(() => data.text());
  const master = data.signed() / 1000;
  const count = data.number();
  const strips = Object.fromEntries(names.map(name => [name, Object.fromEntries(data.list(() => {
    const control = CONTROLS[data.number()];
    return [control, toSetting(control, data.signed())];
  }))]));
  let previous = 0;
  const all = data.list(() => {
    const number = data.number();
    const name = data.text();
    const start = previous += data.number();
    const end = start + data.number();
    let at = start;
    const points = data.list(() => {
      const control = CONTROLS[data.number()];
      let last = 0;
      return data.list(() => {
        at += data.signed();
        last += data.signed();
        return [at / 1000, control, toSetting(control, last)];
      });
    }).flat();
    return { name, track: number ? names[number - 1] ?? null : undefined, start: start / 1000, end: end / 1000, points };
  });
  return {
    id, master, strips, count,
    sections: all.filter(s => s.points.length),
    named: all.filter(s => !s.points.length).map(({ points, ...section }) => section),
  };
}

/** Sends bytes through a CompressionStream or DecompressionStream. */
async function convert(bytes, stream) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const result = [];
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    if (result.length + part.value.length > MAX_BYTES) {
      reader.cancel();
      throw new RangeError('The data is too long');
    }
    for (const byte of part.value) result.push(byte);
  }
  return Uint8Array.from(result);
}

const toBase64 = bytes => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''))
  .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const fromBase64 = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));

const parameters = hash => new URLSearchParams(hash.slice(1));

export const hasMix = hash => parameters(hash).has('mix');

/**
 * The mix is as elsewhere, but its sections have an end, and include those that people named. For two songs, mix.two has
 * their timing and match, which goes in the link as two=<data>.
 */
export async function toHash(song, mix) {
  const data = await convert(write(song, mix), new CompressionStream('deflate')); // has a checksum to find damage
  const hash = new URLSearchParams({ song: song.title, mix: toBase64(data) });
  if (mix.two) hash.set('two', toBase64(new TextEncoder().encode(JSON.stringify(mix.two))));
  return `#${hash}`;
}

/**
 * Returns { title, mix }, where the mix is { id, master, strips, sections, count, named, two }, or null if the link is
 * damaged. The values in two are checked by the panel for two songs.
 * Anyone can edit a link, so its values are checked: the sections by cleanSections() and cleanNamed(), once the song is
 * loaded.
 */
export async function fromHash(hash) {
  const title = parameters(hash).get('song');
  try {
    const bytes = fromBase64(parameters(hash).get('mix'));
    const mix = title === null ? JSON.parse(new TextDecoder().decode(bytes)) // an old link
      : read(await convert(bytes, new DecompressionStream('deflate')));
    const { id, master, strips, sections, count, named } = mix;
    const extra = parameters(hash).get('two');
    const two = extra ? JSON.parse(new TextDecoder().decode(fromBase64(extra))) : undefined;
    return {
      title,
      mix: {
        id,
        master: clean(master, 0, [FLOOR_DB, 6]),
        strips: Object.fromEntries(Object.entries(strips ?? {}).map(([name, s]) => [name, cleanStrip(s)])),
        sections,
        count,
        named,
        two,
      },
    };
  } catch (error) {
    console.warn('Could not read the mix in the link:', error.message);
    return { title, mix: null };
  }
}
