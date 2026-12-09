#!/usr/bin/env node
/**
 * Bot kolorowanek: przeszukuje internet i buduje katalog app/catalog.json.
 *
 * Źródła (bot/sources.json):
 *  1. Wikimedia Commons – pliki na wolnych licencjach, z autorem i licencją.
 *  2. Openverse – wyszukiwarka ponad 800 mln obrazków na licencjach Creative Commons (Flickr, muzea, …).
 *  3. Strony WWW z kolorowankami – przegląda wskazane strony (z poszanowaniem robots.txt)
 *     i zapisuje LINKI do obrazków, przypisując je do kategorii po słowach kluczowych.
 *  4. Własne kolorowanki z app/pages (bot/seed.json).
 *
 * Każdy obrazek przechodzi przez filtr pikseli (bot/lineart.mjs): zostają tylko czarno-białe
 * kolorowanki i rysunki konturowe. Wyniki filtra są zapamiętywane w bot/cache.json.
 *
 * Uruchomienie:  node bot/crawl.mjs [--dry] [--only=dinozaury,flagi] [--no-web] [--no-openverse] [--web-only]
 */
import { readFile, writeFile, mkdir, readdir, unlink, mkdtemp, rm, access } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { measure, isLineArt } from './lineart.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_ARG = process.argv.find((a) => a.startsWith('--out='));
const CATALOG = OUT_ARG ? path.resolve(OUT_ARG.slice(6)) : path.join(ROOT, 'app', 'catalog.json');
const CACHE = path.join(ROOT, 'bot', 'cache.json');
const PREVIEWS = path.join(ROOT, 'app', 'previews');   // podglądy pierwszych stron PDF
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const CATALOG_VERSION = 2;           // zmiana wersji = stary katalog nie jest używany ponownie
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const OPENVERSE_API = 'https://api.openverse.org/v1/images/';
const UA = process.env.BOT_USER_AGENT
  || 'KolorowankiBot/2.0 (non-commercial coloring-page app for kids; respects robots.txt)';

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const DRY = flag('--dry');
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const USE_COMMONS = !flag('--web-only');
const USE_OPENVERSE = !flag('--no-openverse') && !flag('--web-only');
const USE_WEB = !flag('--no-web');
const SITES = (args.find((a) => a.startsWith('--sites=')) || '').slice(8).split(',').filter(Boolean);
const MAX_PAGES = Number((args.find((a) => a.startsWith('--max-pages=')) || '').slice(12)) || 0;

const FULL_W = 1280;
const THUMB_W = 330;
const API_DELAY = Number(process.env.BOT_DELAY_MS || 1500);   // przerwa między zapytaniami do API
const HOST_DELAY = Number(process.env.BOT_HOST_DELAY_MS || 700); // przerwa między plikami z jednej domeny

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);
const log = (...a) => console.log(...a);
const norm = (s = '') => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l')
  .replace(/[^a-z0-9]+/g, ' ').trim();

// ================================================================ HTTP (grzecznie, z ponawianiem)
const lastByHost = new Map();
async function politeFetch(url, opts = {}, { delay = HOST_DELAY, attempt = 1 } = {}) {
  const host = new URL(url).host;
  const wait = (lastByHost.get(host) || 0) + delay - Date.now();
  if (wait > 0) await sleep(wait);
  lastByHost.set(host, Date.now());
  let res;
  try {
    res = await fetch(url, {
      redirect: 'follow', signal: AbortSignal.timeout(30000), ...opts,
      headers: { 'User-Agent': UA, ...(opts.headers || {}) },
    });
  } catch (e) {
    if (attempt >= 3) throw e;
    await sleep(2000 * attempt);
    return politeFetch(url, opts, { delay, attempt: attempt + 1 });
  }
  if ((res.status === 429 || res.status === 503 || res.status === 502) && attempt < 6) {
    const ra = Number(res.headers.get('retry-after')) || 0;
    if (ra > 600) return res;                         // dzienny limit – nie czekamy godzinami
    const backoff = Math.max(ra * 1000, 4000 * 2 ** (attempt - 1));
    log(`   … ${res.status} ${host}, czekam ${Math.round(backoff / 1000)} s`);
    await sleep(backoff);
    return politeFetch(url, opts, { delay, attempt: attempt + 1 });
  }
  return res;
}

