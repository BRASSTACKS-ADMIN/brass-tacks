// Downloads the price files that are currently published, so a run that only refreshes some calibers keeps the rest.
// Usage: node crawler/fetch-prev.mjs --base https://you.github.io/brass-tacks/data/ --out prev
// A missing or unreachable site is fine (first run): the folder is simply left empty.
import fs from 'node:fs';
import path from 'node:path';
import { ALL_CALIBERS } from '../lib.js';
import { slug } from './calibers.js';
import { MAX_THUMB, sniffImage } from './thumbs.mjs';

const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : null; };
export async function fetchPrev(base, out, fetchImpl = fetch) {
  fs.mkdirSync(out, { recursive: true });
  if (!base) return 0;
  const b = base.endsWith('/') ? base : `${base}/`; let n = 0;
  const get = async (name) => {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
      const r = await fetchImpl(`${b}${name}`, { signal: ctl.signal, headers: { 'Cache-Control': 'no-cache' } }).finally(() => clearTimeout(t));
      if (!r.ok) return false; const text = await r.text(); JSON.parse(text);
      fs.writeFileSync(path.join(out, name), text); return true;
    } catch { return false; }
  };
  const queue = [...ALL_CALIBERS.map((c) => `${slug(c)}.json`), 'promos.json', 'memory.json']; const worker = async () => { for (let f = queue.shift(); f; f = queue.shift()) if (await get(f)) n++; };
  await Promise.all(Array.from({ length: 6 }, worker));
  // pictures already saved last time (so they are never downloaded from dealers again)
  const jobs = [];
  for (const f of fs.readdirSync(out).filter((x) => /^[a-z0-9-]+\.json$/.test(x))) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(out, f), 'utf8')); } catch { continue; }
    const dir = f.replace(/\.json$/, '');
    for (const k of Array.isArray(j?.th) ? j.th : []) if (typeof k === 'string' && /^[a-z0-9-]+$/.test(k)) jobs.push([dir, k]);
  }
  const getThumb = async ([dir, k]) => {
    try {
      const r = await fetchImpl(`${b}thumbs/${dir}/${k}.webp`, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) return; const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > MAX_THUMB || sniffImage(buf) !== 'webp') return;
      fs.mkdirSync(path.join(out, 'thumbs', dir), { recursive: true }); fs.writeFileSync(path.join(out, 'thumbs', dir, `${k}.webp`), buf);
    } catch { /* a missing picture is simply fetched again later */ }
  };
  const q = [...jobs]; await Promise.all(Array.from({ length: 8 }, async () => { for (let t = q.shift(); t; t = q.shift()) await getThumb(t); }));
  return n;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const n = await fetchPrev(arg('base'), arg('out') || 'prev');
  console.log(`Restored ${n} previous price file${n === 1 ? '' : 's'}.`);
}
