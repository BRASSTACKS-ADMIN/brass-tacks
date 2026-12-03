import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOT, WARM, COLD, dueCalibers, slug, aliasesFor, mentions, norm, tierOf } from '../crawler/calibers.js';
import { parseRobots } from '../crawler/robots.js';
import { makeGate } from '../crawler/gate.js';
import { makeWeb, BOT_UA } from '../crawler/web.js';
import { extractLinks, discoverDealer, pageMatches, guessUrls } from '../crawler/discover.mjs';
import { crawl, itemsFromPage, buildIndex, FORMAT } from '../crawler/crawl.mjs';
import { ALL_CALIBERS } from '../lib.js';

// ---------- a tiny fake internet ----------
const ld = (arr) => `<html><body><script type="application/ld+json">${JSON.stringify(arr).replace(/</g, '\\u003c')}</script></body></html>`;
const prod = (name, price, url, avail = 'https://schema.org/InStock') => ({ '@type': 'Product', name, url, offers: { '@type': 'Offer', price, priceCurrency: 'USD', availability: avail } });
const nine = [prod('Federal 9mm Luger 115gr FMJ 1000 Rounds', '280.00', '/p/fed'), prod('PMC Bronze 9mm Luger 115gr FMJ 1000 Rounds', '300.00', '/p/pmc'), prod('Tula 9mm Luger 115gr FMJ Steel Case 1000 Rounds', '230.00', '/p/tula'), prod('Sold Out 9mm Luger 115gr 500 Rounds', '99.00', '/p/out', 'https://schema.org/OutOfStock')];
function fakeWeb(sites) {
  const log = []; let active = {}; let maxActive = {};
  const fetchImpl = async (href, opts = {}) => {
    const u = new URL(href); log.push({ href, ua: opts.headers?.['User-Agent'] });
    active[u.host] = (active[u.host] || 0) + 1; maxActive[u.host] = Math.max(maxActive[u.host] || 0, active[u.host]);
    await new Promise((r) => setTimeout(r, 15));
    active[u.host]--;
    const site = sites[u.host]; if (!site) return new Response('no such host', { status: 404 });
    const handler = site[u.pathname + u.search] ?? site[u.pathname];
    if (handler == null) return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } });
    if (typeof handler === 'function') return handler();
    if (handler instanceof Response) return handler.clone();
    return new Response(handler, { status: 200, headers: { 'content-type': u.pathname.endsWith('.txt') ? 'text/plain' : 'text/html' } });
  };
  return { fetchImpl, log, maxActive };
}
const mkWeb = (sites, gate = makeGate({ perHost: 2, gapMs: 5, global: 12 })) => { const f = fakeWeb(sites); return { ...f, web: makeWeb({ fetchImpl: f.fetchImpl, gate }) }; };