async function getJson(url) {
  const res = await politeFetch(url, {}, { delay: API_DELAY });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ================================================================ Filtr czarno-biały (+ pamięć)
let cache = {};
let cacheDirty = 0;
const stats = { checked: 0, cached: 0, ok: 0, rejected: 0, failed: 0 };

/** true = czarno-biała kolorowanka, false = odrzucona, null = nie udało się pobrać */
async function checkLineArt(item) {
  if (item.renderPdf) return checkPdf(item);
  const key = item.checkUrl || item.thumb;
  // W pamięci są pomiary (obiekt) – filtr ocenia je na nowo, więc zmiana progów nie wymaga pobierania.
  // Stare wpisy „true” (bez pomiarów) sprawdzamy jeszcze raz, „false” zostają odrzucone.
  const hit = cache[key];
  if (hit === false) { stats.cached++; return false; }
  if (hit && typeof hit === 'object') { stats.cached++; return isLineArt(hit); }
  try {
    const res = await politeFetch(key, { headers: item.referer ? { Referer: item.referer } : {} });
    if (!res.ok) { stats.failed++; return null; }
    const type = res.headers.get('content-type') || '';
    if (!/image\//.test(type)) { stats.failed++; cache[key] = false; return false; }
    const m = await measure(Buffer.from(await res.arrayBuffer()));
    const ok = isLineArt(m);
    cache[key] = ok ? m : false;
    cacheDirty++;
    stats.checked++;
    ok ? stats.ok++ : stats.rejected++;
    return ok;
  } catch {
    stats.failed++;
    return null;
  }
}

const run = promisify(execFile);
const exists = (f) => access(f).then(() => true, () => false);

/** PDF bez obrazka: rysuje pierwszą stronę, sprawdza filtrem i zapisuje podgląd do app/previews. */
async function checkPdf(item) {
  const key = `pdf:${item.pdf}`;
  const rel = `previews/${item.id}.webp`;            // miniaturka, podgląd i wydruk (600 px)
  const file = path.join(ROOT, 'app', rel);
  const hit = cache[key];
  if (hit === false) { stats.cached++; return false; }
  if (hit && typeof hit === 'object' && await exists(file)) {
    stats.cached++;
    const ok = isLineArt(hit);
    if (ok) item.thumb = item.full = rel;
    return ok;
  }
  let tmp;
  try {
    const res = await politeFetch(item.pdf, { headers: item.referer ? { Referer: item.referer } : {} });
    if (!res.ok) { stats.failed++; return null; }
    const len = Number(res.headers.get('content-length')) || 0;
    if (len > MAX_PDF_BYTES) { cache[key] = false; return false; }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_PDF_BYTES || buf.subarray(0, 5).toString() !== '%PDF-') { cache[key] = false; stats.failed++; return false; }
    tmp = await mkdtemp(path.join(os.tmpdir(), 'kpdf-'));
    await writeFile(path.join(tmp, 'a.pdf'), buf);
    await run('pdftoppm', ['-f', '1', '-l', '1', '-r', '80', '-png', '-singlefile', path.join(tmp, 'a.pdf'), path.join(tmp, 'p')], { timeout: 60000 });
    const png = await readFile(path.join(tmp, 'p.png'));
    const m = await measure(png);
    const ok = isLineArt(m);
    cache[key] = ok ? m : false;
    cacheDirty++;
    stats.checked++;
    if (ok) {
      stats.ok++;
      if (!DRY) {
        await mkdir(PREVIEWS, { recursive: true });
        await sharp(png).flatten({ background: '#fff' }).resize({ width: 600, withoutEnlargement: true }).webp({ quality: 80 }).toFile(file);
      }
      item.thumb = item.full = rel;
    } else stats.rejected++;
    return ok;
  } catch (e) {
    stats.failed++;
    if (/ENOENT/.test(e.message) && /pdftoppm/.test(e.message)) log('   ⚠️ brak programu pdftoppm (poppler-utils) – pomijam PDF-y bez obrazka');
    return null;
  } finally {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  }
}

// ================================================================ Wikimedia Commons
const IMAGE_PROPS = {
  prop: 'imageinfo|categories',
  iiprop: 'url|mime|size|sha1|extmetadata',
  iiurlwidth: String(FULL_W),
  iiextmetadatafilter: 'LicenseShortName|Artist',
  cllimit: 'max',
};
const COLORING_RE = /colou?ring|line ?art|lineart|outline|malbuch|kolorowan|coloriage|colorear|color our collections|black and white|line drawing/i;
const OK_MIME = new Set(['image/png', 'image/jpeg', 'image/svg+xml', 'image/gif', 'image/webp']);

function stripHtml(s = '') {
  return s.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function licenseOk(lic, cfg) {
  const l = (lic || '').toLowerCase().trim();
  return !!l && cfg.allowedLicenses.some((a) => l === a || l.startsWith(`${a} `) || l.startsWith(`${a}-`) || l.startsWith(a));
}

function blocked(text, cfg) {
  const t = text.toLowerCase();
  return cfg.blockedWords.some((w) => t.includes(w));
}

function commons(params) {
  const qs = new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params });
  return getJson(`${COMMONS_API}?${qs}`).then((j) => {
    if (j.error) throw new Error(`Commons: ${j.error.code}`);
    return j;
  });
}

