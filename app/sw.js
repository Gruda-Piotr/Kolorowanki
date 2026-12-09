/* Service worker: aplikacja działa offline, a obejrzane kolorowanki są zapamiętywane. */
const VERSION = 'v12';
const SHELL = `shell-${VERSION}`;
const IMAGES = 'images-v2';   // v2: usuwa zapamiętane błędne odpowiedzi (403) z v1
const MAX_IMAGES = 300;

const SHELL_FILES = [
  './', 'index.html', 'druk.html', 'style.css', 'search.js', 'app.js', 'manifest.webmanifest', 'catalog.json',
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

  // Obrazki z innych stron: najpierw sieć (bez nagłówka Referer – część stron blokuje obrazki
  // osadzane gdzie indziej), a bez internetu – zapamiętana kopia.
  // Odpowiedzi z innych domen są „nieprzezroczyste” (nie widać, czy to nie błąd 403),
  // dlatego kopia służy tylko offline i nigdy nie zasłania świeżej odpowiedzi.
  const isImage = req.destination === 'image' || /\.(png|jpe?g|svg|webp|gif)$/i.test(url.pathname);
  if (isImage && url.origin !== location.origin) {
    e.respondWith((async () => {
      try {
        const res = await fetch(new Request(req.url, { mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer' }));
        if (res.ok || res.type === 'opaque') {
          const copy = res.clone();
          caches.open(IMAGES).then((c) => c.put(req.url, copy)).then(trimImages);
        }
        return res;
      } catch (err) {
        const hit = await caches.match(req.url);
        if (hit) return hit;
        throw err;
      }
    })());
    return;
  }

  // Własne obrazki (np. podglądy PDF): najpierw pamięć, potem sieć.
  if (isImage) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) {
        const copy = res.clone();
        caches.open(IMAGES).then((c) => c.put(req, copy)).then(trimImages);
      }
      return res;
    })());
    return;
  }

  // Reszta aplikacji (strona, skrypty, style): najpierw sieć – zawsze najnowsza wersja,
  // bez internetu – zapamiętana kopia. Czcionki i ikony: pamięć (nie zmieniają się).
  if (url.origin === location.origin) {
    if (/\/(fonts|icons)\//.test(url.pathname)) {
      e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
      return;
    }
    e.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res.ok) {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put(req, copy));
        }
        return res;
      } catch (err) {
        const hit = await caches.match(req, { ignoreSearch: true });
        if (hit) return hit;
        throw err;
      }
    })());
  }
});
