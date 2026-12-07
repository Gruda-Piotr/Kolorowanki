/**
 * Czy obrazek to czarno-biała kolorowanka (kontury), a nie zdjęcie, kolorowy rysunek
 * albo cieniowany szkic? Ogląda piksele miniaturki.
 */
import sharp from 'sharp';

export const LIMITS = {
  minWhite: 0.55,   // kolorowanka to głównie białe tło
  maxColor: 0.005,  // prawie żadnych wyraźnie kolorowych pikseli (oczy, legenda „koloruj wg numerów”)
  maxTint: 0.02,    // ani jasnych, pastelowych barw (reklamy, sepia, kolorowe szkice)
  maxMid: 0.16,     // mało szarości (cieniowanie, zdjęcia)
  maxDark: 0.30,    // nie same czarne plamy / sylwetki
  minInk: 0.015,    // ale coś musi być narysowane
};

/** Zwraca udział pikseli: białych, ciemnych, szarych i kolorowych. */
export async function measure(buffer) {
  const { data, info } = await sharp(buffer, { failOn: 'none', limitInputPixels: 80e6 })
    .flatten({ background: '#ffffff' })
    .resize({ width: 300, height: 300, fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });

  const ch = info.channels;
  const n = data.length / ch;
  let white = 0, dark = 0, mid = 0, color = 0, tint = 0;
  for (let i = 0; i < data.length; i += ch) {
    const r = data[i], g = ch > 1 ? data[i + 1] : r, b = ch > 2 ? data[i + 2] : r;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = max - min;
    if (chroma > 48) color++;
    if (chroma > 25) tint++;
    if (lum >= 225) white++;
    else if (lum < 80) dark++;
    else mid++;
  }
  const r = (x) => Math.round(x * 1e4) / 1e4;
  return { white: r(white / n), dark: r(dark / n), mid: r(mid / n), color: r(color / n), tint: r(tint / n), ink: r(1 - white / n) };
}

export function isLineArt(m, L = LIMITS) {
  return m.white >= L.minWhite && m.color <= L.maxColor && (m.tint ?? 0) <= L.maxTint && m.mid <= L.maxMid && m.dark <= L.maxDark && m.ink >= L.minInk;
}
