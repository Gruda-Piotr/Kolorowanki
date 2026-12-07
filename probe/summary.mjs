// Podsumowanie próbnego przebiegu: ile obrazków z każdego źródła przeszło filtr + przykłady.
import { readFile } from 'node:fs/promises';
const d = JSON.parse(await readFile(process.argv[2], 'utf8'));
const by = new Map();
for (const c of d.categories) for (const i of c.items) {
  const k = i.source || '?';
  if (!by.has(k)) by.set(k, []);
  by.get(k).push({ cat: c.id, t: i.title, u: i.thumb, pdf: !!i.pdf });
}
for (const [k, v] of by) {
  console.log(`### ${k}: ${v.length}`);
  for (const x of v.slice(0, 6)) console.log(`   ${x.cat} | ${x.t} | ${x.u}${x.pdf ? ' [PDF]' : ''}`);
}
