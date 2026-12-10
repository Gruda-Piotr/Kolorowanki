/* Kolorowanki – prosta PWA dla dzieci.
 * Widoki (w adresie po #):  #/  – start,  #/k/<id> – kategoria,  #/ulubione
 */
(() => {
  'use strict';

  // Pastelowe pary kolorów kafelków: tło + akcent
  const PALETTE = [
    ['#ffe4e6', '#e11d48'], ['#dcfce7', '#16a34a'], ['#dbeafe', '#2563eb'], ['#ede9fe', '#7c3aed'],
    ['#fce7f3', '#db2777'], ['#ffedd5', '#ea580c'], ['#e0f2fe', '#0284c7'], ['#ccfbf1', '#0d9488'],
    ['#fef9c3', '#a16207'], ['#f3e8ff', '#9333ea'],
  ];
  const FAV_KEY = 'kolorowanki.ulubione';

  const $ = (s) => document.querySelector(s);
  const view = $('#view');
  const preview = $('#preview');
  const previewImg = $('#preview-img');
  const printImg = $('#print-img');

  let catalog = { categories: [] };
  let byId = new Map();          // id obrazka -> obrazek (z polem cat)
  let catById = new Map();       // id kategorii -> kategoria (z kolorami)
  let current = null;            // obrazek w podglądzie
  let currentList = [];          // obrazki widoczne teraz (dla „Losuj”)
  let query = '';
  let randomMode = false;        // podgląd otwarty przez „Losuj” – pokaż „Losuj kolejną”
  const recent = [];             // ostatnio wylosowane (żeby się nie powtarzały)

  // ---------- Ulubione ----------
  const favs = new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]'));
  const saveFavs = () => localStorage.setItem(FAV_KEY, JSON.stringify([...favs]));

  // ---------- Pomocnicze ----------
  function toast(msg, ms = 2000) {
    const t = $('#toast');
    // otwarty podgląd leży „nad” stroną – komunikat musi być w nim, żeby był widoczny
    const host = preview.open ? preview : document.body;
    if (t.parentNode !== host) host.append(t);
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), ms);
  }

  function el(tag, attrs = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }

  /** 1 obrazek, 2 obrazki, 5 obrazków, 22 obrazki … */
  function plural(n) {
    const d = n % 10, dd = n % 100;
    if (n === 1) return `${n} obrazek`;
    if (d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14)) return `${n} obrazki`;
    return `${n} obrazków`;
  }

  const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');

  const tintStyle = (c) => `--tint:${c.tint};--accent:${c.accent}`;

  // ---------- Dane ----------
  async function loadCatalog() {
    const res = await fetch('catalog.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('Brak katalogu');
    catalog = await res.json();
    byId = new Map();
    catById = new Map();
    catalog.categories.forEach((c, i) => {
      const [tint, accent] = PALETTE[i % PALETTE.length];
      const cat = { ...c, tint, accent };
      catById.set(c.id, cat);
      for (const it of c.items) byId.set(it.id, { ...it, cat: c.id });
    });
  }

  // ---------- Elementy ----------
  /** Miniaturka się nie wczytała: spróbuj dużego obrazka, a jeśli i to nie działa – schowaj kartę. */
  function thumbFailed(it) {
    return (e) => {
      const img = e.currentTarget;
      if (it.full && img.getAttribute('src') !== it.full) img.src = it.full;
      else img.closest('.card')?.remove();
    };
  }

  function pictureCard(it) {
    return el('button', { class: 'card', 'aria-label': it.title, onclick: () => { randomMode = false; openPreview(it); } },
      el('div', { class: 'thumb' }, el('img', {
        src: it.thumb, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
        onerror: thumbFailed(it),
      }),
        it.pdf ? el('em', { class: 'badge' }, 'PDF') : null),
      el('span', {}, it.title));
  }

  function categoryTile(c) {
    return el('button', { class: 'cat', style: tintStyle(c), onclick: () => go(`#/k/${c.id}`) },
      el('span', { class: 'emoji' }, c.emoji || '🎨'),
      el('span', {}, el('b', {}, c.name), el('small', {}, plural(c.items.length))));
  }

  function setTab(name) {
    document.querySelectorAll('.tab[data-tab]').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  }

  // ---------- Widoki ----------
  function showHome() {
    setTab('home');
    const cats = [...catById.values()].filter((c) => c.items.length);
    currentList = [...byId.values()];

    const input = el('input', {
      type: 'search', placeholder: 'Szukaj: kotek, auto, dinozaur…', 'aria-label': 'Szukaj kolorowanki',
      value: query, enterkeyhint: 'search', autocomplete: 'off',
    });
    const results = el('div');
    const suggest = (word) => { input.value = word; renderResults(); };
    const chips = (words) => el('div', { class: 'chips' },
      ...words.map((w) => el('button', { class: 'chip-btn', onclick: () => suggest(w) }, w)));

    const renderResults = () => {
      query = input.value.trim();
      if (!query) {
        results.replaceChildren(
          el('button', { class: 'banner', onclick: randomPick },
            el('div', { class: 'banner-text' },
              el('h2', {}, 'Nie wiesz, co wybrać?'),
              el('p', {}, 'Wylosuj kolorowankę niespodziankę!'),
              el('span', { class: 'chip' }, icon('dice'), 'Losuj')),
            el('div', { class: 'banner-art' }, '🎁')),
          el('div', { class: 'section-head' }, el('h3', {}, 'Może…')),
          chips(window.KSearch.SUGGESTIONS),
          el('div', { class: 'section-head' }, el('h3', {}, 'Kategorie'), el('span', {}, `${cats.length}`)),
          el('div', { class: 'cats' }, ...cats.map(categoryTile)),
        );
        currentList = [...byId.values()];
        return;
      }
      // wyszukiwarka kontekstowa (search.js): synonimy, inne języki, odmiana, literówki
      const q = norm(query);
      const r = window.KSearch.search(query, [...byId.values()], (id) => catById.get(id)?.name);
      const found = r.items;
      const matchCats = cats.filter((c) => r.cats.includes(c.id) || norm(c.name).includes(q));
      currentList = found;
      const hints = r.hints.filter((h) => norm(h) !== q);
      results.replaceChildren(...[
        hints.length ? el('div', { class: 'hint' }, el('span', {}, 'Szukam też:'), chips(hints)) : null,
        matchCats.length ? el('div', { class: 'section-head' }, el('h3', {}, 'Kategorie')) : null,
        matchCats.length ? el('div', { class: 'cats' }, ...matchCats.map(categoryTile)) : null,
        el('div', { class: 'section-head' }, el('h3', {}, 'Obrazki'), el('span', {}, plural(found.length))),
        found.length
          ? el('div', { class: 'pics' }, ...found.slice(0, 150).map(pictureCard))
          : el('div', { class: 'empty' }, el('span', { class: 'art' }, '🔍'), 'Nic nie znalazłem. Spróbuj innego słowa!',
            chips(window.KSearch.SUGGESTIONS.slice(0, 6))),
      ].filter(Boolean));   // replaceChildren zamienia null na napis „null”
    };
    let typing;
    input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(renderResults, 150); });

    const hour = new Date().getHours();
    const hi = hour < 12 ? 'Dzień dobry! ☀️' : hour < 18 ? 'Cześć! 👋' : 'Dobry wieczór! 🌙';

    view.replaceChildren(
      el('header', { class: 'hello' },
        el('div', { class: 'hello-text' }, el('small', {}, hi), el('h1', {}, 'Co dziś pokolorujesz?')),
        canInstall()
          ? el('button', { class: 'install-btn', onclick: installApp }, icon('download'), el('span', {}, 'Zainstaluj'))
          : el('div', { class: 'avatar', 'aria-hidden': 'true' }, '🖍️')),
      el('label', { class: 'search' }, icon('search'), input),
      results,
    );
    renderResults();
  }

  function showList({ emoji, title, subtitle, style, items, tab }) {
    setTab(tab);
    currentList = items;
    view.replaceChildren(
      el('header', { class: 'cat-hero', style },
        el('button', { class: 'back-btn', 'aria-label': 'Wróć', onclick: () => go('#/') }, icon('back'), el('span', {}, 'Wróć')),
        el('div', { style: 'flex:1;min-width:0' }, el('h1', {}, title), el('small', {}, subtitle)),
        el('span', { class: 'emoji', 'aria-hidden': 'true' }, emoji)),
      items.length
        ? el('div', { class: 'pics' }, ...items.map(pictureCard))
        : el('div', { class: 'empty' }, el('span', { class: 'art' }, '💜'),
          tab === 'fav' ? 'Stuknij serduszko przy obrazku, a zobaczysz go tutaj.' : 'Tu jeszcze nic nie ma.'),
    );
    window.scrollTo(0, 0);
  }

  function route() {
    const h = location.hash || '#/';
    const m = h.match(/^#\/k\/(.+)$/);
    if (m) {
      const c = catById.get(decodeURIComponent(m[1]));
      if (c) {
        return showList({
          emoji: c.emoji || '🎨', title: c.name, subtitle: plural(c.items.length), style: tintStyle(c),
          items: c.items.map((it) => byId.get(it.id)), tab: null,
        });
      }
    }
    if (h === '#/ulubione') {
      const items = [...favs].map((id) => byId.get(id)).filter(Boolean);
      return showList({
        emoji: '💜', title: 'Ulubione', subtitle: plural(items.length), style: '--tint:#fce7f3;--accent:#db2777', items, tab: 'fav',
      });
    }
    if (!preview.open) query = '';   // powrót na Start – pusty pasek wyszukiwania
    showHome();
    window.scrollTo(0, 0);
  }

  function go(hash) {
    if (location.hash === hash) route(); else location.hash = hash;
  }

  // ---------- Podgląd ----------
  function openPreview(it) {
    current = it;
    const c = catById.get(it.cat);
    preview.style.cssText = c ? tintStyle(c) : '';
    $('#preview-cat').textContent = c ? `${c.emoji || ''} ${c.name}` : '';
    previewImg.src = it.thumb;           // od razu coś pokaż…
    const big = new Image();             // …a potem wersję w dużej rozdzielczości
    big.referrerPolicy = 'no-referrer';
    big.onload = () => { if (current === it) previewImg.src = it.full; };
    big.src = it.full;
    previewImg.alt = it.title;
    $('#preview-title').textContent = it.title;
    $('#preview-credit').textContent = it.source && it.source !== 'Kolorowanki'
      ? `Autor: ${it.author || 'nieznany'} · Licencja: ${it.license || '—'} · ${it.source}`
      : '';
    preparePrint(it);
    updateFavBtn();
    $('#btn-next').hidden = !randomMode;
    if (!preview.open) preview.showModal();
  }

  function closePreview() { preview.close(); }

  function updateFavBtn() {
    const on = !!(current && favs.has(current.id));
    $('#btn-fav').classList.toggle('on', on);
    $('#btn-fav').setAttribute('aria-pressed', String(on));
  }

  function randomPick() {
    const list = currentList.length ? currentList : [...byId.values()];
    if (!list.length) return;
    let pool = list.filter((it) => !recent.includes(it.id) && it !== current);
    if (!pool.length) pool = list;
    const it = pool[Math.floor(Math.random() * pool.length)];
    recent.push(it.id);
    if (recent.length > Math.min(50, Math.floor(list.length / 2))) recent.shift();
    randomMode = true;
    openPreview(it);
    previewImg.classList.remove('pop');
    void previewImg.offsetWidth;          // restart animacji
    previewImg.classList.add('pop');
  }

  // ---------- Drukowanie ----------
  // Obrazek do druku ładujemy już przy otwarciu podglądu, a window.print() wołamy od razu
  // po stuknięciu – wtedy Safari nie pyta „czy pozwolić tej stronie drukować”.
  // Safari blokuje też drukowanie, gdy print() zostanie wywołane kilka razy pod rząd
  // („This website has been blocked from automatically printing”) – dlatego przycisk
  // po stuknięciu jest na chwilę zablokowany. Gdy okno druku się nie pokaże,
  // pod przyciskiem jest link „Otwórz sam obrazek” (tam: Udostępnij → Drukuj albo Ctrl+P).
  // Safari (iPhone, iPad, Mac) pozwala jednej karcie wydrukować tylko raz – każde następne
  // window.print() kończy się komunikatem „This website has been blocked from automatically printing”
  // (nie pomaga nawet przeładowanie). Dlatego w Safari pierwszy wydruk idzie od razu, a każdy następny
  // otwiera stronę druku (druk.html) w nowej karcie – nowa karta ma znów swój „pierwszy” wydruk.
  const ua = navigator.userAgent;
  const IS_WEBKIT = /AppleWebKit/.test(ua) && !/(Chrome|Chromium|Edg|OPR|Firefox|Android)\//.test(ua);
  const PRINTED_KEY = 'kolorowanki.wydrukowano';   // sessionStorage = ta karta (przeżywa przeładowanie)

  function openPrintPage(it) {
    const src = new URL(it.print || it.full, location.href).href;
    const url = `druk.html?src=${encodeURIComponent(src)}&t=${encodeURIComponent(it.title || '')}`;
    const w = window.open(url, '_blank');
    if (!w) location.href = url;          // okienko zablokowane – otwórz w tej karcie
  }

  const btnPrint = $('#btn-print');
  const printArea = $('#print-area');
  let printReady = false;
  let printLock = false;

  function setPrintReady(ready) {
    printReady = ready;
    btnPrint.classList.toggle('loading', !ready);
  }

  function preparePrint(it) {
    // PDF bez obrazka: drukujemy narysowaną stronę PDF (podgląd w dużej rozdzielczości)
    setPrintReady(false);
    printImg.onload = () => {
      if (current !== it) return;
      // poziomy obrazek obracamy, żeby wypełnił pionową kartkę
      printArea.classList.toggle('landscape', printImg.naturalWidth > printImg.naturalHeight * 1.1);
      const done = () => { if (current === it) setPrintReady(true); };
      // gotowy do narysowania (Safari czasem nie kończy decode() – wtedy po 0,8 s i tak gotowe)
      (printImg.decode ? printImg.decode() : Promise.resolve()).then(done, done);
      setTimeout(done, 800);
    };
    printImg.onerror = () => {
      if (current !== it) return;
      if (printImg.src !== new URL(it.thumb, location.href).href) printImg.src = it.thumb;   // awaryjnie miniaturka
      else toast('😕 Nie udało się pobrać obrazka');
    };
    printImg.src = it.print || it.full;
    // duży obrazek długo się wczytuje? po 4 s drukujemy ten z podglądu
    setTimeout(() => {
      if (current === it && !printReady && printImg.src !== new URL(it.thumb, location.href).href) printImg.src = it.thumb;
    }, 4000);
  }

  function openImage() {
    if (!current) return;
    openPrintPage(current);
  }

  function printCurrent() {
    if (!current || printLock) return;
    if (!printReady) { toast('⏳ Chwileczkę, obrazek się ładuje…'); return; }
    if (IS_WEBKIT && sessionStorage.getItem(PRINTED_KEY)) { openPrintPage(current); return; }
    printLock = true;
    if (IS_WEBKIT) sessionStorage.setItem(PRINTED_KEY, '1');
    try { window.print(); } catch { /* zablokowane przez przeglądarkę */ }
    setTimeout(() => { printLock = false; }, 2500);
  }

  // ---------- Zdarzenia ----------
  $('#btn-close').addEventListener('click', closePreview);
  $('#btn-print').addEventListener('click', printCurrent);
  $('#btn-fav').addEventListener('click', () => {
    if (!current) return;
    if (favs.has(current.id)) { favs.delete(current.id); toast('Usunięto z ulubionych'); }
    else { favs.add(current.id); toast('💜 Dodano do ulubionych!'); }
    saveFavs();
    updateFavBtn();
  });
  $('#btn-random').addEventListener('click', randomPick);
  // dolny pasek: przejście przez go(), żeby zadziałało zawsze (także gdy adres się nie zmienia)
  document.querySelectorAll('.tab[href]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    if (preview.open) preview.close();
    go(a.getAttribute('href'));
  }));
  $('#btn-next').addEventListener('click', randomPick);
  $('#btn-open').addEventListener('click', openImage);
  preview.addEventListener('close', () => { current = null; randomMode = false; if (location.hash === '#/ulubione') route(); });
  window.addEventListener('hashchange', route);

  // ---------- Instalacja na ekranie głównym ----------
  // Chrome / Edge / Android: systemowe okno instalacji (beforeinstallprompt).
  // Safari (iPhone, iPad, Mac) i inne: krótka instrukcja krok po kroku.
  let installEvent = null;
  const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const IS_IOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  function canInstall() { return !isInstalled(); }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();                 // pokażemy własny przycisk
    installEvent = e;
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    toast('🎉 Gotowe! Kolorowanki są na ekranie');
    if (!location.hash || location.hash === '#/') route();
  });

  function installSteps() {
    const share = el('b', { class: 'kbd' }, icon('share'));
    const add = el('b', { class: 'kbd' }, icon('addhome'));
    if (IS_IOS && /FBAN|FBAV|Instagram|Line\/|GSA\//.test(ua)) {
      return [['🧭', 'Otwórz tę stronę w Safari (menu ⋯ → „Otwórz w Safari”).'], ['👇', 'Potem zrób to, co pokaże przycisk „Zainstaluj”.']];
    }
    if (IS_IOS) {
      return [
        [share, 'Stuknij „Udostępnij” – kwadracik ze strzałką na pasku przeglądarki (w nowym Safari czasem pod przyciskiem ⋯).'],
        [add, 'Przewiń w dół i wybierz „Do ekranu początkowego”.'],
        ['✅', 'Stuknij „Dodaj” w prawym górnym rogu.'],
      ];
    }
    if (IS_WEBKIT) {   // Safari na Macu
      return [['🍎', 'W menu „Plik” wybierz „Dodaj do Docka…”.'], ['✅', 'Kliknij „Dodaj”.']];
    }
    if (/Android/.test(ua)) {
      return [['⋮', 'Stuknij menu ⋮ w prawym górnym rogu przeglądarki.'], [add, 'Wybierz „Zainstaluj aplikację” albo „Dodaj do ekranu głównego”.']];
    }
    return [['⋮', 'Otwórz menu przeglądarki (⋮ albo ⋯).'], [add, 'Wybierz „Zainstaluj Kolorowanki” / „Zainstaluj aplikację”. W Firefoksie na komputerze tej opcji nie ma – użyj Chrome lub Edge.']];
  }

  async function installApp() {
    if (installEvent) {
      installEvent.prompt();
      const { outcome } = await installEvent.userChoice.catch(() => ({}));
      installEvent = null;
      if (outcome === 'accepted') toast('🎉 Instaluję…');
      return;
    }
    $('#install-steps').replaceChildren(...installSteps().map(([ic, text]) =>
      el('li', {}, el('span', { class: 'step-ic' }, ic), el('span', {}, text))));
    $('#install-help').showModal();
  }
  $('#install-close').addEventListener('click', () => $('#install-help').close());
  $('#install-ok').addEventListener('click', () => $('#install-help').close());

  // ---------- Bez powiększania ----------
  // Safari na iPhonie ignoruje „user-scalable=no”, więc blokujemy gesty szczypania i podwójne stuknięcie.
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
  }
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  // Podwójne stuknięcie: blokujemy tylko drugie stuknięcie w TO SAMO miejsce zaraz po pierwszym.
  // (Wcześniej liczył się też koniec przewijania, przez co np. „Start” czasem nie reagował.)
  let lastTap = { t: 0, x: 0, y: 0 };
  let startPt = null;
  document.addEventListener('touchstart', (e) => {
    const p = e.touches[0];
    startPt = e.touches.length === 1 ? { x: p.clientX, y: p.clientY } : null;
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    const p = e.changedTouches[0];
    if (!startPt || !p || Math.hypot(p.clientX - startPt.x, p.clientY - startPt.y) > 10) return;   // to było przewijanie
    const now = Date.now();
    const near = Math.hypot(p.clientX - lastTap.x, p.clientY - lastTap.y) < 30;
    if (now - lastTap.t < 300 && near && !e.target.closest('input')) e.preventDefault();
    lastTap = { t: now, x: p.clientX, y: p.clientY };
  }, { passive: false });
  document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });

  // ---------- Start ----------
  loadCatalog()
    .then(route)
    .catch(() => view.replaceChildren(el('div', { class: 'empty' }, el('span', { class: 'art' }, '📡'),
      'Nie mogę wczytać kolorowanek. Połącz się z internetem i spróbuj ponownie.')));

  if ('serviceWorker' in navigator) {
    // nowa wersja aplikacji przejmuje stronę → jedno przeładowanie, żeby od razu działała
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded || preview.open) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => reg.update()).catch(() => {});
  }
})();