test('calibers: slugs are file-safe and unique; tiers cover every caliber exactly once', () => {
  const slugs = ALL_CALIBERS.map(slug); assert.equal(new Set(slugs).size, slugs.length);
  for (const s of slugs) assert.match(s, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.equal(slug('.40 S&W'), '40-sandw'); assert.equal(slug('9mm'), '9mm'); assert.equal(slug('.22 LR'), '22-lr');
  const all = [...HOT, ...WARM, ...COLD]; assert.equal(new Set(all).size, all.length); assert.equal(all.length, ALL_CALIBERS.length);
  assert.equal(tierOf('9mm'), 'hot'); assert.equal(tierOf('10mm'), 'warm'); assert.equal(tierOf('.50 BMG'), 'cold');
});
test('schedule: hot hourly, warm every 3 hours, cold daily; overrides work', () => {
  const at = (h) => new Date(Date.UTC(2026, 11, 2, h, 5));
  assert.deepEqual(dueCalibers(at(4), { tiered: true }), HOT);
  assert.deepEqual(dueCalibers(at(3), { tiered: true }), [...HOT, ...WARM]);
  assert.deepEqual(dueCalibers(at(0), { tiered: true }), [...HOT, ...WARM]);
  assert.deepEqual(dueCalibers(at(10), { tiered: true }), [...HOT, ...COLD]);
  assert.equal(dueCalibers(at(4), { all: true }).length, ALL_CALIBERS.length);
  assert.equal(dueCalibers(at(4)).length, ALL_CALIBERS.length, 'default: every caliber, every hour');
  assert.deepEqual(dueCalibers(at(4), { only: ['9mm', 'nonsense'] }), ['9mm']);
  let warmRuns = 0; for (let h = 0; h < 24; h++) if (dueCalibers(at(h), { tiered: true }).includes('10mm')) warmRuns++; assert.equal(warmRuns, 8);
  let coldRuns = 0; for (let h = 0; h < 24; h++) if (dueCalibers(at(h), { tiered: true }).includes('.50 BMG')) coldRuns++; assert.equal(coldRuns, 1);
});
test('aliases and mentions find calibers in menu text and URLs', () => {
  assert.ok(mentions('Shop 9mm Ammo', aliasesFor('9mm')[0]));
  assert.ok(aliasesFor('5.56 NATO').some((a) => mentions('/collections/5-56-ammo', a)));
  assert.ok(aliasesFor('.223 Rem').some((a) => mentions('.223 Remington', a)));
  assert.ok(aliasesFor('.22 LR').some((a) => mentions('22LR Ammo', a)));
  assert.ok(aliasesFor('12ga').some((a) => mentions('12 Gauge Shotshells', a)));
  assert.ok(!aliasesFor('9mm').some((a) => mentions('/collections/19mm-widgets', a)));
  assert.equal(norm('/Collections/9mm-Ammo/'), '-collections-9mm-ammo-');
});
test('robots.txt: specific rules, wildcards, allow beats shorter disallow, our own group wins', () => {
  const r = parseRobots('User-agent: *\nDisallow: /cart\nDisallow: /search*\nAllow: /search/ok\n\nUser-agent: BrassTacksPriceBot\nDisallow: /private\n');
  assert.equal(r.allowed('/private/x'), false); assert.equal(r.allowed('/cart'), true); // only our own group applies
  const g = parseRobots('User-agent: *\nDisallow: /cart\nDisallow: /search*\nAllow: /search/ok\nDisallow: /*.json$');
  assert.equal(g.allowed('/cart/1'), false); assert.equal(g.allowed('/search?q=1'), false); assert.equal(g.allowed('/search/ok'), true);
  assert.equal(g.allowed('/collections/9mm'), true); assert.equal(g.allowed('/a.json'), false); assert.equal(g.allowed('/a.jsonx'), true);
  assert.equal(parseRobots('User-agent: *\nDisallow: /').allowed('/anything'), false);
  assert.equal(parseRobots('User-agent: *\nDisallow:').allowed('/anything'), true);
  assert.equal(parseRobots('').allowed('/x'), true); assert.equal(parseRobots(null).allowed('/x'), true);
  assert.equal(parseRobots('garbage\n:::\nDisallow /x\n').allowed('/x'), true);
});
test('gate: never more than 2 at one site, pauses between requests, other sites run in parallel', async () => {
  const gate = makeGate({ perHost: 2, gapMs: 30, global: 12 });
  let cur = 0, max = 0; const starts = [];
  await Promise.all(Array.from({ length: 10 }, () => gate.run('a.example', async () => { cur++; max = Math.max(max, cur); starts.push(Date.now()); await new Promise((r) => setTimeout(r, 40)); cur--; })));
  assert.ok(max <= 2, `max ${max}`);
  const sorted = [...starts].sort((a, b) => a - b); for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] >= 20, 'gap');
  let curB = 0, maxB = 0; const t0 = Date.now();
  await Promise.all(Array.from({ length: 8 }, (_, i) => gate.run(`h${i}.example`, async () => { curB++; maxB = Math.max(maxB, curB); await new Promise((r) => setTimeout(r, 60)); curB--; })));
  assert.ok(maxB >= 6 && Date.now() - t0 < 400, `parallel across sites: ${maxB}, ${Date.now() - t0} ms`);
  await assert.rejects(gate.run('x.example', async () => { throw new Error('boom'); }), /boom/);
  await gate.run('x.example', async () => 1); // still usable after a failure
});
test('extractLinks keeps category links on the dealer site, drops products/cart/offsite/junk', () => {
  const html = `<a href="/collections/9mm-ammo">9mm Ammo</a><a href="/products/some-box">Some box</a><a href="/product/other">Other</a><a href="/product-category/ammo/223/">.223</a>
   <a href="https://evil.example/9mm">9mm deals</a><a href="javascript:void(0)">x</a><a href="mailto:a@b.c">m</a><a href="/cart">cart</a><a href="/logo.png">img</a><a href='/ammo.html'>Ammo</a><a href="#top">top</a><a href="/collections/9mm-ammo#x">dup</a>
   <a href="/collections/9mm/products/handle">product in collection</a>`;
  const hrefs = extractLinks(html, 'https://shop-a.example/').map((l) => new URL(l.href).pathname);
  assert.deepEqual(hrefs.sort(), ['/ammo.html', '/collections/9mm-ammo', '/product-category/ammo/223/'].sort());
  assert.deepEqual(extractLinks(null, 'https://x.example'), []); assert.doesNotThrow(() => extractLinks('<a href="http://[::1">x</a><a href="%%%">y</a>', 'https://x.example'));
});
test('pageMatches wants the right caliber, not just any ammo', () => {
  assert.equal(pageMatches([{ name: '9mm Luger A' }, { name: '9mm Luger B' }, { name: '9mm Luger C' }], '9mm'), true);
  assert.equal(pageMatches([{ name: '.22 LR A' }, { name: '.22 LR B' }, { name: '.22 LR C' }], '9mm'), false);
  assert.equal(pageMatches([{ name: '9mm A' }, { name: 'Holster' }], '9mm'), false);
  assert.equal(pageMatches([], '9mm'), false);
});
test('guessUrls picks patterns for the platform', () => {
  assert.ok(guessUrls('https://s.example', '<script src="https://cdn.shopify.com/x.js">', '9mm')[0].includes('/collections/9mm'));
  assert.ok(guessUrls('https://s.example', 'wp-content', '9mm')[0].includes('/product-category/'));
  assert.ok(guessUrls('https://s.example', '', '9mm')[0].endsWith('9mm-ammo.html'));
});

