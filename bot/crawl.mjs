#!/usr/bin/env node
/**
 * Bot kolorowanek: przeszukuje internet i buduje katalog app/catalog.json.
 *
 * Źródła:
 *  1. Wikimedia Commons (domyślne) – tylko pliki na wolnych licencjach (domena publiczna, CC0, CC BY, CC BY-SA),
 *     z autorem i licencją zapisanymi w katalogu.
 *  2. Wybrane strony WWW (opcjonalne, sekcja "web" w sources.json) – z poszanowaniem robots.txt.
 *  3. Własne kolorowanki z app/pages (seed.json) – zawsze dostępne, także offline.
 *
 * Uruchomienie:  node bot/crawl.mjs [--dry] [--only=zwierzeta,flagi]
 * Wymaga Node 18+ (wbudowany fetch). Bez zależności.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'app');
const CATALOG = path.join(APP, 'catalog.json');
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const UA = process.env.BOT_USER_AGENT
  || 'KolorowankiBot/1.0 (non-commercial coloring-page app for kids; respects robots.txt)';

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);

const FULL_W = 1280;   // szerokość do druku
const THUMB_W = 330;   // szerokość miniaturki
const DELAY_MS = Number(process.env.BOT_DELAY_MS || 1500);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);
const log = (...a) => console.log(...a);

// ---------------------------------------------------------------- HTTP z ponawianiem
let lastRequest = 0;
async function politeFetch(url, opts = {}, attempt = 1) {
  const wait = lastRequest + DELAY_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  let res;
  try {
    res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
  } catch (e) {
    if (attempt >= 5) throw e;
    await sleep(2000 * 2 ** attempt);
    return politeFetch(url, opts, attempt + 1);
  }
  if ((res.status === 429 || res.status >= 500) && attempt < 6) {
    const ra = Number(res.headers.get('retry-after')) || 0;
    const backoff = Math.max(ra * 1000, 5000 * 2 ** (attempt - 1));
    log(`   … ${res.status}, czekam ${Math.round(backoff / 1000)} s`);
    await sleep(backoff);
    return politeFetch(url, opts, attempt + 1);
  }
  return res;
}

async function commons(params) {
  const qs = new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params });
  const res = await politeFetch(`${COMMONS_API}?${qs}`);
  if (!res.ok) throw new Error(`Commons HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`Commons: ${json.error.code} ${json.error.info}`);
  return json;
}

// ---------------------------------------------------------------- Commons
const IMAGE_PROPS = {
  prop: 'imageinfo|categories',
  iiprop: 'url|mime|size|sha1|extmetadata',
  iiurlwidth: String(FULL_W),
  iiextmetadatafilter: 'LicenseShortName|Artist|ObjectName',
  cllimit: 'max',
};
const COLORING_RE = /colou?ring|line ?art|outline|malbuch|kolorowan|coloriage|colorear|color our collections/i;
const OK_MIME = new Set(['image/png', 'image/jpeg', 'image/svg+xml', 'image/gif', 'image/webp', 'application/pdf']);

function stripHtml(s = '') {
  return s.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function licenseOk(lic, cfg) {
  const l = (lic || '').toLowerCase();
  return !!l && cfg.allowedLicenses.some((a) => l.startsWith(a) || l === a);
}

function thumbFrom(fullUrl) {
  // .../thumb/a/ab/Plik.png/1280px-Plik.png  ->  .../330px-Plik.png
  return fullUrl.includes(`/${FULL_W}px-`) ? fullUrl.replace(`/${FULL_W}px-`, `/${THUMB_W}px-`) : fullUrl;
}

/** Zamienia stronę z API Commons na pozycję katalogu (albo null, jeśli się nie nadaje). */
function toItem(page, plTitle, cfg, { requireColoringHint, titleMode }) {
  const ii = page.imageinfo?.[0];
  if (!ii || !OK_MIME.has(ii.mime)) return null;
  if (Math.max(ii.width, ii.height) < 400) return null;              // za małe do druku
  const ratio = ii.width / ii.height;
  if (ratio > 2.2 || ratio < 0.33) return null;                       // dziwne proporcje (paski, banery)

  const meta = ii.extmetadata || {};
  const license = stripHtml(meta.LicenseShortName?.value);
  if (!licenseOk(license, cfg)) return null;

  const cats = (page.categories || []).map((c) => c.title).join(' | ');
  const text = `${page.title} ${cats}`.toLowerCase();
  if (cfg.blockedWords.some((w) => text.includes(w))) return null;
  if (requireColoringHint && !COLORING_RE.test(`${page.title} ${cats}`)) return null;

  const full = (ii.thumburl || ii.url).split('?')[0];          // bez parametrów śledzących
  const name = page.title.replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '')
    .replace(/\s*\([^)]*colou?r[^)]*\)/gi, '').replace(/[_-]+/g, ' ').trim();
  return {
    id: `c-${ii.sha1 ? ii.sha1.slice(0, 12) : hash(page.title)}`,
    title: titleMode === 'prefix' ? `${plTitle}: ${name}` : (plTitle || name),
    thumb: thumbFrom(full),
    full,
    page: ii.descriptionurl,
    license,
    author: stripHtml(meta.Artist?.value).slice(0, 120) || undefined,
    source: 'Wikimedia Commons',
  };
}

