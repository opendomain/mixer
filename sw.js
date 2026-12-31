// Makes the app itself work offline. Tracks are cached separately by js/store.js.
const SHELL = 'mixer-shell-v1';
const FILES = [
  './', 'index.html', 'styles.css', 'songs.json',
  'js/app.js', 'js/engine.js', 'js/knob.js', 'js/store.js', 'js/meter-worklet.js',
  'js/wav.js', 'js/waveform.js', 'js/lanes.js', 'js/strip.js', 'js/automation.js', 'js/share.js', 'js/history.js', 'js/drop.js',
  'js/stream.js', 'js/match.js', 'js/match-panel.js', 'js/pair.js', 'js/pair-panel.js',
  'js/vendor/signalsmith-stretch.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

// Network first, so a redeploy is picked up; cache only when offline.
self.addEventListener('fetch', e => {
  const path = new URL(e.request.url).pathname;
  const scope = new URL(self.registration.scope).pathname;
  const file = path.slice(scope.length) || './';
  if (e.request.method !== 'GET' || !FILES.includes(file)) return;
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    try {
      const response = await fetch(e.request);
      if (response.ok) await cache.put(e.request, response.clone());
      return response;
    } catch (error) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw error;
    }
  })());
});
