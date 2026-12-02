// One small logo per dealer (its own site icon), saved once to logos/<dealer-id>.webp and committed with the app.
// Phones load these from our own site, never from the dealer. A dealer with no usable icon simply shows a letter badge.
import fs from 'node:fs';
import path from 'node:path';
import { fetchImage } from './thumbs.mjs';

const LINK_RE = /<link\b[^>]*>/gi;
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')); return m ? (m[1] ?? m[2] ?? '').trim() : ''; };

/** Candidate icon URLs from a home page, best first (big touch icons, then png/jpg icons, then common fallbacks). */
export function iconCandidates(html, baseUrl) {
  const found = []; let m; LINK_RE.lastIndex = 0;
  while ((m = LINK_RE.exec(String(html ?? ''))) && found.length < 20) {
    const rel = attr(m[0], 'rel').toLowerCase(); const href = attr(m[0], 'href');
    if (!href || !/\bicon\b|apple-touch-icon/.test(rel)) continue;
    const size = parseInt((attr(m[0], 'sizes').match(/\d+/) || [0])[0], 10) || 0;
    let u; try { u = new URL(href, baseUrl); } catch { continue; }
    if (u.protocol !== 'https:') continue;
    if (/\.(svg|ico)(\?|$)/i.test(u.pathname)) continue; // the resizer can't read these safely
    found.push({ href: u.href, score: (rel.includes('apple-touch') ? 1000 : 0) + Math.min(size, 512) });
  }
  const origin = new URL(baseUrl).origin;
  const list = found.sort((a, b) => b.score - a.score).map((f) => f.href);
  for (const p of ['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png', '/favicon.png']) list.push(origin + p);
  return [...new Set(list)].slice(0, 5);
}

/** Save a logo for each dealer that doesn't have one yet (or all, with refresh). Returns { added, kept, none:[ids] }. */
export async function buildLogos({ dealers, web, resize, outDir, refresh = false, fetchImpl = fetch, allowPrivate = false }) {
  const stats = { added: 0, kept: 0, none: [] };
  fs.mkdirSync(outDir, { recursive: true });
  let i = 0;
  const worker = async () => {
    for (;;) {
      const d = dealers[i++]; if (!d) return;
      const dest = path.join(outDir, `${d.id}.webp`);
      if (!refresh && fs.existsSync(dest)) { stats.kept++; continue; }
      try {
        const home = await web.page(d.url);
        if (!home.ok) { stats.none.push(d.id); continue; }
        let done = false;
        for (const url of iconCandidates(home.body, home.finalUrl || d.url)) {
          const buf = await fetchImage(url, { fetchImpl, web, allowPrivate });
          if (!buf) continue;
          let out; try { out = await resize(buf); } catch { continue; }
          if (out && out.length < 20000) { fs.writeFileSync(dest, out); stats.added++; done = true; break; }
        }
        if (!done) stats.none.push(d.id);
      } catch { stats.none.push(d.id); }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return stats;
}
