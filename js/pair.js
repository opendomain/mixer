// Two songs on one timeline: their tracks together, when each starts, and at what speed and pitch.
import { phrases, plan } from './match.js';

/** The two songs as one, with the tracks of both. Its mix is saved under its own id. */
export const makePair = (first, second) => ({
  id: `${first.id}+${second.id}`,
  title: `${first.title} + ${second.title}`,
  pair: true,
  parts: [first, second],
  tracks: [first, second].flatMap((song, deck) => song.tracks.map(t => ({ ...t, name: trackName(deck, t.name), deck }))),
  sections: [],
});

/** The pair of songs with this id or title, or undefined. */
export function findPair(songs, key, value) {
  for (const first of songs) {
    const second = songs.find(s => s !== first && makePair(first, s)[key] === value);
    if (second) return makePair(first, second);
  }
  return undefined;
}

export const trackName = (deck, name) => `${deck + 1} · ${name}`;

/**
 * Where each song is on the timeline, [{ start, rate, pitch }], and what the match does: { decks, lines }.
 * infos: what is known of both songs. settings: { direction: 'none', '2to1' or '1to2', offset: seconds that song 2
 * starts after song 1, negative when it starts before }.
 */
export function layout(infos, { direction, offset }) {
  const decks = [0, 1].map(i => ({ start: Math.max(0, i ? offset : -offset), rate: 1, pitch: 0 }));
  if (direction === 'none') return { decks, lines: [] };
  const changed = direction === '2to1' ? 1 : 0;
  const { speed, pitch, lines } = plan(infos[changed], infos[1 - changed]);
  Object.assign(decks[changed], { rate: speed, pitch });
  return { decks, lines: lines.map(l => ({ ...l, text: `Song ${changed + 1}. ${l.text}` })) };
}

/** The offset that puts bar 1 of song 2 on a bar of song 1, or undefined without the BPM and meter of song 1. */
export function lineUp(infos, decks, bar) {
  const [first, second] = infos;
  const barLength = phrases({ ...first, bpm: first.bpm * decks[0].rate, downbeat: 0 }, 1, 1e4)[0]?.end;
  if (!barLength) return undefined;
  const at = first.downbeat / decks[0].rate + (bar - 1) * barLength;
  return Math.round((at - second.downbeat / decks[1].rate) * 1000) / 1000;
}

/** Bar sections of the timeline, counted as in the song that is not changed. */
export function grid(infos, decks, direction, bars, duration) {
  const i = direction === '1to2' ? 1 : 0;
  const { start, rate } = decks[i];
  const info = infos[i];
  return phrases({ ...info, bpm: info.bpm * rate, downbeat: start + info.downbeat / rate }, bars, duration);
}

/** The named sections of both songs, where they now are on the timeline. */
export const partSections = (pair, decks) => pair.parts.flatMap((song, i) => (song.sections ?? []).map(s => ({
  name: `${i + 1} · ${s.name}`,
  start: decks[i].start + s.start / decks[i].rate,
  end: decks[i].start + s.end / decks[i].rate,
  track: s.track === undefined ? undefined : trackName(i, s.track),
})));

/**
 * Moves what belongs to a track along with its song, when the song moves on the timeline or changes speed.
 * Sections of the full mix stay where they are. from and to: the decks before and after.
 */
export function moveSections(sections, tracks, from, to) {
  return (sections ?? []).map(section => {
    const deck = tracks.find(t => t.name === section.track)?.deck;
    if (deck === undefined || !from?.[deck]) return section;
    const move = time => Math.max(0, to[deck].start + (time - from[deck].start) * from[deck].rate / to[deck].rate);
    return {
      ...section,
      start: move(section.start),
      ...'end' in section && { end: move(section.end) },
      ...section.points && { points: section.points.map(([at, ...rest]) => [move(at), ...rest]) },
    };
  });
}

/**
 * The stem with silence before it, so that it starts later on the timeline. had: where it now is in the buffer, as
 * { silence, length } in samples. The buffer is returned as it is when the silence does not change.
 */
export function delayed(buffer, { start, rate }, had = { silence: 0, length: buffer.length }) {
  const { numberOfChannels, sampleRate } = buffer;
  const silence = Math.round(start * rate * sampleRate);
  if (silence === had.silence && buffer.length === silence + had.length) return buffer; // also without silence at the end
  const result = new AudioBuffer({ length: had.length + silence, numberOfChannels, sampleRate });
  for (let c = 0; c < numberOfChannels; c++) {
    result.copyToChannel(buffer.getChannelData(c).subarray(had.silence, had.silence + had.length), c, silence);
  }
  return result;
}
