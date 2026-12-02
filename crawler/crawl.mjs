// Hourly price crawl. Reads crawler/pages.json, fetches the pages for every caliber that is due, keeps only IN-STOCK items
// for the right caliber, and writes one small file per caliber (data/<caliber>.json) plus data/index.json.
//   node crawler/crawl.mjs                     # whatever is due this hour (UTC)
//   node crawler/crawl.mjs --all               # every caliber now
//   node crawler/crawl.mjs --calibers "9mm,.22 LR"
//   node crawler/crawl.mjs --out data --prev data
import fs from 'node:fs';
import path from 'node:path';
import { DEALERS } from '../catalog.js';
import { detectCaliber, parseRounds, thumbKey } from '../lib.js';
import { cleanProduct } from '../links.js';
import { ALL_CALIBERS } from '../lib.js';
import { dueCalibers, slug, tierOf } from './calibers.js';
import { makeWeb } from './web.js';
import { buildThumbs, attachThumbs, makeResizer } from './thumbs.mjs';

export const FORMAT = 1;
const KEEP_OLD_MS = 24 * 3600 * 1000;     // if a dealer page fails, keep its last prices for up to a day (marked old)
const PER_PAGE_CAP = 300;

/** Turn one scraped page into compact, validated items for one caliber. In-stock only. */
export function itemsFromPage(dealer, cal, pageUrl, products, imgs = null) {
  const homes = [dealer.url, pageUrl];
  const out = [];
  for (const raw of products || []) {
    if (raw?.inStock === false) continue;                                  // out of stock: never listed
    const p = cleanProduct(raw, homes, pageUrl);
    if (!p || p.currency !== 'USD') continue;
    if (detectCaliber(p.name) !== cal) continue;                           // wrong caliber on a mixed page
    const r = parseRounds(p.name);
    if (imgs) { const k = thumbKey(p.name, cal); if (k && !imgs.has(k) && typeof raw.image === 'string' && /^https:\/\//i.test(raw.image)) imgs.set(k, raw.image); }
    out.push({ d: dealer.id, n: p.name, u: p.url, p: p.priceCents, ...(r ? { r } : {}), ...(p.inStock === true ? { s: 1 } : {}) });
    if (out.length >= PER_PAGE_CAP) break;
  }
  return out;
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const validPrev = (j, cal) => j && j.format === FORMAT && j.caliber === cal && Array.isArray(j.items) && j.dealers && typeof j.dealers === 'object';

/**
 * Crawl the due calibers. `pages` = crawler/pages.json content. Returns { files: {name: object}, report }.
 * Nothing is written here (so it is easy to test); the command line below writes the files.
 */
export async function crawl({ pages, web, calibers, prevDir = null, now = new Date(), concurrency = 12, dealers = DEALERS }) {
  const byId = new Map(dealers.map((d) => [d.id, d]));
  const files = {}; const report = { calibers: {}, failed: [], skippedRobots: 0 };
  const tasks = [];
  for (const cal of calibers) for (const [id, map] of Object.entries(pages.dealers || {})) for (const url of map?.[cal] || []) if (byId.has(id)) tasks.push({ cal, d: byId.get(id), url });
  const results = new Map(); // cal -> { items:[], dealers:{id:{ok,at,old?}} }
  for (const cal of calibers) results.set(cal, { items: [], dealers: {}, imgs: new Map() });
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length || 1) }, async () => {
    for (;;) {
      const t = tasks[i++]; if (!t) return;
      const R = results.get(t.cal);
      let r; try { r = await web.scrape(t.url); } catch (e) { r = { ok: false, error: 'exception', message: String(e?.message || e) }; }
      const slot = (R.dealers[t.d.id] ||= { ok: false, at: now.toISOString(), pages: 0, okPages: 0 });
      slot.pages++;
      if (r.ok) { slot.ok = true; slot.okPages++; R.items.push(...itemsFromPage(t.d, t.cal, r.finalUrl || t.url, r.products, R.imgs)); }
      else { if (r.error === 'robots') report.skippedRobots++; report.failed.push({ cal: t.cal, dealer: t.d.id, url: t.url, error: r.error }); slot.error = r.error; }
    }
  }));
  for (const cal of calibers) {
    const R = results.get(cal);
    const prev = prevDir ? readJson(path.join(prevDir, `${slug(cal)}.json`)) : null;
    // dealers that failed this time (or had no result) keep yesterday's prices, marked old, for up to a day
    if (validPrev(prev, cal)) {
      for (const [id, meta] of Object.entries(prev.dealers)) {
        const now0 = R.dealers[id];
        if (now0?.ok) continue;
        const age = now.getTime() - Date.parse(meta.firstOld || meta.at || 0);
        if (!Number.isFinite(age) || age > KEEP_OLD_MS) continue;
        const keep = prev.items.filter((x) => x.d === id).map((x) => ({ ...x, o: 1 }));
        if (keep.length) { R.items.push(...keep); R.dealers[id] = { ...(now0 || {}), ok: false, old: true, at: meta.at, firstOld: meta.firstOld || meta.at }; }
      }
    }
    const seen = new Set(); const items = [];
    for (const it of R.items) { const k = `${it.d}|${it.u}|${it.n}`; if (!seen.has(k)) { seen.add(k); items.push(it); } }
    items.sort((a, b) => a.d.localeCompare(b.d) || a.p - b.p);
    // Safety net: if nearly everything vanished at once (a network problem, not real sell-outs), keep yesterday's file for up to a day.
    if (validPrev(prev, cal) && prev.items.length >= 50 && items.length < prev.items.length * 0.3 && now.getTime() - Date.parse(prev.updated) < KEEP_OLD_MS) {
      files[`${slug(cal)}.json`] = { ...prev, held: true }; report.calibers[cal] = { items: prev.items.length, dealers: Object.values(prev.dealers).filter((d) => d.ok).length, tier: tierOf(cal), held: true }; continue;
    }
    files[`${slug(cal)}.json`] = { format: FORMAT, caliber: cal, updated: now.toISOString(), dealers: R.dealers, items };
    report.calibers[cal] = { items: items.length, dealers: Object.values(R.dealers).filter((d) => d.ok).length, tier: tierOf(cal) };
  }
  const candidates = {}; for (const [cal, R] of results) candidates[cal] = Object.fromEntries(R.imgs);
  return { files, report, candidates };
}