function commonsItem(page, plTitle, cfg, { requireHint, prefix }) {
  const ii = page.imageinfo?.[0];
  if (!ii || !OK_MIME.has(ii.mime)) return null;
  if (Math.max(ii.width, ii.height) < 400) return null;
  const ratio = ii.width / ii.height;
  if (ratio > 2.2 || ratio < 0.33) return null;
  const license = stripHtml(ii.extmetadata?.LicenseShortName?.value);
  if (!licenseOk(license, cfg)) return null;
  const cats = (page.categories || []).map((c) => c.title).join(' | ');
  if (blocked(`${page.title} ${cats}`, cfg)) return null;
  if (requireHint && !COLORING_RE.test(`${page.title} ${cats}`)) return null;

  const full = (ii.thumburl || ii.url).split('?')[0];
  const name = page.title.replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '')
    .replace(/\s*\([^)]*colou?r[^)]*\)/gi, '').replace(/[_-]+/g, ' ').trim();
  const thumb = full.includes(`/${FULL_W}px-`) ? full.replace(`/${FULL_W}px-`, `/${THUMB_W}px-`) : full;
  return {
    id: `c-${ii.sha1 ? ii.sha1.slice(0, 12) : hash(page.title)}`,
    title: prefix ? `${plTitle}: ${name}` : (plTitle || name),
    thumb, full, page: ii.descriptionurl, license,
    author: stripHtml(ii.extmetadata?.Artist?.value).slice(0, 120) || undefined,
    source: 'Wikimedia Commons',
  };
}

async function commonsCategory(name, depth, limit, seen = new Set()) {
  if (seen.has(name)) return [];
  seen.add(name);
  const pages = [];
  let cont = {};
  do {
    const j = await commons({ action: 'query', generator: 'categorymembers', gcmtitle: `Category:${name}`, gcmtype: 'file', gcmlimit: '50', ...IMAGE_PROPS, ...cont });
    pages.push(...(j.query?.pages || []));
    cont = j.continue || null;
  } while (cont && pages.length < limit);
  if (depth > 0 && pages.length < limit) {
    const subs = await commons({ action: 'query', list: 'categorymembers', cmtitle: `Category:${name}`, cmtype: 'subcat', cmlimit: '50' });
    for (const s of subs.query?.categorymembers || []) {
      if (pages.length >= limit) break;
      pages.push(...await commonsCategory(s.title.replace(/^Category:/, ''), depth - 1, limit - pages.length, seen));
    }
  }
  return pages.slice(0, limit);
}

async function commonsSearch(query, limit) {
  const j = await commons({ action: 'query', generator: 'search', gsrsearch: query, gsrnamespace: '6', gsrlimit: String(limit), ...IMAGE_PROPS });
  return j.query?.pages || [];
}

