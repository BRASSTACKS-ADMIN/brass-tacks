// One-time thumbnails: one tiny picture per caliber + brand + product line, saved next to the price files and hosted with the app.
// A picture is downloaded once and never again (existing files are kept), so phones never contact dealer sites for images.
import fs from 'node:fs';
import path from 'node:path';
import { isPrivateHost } from '../proxy/scrape.js';
import { slug } from './calibers.js';
import { ALL_CALIBERS } from '../lib.js';
import { BOT_UA } from './web.js';

export const MAX_DOWNLOAD = 1_500_000;   // bytes a dealer picture may be before we give up
export const MAX_THUMB = 30_000;         // bytes a finished thumbnail may be
export const MAX_PER_RUN = 1000;          // new pictures fetched per run (the rest come on later runs)
const KEY_OK = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** What kind of picture is this, judged by its first bytes (never by what the server claims). */
export function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('latin1', 0, 3) === 'GIF') return 'gif';
  return null; // SVG, HTML and anything else is refused
}

/** Download one picture politely: https only, no private networks, redirects checked, size capped. */
export async function fetchImage(url, { fetchImpl = fetch, web = null, allowPrivate = false, ua = BOT_UA } = {}) {
  let cur; try { cur = new URL(url); } catch { return null; }
  for (let i = 0; i < 4; i++) {
    if (cur.protocol !== 'https:' && !(allowPrivate && cur.protocol === 'http:')) return null;
    if (!allowPrivate && isPrivateHost(cur.hostname)) return null;
    if (web && !(await web.permitted(cur.href))) return null;
    const go = async () => fetchImpl(cur.href, { redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { 'User-Agent': ua, Accept: 'image/*' } });
    let res; try { res = await (web ? web.gate.run(cur.host, go) : go()); } catch { return null; }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { cur = new URL(res.headers.get('location'), cur); continue; }
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') || 0); if (len > MAX_DOWNLOAD) return null;
    const buf = Buffer.from(await res.arrayBuffer()); if (buf.length > MAX_DOWNLOAD) return null;
    return sniffImage(buf) ? buf : null;
  }
  return null;
}

/** Real resizer (needs the `sharp` package, installed by the workflow). Returns null when it isn't available. */
export async function makeResizer() {
  try {
    const sharp = (await import('sharp')).default;
    return async (buf) => sharp(buf, { limitInputPixels: 40_000_000 }).rotate().resize(96, 96, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 70 }).toBuffer();
  } catch { return null; }
}

const walk = (dir) => { const out = []; if (!fs.existsSync(dir)) return out; for (const d of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, d.name); if (d.isDirectory()) out.push(...walk(p)); else out.push(p); } return out; };

/** Which thumbnails exist for each caliber folder: { '9mm': ['federal-american-eagle', …] } */
export function listThumbs(root) {
  const out = {};
  for (const f of walk(path.join(root, 'thumbs'))) {
    const rel = path.relative(path.join(root, 'thumbs'), f).split(path.sep).join('/');
    const m = rel.match(/^([a-z0-9-]+)\/([a-z0-9-]+)\.webp$/); if (m) (out[m[1]] ||= []).push(m[2]);
  }
  for (const k of Object.keys(out)) out[k].sort();
  return out;
}

/**
 * candidates: { '9mm': { '9mm/federal-american-eagle': 'https://…jpg', … } }.
 * Keeps every thumbnail already in prevDir, downloads only the missing ones, writes outDir/thumbs/<caliber>/<brand-line>.webp.
 */
export async function buildThumbs({ candidates, prevDir = null, outDir, web = null, resize, blocklist = [], fetchImpl = fetch, allowPrivate = false, maxNew = MAX_PER_RUN }) {
  const stats = { kept: 0, added: 0, skipped: 0, failed: 0, blocked: 0 };
  fs.mkdirSync(path.join(outDir, 'thumbs'), { recursive: true });
  if (prevDir && path.resolve(prevDir) !== path.resolve(outDir)) {
    for (const f of walk(path.join(prevDir, 'thumbs'))) {
      const rel = path.relative(path.join(prevDir, 'thumbs'), f).split(path.sep).join('/');
      if (!/^[a-z0-9-]+\/[a-z0-9-]+\.webp$/.test(rel) || fs.statSync(f).size > MAX_THUMB) continue;
      const dest = path.join(outDir, 'thumbs', rel); if (!fs.existsSync(dest)) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(f, dest); }
    }
  }
  const have = (key) => fs.existsSync(path.join(outDir, 'thumbs', `${key}.webp`));
  const block = new Set(blocklist);
  let added = 0;
  if (resize) for (const [cal, map] of Object.entries(candidates || {})) {
    for (const [key, url] of Object.entries(map || {})) {
      if (!KEY_OK.test(key) || key.split('/')[0] !== slug(cal)) { stats.skipped++; continue; }
      if (block.has(key)) { stats.blocked++; continue; }
      if (have(key)) { stats.kept++; continue; }
      if (added >= maxNew) { stats.skipped++; continue; }
      try {
        const raw = await fetchImage(url, { fetchImpl, web, allowPrivate });
        const out = raw ? await resize(raw) : null;
        if (!out || out.length > MAX_THUMB || out.length < 50) { stats.failed++; continue; }
        const dest = path.join(outDir, 'thumbs', `${key}.webp`); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, out);
        added++; stats.added++;
      } catch { stats.failed++; }
    }
  }
  // a thumbnail on the block list is removed even if it was saved earlier
  for (const key of block) { const f = path.join(outDir, 'thumbs', `${key}.webp`); if (KEY_OK.test(key) && fs.existsSync(f)) fs.rmSync(f); }
  return { th: listThumbs(outDir), stats };
}

/** Put each caliber's thumbnail list into its price file (`th`), so the app knows which pictures exist. */
export function attachThumbs(files, th) {
  for (const cal of ALL_CALIBERS) { const f = files[`${slug(cal)}.json`]; if (f) f.th = th[slug(cal)] || []; }
  return files;
}