// ---------- discovery ----------
const dealer = (id, host) => ({ id, name: id, url: `https://${host}` });
test('discoverDealer: follows the menu, verifies the page, sends an honest User-Agent, respects robots', async () => {
  const { web, log } = mkWeb({
    'shop-a.example': { '/': '<a href="/collections/9mm-ammo">9mm Ammo</a><a href="/collections/223-remington">.223 Remington</a><a href="/pages/about">about</a>', '/robots.txt': 'User-agent: *\nDisallow: /collections/223-remington', '/collections/9mm-ammo': ld(nine), '/collections/223-remington': ld(nine) },
  });
  const r = await discoverDealer(dealer('a', 'shop-a.example'), ['9mm', '.223 Rem'], web);
  assert.equal(r.status, 'ok'); assert.deepEqual(r.pages['9mm'], ['https://shop-a.example/collections/9mm-ammo']);
  assert.equal(r.pages['.223 Rem'], undefined, 'robots-disallowed page is not fetched');
  assert.ok(!log.some((l) => l.href.includes('223-remington')), 'never requested the disallowed page');
  assert.ok(log.every((l) => l.ua === BOT_UA) && /contact/.test(BOT_UA));
});
test('discoverDealer: a caliber with no menu link is found by platform guess; wrong-caliber pages are rejected', async () => {
  const twentyTwo = [prod('CCI .22 LR 40gr 500 Rounds', '35', '/p/1'), prod('Aguila .22 LR 40gr 500 Rounds', '30', '/p/2'), prod('Federal .22 LR 36gr 550 Rounds', '40', '/p/3')];
  const { web } = mkWeb({
    'shop-b.example': { '/': '<html>no menu</html>', '/9mm-ammo.html': ld(nine) },
    'shop-e.example': { '/': '<a href="/9mm">9mm</a>', '/9mm': ld(twentyTwo) },
  });
  const b = await discoverDealer(dealer('b', 'shop-b.example'), ['9mm'], web); assert.deepEqual(b.pages['9mm'], ['https://shop-b.example/9mm-ammo.html']);
  const e = await discoverDealer(dealer('e', 'shop-e.example'), ['9mm'], web); assert.equal(e.pages['9mm'], undefined);
  assert.ok(e.tried <= 22, `tried ${e.tried}`);
});
test('discoverDealer: blocked, robots-closed and unreachable sites are reported, not fought', async () => {
  const { web, log } = mkWeb({
    'shop-c.example': { '/robots.txt': 'User-agent: *\nDisallow: /', '/': '<a href="/9mm">9mm</a>', '/9mm': ld(nine) },
    'shop-d.example': { '/': () => new Response('Access denied', { status: 403 }) },
    'shop-f.example': { '/': () => new Response('x', { status: 500 }), '/robots.txt': () => new Response('x', { status: 503 }) },
  });
  assert.equal((await discoverDealer(dealer('c', 'shop-c.example'), ['9mm'], web)).status, 'robots');
  assert.equal((await discoverDealer(dealer('d', 'shop-d.example'), ['9mm'], web)).status, 'blocked');
  assert.equal((await discoverDealer(dealer('f', 'shop-f.example'), ['9mm'], web)).status, 'robots', 'a 503 robots.txt means: leave it alone');
  assert.equal((await discoverDealer(dealer('z', 'nowhere.example'), ['9mm'], web)).status, 'unreachable');
  assert.ok(!log.some((l) => l.href.includes('shop-c.example/9mm')));
});
test('discoverDealer keeps pages it already knows unless refresh is asked for', async () => {
  const { web, log } = mkWeb({ 'shop-a.example': { '/': '<a href="/collections/9mm-ammo">9mm</a>', '/collections/9mm-ammo': ld(nine) } });
  const r = await discoverDealer(dealer('a', 'shop-a.example'), ['9mm'], web, { existing: { '9mm': ['https://shop-a.example/known'] } });
  assert.deepEqual(r.pages['9mm'], ['https://shop-a.example/known']); assert.equal(log.filter((l) => l.href.includes('collections')).length, 0, 'a caliber-specific menu link is not mistaken for an all-ammo page');
});

