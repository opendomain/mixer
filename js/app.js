import './knob.js';
import { Lanes, clock } from './lanes.js';
import { onDrop } from './drop.js';
import { MixHistory } from './history.js';
import { fromHash, hasMix, toHash } from './share.js';
import { Engine, FLOOR_DB, clean, cleanStrip, defaultStrip } from './engine.js';
import { MIN_SECTION, Score, cleanNamed, cleanSections, isSameSection, rememberChange } from './automation.js';
import { MatchPanel } from './match-panel.js';
import { PairPanel } from './pair-panel.js';
import { delayed, findPair, makePair, moveSections, partSections, trackName } from './pair.js';
import { openStem, clearPieces, removePieces } from './stream.js';
import { encodeWav } from './wav.js';
import { closedLanes, localSongs, mixes, ownSections, trackData, cachedCount, clearTrackCache, matches, liteAudio, fromStorage } from './store.js';

const $ = selector => document.querySelector(selector);
const ui = {
  songs: $('#songs'), status: $('#status'), credit: $('#credit'), cacheInfo: $('#cache-info'),
  play: $('#play'), stop: $('#stop'), loop: $('#loop'), time: $('#time'),
  speed: $('#speed'), pitch: $('#pitch'),
  undo: $('#undo'), redo: $('#redo'), versions: document.querySelectorAll('[data-version]'),
  files: $('#files'), remove: $('#remove'), reset: $('#reset'), export: $('#export'), share: $('#share'), clear: $('#clear-cache'),
};

const view = { bar: $('#view'), foldAll: $('#fold-all'), zoom: $('#zoom'), scroll: $('#scroll') };
const lanes = new Lanes($('#lanes'), $('#lane-template'), view, {
  change(track, control, value) {
    const step = typeof value === 'number' ? `${track} ${control}` : undefined; // one drag is one step to undo
    const position = Math.min(engine.position, engine.duration - MIN_SECTION);
    rememberChange(mix, { track, control, value, position, dragging: current().continues(step) });
    changed(step);
  },
  name: added => setNamed([...named, added]),
  forget(removed) {
    if (!removed.points) return setNamed(named.filter(s => s !== removed));
    mix.sections = mix.sections.filter(s => s.track !== removed.track || s.start !== removed.start);
    changed();
  },
  seek: seconds => engine.seek(seconds),
  select: part => setLoop(part, Boolean(part)),
  open: ({ start, end }) => { setLoop({ start, end }, true); engine.seek(start); },
});

let engine;
let match;        // the panel that matches the song to another
let bars = [];    // parts of equal length, from that panel
let pairPanel;    // the panel for a second song
let spans = [];   // where each track is in its buffer, { silence, length }: a later song has silence before it
let lite = false; // whether the pair on screen was loaded in less memory
let library = [];
let song = null;
let mix = null;   // { master, strips[], sections[], count } of the version on screen; for the last two see automation.js
let named = [];   // sections that people named, for both versions: { name, start, end, track }
let score = null; // what the controls are at every moment of the song, with this mix
let shown = null; // the state of the score that is on the controls
let versions = {}; // MixHistory of A and, once used, B
let version = 'A';
let tentative = false; // saving the shared mix on screen would replace the visitor's own version, so it waits for a change
let loadId = 0;   // lets a newer song selection cancel an older one
let saveTimer;
let unsaved = false;
let section = null;  // chosen part of the song, { start, end } in seconds
let looping = false;
let exporting = false;

const current = () => versions[version];
const otherThan = v => (v === 'A' ? 'B' : 'A');

const say = (text = '') => { ui.status.textContent = text; };

