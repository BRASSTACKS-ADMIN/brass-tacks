// Finds each dealer's ammo page for each caliber, verifies it really lists that caliber, and writes crawler/pages.json
// (a plain file you can read and correct by hand) plus crawler/coverage.json (what worked, what didn't).
//   node crawler/discover.mjs                 # hot + warm calibers, all dealers, keeps pages already verified
//   node crawler/discover.mjs --dealer ammoasap --calibers "9mm,.22 LR" --refresh
import fs from 'node:fs';
import { DEALERS } from '../catalog.js';
import { detectCaliber, ALL_CALIBERS } from '../lib.js';
import { aliasesFor, mentions, norm, HOT, WARM, COLD } from './calibers.js';
import { makeWeb } from './web.js';
import { safeLink } from '../links.js';
import { buildLogos } from './logos.mjs';
import { makeResizer } from './thumbs.mjs';
import { detectCatalog, fetchCatalog, groupByCaliber, looksLikeSweep } from './catalog.mjs';
import { sitemapLocs, categoryCandidates, sweepCandidates } from './sitemap.mjs';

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

/** The store's own search page for a phrase, by platform. */
export function searchUrls(origin, html, q) {
  const e = encodeURIComponent(q);
  if (/cdn\.shopify\.com|myshopify\.com|Shopify\.shop/i.test(html)) return [`${origin}/search?type=product&q=${e}`];
  if (/woocommerce|wp-content/i.test(html)) return [`${origin}/?s=${e}&post_type=product`];
  if (/catalogsearch|Magento|mage-/i.test(html)) return [`${origin}/catalogsearch/result/?q=${e}`];
  if (/bigcommerce|bc-sf-filter|stencil/i.test(html)) return [`${origin}/search.php?search_query=${e}`];
  return [`${origin}/search?q=${e}`, `${origin}/?s=${e}`];
}

/**
 * The site's own search box, read from its HTML: <form action="/find"><input name="keyword"> → /find?keyword=9mm.
 * GET forms only; hidden fields (e.g. post_type=product) are kept. More reliable than guessing the platform's search address.
 */
