// Finds each dealer's ammo page for each caliber, verifies it really lists that caliber, and writes crawler/pages.json
// (a plain file you can read and correct by hand) plus crawler/coverage.json (what worked, what didn't).
//   node crawler/discover.mjs                 # hot + warm calibers, all dealers, keeps pages already verified
//   node crawler/discover.mjs --dealer ammoasap --calibers "9mm,.22 LR" --refresh
import fs from 'node:fs';
import { DEALERS } from '../catalog.js';
import { detectCaliber, ALL_CALIBERS } from '../lib.js';
import { aliasesFor, mentions, norm } from './calibers.js';
import { makeWeb } from './web.js';
import { safeLink } from '../links.js';
import { buildLogos } from './logos.mjs';
import { makeResizer } from './thumbs.mjs';

const LINK_RE = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
const strip = (h) => h.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** Same-site links on a page: [{ href, text }]. Product pages, carts, accounts and files are left out. */
export function extractLinks(html, baseUrl) {
  const out = new Map(); let m; let n = 0;
  const base = new URL(baseUrl);
  LINK_RE.lastIndex = 0;
  while ((m = LINK_RE.exec(String(html ?? ''))) && n++ < 6000) {
    const raw = (m[1] ?? m[2] ?? '').trim();
    if (!raw || /^(#|javascript:|mailto:|tel:)/i.test(raw)) continue;
    let u; try { u = new URL(raw, base); } catch { continue; }
    if (!safeLink(u.href, [baseUrl])) continue;                       // only the dealer's own site
    if (/\.(jpe?g|png|gif|svg|webp|pdf|zip|css|js)(\?|$)/i.test(u.pathname)) continue;
    if (/\/(cart|checkout|account|login|register|wishlist|blog|news|pages|policies|contact|about)\b/i.test(u.pathname)) continue;
    if (/\/products?\/[^/]+\/?$/i.test(u.pathname)) continue;      // a single product page, not a category
    u.hash = ''; const href = u.href;
    if (!out.has(href)) out.set(href, { href, text: strip(m[3]).slice(0, 120) });
  }
  return [...out.values()];
}

const score = (l) => {
  const p = new URL(l.href).pathname.toLowerCase();
  let s = 0;
  if (/\/collections\/|\/product-category\/|\/category\/|\/shop\/|\/ammo|\/ammunition|\.html$/.test(p)) s += 3;
  if (/ammo|ammunition|rounds|bulk|case/.test(p + ' ' + l.text.toLowerCase())) s += 2;
  if (new URL(l.href).search) s -= 2;
  s -= p.split('/').filter(Boolean).length * 0.2; // shallower first
  return s;
};

/** Pages a dealer commonly uses, by platform. Used only when its menu doesn't link a caliber. */
export function guessUrls(origin, html, alias) {
  const a = alias.replace(/^-|-$/g, '');
  const shopify = /cdn\.shopify\.com|myshopify\.com|Shopify\.shop/i.test(html);
  const woo = /woocommerce|wp-content/i.test(html);
  if (shopify) return [`${origin}/collections/${a}`, `${origin}/collections/${a}-ammo`, `${origin}/collections/${a}-ammunition`];
  if (woo) return [`${origin}/product-category/ammo/${a}/`, `${origin}/product-category/ammunition/${a}/`, `${origin}/product-category/${a}/`];
  return [`${origin}/${a}-ammo.html`, `${origin}/ammo/${a}`, `${origin}/ammunition/${a}`, `${origin}/${a}-ammo`];
}

/** Does this page really list that caliber? ≥3 matching in-stock-or-not products (or half of them). */
export function pageMatches(products, cal) {
  const hits = products.filter((p) => detectCaliber(p.name) === cal).length;
  return hits >= 3 || (hits >= 2 && hits / products.length >= 0.5);
}

export async function discoverDealer(dealer, calibers, web, { existing = {}, refresh = false, maxCandidates = 3 } = {}) {
  const result = { pages: { ...existing }, tried: 0, status: 'ok', note: '' };
  const home = await web.page(dealer.url);
  if (!home.ok) { result.status = home.error === 'robots' ? 'robots' : (home.status === 403 || home.status === 429 ? 'blocked' : 'unreachable'); result.note = home.message || `HTTP ${home.status ?? ''}`; return result; }
  const origin = new URL(home.finalUrl).origin;
  const links = extractLinks(home.body, home.finalUrl);
  for (const cal of calibers) {
    if (!refresh && result.pages[cal]?.length) continue;
    const aliases = aliasesFor(cal);
    const fromMenu = links.filter((l) => aliases.some((a) => mentions(l.text, a) || mentions(new URL(l.href).pathname, a))).sort((a, b) => score(b) - score(a)).map((l) => l.href);
    const guessed = aliases.slice(0, 2).flatMap((a) => guessUrls(origin, home.body, a));
    const candidates = [...new Set([...fromMenu, ...guessed])].slice(0, maxCandidates + 2);
    for (const url of candidates) {
      result.tried++;
      const r = await web.scrape(url);
      if (r.ok && pageMatches(r.products, cal)) { (result.pages[cal] ||= []).push(r.finalUrl); break; }
      if (!r.ok && (r.error === 'blocked')) { result.status = 'blocked'; result.note = r.message; return result; }
    }
  }
  return result;
}

/** Weekly health bookkeeping. A dealer that finds no usable pages 3 weeks in a row is "retired" (skipped), and re-tried every 4th week. */
export const RETIRE_AFTER = 3;
export const shouldSkip = (prev) => !!prev && (prev.fails || 0) >= RETIRE_AFTER && (prev.fails % 4) !== 0;
export function nextFails(prev, working) { return working ? 0 : (prev?.fails || 0) + 1; }

/** A plain-English summary of which dealers work, for HEALTH.md. */
export function healthReport(coverage, now = new Date()) {
  const all = Object.entries(coverage.dealers || {}).map(([id, c]) => ({ id, ...c }));
  const works = all.filter((c) => c.calibers > 0).sort((a, b) => b.calibers - a.calibers);
  const retired = all.filter((c) => c.status === 'retired');
  const trouble = all.filter((c) => !(c.calibers > 0) && c.status !== 'retired');
  const line = (c) => `| ${String(c.name).replace(/\|/g, '/')} | ${c.status} | ${c.calibers} | ${c.fails || 0} | ${(c.note || '').replace(/[|\n]/g, ' ').slice(0, 80)} |`;
  const head = '| Dealer | Status | Calibers found | Weeks failing | Note |\n|---|---|---|---|---|';
  return `# Dealer health (${now.toISOString().slice(0, 10)})\n\n${works.length} of ${all.length} dealers have saved prices.\n\n## Working\n${head}\n${works.map(line).join('\n') || '| (none yet) | | | | |'}\n\n## Not working this week\n${head}\n${trouble.map(line).join('\n') || '| (none) | | | | |'}\n\n## Paused (3+ weeks failing; re-tried every 4th week)\n${head}\n${retired.map(line).join('\n') || '| (none) | | | | |'}\n`;
}

// ---------------- command line ----------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : null; };
  const only = arg('dealer'); const cals = (arg('calibers') ? arg('calibers').split(',').map((s) => s.trim()) : [...ALL_CALIBERS]);
  const refresh = process.argv.includes('--refresh');
  const file = new URL('./pages.json', import.meta.url); const covFile = new URL('./coverage.json', import.meta.url);
  const pages = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { updated: null, dealers: {} };
  const coverage = fs.existsSync(covFile) ? JSON.parse(fs.readFileSync(covFile, 'utf8')) : { dealers: {} };
  const web = makeWeb({ allowPrivate: process.env.ALLOW_PRIVATE === '1' });
  const list = DEALERS.filter((d) => !only || d.id === only);
  let i = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (;;) {
      const d = list[i++]; if (!d) return;
      const prevCov = coverage.dealers[d.id];
      const paused = !only && shouldSkip(prevCov);
      const r = paused ? { pages: {}, tried: 0, status: 'retired', note: 'Paused after repeated failures; re-tried every 4th week.' } : await discoverDealer(d, cals, web, { existing: pages.dealers[d.id] || {}, refresh });
      pages.dealers[d.id] = r.pages;
      const n = Object.keys(r.pages).length;
      coverage.dealers[d.id] = { name: d.name, status: r.status, note: r.note, calibers: n, fails: nextFails(prevCov, n > 0), at: new Date().toISOString() };
      console.log(`${d.name.padEnd(32)} ${r.status.padEnd(11)} ${n} calibers  (${r.tried} pages tried)${r.note ? '  ' + r.note.slice(0, 80) : ''}`);
    }
  }));
  pages.updated = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(pages, null, 1)); fs.writeFileSync(covFile, JSON.stringify(coverage, null, 1));
  fs.writeFileSync(new URL('./HEALTH.md', import.meta.url), healthReport(coverage));
  fs.writeFileSync(new URL('./last-run.txt', import.meta.url), `${new Date().toISOString()}\n`); // keeps the repo "active" so GitHub never pauses the schedules
  if (!process.argv.includes('--no-logos')) {
    const resize = await makeResizer();
    if (resize) { const s = await buildLogos({ dealers: DEALERS, web, resize, outDir: new URL('../logos/', import.meta.url).pathname, allowPrivate: process.env.ALLOW_PRIVATE === '1' }); console.log(`Logos: ${s.added} new, ${s.kept} already saved, ${s.none.length} without a usable icon`); }
    else console.log('Logos skipped (the "sharp" package is not installed)');
  }
  const worked = Object.values(coverage.dealers).filter((c) => c.calibers > 0).length;
  console.log(`\n${worked} of ${Object.keys(coverage.dealers).length} dealers have at least one verified caliber page. Details: crawler/coverage.json`);
}