async function fromCommons(cat, cfg) {
  const out = [];
  let errors = false;
  const src = cat.commons || {};
  const add = (pages, pl, opts) => pages.forEach((p) => { const it = commonsItem(p, pl, cfg, opts); if (it) out.push(it); });
  for (const c of src.categories || []) {
    try {
      const pages = await commonsCategory(c.name, c.depth ?? 0, cfg.maxCandidatesPerCategory);
      add(pages, c.pl, { requireHint: false, prefix: true });
      log(`   Commons kategoria „${c.name}”: ${pages.length}`);
    } catch (e) { errors = true; log(`   ⚠️ Commons „${c.name}”: ${e.message}`); }
  }
  for (const s of src.search || []) {
    try {
      const precise = await commonsSearch(`incategory:"Coloring pages" ${s.q}`, cfg.perQueryLimit);
      add(precise, s.pl, { requireHint: false });
      const broad = await commonsSearch(`${s.q} coloring page filetype:bitmap|drawing`, cfg.perQueryLimit);
      add(broad, s.pl, { requireHint: true });
      const line = await commonsSearch(`${s.q} line art black and white filetype:bitmap|drawing`, Math.ceil(cfg.perQueryLimit / 2));
      add(line, s.pl, { requireHint: true });
      log(`   Commons „${s.q}”: ${precise.length} + ${broad.length} + ${line.length}`);
    } catch (e) { errors = true; log(`   ⚠️ Commons „${s.q}”: ${e.message}`); }
  }
  return { items: out, errors };
}

