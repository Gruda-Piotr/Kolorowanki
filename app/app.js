/* Kolorowanki – prosta PWA dla dzieci.
 * Widoki (w adresie po #):  #/  – kategorie,  #/k/<id> – obrazki z kategorii,  #/ulubione
 */
(() => {
  'use strict';

  const COLORS = ['#e63946', '#fb8500', '#219ebc', '#52b788', '#8e44ad', '#f15bb5', '#00a6a6', '#3a86ff', '#ff6b6b', '#6a994e'];
  const FAV_KEY = 'kolorowanki.ulubione';

  const $ = (s) => document.querySelector(s);
  const view = $('#view');
  const title = $('#title');
  const btnBack = $('#btn-back');
  const preview = $('#preview');
  const previewImg = $('#preview-img');
  const printImg = $('#print-img');

  let catalog = { categories: [] };
  let byId = new Map();          // id obrazka -> obrazek
  let current = null;            // obrazek w podglądzie
  let currentList = [];          // obrazki widoczne teraz (dla "Losuj")

  // ---------- Ulubione ----------
  const favs = new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]'));
  const saveFavs = () => localStorage.setItem(FAV_KEY, JSON.stringify([...favs]));

  // ---------- Pomocnicze ----------
  function toast(msg, ms = 2200) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), ms);
  }

  function el(tag, attrs = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of children) e.append(c);
    return e;
  }

  // ---------- Dane ----------
  async function loadCatalog() {
    const res = await fetch('catalog.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('Brak katalogu');
    catalog = await res.json();
    byId = new Map();
    for (const c of catalog.categories) for (const it of c.items) byId.set(it.id, { ...it, cat: c.id });
  }

  // ---------- Widoki ----------
  function showCategories() {
    title.textContent = '🖍️ Kolorowanki';
    btnBack.hidden = true;
    currentList = [...byId.values()];
    const grid = el('div', { class: 'grid' });

    if (favs.size) {
      grid.append(el('button', { class: 'cat', style: 'background:#ffb703;color:#2b2d42', onclick: () => go('#/ulubione') },
        el('span', { class: 'emoji' }, '⭐'), 'Ulubione', el('span', { class: 'count' }, String(favs.size))));
    }
    catalog.categories.forEach((c, i) => {
      if (!c.items.length) return;
      grid.append(el('button', {
        class: 'cat', style: `background:${c.color || COLORS[i % COLORS.length]}`,
        onclick: () => go(`#/k/${c.id}`),
      }, el('span', { class: 'emoji' }, c.emoji || '🎨'), c.name, el('span', { class: 'count' }, String(c.items.length))));
    });
    view.replaceChildren(grid);
  }

  function showPictures(heading, items) {
    title.textContent = heading;
    btnBack.hidden = false;
    currentList = items;
    if (!items.length) {
      view.replaceChildren(el('div', { class: 'empty' }, el('span', { class: 'emoji' }, '🙈'), 'Tu jeszcze nic nie ma.'));
      return;
    }
    const grid = el('div', { class: 'grid' });
    for (const it of items) {
      grid.append(el('button', { class: 'pic', 'aria-label': it.title, onclick: () => openPreview(it) },
        el('img', { src: it.thumb, alt: it.title, loading: 'lazy', decoding: 'async' })));
    }
    view.replaceChildren(grid);
    window.scrollTo(0, 0);
  }

  function route() {
    const h = location.hash || '#/';
    const m = h.match(/^#\/k\/(.+)$/);
    if (m) {
      const c = catalog.categories.find((x) => x.id === decodeURIComponent(m[1]));
      if (c) return showPictures(`${c.emoji || '🎨'} ${c.name}`, c.items.map((it) => byId.get(it.id)));
    }
    if (h === '#/ulubione') return showPictures('⭐ Ulubione', [...favs].map((id) => byId.get(id)).filter(Boolean));
    showCategories();
  }

  function go(hash) {
    if (location.hash === hash) route(); else location.hash = hash;
  }

  // ---------- Podgląd ----------
  function openPreview(it) {
    current = it;
    previewImg.src = it.thumb;           // od razu coś pokaż…
    const big = new Image();             // …a potem wersję w dużej rozdzielczości
    big.onload = () => { if (current === it) previewImg.src = it.full; };
    big.src = it.full;
    previewImg.alt = it.title;
    $('#preview-title').textContent = it.title;
    $('#preview-credit').textContent = it.source && it.source !== 'Kolorowanki'
      ? `Autor: ${it.author || 'nieznany'} · Licencja: ${it.license || '—'} · ${it.source}`
      : '';
    updateFavBtn();
    if (!preview.open) preview.showModal();
  }

  function closePreview() { preview.close(); current = null; }

  function updateFavBtn() {
    const on = current && favs.has(current.id);
    $('#btn-fav').classList.toggle('on', !!on);
    $('#btn-fav').setAttribute('aria-pressed', String(!!on));
  }

  // ---------- Drukowanie ----------
  async function printCurrent() {
    if (!current) return;
    toast('🖨️ Przygotowuję…');
    printImg.src = current.full;
    try {
      if (!printImg.complete) {
        await new Promise((ok, err) => { printImg.onload = ok; printImg.onerror = err; });
      }
      await printImg.decode?.().catch(() => {});
    } catch {
      toast('😕 Nie udało się pobrać obrazka. Sprawdź internet.');
      return;
    }
    window.print();
  }

  // ---------- Zdarzenia ----------
  btnBack.addEventListener('click', () => go('#/'));
  $('#btn-close').addEventListener('click', closePreview);
  $('#btn-print').addEventListener('click', printCurrent);
  $('#btn-fav').addEventListener('click', () => {
    if (!current) return;
    if (favs.has(current.id)) { favs.delete(current.id); toast('Usunięto z ulubionych'); }
    else { favs.add(current.id); toast('⭐ Dodano do ulubionych!'); }
    saveFavs();
    updateFavBtn();
  });
  $('#btn-random').addEventListener('click', () => {
    const list = currentList.length ? currentList : [...byId.values()];
    if (list.length) openPreview(list[Math.floor(Math.random() * list.length)]);
  });
  preview.addEventListener('close', () => { if (location.hash === '#/ulubione') route(); });
  window.addEventListener('hashchange', route);

  // ---------- Start ----------
  loadCatalog()
    .then(route)
    .catch(() => view.replaceChildren(el('div', { class: 'empty' }, el('span', { class: 'emoji' }, '📡'),
      'Nie mogę wczytać kolorowanek. Połącz się z internetem i spróbuj ponownie.')));

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})();
