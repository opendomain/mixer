// Client-side storage.
//  - Cache Storage: track files downloaded from the server (keyed by URL)
//  - IndexedDB: songs imported from this computer, and saved mix settings

const TRACK_CACHE = 'mixer-tracks-v1';
const hasCache = 'caches' in globalThis; // needs https or localhost

let dbPromise;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('mixer', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('songs', { keyPath: 'id' });
      req.result.createObjectStore('mixes');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(store, mode, operation) {
  const transaction = (await db()).transaction(store, mode);
  const request = operation(transaction.objectStore(store));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

export const localSongs = {
  all: () => tx('songs', 'readonly', s => s.getAll()),
  put: song => tx('songs', 'readwrite', s => s.put(song)),
  remove: id => tx('songs', 'readwrite', s => s.delete(id)),
};

export const mixes = {
  get: id => tx('mixes', 'readonly', s => s.get(id)),
  put: (id, mix) => tx('mixes', 'readwrite', s => s.put(mix, id)),
  remove: id => tx('mixes', 'readwrite', s => s.delete(id)),
};

// Sections that people name are kept among the mixes: a store of their own would need a database
// upgrade, which has to wait until every open tab with an older version of the page is closed.
const sectionsKey = id => `sections:${id}`;
export const ownSections = {
  get: async id => await mixes.get(sectionsKey(id)) ?? [],
  put: (id, sections) => mixes.put(sectionsKey(id), sections),
  remove: id => mixes.remove(sectionsKey(id)),
};

// Preferences are in localStorage, to have them before the song is drawn. Without it, they are just not remembered.
const readPreference = key => {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
};
const writePreference = (key, value) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn(error);
  }
};

/** Names of the waveforms that are folded, per song. */
const closedKey = id => `mixer-closed:${id}`;
export const closedLanes = {
  get: id => new Set(readPreference(closedKey(id))),
  put: (id, names) => writePreference(closedKey(id), [...names]),
  remove: id => writePreference(closedKey(id), null),
};

/** What a song is, and what it is matched to, per song. */
const matchKey = id => `mixer-match:${id}`;
export const matches = {
  get: id => readPreference(matchKey(id)),
  put: (id, match) => writePreference(matchKey(id), match),
  remove: id => writePreference(matchKey(id), null),
};

/** Whether two songs are loaded in less memory: true, false, or null to let the app choose. */
export const liteAudio = {
  get: () => readPreference('mixer-lite'),
  put: value => writePreference('mixer-lite', value),
};

/** Whether tracks are played from storage to save memory: true, false, or null to let the app choose. */
export const fromStorage = {
  get: () => readPreference('mixer-stored'),
  put: value => writePreference('mixer-stored', value),
};

/** How much of the tracks to show, as chosen in the page. */
export const zoomLevel = {
  get: () => readPreference('mixer-zoom'),
  put: value => writePreference('mixer-zoom', value),
};

/** Returns the encoded bytes of a track, from the cache when possible. */
export async function trackData(track) {
  if (track.blob) return track.blob.arrayBuffer();

  const cache = hasCache ? await caches.open(TRACK_CACHE) : null;
  const hit = await cache?.match(track.url);
  if (hit) return hit.arrayBuffer();

  const response = await fetch(track.url);
  if (!response.ok) throw new Error(`${track.name}: HTTP ${response.status}`);
  // A full disk or quota must not stop playback.
  await cache?.put(track.url, response.clone()).catch(console.warn);
  return response.arrayBuffer();
}

export async function cachedCount(song) {
  if (song.local) return song.tracks.length;
  if (!hasCache) return 0;
  const cache = await caches.open(TRACK_CACHE);
  const hits = await Promise.all(song.tracks.map(t => cache.match(t.url)));
  return hits.filter(Boolean).length;
}

export const clearTrackCache = async () => hasCache && caches.delete(TRACK_CACHE);