// ---------- one page -> items ----------
test('itemsFromPage: in stock only, right caliber only, own-site links only, USD only, rounds parsed', () => {
  const d = { id: 'a', url: 'https://shop-a.example' }; const page = 'https://shop-a.example/collections/9mm-ammo';
  const products = [
    { name: 'Federal 9mm Luger 115gr FMJ 1000 Rounds', url: 'https://shop-a.example/p/1', priceCents: 28000, inStock: true, currency: 'USD' },
    { name: 'Out 9mm Luger 500 Rounds', url: 'https://shop-a.example/p/2', priceCents: 9900, inStock: false, currency: 'USD' },
    { name: 'Unknown stock 9mm 50 Round Box', url: 'https://shop-a.example/p/3', priceCents: 1500, inStock: null, currency: 'USD' },
    { name: '.22 LR 500 Rounds', url: 'https://shop-a.example/p/4', priceCents: 3500, inStock: true, currency: 'USD' },
    { name: 'Evil 9mm 500 Round Case', url: 'https://evil.example/x', priceCents: 100, inStock: true, currency: 'USD' },
    { name: 'Euro 9mm 500 Round Case', url: 'https://shop-a.example/p/5', priceCents: 10000, inStock: true, currency: 'EUR' },
    { name: 'Bad price 9mm 500 Rounds', url: 'https://shop-a.example/p/6', priceCents: 0, inStock: true, currency: 'USD' },
    null, 7, 'x',
  ];
  const it = itemsFromPage(d, '9mm', page, products);
  assert.deepEqual(it.map((x) => x.n), ['Federal 9mm Luger 115gr FMJ 1000 Rounds', 'Unknown stock 9mm 50 Round Box', 'Evil 9mm 500 Round Case']);
  assert.equal(it[0].s, 1); assert.equal(it[1].s, undefined); assert.equal(it[0].r, 1000); assert.equal(it[1].r, 50);
  assert.equal(it[2].u, page, 'a link that leaves the dealer site is replaced by the dealer page');
  assert.equal(it.some((x) => x.n.startsWith('Out')), false);
  const many = Array.from({ length: 900 }, (_, i) => ({ name: `Brand${i} 9mm 500 Rounds`, url: `https://shop-a.example/p/${i}`, priceCents: 1000 + i, inStock: true, currency: 'USD' }));
  assert.equal(itemsFromPage(d, '9mm', page, many).length, 800);
  assert.deepEqual(itemsFromPage(d, '9mm', page, null), []);
});

