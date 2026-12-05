/* Service worker: aplikacja działa offline, a obejrzane kolorowanki są zapamiętywane. */
const VERSION = 'v4';
const SHELL = `shell-${VERSION}`;
const IMAGES = 'images-v1';
const MAX_IMAGES = 300;

const SHELL_FILES = [
  './', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'catalog.json',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/baloo-2-latin-wght-normal.woff2', 'fonts/baloo-2-latin-ext-wght-normal.woff2',
  'fonts/nunito-latin-wght-normal.woff2', 'fonts/nunito-latin-ext-wght-normal.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== SHELL && k !== IMAGES) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function trimImages() {
  const c = await caches.open(IMAGES);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_IMAGES; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Katalog: najpierw sieć (nowe kolorowanki), offline – kopia.
  if (url.origin === location.origin && url.pathname.endsWith('/catalog.json')) {
    e.respondWith(fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(SHELL).then((c) => c.put('catalog.json', copy));
      return res;
    }).catch(() => caches.match('catalog.json')));
    return;
  }

  // Obrazki (lokalne i z internetu): najpierw pamięć, potem sieć.
  if (req.destination === 'image' || /\.(png|jpe?g|svg|webp|gif)$/i.test(url.pathname)) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') {
        const c = await caches.open(IMAGES);
        c.put(req, res.clone()).then(trimImages);
      }
      return res;
    })());
    return;
  }

  // Reszta aplikacji: pamięć, a jeśli brak – sieć.
  if (url.origin === location.origin) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
  }
});