async function refreshLibrary() {
  let server = [];
  try {
    const res = await fetch('songs.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    server = (await res.json()).songs;
  } catch (error) {
    console.warn('Could not read songs.json', error);
  }
  library = [...server, ...await localSongs.all()];
  await renderSongs();
}

async function renderSongs() {
  const items = await Promise.all(library.map(async s => {
    const button = document.createElement('button');
    const title = Object.assign(document.createElement('strong'), { textContent: s.title });
    const cached = await cachedCount(s);
    const info = Object.assign(document.createElement('small'), {
      textContent: s.local
        ? `${s.tracks.length} tracks · on this device`
        : `${s.tracks.length} tracks · ${cached}/${s.tracks.length} cached`,
    });
    button.append(title, info);
    button.setAttribute('aria-current', String(s.id === song?.id || Boolean(song?.parts?.some(p => p.id === s.id))));
    button.title = `Open ${s.title}. ${s.local ? 'It is stored on this device only'
      : `${cached} of its ${s.tracks.length} tracks are downloaded. Downloaded tracks also play offline`}`;
    button.addEventListener('click', () => selectSong(s));
    const li = document.createElement('li');
    li.append(button);
    return li;
  }));
  ui.songs.replaceChildren(...items);
  pairPanel.list(library, song);

  const { usage } = await navigator.storage?.estimate?.() ?? {};
  ui.cacheInfo.textContent = usage ? `${(usage / 1048576).toFixed(1)} MB stored` : '';
}

/** Opens a song with the mix from a link, or else with the mix saved on this device. */
async function selectSong(next, { shared, note = '' } = {}) {
  const id = ++loadId;
  flushSave();
  if (!shared) clearLink();
  engine.unload();
  song = next;
  mix = score = null;
  versions = {};
  named = [];
  tentative = false;
  lanes.open(song);
  setLoop(null, false);
  setTempo(1, 0);
  match.open(null);
  pairPanel.open(null);
  bars = [];
  spans = [];
  lite = false;
  updateControls();
  renderSongs();

  try {
    say(`Loading 0 of ${next.tracks.length}…`);
    lite = Boolean(next.pair && liteAudio.get());
    $('#lite').checked = lite;
    const stored = fromStorage.get() ?? await isLarge(next);
    if (id !== loadId) return;
    $('#stored').checked = stored;
    let buffers;
    try {
      buffers = await loadTracks(next, stored, id);
    } catch (error) {
      if (!stored || id !== loadId) throw error;
      console.warn(error); // no room in storage, for example
      $('#stored').checked = false;
      note ||= 'Could not play from storage, so the tracks are in memory.';
      buffers = await loadTracks(next, false, id);
    }
    let [saved, ownNamed] = await Promise.all([mixes.get(next.id), ownSections.get(next.id)]);
    if (next.pair && !shared) saved ??= await startingMix(next);
    if (id !== loadId) return;

    spans = buffers.map(b => ({ silence: 0, length: b?.length }));
    // With two versions of their own, a visitor keeps them, and their timing, until they change something.
    pairPanel.open(next, shared?.two, Boolean(saved?.other));
    place(buffers);
    if (next.pair && pairPanel.savedDecks) {
      const move = list => moveSections(list, next.tracks, pairPanel.savedDecks, pairPanel.decks);
      saved = saved && { ...saved, sections: move(saved.sections), other: saved.other && { ...saved.other, sections: move(saved.other.sections) } };
      ownNamed = move(ownNamed);
    }
    named = ownNamed;
    version = saved?.version === 'B' ? 'B' : 'A';
    versions = { [version]: new MixHistory(unpack(saved)) };
    if (saved?.other) versions[otherThan(version)] = new MixHistory(unpack(saved.other));
    if (shared) {
      note = addShared(shared, Boolean(saved));
      if (next.pair && saved) note += ' The timing and match of the two songs are now those of the link.';
    }
    showMix();
    if (next.pair) {
      if (!tentative) { // the stored times and the stored layout change together
        pairPanel.keep();
        save();
        saveNamed();
      }
      showGrid();
      await setTempo(1, 0); // loads what the match needs
    } else match.open(next, engine.duration, library);
    say(note);
  } catch (error) {
    console.error(error);
    if (id === loadId) {
      loadId++; // cancel the remaining tracks, whose progress would hide this message
      say(`Could not load "${next.title}": ${error.message}`);
    }
  }
  if (id === loadId) updateControls();
  renderSongs();
}

/** The tracks as AudioBuffers, or as tracks in storage. */
async function loadTracks(next, stored, id) {
  const buffers = [];
  let started = 0;
  let done = 0;
  const loading = () => say(`${stored ? 'Preparing' : 'Loading'} ${done} of ${next.tracks.length}…`);
  const load = async track => engine.decode(await trackData(track), lite);
  const loadNext = async () => {
    while (started < next.tracks.length && id === loadId) {
      const i = started++;
      const track = next.tracks[i];
      // The same file at another quality is stored apart. A song of this device goes by its id.
      const key = track.url ?? `local:${next.parts?.[track.deck].id ?? next.id}/${next.parts ? track.name.slice(4) : track.name}`;
      buffers[i] = stored
        ? await openStem(`${key}|${lite ? 'lite' : engine.ctx.sampleRate}`, () => load(track))
        : await load(track);
      done++;
      if (id === loadId) loading();
    }
  };
  loading();
  // Decoding needs large temporary buffers: two at a time at most, and one when saving memory.
  await Promise.all(stored ? [loadNext()] : [loadNext(), loadNext()]);
  return buffers;
}

const PHONE_BUDGET = 200e6; // bytes of decoded audio that a phone or tablet is trusted with

/** Whether the song or pair is too much to hold in the memory of a phone. Judged by the length of its first tracks. */
async function isLarge(next) {
  if (!matchMedia('(pointer: coarse)').matches) return false;
  let bytes = 0;
  for (const [deck, part] of (next.parts ?? [next]).entries()) {
    const track = next.tracks.find(t => (t.deck ?? 0) === deck);
    const { duration } = await engine.decode(await trackData(track), true);
    bytes += part.tracks.length * duration * engine.ctx.sampleRate * 2 * Float32Array.BYTES_PER_ELEMENT;
  }
  return bytes > PHONE_BUDGET;
}

/** Puts the tracks in the engine and on screen, each song at its place on the timeline. */
function place(loaded = engine.channels.map(c => c.buffer)) {
  const decks = song.pair ? pairPanel.decks : undefined;
  const deckOf = song.tracks.map(t => t.deck ?? 0);
  // Each buffer replaces the one before it, so that a moved song is not held twice.
  const buffers = decks ? loaded.map((buffer, i) => {
    if (buffer.piece) return buffer; // in storage: the engine starts it later
    const placed = delayed(buffer, decks[deckOf[i]], spans[i]);
    spans[i].silence = Math.round(decks[deckOf[i]].start * decks[deckOf[i]].rate * buffer.sampleRate);
    return placed;
  }) : loaded;
  if (decks) song.sections = partSections(song, decks);
  engine.load(buffers, deckOf, decks);
  lanes.load(buffers, engine.duration, deckOf.map(d => decks?.[d].rate), deckOf.map(d => decks?.[d].start));
}

/** Follows a change of the start or the match of a song. What was changed on a track moves along with its song. */
async function arrange() {
  if (!mix) return;
  const from = pairPanel.savedDecks;
  const move = list => moveSections(list, song.tracks, from, pairPanel.decks);
  place();
  // The undo steps have the old times, so they start again.
  for (const key of Object.keys(versions)) {
    versions[key] = new MixHistory({ ...versions[key].mix, sections: move(versions[key].mix.sections) });
  }
  named = move(named);
  pairPanel.keep();
  setLoop(null, false);
  showMix();
  showGrid();
  keep();
  saveNamed();
  await setTempo(engine.tempo.speed, engine.tempo.pitch);
}

function showGrid() {
  bars = pairPanel.grid(engine.duration);
  lanes.setMix(score, named, bars);
}

/** A pair starts with the controls that each song was left with. */
async function startingMix({ parts }) {
  const own = await Promise.all(parts.map(p => mixes.get(p.id)));
  return {
    strips: Object.fromEntries(own.flatMap((saved, deck) =>
      Object.entries(saved?.strips ?? {}).map(([name, strip]) => [trackName(deck, name), strip]))),
  };
}

// Stored and shared mixes name their tracks, so they survive changes to the track order.
const trackNames = () => song.tracks.map(t => t.name);
const pack = ({ strips, ...rest }) =>
  ({ ...rest, strips: Object.fromEntries(song.tracks.map((t, i) => [t.name, { ...strips[i] }])) });
function unpack(saved) {
  const sections = cleanSections(saved?.sections, trackNames(), engine.duration);
  return {
    master: saved?.master ?? 0,
    strips: song.tracks.map(t => cleanStrip(saved?.strips?.[t.name])),
    sections,
    count: Math.round(clean(saved?.count, sections.length, [0, 1e6])),
  };
}

/** Adds what is in a link to the song that is open. Returns what to tell the visitor. */
function addShared(shared, hasOwn) {
  const opened = unpack(shared);
  const added = cleanNamed(shared.named, trackNames(), engine.duration)
    .filter(section => !named.some(own => isSameSection(own, section)));
  named = [...named, ...added];

  let note = 'You opened a shared mix.';
  const known = Object.keys(versions).find(v => isSameMix(versions[v].mix, opened)); // for example after a reload
  if (known) {
    version = known;
  } else {
    if (hasOwn) { // show it next to the visitor's own mix, to compare
      note = `You opened a shared mix as version ${otherThan(version)}. Your own mix is version ${version}.`;
      version = otherThan(version);
      tentative = Boolean(versions[version]);
      if (tentative) note += ` Your own version ${version} is kept until you change something.`;
    }
    versions[version] = new MixHistory(opened);
  }
  if (!tentative) {
    save();
    if (added.length) saveNamed();
  }
  return note;
}

/** Whether two mixes are the same. Numbers in links are rounded. */
function isSameMix(a, b) {
  const [first, second] = [a, b].map(m => JSON.stringify(m, (key, v) => (typeof v === 'number' ? Math.round(v * 1000) : v)));
  return first === second;
}

/** Puts the current version on screen and in the engine. */
function showMix() {
  mix = current().mix;
  applyMix();
  updateVersions();
}

function setVersion(next) {
  versions[next] ??= new MixHistory(structuredClone(mix));
  version = next;
  showMix();
  if (!tentative) save();
}

function undoOrRedo(action) {
  if (!current()?.[action]()) return;
  showMix();
  keep();
}

function updateVersions() {
  ui.undo.disabled = !current()?.canUndo;
  ui.redo.disabled = !current()?.canRedo;
  for (const button of ui.versions) {
    button.disabled = !mix;
    button.setAttribute('aria-pressed', String(Boolean(mix) && button.dataset.version === version));
  }
}

function applyMix() {
  score = new Score(mix, trackNames(), engine.duration);
  engine.setMix(score);
  lanes.setMix(score, named, bars);
  showControls();
}

/** Puts the controls as they are at this moment of the song. */
function showControls() {
  const state = score?.at(engine.position);
  if (!state || state === shown) return;
  shown = state;
  lanes.showControls(state);
}

/** Without a chosen section, the loop is the whole song. */
function setLoop(nextSection, on) {
  section = nextSection;
  looping = on;
  engine.setLoop(on ? section ?? { start: 0, end: engine.duration } : null);
  lanes.setSelected(section, looping);
  ui.loop.setAttribute('aria-pressed', String(looping));
  ui.loop.title = section ? `Repeat ${clock(section.start)} to ${clock(section.end)}, on or off (L)`
    : 'Repeat the whole song, on or off (L). To repeat a part, drag across a waveform';
}

const speedText = () => `${ui.speed.value}%`;
const pitchText = () => `${ui.pitch.value > 0 ? '+' : ''}${ui.pitch.value} semitones`;

function showTempo() {
  $('#speed-value').textContent = ui.speed.ariaValueText = speedText();
  $('#pitch-value').textContent = ui.pitch.ariaValueText = pitchText();
}

const LONG_LINK = 4000; // characters

const TEMPO_ERROR = 'Could not load the speed and pitch effect. Check the connection and try again.';

async function setTempo(speed, pitch) {
  ui.speed.value = Math.round(speed * 100);
  ui.pitch.value = pitch;
  showTempo();
  try {
    await engine.setTempo(speed, pitch);
    if (ui.status.textContent === TEMPO_ERROR) say(); // another try worked
  } catch (error) {
    console.error(error);
    engine.decks = engine.decks.map(() => ({ rate: 1, pitch: 0 })); // a match needs the effect too
    await setTempo(1, 0);
    say(TEMPO_ERROR);
  }
}

/** Moves one end of the section to the playhead. The other end stays if it can, or is an end of the song. */
function setLoopPoint(edge) {
  const whole = { start: 0, end: engine.duration };
  const point = { [edge]: engine.position };
  const next = [{ ...whole, ...section, ...point }, { ...whole, ...point }].find(s => s.end - s.start >= 0.1);
  if (next) setLoop(next, true);
}

function changed(control) {
  current().record(control);
  applyMix();
  updateVersions();
  keep();
}

/** Saves a change. The page then no longer shows what is in the link. */
function keep() {
  if (tentative) saveNamed(); // those from the link
  if (song.pair) pairPanel.commit();
  tentative = false;
  clearLink();
  save();
}

function setNamed(sections) {
  named = sections;
  lanes.setMix(score, named, bars);
  if (!tentative) clearLink();
  saveNamed();
}

function saveNamed() {
  ownSections.put(song.id, named)
    .catch(error => say(`Could not save the sections: ${error?.message ?? 'storage is full'}`));
}

function save() {
  unsaved = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 300);
}

