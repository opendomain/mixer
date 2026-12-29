import './knob.js';
import { powerOf } from './waveform.js';
import { onDrop } from './drop.js';
import { MixHistory } from './history.js';
import { fromHash, hasMix, toHash } from './share.js';
import { Engine, FLOOR_DB, cleanStrip, defaultStrip, stripGain } from './engine.js';
import { encodeWav } from './wav.js';
import { localSongs, mixes, ownSections, trackData, cachedCount, clearTrackCache } from './store.js';

const $ = selector => document.querySelector(selector);
const ui = {
  songs: $('#songs'), channels: $('#channels'), status: $('#status'), credit: $('#credit'), cacheInfo: $('#cache-info'),
  play: $('#play'), stop: $('#stop'), loop: $('#loop'), wave: $('wave-form'), time: $('#time'),
  master: $('#master-fader'), masterMeter: $('#master-meter'),
  speed: $('#speed'), pitch: $('#pitch'), sections: $('#section-list'), nameSection: $('#name-section'),
  undo: $('#undo'), redo: $('#redo'), versions: document.querySelectorAll('[data-version]'),
  files: $('#files'), remove: $('#remove'), reset: $('#reset'), export: $('#export'), share: $('#share'), clear: $('#clear-cache'),
};

let engine;
let library = [];
let song = null;
let mix = null;   // { master, strips[] } of the version on screen
let versions = {}; // MixHistory of A and, once used, B
let version = 'A';
let meters = [];
let loadId = 0;   // lets a newer song selection cancel an older one
let saveTimer;
let unsaved = false;
let powers = [];     // per stem, for the waveform
let section = null;  // chosen part of the song, { start, end } in seconds
let looping = false;
let own = [];            // sections named on this device, { name, start, end }
let sectionButtons = []; // { section, button }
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
    button.setAttribute('aria-current', String(s.id === song?.id));
    button.addEventListener('click', () => selectSong(s));
    const li = document.createElement('li');
    li.append(button);
    return li;
  }));
  ui.songs.replaceChildren(...items);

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
  mix = null;
  versions = {};
  own = [];
  meters = [];
  ui.channels.replaceChildren();
  setLoop(null, false);
  setTempo(1, 0);
  updateControls();
  renderSongs();

  try {
    say(`Loading 0 of ${next.tracks.length}…`);
    // Download everything in parallel but decode two at a time: decoding needs large
    // temporary buffers, and doing every track at once can exhaust memory.
    const downloads = next.tracks.map(trackData);
    downloads.forEach(d => d.catch(() => {})); // failures are reported by the await below
    const buffers = [];
    let started = 0;
    let done = 0;
    const decodeNext = async () => {
      while (started < downloads.length && id === loadId) {
        const i = started++;
        buffers[i] = await engine.decode(await downloads[i]);
        if (id === loadId) say(`Loading ${++done} of ${downloads.length}…`);
      }
    };
    await Promise.all([decodeNext(), decodeNext()]);
    const [saved, named] = await Promise.all([mixes.get(next.id), ownSections.get(next.id)]);
    if (id !== loadId) return;
    own = named;

    version = saved?.version === 'B' ? 'B' : 'A';
    versions = { [version]: new MixHistory(unpack(saved)) };
    if (saved?.other) versions[otherThan(version)] = new MixHistory(unpack(saved.other));
    if (shared) {
      note = 'You opened a shared mix.';
      if (saved) { // show it next to the visitor's own mix, to compare
        note = `You opened a shared mix as version ${otherThan(version)}. Your own mix is version ${version}.`;
        version = otherThan(version);
        if (saved.other) note += ` Your own version ${version} is kept until you change something.`;
      }
      versions[version] = new MixHistory(unpack(shared));
    }
    engine.load(buffers);
    powers = buffers.map(b => powerOf(b, engine.duration));
    showMix();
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

// Stored and shared mixes name their tracks, so they survive changes to the track order.
const pack = ({ master, strips }) =>
  ({ master, strips: Object.fromEntries(song.tracks.map((t, i) => [t.name, { ...strips[i] }])) });
const unpack = saved =>
  ({ master: saved?.master ?? 0, strips: song.tracks.map(t => cleanStrip(saved?.strips?.[t.name])) });

/** Puts the current version on screen and in the engine. */
function showMix() {
  const controls = () => [...ui.channels.querySelectorAll('button, input, .dial')];
  const focused = controls().indexOf(document.activeElement);
  mix = current().mix;
  renderMixer();
  applyMix();
  updateVersions();
  controls()[focused]?.focus({ preventScroll: true });
}

function setVersion(next) {
  versions[next] ??= new MixHistory(structuredClone(mix));
  version = next;
  showMix();
  if (!hasMix(location.hash)) save(); // looking at a shared mix must not store it
}

function undoOrRedo(action) {
  if (!current()?.[action]()) return;
  showMix();
  save();
}

function updateVersions() {
  ui.undo.disabled = !current()?.canUndo;
  ui.redo.disabled = !current()?.canRedo;
  for (const button of ui.versions) {
    button.disabled = !mix;
    button.setAttribute('aria-pressed', String(Boolean(mix) && button.dataset.version === version));
  }
}

function renderMixer() {
  const template = $('#channel-template');
  meters = [];
  ui.channels.replaceChildren(...song.tracks.map((track, i) => {
    const strip = mix.strips[i];
    const el = template.content.firstElementChild.cloneNode(true);
    el.querySelector('h3').textContent = track.name;
    el.querySelector('h3').title = track.name;

    for (const knob of el.querySelectorAll('rotary-knob')) {
      const key = knob.dataset.key;
      knob.setAttribute('value', strip[key]);
      knob.setAttribute('aria', `${track.name} ${key}`);
      knob.addEventListener('input', () => { strip[key] = knob.value; changed(`${i} ${key}`); });
    }
    for (const button of el.querySelectorAll('button[data-key]')) {
      const key = button.dataset.key;
      button.setAttribute('aria-pressed', String(strip[key]));
      button.addEventListener('click', () => {
        strip[key] = !strip[key];
        button.setAttribute('aria-pressed', String(strip[key]));
        changed();
      });
    }
    const fader = el.querySelector('input[type=range]');
    fader.setAttribute('aria-label', `${track.name} level`);
    bindFader(fader, el.querySelector('output'), strip.fader, v => { strip.fader = v; changed(`${i} fader`); });
    meters.push(el.querySelector('meter'));
    return el;
  }));
  bindFader(ui.master, $('#master-db'), mix.master, v => { mix.master = v; changed('master'); });
}

function bindFader(input, output, value, onChange) {
  const show = v => { output.textContent = v <= FLOOR_DB ? '-∞ dB' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`; };
  input.value = value;
  show(value);
  input.oninput = () => { show(input.valueAsNumber); onChange(input.valueAsNumber); };
  input.ondblclick = () => { input.value = 0; input.oninput(); };
}

function applyMix() {
  engine.setMix(mix.strips, mix.master);
  const anySolo = mix.strips.some(s => s.solo);
  ui.wave.setStems(powers, mix.strips.map(s => stripGain(s, anySolo)));
}

/** Without a chosen section, the loop is the whole song. */
function setLoop(nextSection, on) {
  section = nextSection;
  looping = on;
  engine.setLoop(on ? section ?? { start: 0, end: engine.duration } : null);
  ui.wave.setSection(section, looping);
  ui.loop.setAttribute('aria-pressed', String(looping));
  ui.loop.title = section ? `Repeat ${clock(section.start)} to ${clock(section.end)}` : 'Repeat the whole song';
  updateSections();
}

/** The sections of the song in songs.json and those named on this device, in the order of the song. */
function renderSections() {
  const all = mix ? [...song.sections ?? [], ...own].sort((a, b) => a.start - b.start || a.end - b.end) : [];
  const button = (textContent, title, onClick) => {
    const el = Object.assign(document.createElement('button'), { textContent, title });
    el.addEventListener('click', onClick);
    return el;
  };
  sectionButtons = all.map(s => ({
    section: s,
    button: button(s.name, `Loop ${clock(s.start)} to ${clock(s.end)}`, () => {
      setLoop({ start: s.start, end: s.end }, true);
      engine.seek(s.start);
    }),
  }));
  ui.sections.replaceChildren(...sectionButtons.map(({ section: s, button: open }) => {
    const item = document.createElement('li');
    item.append(open);
    if (own.includes(s)) {
      const remove = button('×', 'Remove this section', () => saveSections(own.filter(o => o !== s)));
      remove.setAttribute('aria-label', `Remove section ${s.name}`);
      item.append(remove);
    }
    return item;
  }));
  updateSections();
}

function updateSections() {
  const chosen = s => section !== null && s.start === section.start && s.end === section.end;
  for (const { section: s, button } of sectionButtons) button.setAttribute('aria-pressed', String(chosen(s)));
  ui.nameSection.disabled = !mix || !section || sectionButtons.some(b => chosen(b.section));
}

function saveSections(next) {
  own = next;
  renderSections();
  ownSections.put(song.id, own).catch(error => say(`Could not save the section: ${error?.message ?? 'storage is full'}`));
}

function nameSection() {
  const name = prompt('Name this part of the song, for example "Chorus"')?.trim();
  if (name) saveSections([...own, { name, ...section }]);
}

const speedText = () => `${ui.speed.value}%`;
const pitchText = () => `${ui.pitch.value > 0 ? '+' : ''}${ui.pitch.value} semitones`;

function showTempo() {
  $('#speed-value').textContent = ui.speed.ariaValueText = speedText();
  $('#pitch-value').textContent = ui.pitch.ariaValueText = pitchText();
}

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
  clearLink();
  save();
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
    const blob = encodeWav(await engine.render(mix.strips, mix.master));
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
  url.hash = toHash(song, mix);
  try {
    await navigator.clipboard.writeText(url.href);
    say('Link copied. It opens this song with your current mix.');
  } catch {
    prompt('Copy this link to share your mix:', url.href);
  }
}

/** Opens the mix in the page address. Returns a message if it could not. */
async function openLink() {
  if (!hasMix(location.hash)) return '';
  const shared = fromHash(location.hash);
  const target = shared && library.find(s => s.id === shared.id && !s.local);
  if (!target) return 'Could not open the shared mix: the link is damaged, or its song is no longer here.';
  await selectSong(target, { shared });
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
  ui.share.disabled = !ready || Boolean(song.local);
  ui.share.title = song?.local
    ? 'Songs added on this device cannot be shared by link' : 'Copy a link to this song with your mix';
  for (const el of [ui.play, ui.stop, ui.loop, ui.speed, ui.pitch, ui.reset, ui.master]) el.disabled = !ready;
  ui.remove.hidden = !song?.local;
  renderSections();
  updateVersions();
  renderCredit(song?.credit);
}

/** Creative Commons licenses require visible credit, so show it with the song. */
function renderCredit(credit) {
  ui.credit.hidden = !credit;
  if (!credit) return;
  const link = (textContent, href) =>
    Object.assign(document.createElement('a'), { textContent, href, target: '_blank', rel: 'noopener' });
  ui.credit.replaceChildren(
    link(`“${song.title}”`, credit.url), ` by ${credit.artist}, licensed under `,
    link(credit.license, credit.licenseUrl),
  );
}

const clock = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const meterLevel = peak => Math.max(FLOOR_DB, 20 * Math.log10(peak || 1e-6));

function frame() {
  if (engine.playing && engine.position >= engine.duration) engine.stop();
  const position = engine.position;
  const time = `${clock(position)} / ${clock(engine.duration)}`;
  ui.wave.setPosition(position, engine.duration, time);
  ui.time.textContent = time;
  ui.play.textContent = engine.playing ? 'Pause' : 'Play';
  engine.channels.forEach((c, i) => { if (meters[i]) meters[i].value = meterLevel(c.peak); });
  ui.masterMeter.value = meterLevel(engine.masterPeak);
  requestAnimationFrame(frame);
}

const togglePlay = () => (engine.playing ? engine.pause() : engine.play());

async function main() {
  engine = await Engine.create();

  ui.play.addEventListener('click', togglePlay);
  ui.stop.addEventListener('click', () => engine.stop());
  ui.loop.addEventListener('click', () => setLoop(section, !looping));
  for (const slider of [ui.speed, ui.pitch]) {
    const apply = () => setTempo(ui.speed.valueAsNumber / 100, ui.pitch.valueAsNumber);
    slider.addEventListener('input', showTempo);
    slider.addEventListener('change', apply); // on release, because a change restarts the stems
    slider.addEventListener('dblclick', () => { slider.value = slider.defaultValue; apply(); });
  }
  ui.nameSection.addEventListener('click', nameSection);
  ui.wave.addEventListener('seek', e => engine.seek(e.detail));
  ui.wave.addEventListener('section', e => setLoop(e.detail, Boolean(e.detail)));
  ui.files.addEventListener('change', async () => {
    await importSong(ui.files.files);
    ui.files.value = '';
  });
  ui.export.addEventListener('click', exportMix);
  ui.share.addEventListener('click', shareMix);
  onDrop(importDrop);
  ui.reset.addEventListener('click', () => {
    current().replace({ master: 0, strips: song.tracks.map(defaultStrip) });
    showMix();
    clearLink();
    save();
  });
  ui.undo.addEventListener('click', () => undoOrRedo('undo'));
  ui.redo.addEventListener('click', () => undoOrRedo('redo'));
  for (const button of ui.versions) button.addEventListener('click', () => setVersion(button.dataset.version));
  ui.remove.addEventListener('click', async () => {
    if (!confirm(`Remove "${song.title}" from this device?`)) return;
    const { id } = song;
    clearTimeout(saveTimer);
    loadId++;
    engine.unload();
    song = mix = null;
    versions = {};
    ui.channels.replaceChildren();
    setLoop(null, false);
    setTempo(1, 0);
    await Promise.all([localSongs.remove(id), mixes.remove(id), ownSections.remove(id)]);
    updateControls();
    await refreshLibrary();
  });
  ui.clear.addEventListener('click', async () => {
    await clearTrackCache();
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
      if (e.target.closest('button, input, label, .dial')) return;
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