export function searchFormUrls(html, baseUrl, q) {
  const out = []; const FORM = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi; let m; let n = 0;
  const attr = (t, k) => (new RegExp(`\\b${k}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(t) || []).slice(1).find((x) => x != null) ?? null;
  while ((m = FORM.exec(String(html ?? ''))) && n++ < 40) {
    const head = m[1]; const body = m[2];
    if ((attr(head, 'method') || 'get').toLowerCase() !== 'get') continue;
    const inputs = [...body.matchAll(/<input\b([^>]*)>/gi)].map((x) => x[1]);
    const box = inputs.find((i) => /type\s*=\s*["']?search/i.test(i)) || inputs.find((i) => /\bname\s*=\s*["']?(q|s|search|search_query|keyword|keywords|query|term|searchterm|w|k)\b/i.test(i));
    const name = box && attr(box, 'name'); if (!name) continue;
    if (!/search|find|query|catalogsearch|\?s=|\bq\b/i.test(head + body) && !/type\s*=\s*["']?search/i.test(box)) continue;
    let u; try { u = new URL(attr(head, 'action') || baseUrl, baseUrl); } catch { continue; }
    if (u.origin !== new URL(baseUrl).origin) continue;   // a search hosted elsewhere is never followed
    for (const i of inputs) if (/type\s*=\s*["']?hidden/i.test(i) && attr(i, 'name')) u.searchParams.set(attr(i, 'name'), attr(i, 'value') ?? '');
    u.searchParams.set(name, q); u.hash = '';
    if (!out.includes(u.href)) out.push(u.href);
  }
  return out.slice(0, 2);
}

/** Pages that might be an "all ammo" section, by platform. */
export function sweepGuesses(origin, html) {
  if (/cdn\.shopify\.com|myshopify\.com|Shopify\.shop/i.test(html)) return ['collections/ammo', 'collections/ammunition', 'collections/all-ammo', 'collections/bulk-ammo'].map((p) => `${origin}/${p}`);
  if (/woocommerce|wp-content/i.test(html)) return ['product-category/ammo/', 'product-category/ammunition/', 'product-category/ammo-ammunition/', 'shop/'].map((p) => `${origin}/${p}`);
  return ['ammo', 'ammunition', 'ammo.html', 'ammunition.html', 'ammo-ammunition.html', 'shop/ammo', 'shop/ammunition', 'categories/ammo'].map((p) => `${origin}/${p}`);
}

const QUIT = { blocked: 1, slow: 1 };

/**
 * Finds a dealer's prices in the best way its site allows, best first:
 *  1. the store's own product-list feed (Shopify / WooCommerce);
 *  2. its "all ammo" listing pages (every page, via Next links), which cover many calibers at once;
 *  3. one page per remaining caliber, from its menu, its sitemap, its own search, or common addresses.
 */
export async function discoverDealer(dealer, calibers, web, { existing = {}, refresh = false, maxCandidates = 3, maxTried = 120, maxMisses = 15 } = {}) {
  const result = { pages: { ...existing }, tried: 0, status: 'ok', note: '', catalog: null, catalogCalibers: 0, total: 0 };
  const done = () => { result.total = new Set([...Object.keys(result.pages), ...covered]).size; return result; };
  const covered = new Set();
  const home = await web.page(dealer.url);
  if (!home.ok) {
    result.status = home.error === 'robots' ? 'robots' : home.status === 429 ? 'slow' : (home.status === 403 ? 'blocked' : 'unreachable');
    result.note = home.status === 429 ? 'The site asked us to slow down (HTTP 429). It is retried next week at a gentler pace.' : (home.message || `HTTP ${home.status ?? ''}`); return result;
  }
  const origin = new URL(home.finalUrl).origin;
  // 1. Best case: the store publishes its whole catalog. Read it once; no page hunting at all.
  const cat = await detectCatalog(web, origin);
  if (cat) {
    const full = await fetchCatalog(web, cat);
    if (full.ok) {
      const found = groupByCaliber(full.products);
      if (found.size >= 1) { result.catalog = cat; result.catalogCalibers = found.size; result.total = found.size; result.note = `Reads the full product list (${cat.kind})${full.truncated ? ', first 10,000 products only' : ''}.`; return result; }
    }
  }
  const links = extractLinks(home.body, home.finalUrl);
  const known = new Set(links.map((l) => l.href));
  const pool = (more) => { for (const l of more) if (!known.has(l.href)) { known.add(l.href); links.push(l); } };
  let locs = []; try { locs = await sitemapLocs(web, origin); } catch { /* no sitemap is fine */ }
  let limited = 0;
  // Returns true when the dealer must be given up on (bot wall) or paused (asked us to slow down).
  const stop = (r) => {
    if (!r.ok && r.error === 'blocked') { result.status = 'blocked'; result.note = r.message; return true; }
    if (!r.ok && r.error === 'rate_limited' && ++limited >= 3) { result.status = (Object.keys(result.pages).length || covered.size) ? 'ok' : 'slow'; result.note = 'The site asked us to slow down (HTTP 429). Progress is kept; the rest is tried next week.'; return true; }
    return false;
  };

  // 2. "All ammo" listing pages.
  const wordsOf = (l) => `${new URL(l.href).pathname} ${l.text}`.replace(/[-_/]+/g, ' ');
  const ammoLinks = links.filter((l) => /\b(ammo|ammunition|shotshells?|rimfire)\b/i.test(wordsOf(l)) && !detectCaliber(wordsOf(l)) && new URL(l.href).pathname.split('/').filter(Boolean).length <= 3).sort((a, b) => score(b) - score(a)).map((l) => l.href);
  // Ammo is often a few clicks deep (Shop → Ammunition → Handgun → 9mm). Walk the store's own category pages, up to 3 clicks
  // from the home page and 30 pages in all, following only links that look like shop / ammo / ammo-type sections. Every link
  // seen on the way joins the pool the caliber step below searches, so a "9mm Luger" link three menus down is still found.
  const NAV = /\b(ammo|ammunition|rifle|pistol|handgun|rimfire|rim fire|shotgun|shotshells?|centerfire|cartridges?|bulk|shop|store|catalog|products|categories|category|departments?|all)\b/i;
  const AMMOISH = /\b(ammo|ammunition|rifle|pistol|handgun|rimfire|shotgun|shotshells?|centerfire|cartridges?)\b/i;
  const navScore = (l) => score(l) + (AMMOISH.test(wordsOf(l)) ? 4 : 0);
  const visited = new Set([home.finalUrl]); let walked = 0;
  let frontier = links.filter((l) => NAV.test(wordsOf(l)) && !detectCaliber(wordsOf(l))).sort((a, b) => navScore(b) - navScore(a)).slice(0, 12);
  for (let depth = 1; depth <= 3 && frontier.length && walked < 30; depth++) {
    const next = [];
    for (const l of frontier) {
      if (walked >= 30) break; if (visited.has(l.href)) continue; visited.add(l.href); walked++;
      const h = await web.page(l.href);
      if (!h.ok) { if (stop(h)) return done(); continue; }
      const found = extractLinks(h.body, h.finalUrl); pool(found);
      // only go deeper through ammo-ish sections (a generic "Shop" page is read, but its non-ammo branches are not followed)
      if (depth === 1 || AMMOISH.test(wordsOf(l))) for (const f of found) if (!visited.has(f.href) && AMMOISH.test(wordsOf(f)) && !detectCaliber(wordsOf(f))) next.push(f);
    }
    frontier = [...new Map(next.map((f) => [f.href, f])).values()].sort((a, b) => navScore(b) - navScore(a)).slice(0, 12);
  }
  const HUB = /\b(rifle|pistol|handgun|rimfire|shotgun|shotshells?|centerfire|rim fire|bulk|all ammo)\b/i;
  const isAmmoSection = (l) => /\b(ammo|ammunition|rounds|shotshells?|cartridges?|rimfire)\b/i.test(wordsOf(l)) && !detectCaliber(wordsOf(l)) && new URL(l.href).pathname.split('/').filter(Boolean).length <= 5;
  const hubs = links.filter((l) => HUB.test(wordsOf(l)) && isAmmoSection(l)).sort((a, b) => score(b) - score(a)).map((l) => l.href);
  ammoLinks.push(...links.filter((l) => isAmmoSection(l) && !ammoLinks.includes(l.href)).sort((a, b) => score(b) - score(a)).map((l) => l.href));
  const sweepList = [...new Set([...hubs.slice(0, 5), ...ammoLinks.slice(0, 6), ...sweepCandidates(locs, 4), ...sweepGuesses(origin, home.body)])].slice(0, 12);
  const sweepUrls = []; const seenUrls = new Set();
  for (const url of sweepList) {
    if (sweepUrls.length >= 5) break;
    result.tried++;
    const r = await web.listing(url, { maxPages: 4 });
    if (stop(r)) { if (result.status === 'blocked' || result.status === 'slow') return done(); return done(); }
    if (!r.ok) continue;
    const v = looksLikeSweep(r.products); if (!v.ok) continue;
    const fresh = r.products.filter((p) => !seenUrls.has(p.url)); if (fresh.length < r.products.length * 0.4) continue; // mostly the same products as one we already have
    r.products.forEach((p) => seenUrls.add(p.url));
    sweepUrls.push(r.finalUrl);
    for (const p of r.products) { const c = detectCaliber(p.name); if (c) covered.add(c); }
    if (covered.size >= 16) break; // already spans most of the store
  }
  if (sweepUrls.length) { result.catalog = { kind: 'sweep', urls: sweepUrls }; result.catalogCalibers = covered.size; result.note = `Reads ${sweepUrls.length} ammo listing page${sweepUrls.length > 1 ? 's' : ''}, page by page.`; }

  // 3. One page per caliber the above doesn't already cover.
  let misses = 0;
  for (const cal of calibers) {
    if (result.tried >= maxTried || misses >= maxMisses) break;
    if (covered.has(cal)) continue;
    if (!refresh && result.pages[cal]?.length) continue;
    const aliases = aliasesFor(cal);
    const fromMenu = links.filter((l) => aliases.some((a) => mentions(l.text, a) || mentions(new URL(l.href).pathname, a))).sort((a, b) => score(b) - score(a)).map((l) => l.href);
    const fromMap = categoryCandidates(locs, aliases, 2);
    const words = [...new Set([cal, ...aliases.filter((a) => !/\d-\d/.test(a)).slice(0, 1).map((a) => a.replace(/-/g, ' ').trim()), `${cal} ammo`])].slice(0, 3);
    const searched = [...new Set([...words.flatMap((w) => searchFormUrls(home.body, home.finalUrl, w)), ...words.flatMap((w) => searchUrls(origin, home.body, w))])].slice(0, 5);
    const guessed = aliases.slice(0, 2).flatMap((a) => guessUrls(origin, home.body, a));
    const candidates = [...new Set([...fromMenu.slice(0, 3), ...fromMap, ...searched, ...guessed])].slice(0, maxCandidates + 7);
    let hit = false;
    for (const url of candidates) {
      result.tried++;
      const r = await web.listing(url, { maxPages: 2 });
      if (r.ok && pageMatches(r.products, cal)) { (result.pages[cal] ||= []).push(r.finalUrl); hit = true; break; }
      if (stop(r)) return done();
    }
    misses = hit ? 0 : misses + 1;
  }
  if (!result.note && Object.keys(result.pages).length) result.note = `Found a page for each of ${Object.keys(result.pages).length} calibers.`;
  return done();
}

/** Which of `of` parallel groups a dealer belongs to. Stable (based on its id), so each dealer is always checked by exactly one group. */
export function shardOf(id, of) { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % of; }

/** Merge the results of the parallel groups into the main files. A group's file only lists the dealers it checked. */
export function mergeShards(main, partials) {
  const { pages, coverage, catalogs } = main;
  for (const p of partials) {
    for (const [id, v] of Object.entries(p.pages || {})) pages.dealers[id] = v;
    for (const [id, v] of Object.entries(p.coverage || {})) coverage.dealers[id] = v;
    for (const [id, v] of Object.entries(p.catalogs || {})) { if (v) catalogs[id] = v; else delete catalogs[id]; }
  }
  pages.updated = new Date().toISOString();
  return main;
}

/** Weekly health bookkeeping. A dealer that finds no usable pages 3 weeks in a row is "retired" (skipped), and re-tried every 4th week. */
export const RETIRE_AFTER = 3;
export const shouldSkip = (prev) => !!prev && (prev.fails || 0) >= RETIRE_AFTER && (prev.fails % 4) !== 0;
export function nextFails(prev, working) { return working ? 0 : (prev?.fails || 0) + 1; }

/** A plain-English summary of which dealers work, for HEALTH.md. */
export function healthReport(coverage, now = new Date()) {
  const all = Object.entries(coverage.dealers || {}).map(([id, c]) => ({ id, ...c }));
  const works = all.filter((c) => c.calibers > 0).sort((a, b) => b.calibers - a.calibers);
  const thin = works.filter((c) => c.calibers <= 4);
  const retired = all.filter((c) => c.status === 'retired');
  const trouble = all.filter((c) => !(c.calibers > 0) && c.status !== 'retired');
  const line = (c) => `| ${String(c.name).replace(/\|/g, '/')} | ${c.status} | ${c.calibers} | ${c.fails || 0} | ${(c.note || '').replace(/[|\n]/g, ' ').slice(0, 80)} |`;
  const head = '| Dealer | Status | Calibers found | Weeks failing | Note |\n|---|---|---|---|---|';
  return `# Dealer health (${now.toISOString().slice(0, 10)})\n\n${works.length} of ${all.length} dealers have saved prices.\n\nHow a dealer is read: its product feed, else its whole ammo section page by page, else one page per caliber (see the Note column).\n\nWhat the statuses mean: **ok** = reachable (0 calibers means our page-finding missed, not that the site is bad) · **slow** = the site asked us to slow down (HTTP 429), retried gently · **blocked** = the site refuses automated visitors (403 or a bot check; we never try to get around that) · **robots** = the site asks bots to stay out · **unreachable** = the site didn't answer or is gone.\n\n## Working\n${head}\n${works.map(line).join('\n') || '| (none yet) | | | | |'}\n\n## Working but thin (4 calibers or fewer: likely missed something, send me this list)\n${head}\n${thin.map(line).join('\n') || '| (none) | | | | |'}\n\n## Not working this week\n${head}\n${trouble.map(line).join('\n') || '| (none) | | | | |'}\n\n## Paused (3+ weeks failing; re-tried every 4th week)\n${head}\n${retired.map(line).join('\n') || '| (none) | | | | |'}\n`;
}

// ---------------- command line ----------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : null; };
  const only = arg('dealer'); const cals = (arg('calibers') ? arg('calibers').split(',').map((s) => s.trim()) : [...HOT, ...WARM, ...COLD]); // popular calibers first
  const refresh = process.argv.includes('--refresh');
  const file = new URL('./pages.json', import.meta.url); const covFile = new URL('./coverage.json', import.meta.url);
  const pages = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { updated: null, dealers: {} };
  const coverage = fs.existsSync(covFile) ? JSON.parse(fs.readFileSync(covFile, 'utf8')) : { dealers: {} };
  const catFile = new URL('./catalogs.json', import.meta.url);
  const catalogs = fs.existsSync(catFile) ? JSON.parse(fs.readFileSync(catFile, 'utf8')) : {};
  const web = makeWeb({ allowPrivate: process.env.ALLOW_PRIVATE === '1' });
  const shard = arg('shard') != null ? Number(arg('shard')) : null; const of = Number(arg('of')) || 1;
  const list = DEALERS.filter((d) => (!only || d.id === only) && (shard == null || shardOf(d.id, of) === shard));
  const touched = new Set(); const catTouched = new Set();
  const partialFile = arg('partial'); // with --shard: write only this group's results here (merged later by crawler/merge-shards.mjs)
  let i = 0; let done = 0;
  // Time budget: stop starting new dealers after this many minutes (default 270, under the workflow's 340-minute limit) so the
  // results are always saved. Dealers not reached keep last week's pages and are first in line next time. Progress is also saved
  // every 10 dealers, so even a cancelled run keeps what it found.
  const budgetMs = (Number(arg('budget-min')) || 270) * 60000; const t0 = Date.now(); let outOfTime = false;
  const save = () => {
    if (partialFile) {
      const pick = (o, ids) => Object.fromEntries([...ids].map((id) => [id, o[id] ?? null]));
      fs.mkdirSync(new URL('.', new URL(partialFile, `file://${process.cwd()}/`)), { recursive: true });
      fs.writeFileSync(partialFile, JSON.stringify({ shard, of, pages: pick(pages.dealers, touched), coverage: pick(coverage.dealers, touched), catalogs: pick(catalogs, catTouched) }));
      return;
    }
    pages.updated = new Date().toISOString();
    fs.writeFileSync(file, JSON.stringify(pages, null, 1)); fs.writeFileSync(covFile, JSON.stringify(coverage, null, 1)); fs.writeFileSync(catFile, JSON.stringify(catalogs, null, 1));
    fs.writeFileSync(new URL('./HEALTH.md', import.meta.url), healthReport(coverage));
  };
  // dealers checked longest ago go first, so a run that runs out of time catches up next week
  list.sort((a, b) => String(coverage.dealers[a.id]?.at || '').localeCompare(String(coverage.dealers[b.id]?.at || '')));
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (;;) {
      if (Date.now() - t0 > budgetMs) { outOfTime = true; return; }
      const d = list[i++]; if (!d) return;
      const prevCov = coverage.dealers[d.id];
      const paused = !only && shouldSkip(prevCov);
      const r = paused ? { pages: {}, tried: 0, status: 'retired', note: 'Paused after repeated failures; re-tried every 4th week.' } : await discoverDealer(d, cals, web, { existing: pages.dealers[d.id] || {}, refresh });
      pages.dealers[d.id] = r.pages;
      if (!paused && r.status !== 'slow') { catTouched.add(d.id); if (r.catalog) catalogs[d.id] = r.catalog; else delete catalogs[d.id]; }
      touched.add(d.id);
      const n = Math.max(Object.keys(r.pages).length, r.catalogCalibers || 0, r.total || 0);
      coverage.dealers[d.id] = { name: d.name, status: r.status, note: r.note, calibers: n, fails: nextFails(prevCov, n > 0), at: new Date().toISOString() };
      console.log(`${d.name.padEnd(32)} ${r.status.padEnd(11)} ${n} calibers  (${r.tried} pages tried)${r.note ? '  ' + r.note.slice(0, 80) : ''}`);
      if (++done % 10 === 0) save();
    }
  }));
  if (outOfTime) console.log(`Time budget reached after ${done} of ${list.length} dealers; the rest keep last week's pages and go first next run.`);
  save();
  if (partialFile) { console.log(`Group ${shard + 1} of ${of}: ${done} dealers checked, saved to ${partialFile}`); process.exit(0); }
  fs.writeFileSync(new URL('./last-run.txt', import.meta.url), `${new Date().toISOString()}\n`); // keeps the repo "active" so GitHub never pauses the schedules
  if (!process.argv.includes('--no-logos')) {
    const resize = await makeResizer();
    if (resize) { const s = await buildLogos({ dealers: DEALERS, web, resize, outDir: new URL('../logos/', import.meta.url).pathname, allowPrivate: process.env.ALLOW_PRIVATE === '1' }); console.log(`Logos: ${s.added} new, ${s.kept} already saved, ${s.none.length} without a usable icon`); }
    else console.log('Logos skipped (the "sharp" package is not installed)');
  }
  const worked = Object.values(coverage.dealers).filter((c) => c.calibers > 0).length;
  console.log(`\n${worked} of ${Object.keys(coverage.dealers).length} dealers have at least one verified caliber page. Details: crawler/coverage.json`);
}