function flushSave() {
  clearTimeout(saveTimer);
  if (!song || !mix || !unsaved) return;
  unsaved = false;
  const other = versions[otherThan(version)];
  mixes.put(song.id, { ...pack(mix), version, other: other && pack(other.mix) }).catch(console.warn);
}

async function importSong(files, suggestion = 'My song') {
  if (!files.length) return;
  const count = files.length === 1 ? '1 track' : `${files.length} tracks`;
  const title = prompt(`Title of the song with ${files.length === 1 ? 'this' : 'these'} ${count}`, suggestion)?.trim();
  if (!title) return;
  const names = new Map();
  const tracks = [...files].map(file => {
    let name = file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
    const n = (names.get(name) ?? 0) + 1;
    names.set(name, n);
    if (n > 1) name += ` (${n})`; // names key the saved mix, so keep them unique
    return { name, blob: file };
  });
  const added = { id: crypto.randomUUID(), title, tracks, local: true };
  try {
    await localSongs.put(added);
  } catch (error) {
    say(`Could not store the song: ${error?.message ?? 'storage is full'}`);
    return;
  }
  navigator.storage?.persist?.(); // ask the browser not to evict imports
  await refreshLibrary();
  await selectSong(library.find(s => s.id === added.id));
}

/** Saves what you hear, including mutes and solos, as a WAV file. */
async function exportMix() {
  const id = loadId;
  const { speed, pitch } = engine.tempo;
  const tempo = [speed !== 1 && speedText(), pitch !== 0 && pitchText()].filter(Boolean).join(', ');
  const title = tempo ? `${song.title} (${tempo})` : song.title;
  exporting = true;
  updateControls();
  say('Exporting…');
  let message = '';
  try {
    const from = match.exportFrom / speed; // read now, because the song can change during the export
    const blob = encodeWav(await engine.render(score, from));
    const href = URL.createObjectURL(blob);
    const download = `${title.replace(/[\\/:*?"<>|]/g, '_')}.wav`;
    Object.assign(document.createElement('a'), { href, download }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60_000); // give the download time to start
    message = `Exported ${download}`;
  } catch (error) {
    console.error(error);
    message = `Could not export "${title}": ${error.message}`;
  }
  exporting = false;
  if (id === loadId) say(message); // otherwise another song is reporting its progress
  updateControls();
}