// ================================================================ Openverse
let openverseBlocked = false;
async function fromOpenverse(cat, cfg) {
  const out = [];
  if (openverseBlocked) return { items: out, errors: true };
  for (const q of cat.openverse || []) {
    try {
      const qs = new URLSearchParams({ q, page_size: '20', mature: 'false' });
      const res = await politeFetch(`${OPENVERSE_API}?${qs}`, {}, { delay: API_DELAY });
      if (res.status === 429) { openverseBlocked = true; log('   ⚠️ Openverse: dzienny limit wyczerpany'); return { items: out, errors: true }; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      let n = 0;
      for (const r of j.results || []) {
        const text = `${r.title} ${(r.tags || []).map((t) => t.name).join(' ')}`;
        if (blocked(text, cfg)) continue;
        if (!COLORING_RE.test(text) && !/drawing|sketch|illustration|ink/i.test(text)) continue;
        const license = `${r.license}${r.license_version ? ` ${r.license_version}` : ''}`.toLowerCase();
        if (!licenseOk(r.license, cfg)) continue;
        if (r.width && r.height && (r.width / r.height > 2.2 || r.width / r.height < 0.33)) continue;
        // Flickr: mniejsza wersja jako miniaturka
        const flickrThumb = /staticflickr\.com/.test(r.url) ? r.url.replace(/_[bkhoc]\.(jpg|png)$/i, '_n.$1') : null;
        out.push({
          id: `o-${r.id.slice(0, 12)}`,
          title: (r.title || q).replace(/colou?ring (page|sheet|book)s?/ig, '').replace(/\s+/g, ' ').trim().slice(0, 60) || q,
          thumb: flickrThumb && flickrThumb !== r.url ? flickrThumb : r.thumbnail,
          full: r.url,
          checkUrl: flickrThumb && flickrThumb !== r.url ? flickrThumb : r.thumbnail,
          page: r.foreign_landing_url,
          license: `CC ${license.toUpperCase()}`.replace('CC PDM', 'Public domain').replace('CC CC0', 'CC0'),
          author: r.creator || undefined,
          source: `Openverse / ${r.source}`,
        });
        n++;
      }
      log(`   Openverse „${q}”: ${(j.results || []).length} → ${n}`);
    } catch (e) { log(`   ⚠️ Openverse „${q}”: ${e.message}`); }
  }
  return { items: out, errors: false };
}

// ================================================================ Strony WWW
const robotsCache = new Map();
async function robotsAllows(url) {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    const rules = { disallow: [], allow: [] };
    try {
      const res = await politeFetch(`${u.origin}/robots.txt`);
      if (res.ok) {
        let applies = false, groupHadRule = false;
        for (const raw of (await res.text()).split('\n')) {
          const line = raw.replace(/#.*/, '').trim();
          const i = line.indexOf(':');
          if (i < 0) continue;
          const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
          if (k === 'user-agent') {
            if (groupHadRule) { applies = false; groupHadRule = false; }
            applies = applies || v === '*' || /kolorowanki/i.test(v);
          } else if (k === 'disallow' || k === 'allow') {
            groupHadRule = true;
            if (applies && v) rules[k].push(v);
          }
        }
      }
    } catch { /* brak robots.txt = wolno */ }
    robotsCache.set(u.origin, rules);
  }
  const { disallow, allow } = robotsCache.get(u.origin);
  const p = u.pathname + u.search;
  const match = (r) => p.startsWith(r.replace(/\*.*$/, '').replace(/\$$/, ''));
  const d = disallow.filter(match).sort((a, b) => b.length - a.length)[0];
  const a = allow.filter(match).sort((x, y) => y.length - x.length)[0];
  return !d || (a && a.length >= d.length);
}

const SKIP_IMG = /logo|icon|avatar|gravatar|banner|baner|sprite|emoji|[/_.-]ads?[/_.-]|reklam|button|social|facebook|pinterest|twitter|instagram|placeholder|loader|spinner|header|footer|cookie|flaga-pl|arrow|strzalk|kategori|categor|sub-cat|glowna|zmalujemy|thumbnail-default|no-image/i;
const IMG_EXT = /\.(png|jpe?g|webp|gif)(\?.*)?$/i;

function attrs(tag) {
  const o = {};
  for (const m of tag.matchAll(/([a-zA-Z_:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) o[m[1].toLowerCase()] = m[3] ?? m[4];
  return o;
}

function biggestFromSrcset(srcset) {
  let best = null, bestW = 0;
  for (const part of srcset.split(',')) {
    const [u, d] = part.trim().split(/\s+/);
    const w = parseInt(d, 10) || 1;
    if (u && w >= bestW) { best = u; bestW = w; }
  }
  return best;
}

function decodeEntities(s = '') {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#8211;/g, '–')
    .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
}

const stripTags = (h = '') => decodeEntities(h.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const fileTitle = (u) => decodeURIComponent(u.split('/').pop().split('?')[0]).replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').replace(/\b\d{3,}\b/g, '').trim();
function niceTitle(t) {
  const s = t.replace(/kolorowank[aiy]?( do druku)?|colou?ring (page|sheet)s?|printable|free|do druku|dla dzieci|for kids|pobierz|download|pdf|darmow[aey]/gi, '')
    .replace(/\s+/g, ' ').replace(/^[\s\-–:]+|[\s\-–:]+$/g, '').slice(0, 50);
  return s ? s[0].toUpperCase() + s.slice(1) : 'Kolorowanka';
}

/** Przypisuje obrazek do kategorii po słowach kluczowych. */
function classify(text, cats) {
  const t = ` ${norm(text)} `;
  for (const c of cats) {
    for (const kw of c.keywords || []) {
      const k = norm(kw);
      if (!k) continue;
      // krótkie słowa – całe wyrazy (np. „car”, „kot”), dłuższe – początek wyrazu (np. „kwiat” → „kwiatek”)
      const ok = k.length <= 4
        ? new RegExp(` ${k}(s|y|i|e|a)? `).test(t)
        : t.includes(` ${k}`);
      if (ok) return c.id;
    }
  }
  return null;
}

async function fromWebsite(site, cats, cfg) {
  const out = [];
  const queue = [...site.start];
  const seenPages = new Set();
  const seenImgs = new Set();
  const seenPdfs = new Set();
  const pdfForImage = new Map();
  const origin = new URL(site.start[0]).origin;
  const include = site.include || [new URL(site.start[0]).pathname];
  // „match”: tylko podstrony, których adres pasuje (np. „lego”) – stamtąd obrazki trafiają
  // do kategorii „matchCategory”, choćby ich podpis nie mówił, co przedstawiają.
  const match = site.match ? new RegExp(site.match, 'i') : null;
  const matches = (u) => !match || match.test(decodeURIComponent(u.pathname + u.search));
  let pages = 0;

  while (queue.length && pages < (MAX_PAGES || site.maxPages || 40)) {
    const pageUrl = queue.shift().split('#')[0];
    if (seenPages.has(pageUrl)) continue;
    seenPages.add(pageUrl);
    if (!await robotsAllows(pageUrl)) { log(`   ⛔ robots.txt: ${pageUrl}`); continue; }
    let html;
    try {
      const res = await politeFetch(pageUrl, { headers: { Accept: 'text/html' } }, { delay: 1500 });
      if (!res.ok || !/html/.test(res.headers.get('content-type') || '')) continue;
      html = await res.text();
    } catch { continue; }
    pages++;
    const pageTitle = decodeEntities((html.match(/<title[^>]*>([^<]*)/i) || [])[1] || '');

    // podstrony do odwiedzenia
    for (const m of html.matchAll(/<a\s[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) {
      try {
        const u = new URL(decodeEntities(m[1]), pageUrl);
        if (u.origin !== origin || IMG_EXT.test(u.pathname)) continue;
        if (!include.some((p) => u.pathname.startsWith(p))) continue;
        if (!matches(u)) continue;
        if (/\/(tag|author|wp-admin|wp-login|feed|comment|szukaj|search|koszyk|cart|account|privacy|polityka|regulamin|kontakt|contact)/i.test(u.pathname)) continue;
        if (!seenPages.has(u.href)) queue.push(u.href);
      } catch { /* zły adres */ }
    }

    const addImage = (abs, altRaw) => {
      if (!IMG_EXT.test(new URL(abs).pathname) || SKIP_IMG.test(abs)) return null;
      const full = abs.replace(/-\d{2,4}x\d{2,4}(\.(png|jpe?g|webp|gif))/i, '$1');  // WordPress: pełny rozmiar
      if (seenImgs.has(full)) return full;
      seenImgs.add(full);
      const alt = decodeEntities(altRaw || '').trim();
      if (/kategori|categor/i.test(alt)) return null;            // banery kategorii
      const file = fileTitle(full);
      if (match && !pathMatches && !match.test(`${alt} ${file} ${full}`)) return null;   // wynik wyszukiwania spoza tematu
      if (blocked(`${alt} ${file} ${pageUrl.replace(origin, '')} ${pageTitle}`, cfg)) return null;
      out.push({
        id: `w-${hash(full)}`, cat: pickCat(`${alt} ${file} ${full}`),
        title: niceTitle(alt || file),
        thumb: abs, full, checkUrl: abs, referer: pageUrl, page: pageUrl,
        license: `© ${new URL(pageUrl).hostname.replace(/^www\./, '')} – do użytku domowego`,
        source: site.name,
      });
      return full;
    };
    if (match && !matches(new URL(pageUrl))) continue;               // strona spoza tematu – bez obrazków
    // temat w samym adresie strony (np. /kolorowanki-lego/) – wszystkie obrazki są z tematu;
    // strona wyszukiwania (?s=lego) – tylko te, których podpis lub plik pasuje
    const pathMatches = match && match.test(decodeURIComponent(new URL(pageUrl).pathname));   // np. /kolorowanki-lego/
    // do kategorii tematu tylko obrazki, które same mają temat w podpisie lub nazwie pliku –
    // strony pokazują obok „podobne kolorowanki” (np. zwykły wóz strażacki przy Lego City)
    const pickCat = (text) => (match && site.matchCategory && match.test(text) && site.matchCategory) || classify(text, cats) || classify(`${pageUrl.replace(origin, '')} ${pageTitle}`, cats) || site.defaultCategory || 'rozne';

    // obrazki
    for (const m of html.matchAll(/<img\s[^>]*>/gi)) {
      const a = attrs(m[0]);
      let src = a['data-lazy-src'] || a['data-src'] || a['data-original'] || a.src;
      const set = a['data-lazy-srcset'] || a['data-srcset'] || a.srcset;
      if (set) src = biggestFromSrcset(decodeEntities(set)) || src;
      if (!src || src.startsWith('data:')) continue;
      let abs;
      try { abs = new URL(decodeEntities(src), pageUrl).href; } catch { continue; }
      const w = parseInt(a.width, 10), h = parseInt(a.height, 10);
      if ((w && w < 120) || (h && h < 120)) continue;
      addImage(abs, a.alt || a.title);
    }

    // pliki PDF
    const pdfs = [];
    for (const m of html.matchAll(/<a\s[^>]*href\s*=\s*["']([^"']+\.pdf(\?[^"']*)?)["'][^>]*>([\s\S]{0,800}?)<\/a>/gi)) {
      try {
        const url = new URL(decodeEntities(m[1]), pageUrl).href;
        const same = pdfs.find((x) => x.url.split('?')[0] === url.split('?')[0]);
        if (same) same.inner += m[3]; else pdfs.push({ url, inner: m[3] });
      } catch { /* zły adres */ }
    }
    if (pdfs.length) {
      const meta = (prop) => decodeEntities((html.match(new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']+)`, 'i')) || [])[1] || '');
      const ogImage = meta('og:image');
      const ogTitle = meta('og:title') || pageTitle;
      for (const [i, p] of pdfs.entries()) {
        if (seenPdfs.has(p.url)) continue;
        seenPdfs.add(p.url);
        // obrazek w środku linku albo (dla jedynego PDF na stronie) główny obrazek strony
        const innerImg = (p.inner.match(/<img\s[^>]*>/i) || [])[0];
        let imgFull = null;
        if (innerImg) {
          const a = attrs(innerImg);
          const src = a['data-lazy-src'] || a['data-src'] || a.src;
          if (src && !src.startsWith('data:')) { try { imgFull = addImage(new URL(decodeEntities(src), pageUrl).href, a.alt || ogTitle); } catch { /* */ } }
        }
        if (!imgFull && ogImage && pdfs.length === 1 && i === 0) { try { imgFull = addImage(new URL(ogImage, pageUrl).href, ogTitle); } catch { /* */ } }
        if (imgFull) { pdfForImage.set(imgFull, p.url); continue; }
        // sam PDF – podgląd zrobi bot (pierwsza strona)
        const name = stripTags(p.inner) || fileTitle(p.url);
        if (blocked(`${name} ${pageTitle}`, cfg)) continue;
        out.push({
          id: `p-${hash(p.url)}`, cat: pickCat(`${name} ${fileTitle(p.url)}`),
          title: niceTitle(name.length > 3 && !/pobierz|download|pdf/i.test(name) ? name : fileTitle(p.url)),
          thumb: null, full: null, pdf: p.url, pdfOnly: true, renderPdf: true, referer: pageUrl, page: pageUrl,
          license: `© ${new URL(pageUrl).hostname.replace(/^www\./, '')} – do użytku domowego`,
          source: site.name,
        });
      }
    }
  }
  for (const it of out) if (!it.pdf && pdfForImage.has(it.full)) it.pdf = pdfForImage.get(it.full);
  log(`   ${site.name}: ${pages} stron, ${out.length} obrazków-kandydatów`);
  return out;
}

// ================================================================ Główna część
async function main() {
  const cfg = JSON.parse(await readFile(process.env.BOT_SOURCES || path.join(ROOT, 'bot', 'sources.json'), 'utf8'));
  const seed = JSON.parse(await readFile(path.join(ROOT, 'bot', 'seed.json'), 'utf8'));
  try { cache = JSON.parse(await readFile(CACHE, 'utf8')); } catch { cache = {}; }
  let old = { categories: [] };
  try { old = JSON.parse(await readFile(CATALOG, 'utf8')); } catch { /* pierwszy raz */ }
  const oldById = new Map(old.version === CATALOG_VERSION ? old.categories.map((c) => [c.id, c]) : []);

  const cats = cfg.categories;
  const byPriority = [...cats].sort((a, b) => (a.priority ?? 5) - (b.priority ?? 5));
  const candidates = new Map(cats.map((c) => [c.id, []]));
  const hadErrors = new Set();
  const active = (id) => !ONLY.length || ONLY.includes(id);

  // 1) strony WWW – najpierw, bo obrazki trafiają do różnych kategorii
  if (USE_WEB) {
    for (const site of cfg.web || []) {
      if (site.enabled === false) continue;
      if (SITES.length && !SITES.some((x) => site.name.toLowerCase().includes(x.toLowerCase()))) continue;
      log(`\n🌐 ${site.name}`);
      try {
        for (const it of await fromWebsite(site, byPriority, cfg)) {
          if (active(it.cat) && candidates.has(it.cat)) candidates.get(it.cat).push(it);
        }
      } catch (e) { log(`   ⚠️ ${site.name}: ${e.message}`); }
    }
  }

  // 2) Commons i Openverse – per kategoria
  for (const cat of cats) {
    if (!active(cat.id)) continue;
    log(`\n${cat.emoji} ${cat.name}`);
    if (USE_COMMONS) {
      const r = await fromCommons(cat, cfg);
      candidates.get(cat.id).push(...r.items);
      if (r.errors) hadErrors.add(cat.id);
    }
    if (USE_OPENVERSE) {
      const r = await fromOpenverse(cat, cfg);
      candidates.get(cat.id).push(...r.items);
    }
  }

  // 3) filtr czarno-biały i składanie katalogu
  const seen = new Set();
  const out = [];
  for (const cat of cats) {
    const items = [];
    const push = (it) => {
      if (seen.has(it.id) || items.length >= cfg.maxPerCategory) return;
      seen.add(it.id);
      const { checkUrl, referer, renderPdf, cat: _c, ...clean } = it;   // eslint-disable-line no-unused-vars
      items.push(clean);
    };
    for (const s of seed.filter((x) => x.category === cat.id)) {
      push({ id: `s-${path.basename(s.file, path.extname(s.file))}`, title: s.title, thumb: s.file, full: s.file, license: 'własne', source: 'Kolorowanki' });
    }

    if (active(cat.id)) {
      // na zmianę z różnych źródeł, żeby żadne nie zdominowało kategorii
      const groups = new Map();
      for (const it of candidates.get(cat.id)) {
        if (seen.has(it.id)) continue;
        const g = it.source.split(' /')[0];
        if (!groups.has(g)) groups.set(g, []);
        if (!groups.get(g).some((x) => x.id === it.id)) groups.get(g).push(it);
      }
      const lists = [...groups.values()];
      const mixed = [];
      for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) mixed.push(l[i]);

      let checked = 0;
      for (const it of mixed.slice(0, cfg.maxCandidatesPerCategory)) {
        if (items.length >= cfg.maxPerCategory) break;
        if (seen.has(it.id)) continue;
        const ok = await checkLineArt(it);
        checked++;
        if (ok) push(it);
        if (cacheDirty >= 50 && !DRY) { await writeFile(CACHE, JSON.stringify(cache)); cacheDirty = 0; }
      }
      log(`${cat.emoji} ${cat.name}: ${mixed.length} kandydatów, sprawdzono ${checked}, zostało ${items.length}`);
    }

    // kategoria pominięta albo źródło nie odpowiadało – zostaw poprzednie
    const prev = oldById.get(cat.id)?.items || [];
    if (!active(cat.id) || hadErrors.has(cat.id) || items.length < prev.length / 2) prev.forEach(push);

    out.push({ id: cat.id, name: cat.name, emoji: cat.emoji, items });
  }

  const catalog = {
    version: CATALOG_VERSION, generated: new Date().toISOString(),
    count: out.reduce((n, c) => n + c.items.length, 0), categories: out,
  };
  log(`\nFiltr: sprawdzono ${stats.checked} (z pamięci ${stats.cached}), czarno-białe ${stats.ok}, odrzucone ${stats.rejected}, błędy ${stats.failed}`);
  if (DRY) { log(`[--dry] razem ${catalog.count} kolorowanek – nic nie zapisuję`); return; }
  await writeFile(CACHE, JSON.stringify(cache));
  await writeFile(CATALOG, `${JSON.stringify(catalog, null, 1)}\n`);
  // usuń podglądy PDF, których nie ma już w katalogu
  if (!OUT_ARG) {
    const used = new Set(out.flatMap((c) => c.items.map((i) => i.thumb)));
    for (const f of await readdir(PREVIEWS).catch(() => [])) if (!used.has(`previews/${f}`)) await unlink(path.join(PREVIEWS, f));
  }
  log(`✅ Zapisano ${path.relative(ROOT, CATALOG)}: ${catalog.count} kolorowanek`);
}

main().catch((e) => { console.error(e); process.exit(1); });