// ---------- full crawl ----------
const D = [dealer('a', 'shop-a.example'), dealer('b', 'shop-b.example'), dealer('c', 'shop-c.example')];
const pages = { dealers: { a: { '9mm': ['https://shop-a.example/9mm'] }, b: { '9mm': ['https://shop-b.example/9mm', 'https://shop-b.example/9mm?page=2'] }, c: { '9mm': ['https://shop-c.example/9mm'], '.22 LR': ['https://shop-c.example/22'] } } };
const sites = () => ({
  'shop-a.example': { '/9mm': ld(nine) },
  'shop-b.example': { '/9mm': ld([prod('Hornady 9mm Luger 124gr XTP 500 Rounds', '190', '/p/h')]), '/9mm?page=2': ld([prod('Speer 9mm Luger 124gr Gold Dot 200 Rounds', '120', '/p/s')]) },
  'shop-c.example': { '/9mm': () => new Response('Just a moment...', { status: 403 }), '/22': ld([prod('CCI .22 LR 40gr 500 Rounds', '35', '/p/c')]) },
});
test('crawl: writes per-caliber files with only in-stock items, merges several pages of one dealer, isolates failures', async () => {
  const { web } = mkWeb(sites());
  const { files, report } = await crawl({ pages, web, calibers: ['9mm', '.22 LR', '.45 ACP'], dealers: D, now: new Date('2026-12-02T10:00:00Z') });
  const nine9 = files['9mm.json']; assert.equal(nine9.format, FORMAT); assert.equal(nine9.caliber, '9mm');
  assert.equal(nine9.items.some((i) => i.n.startsWith('Sold Out')), false);
  assert.deepEqual([...new Set(nine9.items.map((i) => i.d))].sort(), ['a', 'b']);
  assert.equal(nine9.items.filter((i) => i.d === 'b').length, 2);
  assert.equal(nine9.dealers.c.ok, false); assert.equal(nine9.dealers.a.ok, true);
  assert.equal(files['22-lr.json'].items.length, 1); assert.equal(files['45-acp.json'].items.length, 0);
  assert.equal(report.calibers['9mm'].dealers, 2); assert.ok(report.failed.some((f) => f.dealer === 'c' && f.error === 'blocked'));
  const sorted = nine9.items.every((x, i, a) => i === 0 || a[i - 1].d < x.d || (a[i - 1].d === x.d && a[i - 1].p <= x.p)); assert.ok(sorted);
  assert.doesNotThrow(() => JSON.stringify(files));
});
test('crawl: a failing dealer keeps its last prices for up to 24 h (marked old), then drops them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-'));
  const t1 = new Date('2026-12-02T10:00:00Z');
  const first = await crawl({ pages, web: mkWeb(sites()).web, calibers: ['9mm'], dealers: D, now: t1 });
  fs.writeFileSync(path.join(dir, '9mm.json'), JSON.stringify(first.files['9mm.json']));
  const down = sites(); down['shop-a.example']['/9mm'] = () => new Response('oops', { status: 500 });
  const t2 = new Date('2026-12-02T11:00:00Z');
  const second = await crawl({ pages, web: mkWeb(down).web, calibers: ['9mm'], dealers: D, now: t2, prevDir: dir });
  const aItems = second.files['9mm.json'].items.filter((i) => i.d === 'a');
  assert.ok(aItems.length > 0 && aItems.every((i) => i.o === 1), 'kept, marked old');
  assert.equal(second.files['9mm.json'].dealers.a.old, true);
  fs.writeFileSync(path.join(dir, '9mm.json'), JSON.stringify(second.files['9mm.json']));
  const t3 = new Date('2026-12-03T12:00:00Z'); // > 24 h after the last good fetch
  const third = await crawl({ pages, web: mkWeb(down).web, calibers: ['9mm'], dealers: D, now: t3, prevDir: dir });
  assert.equal(third.files['9mm.json'].items.filter((i) => i.d === 'a').length, 0, 'too old: dropped');
  fs.rmSync(dir, { recursive: true });
});
test('crawl: junk previous files or a throwing web layer never break a run', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-'));
  for (const junk of ['not json', '{}', '{"format":1,"caliber":"9mm"}', '[]', '{"format":99}']) {
    fs.writeFileSync(path.join(dir, '9mm.json'), junk);
    const r = await crawl({ pages, web: mkWeb(sites()).web, calibers: ['9mm'], dealers: D, prevDir: dir }); assert.ok(r.files['9mm.json'].items.length > 0);
  }
  const boom = { scrape: async () => { throw new Error('kaboom'); } };
  const r = await crawl({ pages, web: boom, calibers: ['9mm'], dealers: D }); assert.equal(r.files['9mm.json'].items.length, 0);
  assert.ok(r.report.failed.length >= 3);
  assert.doesNotThrow(() => crawl({ pages: {}, web: boom, calibers: ['9mm'], dealers: D }));
  const empty = await crawl({ pages: { dealers: {} }, web: boom, calibers: ['9mm', '10mm'], dealers: D }); assert.equal(Object.keys(empty.files).filter((k) => k !== 'memory.json').length, 2); assert.ok(empty.files['memory.json']);
  fs.rmSync(dir, { recursive: true });
});
test('crawl: never more than 2 requests at once to one dealer, even with many pages', async () => {
  const many = { dealers: { a: { '9mm': Array.from({ length: 12 }, (_, i) => `https://shop-a.example/9mm?page=${i}`) } } };
  const s = { 'shop-a.example': {} }; for (let i = 0; i < 12; i++) s['shop-a.example'][`/9mm?page=${i}`] = ld(nine);
  const { web, maxActive } = mkWeb(s);
  const { files } = await crawl({ pages: many, web, calibers: ['9mm'], dealers: D });
  assert.ok(maxActive['shop-a.example'] <= 2, `max ${maxActive['shop-a.example']}`);
  assert.equal(files['9mm.json'].items.length, 3, 'identical items from repeated pages are de-duplicated');
});
test('buildIndex lists only calibers that have a valid file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-'));
  const { files } = await crawl({ pages, web: mkWeb(sites()).web, calibers: ['9mm', '.22 LR'], dealers: D });
  for (const [n, o] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), JSON.stringify(o));
  fs.writeFileSync(path.join(dir, '45-acp.json'), 'garbage');
  const idx = buildIndex(dir); assert.deepEqual(idx.calibers.map((c) => c.name).sort(), ['.22 LR', '9mm']);
  assert.ok(idx.calibers.every((c) => c.slug && c.updated && c.items >= 0)); assert.equal(idx.format, FORMAT);
  fs.rmSync(dir, { recursive: true });
});
test('size: a worst-case 9mm file stays small', async () => {
  const d = { id: 'a', url: 'https://shop-a.example' }; let total = 0;
  for (let n = 0; n < 60; n++) { const items = itemsFromPage({ id: `dealer-${n}`, url: 'https://shop-a.example' }, '9mm', 'https://shop-a.example/9mm', Array.from({ length: 150 }, (_, i) => ({ name: `Federal American Eagle 9mm Luger 115gr FMJ ${i} 1000 Rounds Case`, url: `https://shop-a.example/products/federal-9mm-${i}`, priceCents: 20000 + i, inStock: true, currency: 'USD' }))); total += JSON.stringify(items).length; }
  assert.ok(total < 2_500_000, `${total} bytes raw`); // gzip makes this roughly 10x smaller
});