async function importDrop(drop) {
  try {
    const { files, folder } = await drop;
    if (files.length) await importSong(files, folder || undefined);
    else say('There are no audio files in what you dropped.');
  } catch (error) {
    console.error(error);
    say(`Could not read what you dropped: ${error.message}`);
  }
}

async function shareMix() {
  const url = new URL(location.href);
  const two = song.pair ? pairPanel.shared : undefined;
  const link = toHash(song, { ...mix, sections: [...score.sections, ...named], two }).then(hash => {
    url.hash = hash;
    return url.href;
  });
  try {
    // Safari only allows copying right after the click, so it gets a promise of the text.
    const text = link.then(href => new Blob([href], { type: 'text/plain' }));
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]);
    const { length } = await link;
    say(length > LONG_LINK
      ? `Link copied. It is ${length} characters long, because of the changes in the mix. Some apps cut off long links.`
      : `Link copied. It opens ${song.pair ? 'both songs, with their timing and match,' : 'this song with'} your current mix and all sections.`);
  } catch {
    prompt('Copy this link to share your mix:', await link);
  }
}

/** Opens the mix in the page address. Returns a message if it could not. */
async function openLink() {
  const { hash } = location;
  if (!hasMix(hash)) return '';
  const { title, mix: shared } = await fromHash(hash);
  if (location.hash !== hash) return ''; // the visitor went on
  const songs = library.filter(s => !s.local);
  const target = songs.find(s => s.id === shared?.id) ?? findPair(songs, 'id', shared?.id)
    ?? songs.find(s => s.title === title) ?? findPair(songs, 'title', title);
  if (!target) return 'Could not open the shared mix: the link is damaged, or its song is no longer here.';
  await selectSong(target, shared ? { shared }
    : { note: 'Could not open the shared mix: the link is damaged or cut off. Its song opened without it.' });
  return '';
}