async function commonsSearch(query, limit) {
  const json = await commons({
    action: 'query', generator: 'search', gsrsearch: query, gsrnamespace: '6', gsrlimit: String(limit), ...IMAGE_PROPS,
  });
  return json.query?.pages || [];
}

async function commonsCategory(name, depth, limit, seen = new Set()) {
  if (seen.has(name)) return [];
  seen.add(name);
  const pages = [];
  let cont = {};
  do {
    const json = await commons({
      action: 'query', generator: 'categorymembers', gcmtitle: `Category:${name}`, gcmtype: 'file',
      gcmlimit: '50', ...IMAGE_PROPS, ...cont,
    });
    pages.push(...(json.query?.pages || []));
    cont = json.continue || null;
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

async function crawlCommons(cat, cfg) {
  const items = [];
  const src = cat.commons || {};
  const add = (pages, pl, opts) => {
    for (const p of pages) {
      const it = toItem(p, pl, cfg, opts);
      if (it) items.push(it);
    }
  };

  for (const c of src.categories || []) {
    try {
      const pages = await commonsCategory(c.name, c.depth ?? 0, cfg.maxPerCategory);
      add(pages, c.pl, { requireColoringHint: false, titleMode: 'prefix' });
      log(`   kategoria „${c.name}”: ${pages.length} plików`);
    } catch (e) { log(`   ⚠️ kategoria „${c.name}”: ${e.message}`); items.errors = true; }
  }

  for (const s of src.search || []) {
    try {
      // 1) dokładnie: tylko z drzewa „Coloring pages”, 2) szerzej: wszystko z podpowiedzią „coloring/line art”.
      const precise = await commonsSearch(`incategory:"Coloring pages" ${s.q}`, cfg.perQueryLimit);
      add(precise, s.pl, { requireColoringHint: false });
      const broad = await commonsSearch(`${s.q} coloring page filetype:bitmap|drawing`, cfg.perQueryLimit);
      add(broad, s.pl, { requireColoringHint: true });
      log(`   szukaj „${s.q}”: ${precise.length} + ${broad.length} wyników`);
    } catch (e) { log(`   ⚠️ szukaj „${s.q}”: ${e.message}`); items.errors = true; }
  }
  return items;
}

// ---------------------------------------------------------------- Strony WWW (opcjonalne)
const robotsCache = new Map();
async function robotsAllows(url) {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    let rules = [];
    try {
      const res = await politeFetch(`${u.origin}/robots.txt`);
      if (res.ok) {
        let applies = false;
        for (const raw of (await res.text()).split('\n')) {
          const line = raw.replace(/#.*/, '').trim();
          const [k, ...rest] = line.split(':');
          const v = rest.join(':').trim();
          if (/^user-agent$/i.test(k)) applies = v === '*' || /kolorowanki/i.test(v);
          else if (applies && /^disallow$/i.test(k) && v) rules.push(v);
        }
      }
    } catch { /* brak robots.txt = wolno */ }
    robotsCache.set(u.origin, rules);
  }
  return !robotsCache.get(u.origin).some((r) => u.pathname.startsWith(r));
}

async function crawlWeb(entry) {
  const items = [];
  const re = new RegExp(entry.linkPattern || '\\.(png|jpe?g)$', 'i');
  for (const pageUrl of entry.pages || []) {
    try {
      if (!await robotsAllows(pageUrl)) { log(`   ⛔ robots.txt nie pozwala: ${pageUrl}`); continue; }
      const res = await politeFetch(pageUrl);
      if (!res.ok) { log(`   ⚠️ ${pageUrl}: HTTP ${res.status}`); continue; }
      const html = await res.text();
      const links = new Set();
      for (const m of html.matchAll(/(?:href|src|data-src)\s*=\s*["']([^"']+)["']/gi)) {
        try {
          const abs = new URL(m[1], pageUrl).href;
          if (re.test(new URL(abs).pathname)) links.add(abs);
        } catch { /* zły URL */ }
      }
      for (const link of links) {
        const name = decodeURIComponent(link.split('/').pop()).replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');
        items.push({
          id: `w-${hash(link)}`, title: name.slice(0, 60), thumb: link, full: link, page: pageUrl,
          license: entry.license || 'zobacz stronę źródłową', source: new URL(pageUrl).hostname,
        });
      }
      log(`   ${pageUrl}: ${links.size} obrazków`);
    } catch (e) { log(`   ⚠️ ${pageUrl}: ${e.message}`); }
  }
  return items;
}

// ---------------------------------------------------------------- Główna część
async function main() {
  const cfg = JSON.parse(await readFile(path.join(ROOT, 'bot', 'sources.json'), 'utf8'));
  const seed = JSON.parse(await readFile(path.join(ROOT, 'bot', 'seed.json'), 'utf8'));
  let old = { categories: [] };
  try { old = JSON.parse(await readFile(CATALOG, 'utf8')); } catch { /* pierwszy raz */ }
  const oldById = new Map(old.categories.map((c) => [c.id, c]));

  const seen = new Set();   // ta sama kolorowanka nie trafi do dwóch kategorii
  const out = [];

  for (const cat of cfg.categories) {
    const items = [];
    const push = (it) => { if (!seen.has(it.id)) { seen.add(it.id); items.push(it); } };

    for (const s of seed.filter((x) => x.category === cat.id)) {
      push({ id: `s-${path.basename(s.file, path.extname(s.file))}`, title: s.title, thumb: s.file, full: s.file, license: 'własne', source: 'Kolorowanki' });
    }

    const skip = ONLY.length && !ONLY.includes(cat.id);
    let errors = false;
    if (!skip) {
      log(`\n${cat.emoji} ${cat.name}`);
      const found = await crawlCommons(cat, cfg);
      errors ||= !!found.errors;
      for (const w of cfg.web || []) if (w.enabled && w.category === cat.id) found.push(...await crawlWeb(w));
      for (const it of found) { if (items.length >= cfg.maxPerCategory) break; push(it); }
    }

    // Gdy coś poszło nie tak (lub kategoria pominięta) – zachowaj to, co było w starym katalogu.
    const prev = oldById.get(cat.id)?.items || [];
    if (skip || errors || items.length < prev.length / 2) {
      for (const it of prev) { if (items.length >= cfg.maxPerCategory) break; push(it); }
    }

    log(`   → ${items.length} kolorowanek`);
    out.push({ id: cat.id, name: cat.name, emoji: cat.emoji, color: cat.color, items });
  }

  const catalog = { generated: new Date().toISOString(), count: out.reduce((n, c) => n + c.items.length, 0), categories: out };
  if (DRY) { log(`\n[--dry] razem ${catalog.count} kolorowanek – nic nie zapisuję`); return; }
  await writeFile(CATALOG, `${JSON.stringify(catalog, null, 1)}\n`);
  log(`\n✅ Zapisano ${path.relative(ROOT, CATALOG)}: ${catalog.count} kolorowanek`);
}

main().catch((e) => { console.error(e); process.exit(1); });