test('crawl: if almost everything disappears at once, yesterday\'s file is held (not wiped)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-'));
  const big = { dealers: { a: { '9mm': ['https://shop-a.example/9mm'] } } };
  const many = Array.from({ length: 120 }, (_, i) => prod(`Brand${i} 9mm Luger 115gr FMJ 500 Rounds`, String(100 + i), `/p/${i}`));
  const first = await crawl({ pages: big, web: mkWeb({ 'shop-a.example': { '/9mm': ld(many) } }).web, calibers: ['9mm'], dealers: D, now: new Date('2026-12-02T10:00:00Z') });
  assert.equal(first.files['9mm.json'].items.length, 120); fs.writeFileSync(path.join(dir, '9mm.json'), JSON.stringify(first.files['9mm.json']));
  const down = await crawl({ pages: big, web: mkWeb({ 'shop-a.example': { '/9mm': () => new Response('x', { status: 500 }) } }).web, calibers: ['9mm'], dealers: D, now: new Date('2026-12-02T11:00:00Z'), prevDir: dir });
  assert.equal(down.files['9mm.json'].items.length, 120);
  const tiny = await crawl({ pages: big, web: mkWeb({ 'shop-a.example': { '/9mm': ld(many.slice(0, 5)) } }).web, calibers: ['9mm'], dealers: D, now: new Date('2026-12-02T11:00:00Z'), prevDir: dir });
  assert.equal(tiny.files['9mm.json'].held, true); assert.equal(tiny.files['9mm.json'].items.length, 120);
  const later = await crawl({ pages: big, web: mkWeb({ 'shop-a.example': { '/9mm': ld(many.slice(0, 5)) } }).web, calibers: ['9mm'], dealers: D, now: new Date('2026-12-04T11:00:00Z'), prevDir: dir });
  assert.equal(later.files['9mm.json'].items.length, 5, 'after a day the real (smaller) list is published');
  fs.rmSync(dir, { recursive: true });
});

import { fetchPrev } from '../crawler/fetch-prev.mjs';
test('fetch-prev: restores valid files, ignores 404s, junk and network errors', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-'));
  const f = async (u) => { if (u.endsWith('/9mm.json')) return new Response('{"format":1,"caliber":"9mm","items":[]}'); if (u.endsWith('/22-lr.json')) return new Response('junk{', { status: 200 }); if (u.endsWith('/45-acp.json')) throw new Error('offline'); return new Response('no', { status: 404 }); };
  assert.equal(await fetchPrev('https://x.example/data', dir, f), 1); assert.deepEqual(fs.readdirSync(dir), ['9mm.json']);
  assert.equal(await fetchPrev('', dir, f), 0); fs.rmSync(dir, { recursive: true });
});