/** Call when the page no longer shows the mix in the link. */
function clearLink() {
  if (!hasMix(location.hash)) return;
  history.replaceState(null, '', location.pathname + location.search);
  say();
}

function updateControls() {
  const ready = Boolean(mix);
  ui.export.disabled = !ready || exporting;
  const onDevice = Boolean(song?.local || song?.parts?.some(s => s.local));
  ui.share.disabled = !ready || onDevice;
  ui.share.title = onDevice
    ? 'Songs added on this device cannot be shared by link' : 'Copy a link to this song or pair with your mix and all sections';
  for (const el of [ui.play, ui.stop, ui.loop, ui.speed, ui.pitch, ui.reset]) el.disabled = !ready;
  ui.remove.hidden = !song?.local;
  updateVersions();
  renderCredit(song);
}

/** Creative Commons licenses require visible credit, so show it with the song. */
function renderCredit(song) {
  const credited = (song?.parts ?? [song]).filter(s => s?.credit);
  ui.credit.hidden = !credited.length;
  const link = (textContent, href, title) =>
    Object.assign(document.createElement('a'), { textContent, href, title, target: '_blank', rel: 'noopener' });
  ui.credit.replaceChildren(...credited.flatMap(({ title, credit }, i) => [
    ...i ? ['. '] : [],
    link(`“${title}”`, credit.url, 'Open the web page of this song'), ` by ${credit.artist}, licensed under `,
    link(credit.license, credit.licenseUrl, 'Read what the license of this song allows'),
  ]));
}

