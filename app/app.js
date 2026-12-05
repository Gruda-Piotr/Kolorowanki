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

  // ---------- Ulubione ----------
  const favs = new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]'));
  const saveFavs = () => localStorage.setItem(FAV_KEY, JSON.stringify([...favs]));

  // ---------- Pomocnicze ----------
  function toast(msg, ms = 2000) {
    const t = $('#toast');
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
    return el('button', { class: 'card', 'aria-label': it.title, onclick: () => openPreview(it) },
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
      value: query, enterkeyhint: 'search',
    });
    const results = el('div');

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
          el('div', { class: 'section-head' }, el('h3', {}, 'Kategorie'), el('span', {}, `${cats.length}`)),
          el('div', { class: 'cats' }, ...cats.map(categoryTile)),
        );
        currentList = [...byId.values()];
        return;
      }
      const q = norm(query);
      const found = [...byId.values()].filter((it) => norm(`${it.title} ${catById.get(it.cat)?.name || ''}`).includes(q));
      const matchCats = cats.filter((c) => norm(c.name).includes(q));
      currentList = found;
      results.replaceChildren(
        matchCats.length ? el('div', { class: 'section-head' }, el('h3', {}, 'Kategorie')) : null,
        matchCats.length ? el('div', { class: 'cats' }, ...matchCats.map(categoryTile)) : null,
        el('div', { class: 'section-head' }, el('h3', {}, 'Obrazki'), el('span', {}, plural(found.length))),
        found.length
          ? el('div', { class: 'pics' }, ...found.slice(0, 120).map(pictureCard))
          : el('div', { class: 'empty' }, el('span', { class: 'art' }, '🔍'), 'Nic nie znalazłem. Spróbuj innego słowa!'),
      );
    };
    input.addEventListener('input', renderResults);

    const hour = new Date().getHours();
    const hi = hour < 12 ? 'Dzień dobry! ☀️' : hour < 18 ? 'Cześć! 👋' : 'Dobry wieczór! 🌙';

    view.replaceChildren(
      el('header', { class: 'hello' },
        el('div', { class: 'hello-text' }, el('small', {}, hi), el('h1', {}, 'Co dziś pokolorujesz?')),
        el('div', { class: 'avatar', 'aria-hidden': 'true' }, '🖍️')),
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
        el('button', { class: 'icon-btn', 'aria-label': 'Wróć', onclick: () => go('#/') }, icon('back')),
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
    if (list.length) openPreview(list[Math.floor(Math.random() * list.length)]);
  }

  // ---------- Drukowanie ----------
  // Obrazek do druku ładujemy już przy otwarciu podglądu, a window.print() wołamy od razu
  // po stuknięciu – wtedy Safari nie pyta „czy pozwolić tej stronie drukować”.
  const btnPrint = $('#btn-print');
  const printArea = $('#print-area');
  let printReady = false;

  function setPrintReady(ready) {
    printReady = ready;
    btnPrint.classList.toggle('loading', !ready);
  }

  function preparePrint(it) {
    if (it.pdfOnly) { setPrintReady(true); return; }   // drukujemy oryginalny PDF
    setPrintReady(false);
    printImg.onload = () => {
      if (current !== it) return;
      // poziomy obrazek obracamy, żeby wypełnił pionową kartkę
      printArea.classList.toggle('landscape', printImg.naturalWidth > printImg.naturalHeight * 1.1);
      setPrintReady(true);
    };
    printImg.onerror = () => {
      if (current !== it) return;
      if (printImg.src !== new URL(it.thumb, location.href).href) printImg.src = it.thumb;   // awaryjnie miniaturka
      else toast('😕 Nie udało się pobrać obrazka');
    };
    printImg.src = it.full;
  }

  function printCurrent() {
    if (!current) return;
    if (current.pdfOnly) {
      // PDF otwiera się w przeglądarce – tam: Udostępnij → Drukuj
      window.open(current.pdf, '_blank', 'noopener');
      toast('📄 Otwieram PDF – wybierz „Drukuj”', 3500);
      return;
    }
    if (!printReady) { toast('⏳ Chwileczkę, obrazek się ładuje…'); return; }
    window.print();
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
  preview.addEventListener('close', () => { current = null; if (location.hash === '#/ulubione') route(); });
  window.addEventListener('hashchange', route);

  // ---------- Start ----------
  loadCatalog()
    .then(route)
    .catch(() => view.replaceChildren(el('div', { class: 'empty' }, el('span', { class: 'art' }, '📡'),
      'Nie mogę wczytać kolorowanek. Połącz się z internetem i spróbuj ponownie.')));

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})();