/** index.json: every caliber that has a file, with counts and when it was last refreshed. */
export function buildIndex(dir, now = new Date()) {
  const calibers = [];
  for (const cal of ALL_CALIBERS) {
    const j = readJson(path.join(dir, `${slug(cal)}.json`));
    if (!j || j.format !== FORMAT || j.caliber !== cal) continue;
    calibers.push({ name: cal, slug: slug(cal), items: j.items.length, dealers: Object.values(j.dealers).filter((d) => d.ok).length, updated: j.updated, tier: tierOf(cal) });
  }
  const withPrices = new Set();
  for (const cal of calibers) { const j = readJson(path.join(dir, `${cal.slug}.json`)); for (const [id, v] of Object.entries(j?.dealers || {})) if (v.ok) withPrices.add(id); }
  return { format: FORMAT, updated: now.toISOString(), calibers, dealers: [...withPrices].sort() };
}

// ---------------- command line ----------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : null; };
  const out = arg('out') || 'data'; const prev = arg('prev') || out;
  const pagesFile = arg('pages') || new URL('./pages.json', import.meta.url);
  const pages = readJson(pagesFile);
  if (!pages) { console.error('crawler/pages.json is missing. Run: node crawler/discover.mjs'); process.exit(2); }
  const only = arg('calibers') ? arg('calibers').split(',').map((s) => s.trim()) : null;
  const calibers = dueCalibers(new Date(), { all: process.argv.includes('--all'), only });
  const web = makeWeb({ allowPrivate: process.env.ALLOW_PRIVATE === '1' });
  const t0 = Date.now();
  const { files, report, candidates } = await crawl({ pages, web, calibers, prevDir: prev });
  let thumbNote = '';
  if (!process.argv.includes('--no-thumbs')) {
    const resize = await makeResizer();
    const block = readJson(new URL('./thumbs-block.json', import.meta.url)) || [];
    const { th, stats } = await buildThumbs({ candidates, prevDir: prev, outDir: out, web, resize, blocklist: block, allowPrivate: process.env.ALLOW_PRIVATE === '1' });
    // calibers not crawled this run keep the list they had; crawled ones get the current folder listing
    attachThumbs(files, th);
    thumbNote = resize ? `Thumbnails: ${stats.added} new, ${stats.kept} already saved, ${stats.failed} failed` : 'Thumbnails skipped (the "sharp" package is not installed)';
  }
  fs.mkdirSync(out, { recursive: true });
  for (const [name, obj] of Object.entries(files)) fs.writeFileSync(path.join(out, name), JSON.stringify(obj));
  // calibers that weren't due this run keep their last file (copied across when the output folder is a fresh one)
  if (path.resolve(prev) !== path.resolve(out) && fs.existsSync(prev)) for (const f of fs.readdirSync(prev)) if (/^[a-z0-9-]+\.json$/.test(f) && f !== 'index.json' && !fs.existsSync(path.join(out, f))) fs.copyFileSync(path.join(prev, f), path.join(out, f));
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(buildIndex(out)));
  if (thumbNote) console.log(thumbNote);
  console.log(`Crawled ${calibers.length} calibers in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  for (const [c, r] of Object.entries(report.calibers)) console.log(`  ${c.padEnd(14)} ${String(r.items).padStart(5)} in-stock items from ${r.dealers} dealers`);
  if (report.failed.length) console.log(`${report.failed.length} page(s) failed (details in the log above are summarised by error): ${[...new Set(report.failed.map((f) => f.error))].join(', ')}`);
}