const meterLevel = peak => Math.max(FLOOR_DB, 20 * Math.log10(peak || 1e-6));

function frame() {
  if (engine.playing && engine.position >= engine.duration) engine.stop();
  const position = engine.position;
  const time = `${clock(position)} / ${clock(engine.duration)}`;
  lanes.setPosition(position, engine.duration, time, engine.playing);
  showControls();
  ui.time.textContent = time;
  ui.play.textContent = engine.playing ? 'Pause' : 'Play';
  lanes.setLevels(meterLevel(engine.masterPeak), engine.channels.map(c => meterLevel(c.peak)));
  requestAnimationFrame(frame);
}

const togglePlay = () => (engine.playing ? engine.pause() : engine.play());

async function main() {
  engine = await Engine.create();

  match = new MatchPanel({
    tempo: setTempo,
    phrases(sections) {
      bars = sections;
      if (score) lanes.setMix(score, named, bars);
    },
    buffers: () => Promise.all(engine.channels.map(({ buffer }) => (buffer.piece ? buffer.head(120) : buffer))),
    playhead: () => engine.position,
  });
  pairPanel = new PairPanel({
    second(id) {
      const first = song.parts?.[0] ?? song;
      const other = library.find(s => s.id === id);
      selectSong(other ? makePair(first, other) : first);
    },
    arrange,
    grid: showGrid,
    buffers: deck => Promise.all(engine.channels.flatMap(({ buffer }, i) => { // without the silence before them
      if ((song.tracks[i].deck ?? 0) !== deck) return [];
      return [buffer.piece ? buffer.head(120) : delayed(buffer, { start: 0, rate: 1 }, spans[i])];
    })),
  });
  ui.play.addEventListener('click', togglePlay);
  ui.stop.addEventListener('click', () => engine.stop());
  ui.loop.addEventListener('click', () => setLoop(section, !looping));
  for (const slider of [ui.speed, ui.pitch]) {
    const apply = () => {
      match.release();
      // A matched speed has more decimals than the slider shows. Keep it when only the pitch changes.
      const { speed } = engine.tempo;
      const shown = ui.speed.valueAsNumber;
      setTempo(Math.round(speed * 100) === shown ? speed : shown / 100, ui.pitch.valueAsNumber);
    };
    slider.addEventListener('input', showTempo);
    slider.addEventListener('change', apply); // on release, because a change restarts the stems
    slider.addEventListener('dblclick', () => { slider.value = slider.defaultValue; apply(); });
  }
  $('#lite').addEventListener('change', e => {
    liteAudio.put(e.target.checked);
    selectSong(song); // to decode it again
  });
  $('#stored').addEventListener('change', e => {
    fromStorage.put(e.target.checked);
    if (song) selectSong(song);
  });
  ui.files.addEventListener('change', async () => {
    await importSong(ui.files.files);
    ui.files.value = '';
  });
  ui.export.addEventListener('click', exportMix);
  ui.share.addEventListener('click', shareMix);
  onDrop(importDrop);
  ui.reset.addEventListener('click', () => {
    if (!confirm(`Reset mix ${version} of "${song.title}"? All its controls go back to their defaults, `
      + 'and its numbered sections are removed. You can undo this.')) return;
    current().replace({ master: 0, strips: song.tracks.map(defaultStrip), sections: [], count: 0 });
    showMix();
    keep();
  });
  ui.undo.addEventListener('click', () => undoOrRedo('undo'));
  ui.redo.addEventListener('click', () => undoOrRedo('redo'));
  for (const button of ui.versions) button.addEventListener('click', () => setVersion(button.dataset.version));
  ui.remove.addEventListener('click', async () => {
    if (!confirm(`Remove "${song.title}" from this device? Its tracks, mixes and sections are deleted. `
      + 'This cannot be undone.')) return;
    const { id } = song;
    clearTimeout(saveTimer);
    loadId++;
    engine.unload();
    song = mix = score = null;
    versions = {};
    named = [];
    lanes.open(null);
    setLoop(null, false);
    setTempo(1, 0);
    match.open(null);
    bars = [];
    matches.remove(id);
    pairPanel.list(library, null);
    closedLanes.remove(id);
    await Promise.all([localSongs.remove(id), mixes.remove(id), ownSections.remove(id), removePieces(`local:${id}/`)]);
    updateControls();
    await refreshLibrary();
  });
  ui.clear.addEventListener('click', async () => {
    await Promise.all([clearTrackCache(), clearPieces()]);
    // The song that is open may have been playing from there.
    if (song && $('#stored').checked) await selectSong(song);
    await renderSongs();
  });
  addEventListener('keydown', e => {
    if (!mix || e.altKey) return;
    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      const action = key === 'y' || (key === 'z' && e.shiftKey) ? 'redo' : key === 'z' && 'undo';
      if (!action) return;
      e.preventDefault();
      undoOrRedo(action);
      return;
    }
    if (e.code === 'Space') {
      if (e.target.closest('button, input, select, summary, label, .dial')) return;
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'l' && !e.repeat) setLoop(section, !looping);
    else if (e.key === '[') setLoopPoint('start');
    else if (e.key === ']') setLoopPoint('end');
  });
  addEventListener('pagehide', flushSave);
  addEventListener('hashchange', async () => { // a link pasted into the open page
    const problem = await openLink();
    if (problem) say(problem);
  });

  updateControls();
  requestAnimationFrame(frame);
  await refreshLibrary();
  const problem = await openLink();
  if (song) return;
  if (library[0]) await selectSong(library[0], { note: problem });
  else say('No songs yet. Use "Add song" to import audio files.');
}

navigator.serviceWorker?.register('sw.js').catch(console.warn);
main().catch(error => {
  console.error(error);
  say(`This browser could not start the mixer: ${error.message}`);
});
