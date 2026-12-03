// Offline support. Bump CACHE_VERSION on every release so phones pick up new files.
const CACHE_VERSION = 'v28';
const CACHE = `ammo-cost-log-${CACHE_VERSION}`;
const SHELL = [
  './', 'index.html', 'styles.css', 'app.js', 'lib.js', 'db.js', 'compare.js', 'settings.js', 'catalog.js', 'config.js', 'feedback-spec.js', 'help.js', 'profile.js', 'links.js', 'snapshot.js', 'badges.js', 'install.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
  'themes/topo.webp', 'themes/night.webp', 'themes/woodland.webp', 'themes/transitional.webp', 'themes/arid.webp', 'themes/digital.webp', 'themes/tiger.webp', 'themes/fleck.webp', 'themes/alpine.webp',
];
// Only these files are ever cached — nothing else (scraped data, other URLs) can pile up in the cache.
const SHELL_URLS = new Set(SHELL.map((p) => new URL(p, self.registration.scope).href));

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ammo-cost-log-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Cache-first (instant + offline) for the app's own files only, refreshed in the background when online.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const key = url.origin + url.pathname;
  if (req.mode !== 'navigate' && !SHELL_URLS.has(key)) return; // not an app file: don't touch or store it
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    const refresh = fetch(req).then((res) => { if (res && res.ok && SHELL_URLS.has(key)) cache.put(key, res.clone()); return res; }).catch(() => null);
    if (hit) { event.waitUntil(refresh); return hit; }
    const res = await refresh;
    if (res) return res;
    if (req.mode === 'navigate') return (await cache.match('index.html')) || (await cache.match('./'));
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  })());
});
