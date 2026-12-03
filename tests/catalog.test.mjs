import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWeb } from '../crawler/web.js';
import { makeGate } from '../crawler/gate.js';
import { extractWoo, detectCatalog, fetchCatalog, groupByCaliber } from '../crawler/catalog.mjs';
import { crawl, buildIndex } from '../crawler/crawl.mjs';
import { discoverDealer } from '../crawler/discover.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } });
const shop = (titles, price = '280.00') => ({ products: titles.map((t, i) => ({ title: t, handle: `p${i}`, variants: [{ price, available: true, title: 'Default Title' }] })) });
const noSleep = () => Promise.resolve();
const mk = (handler, extra = {}) => makeWeb({ fetchImpl: async (url) => (/robots\.txt/.test(url) ? new Response('', { status: 404 }) : handler(url)), sleep: noSleep, gate: makeGate({ gapMs: 0 }), ...extra });

test('HTTP 429 is "slow down": the crawler waits (Retry-After), slows that site, then succeeds', async () => {
  let calls = 0; const waits = [];
  const web = mk(() => (++calls <= 2 ? new Response('slow', { status: 429, headers: { 'retry-after': '3' } }) : json(shop(['a']))), { sleep: async (ms) => { waits.push(ms); } });
  const r = await web.page('https://slow.example.com/products.json');
  assert.equal(r.ok, true); assert.equal(calls, 3);
  assert.deepEqual(waits, [3000, 3000], 'honours Retry-After');
});

test('a site that keeps saying 429 ends as rate_limited (not "blocked") after a few polite retries', async () => {
  let calls = 0;
  const web = mk(() => { calls++; return new Response('slow', { status: 429 }); });
  const r = await web.scrape('https://slow.example.com/ammo');
  assert.equal(r.ok, false); assert.equal(r.error, 'rate_limited'); assert.equal(calls, 4);
});

test('slowDown doubles the pause and limits a site to one request at a time', () => {
  const g = makeGate({ gapMs: 400 });
  g.slowDown('x.com'); assert.equal(g.gapFor('x.com'), 800);
  for (let i = 0; i < 10; i++) g.slowDown('x.com');
  assert.equal(g.gapFor('x.com'), 8000); assert.equal(g.gapFor('other.com'), 400);
});

test('WooCommerce store API items become products (price in minor units, entities decoded, stock kept)', () => {
  const out = extractWoo([
    { name: 'Federal &#8211; 9mm 115gr FMJ', permalink: 'https://w.example.com/p/1', prices: { price: '21500', currency_code: 'USD', currency_minor_unit: 2 }, is_in_stock: true, images: [{ src: 'https://w.example.com/i.jpg' }] },
    { name: 'No price', permalink: 'https://w.example.com/p/2', prices: { price: '0' } }, null, { name: 'x' },
  ]);
  assert.equal(out.length, 1); assert.equal(out[0].priceCents, 21500); assert.equal(out[0].name, 'Federal - 9mm 115gr FMJ'); assert.equal(out[0].inStock, true);
});

test('detectCatalog recognises Shopify and WooCommerce, and says null for anything else', async () => {
  const s = mk((u) => (u.includes('/products.json') ? json(shop([])) : new Response('', { status: 404 })));
  assert.deepEqual(await detectCatalog(s, 'https://a.example.com'), { kind: 'shopify', base: 'https://a.example.com' });
  const w = mk((u) => (u.includes('/wp-json/wc/store') ? json([{ name: 'x', prices: {} }]) : new Response('', { status: 404 })));
  assert.deepEqual(await detectCatalog(w, 'https://b.example.com'), { kind: 'woo', base: 'https://b.example.com' });
  assert.equal(await detectCatalog(mk(() => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })), 'https://c.example.com'), null);
});

test('fetchCatalog pages through everything, and a failure on a later page fails the whole read', async () => {
  const many = (n, off) => shop(Array.from({ length: n }, (_, i) => `Item ${off + i} 9mm Luger 115gr FMJ 50 Rounds`));
  const ok = mk((u) => { const p = Number(new URL(u).searchParams.get('page')); return json(p === 1 ? many(250, 0) : many(10, 250)); });
  const r = await fetchCatalog(ok, { kind: 'shopify', base: 'https://a.example.com' });
  assert.equal(r.ok, true); assert.equal(r.products.length, 260); assert.equal(r.truncated, false);
  const bad = mk((u) => (new URL(u).searchParams.get('page') === '1' ? json(many(250, 0)) : new Response('', { status: 500 })));
  const f = await fetchCatalog(bad, { kind: 'shopify', base: 'https://a.example.com' });
  assert.equal(f.ok, false, 'a half-read catalog must never replace good data');
});

test('groupByCaliber sorts by name and drops out-of-stock products', () => {
  const g = groupByCaliber([
    { name: 'Federal 9mm Luger 115gr FMJ 1000 Rounds', inStock: true }, { name: 'PMC .223 Rem 55gr 500 Rounds' },
    { name: 'Sold Out 9mm Luger 100 Rounds', inStock: false }, { name: 'Gun cleaning kit' },
  ]);
  assert.equal(g.get('9mm').length, 1); assert.equal(g.get('.223 Rem').length, 1); assert.equal(g.size, 2);
});

test('crawl reads a catalog dealer once and fills every caliber it sells; a failing dealer keeps old prices marked old', async () => {
  const dealer = { id: 'shopdealer', name: 'Shop Dealer', url: 'https://shop.example.com' };
  const pageCalls = [];
  const web = { page: async (u) => { pageCalls.push(u); return { ok: true, body: JSON.stringify(shop(['Federal 9mm Luger 115gr FMJ 1000 Rounds', 'PMC .223 Rem 55gr FMJ 500 Rounds', 'Hornady 9mm Luger 124gr XTP 100 Rounds'])) }; }, scrape: async () => ({ ok: false, error: 'x' }) };
  const out = await crawl({ pages: { dealers: {} }, web, calibers: ['9mm', '.223 Rem', '.45 ACP'], dealers: [dealer], catalogs: { shopdealer: { kind: 'shopify', base: 'https://shop.example.com' } } });
  assert.equal(pageCalls.length, 1, 'one read for all calibers');
  assert.equal(out.files['9mm.json'].items.length, 2); assert.equal(out.files['223-rem.json'].items.length, 1);
  assert.equal(out.files['45-acp.json'].items.length, 0); assert.equal(out.files['45-acp.json'].dealers.shopdealer.ok, true);
  // now the dealer fails: yesterday's prices stay, flagged old
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prev-'));
  fs.writeFileSync(path.join(dir, '9mm.json'), JSON.stringify(out.files['9mm.json']));
  const bad = { page: async () => ({ ok: false, error: 'http_500', status: 500 }), scrape: async () => ({ ok: false }) };
  const again = await crawl({ pages: { dealers: {} }, web: bad, calibers: ['9mm'], dealers: [dealer], prevDir: dir, catalogs: { shopdealer: { kind: 'shopify', base: 'https://shop.example.com' } } });
  assert.equal(again.files['9mm.json'].items.length, 2); assert.ok(again.files['9mm.json'].items.every((i) => i.o === 1));
  assert.equal(again.files['9mm.json'].dealers.shopdealer.ok, false);
});

test('index lists only dealers that really have items', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idx-'));
  fs.writeFileSync(path.join(dir, '9mm.json'), JSON.stringify({ format: 1, caliber: '9mm', updated: new Date().toISOString(), dealers: { a: { ok: true }, b: { ok: true } }, items: [{ d: 'a', n: 'x', u: 'https://a.com/x', p: 100 }] }));
  assert.deepEqual(buildIndex(dir).dealers, ['a']);
});

test('discovery: uses the catalog when there is one; 429s never mark a dealer blocked; a real 403 still does', async () => {
  const dealer = { id: 'd1', name: 'D1', url: 'https://d1.example.com' };
  const homeOk = { ok: true, finalUrl: 'https://d1.example.com/', body: '<html></html>', status: 200 };
  const cat = mk((u) => (u.includes('/products.json') ? json(shop(['Federal 9mm Luger 115gr FMJ 1000 Rounds'])) : new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })));
  const r1 = await discoverDealer(dealer, ['9mm', '.45 ACP'], cat);
  assert.ok(r1.catalog && r1.catalogCalibers === 1 && r1.status === 'ok');
  const limited = { page: async (u) => (u === dealer.url ? homeOk : { ok: false, status: 404 }), scrape: async () => ({ ok: false, error: 'rate_limited' }), listing: async () => ({ ok: false, error: 'rate_limited' }) };
  const r2 = await discoverDealer(dealer, ['9mm', '.45 ACP', '.380 ACP', '10mm'], limited, {});
  assert.equal(r2.status, 'slow'); assert.notEqual(r2.status, 'blocked');
  const blocked = { page: async (u) => (u === dealer.url ? homeOk : { ok: false, status: 404 }), scrape: async () => ({ ok: false, error: 'blocked', message: 'blocked' }), listing: async () => ({ ok: false, error: 'blocked', message: 'blocked' }) };
  assert.equal((await discoverDealer(dealer, ['9mm'], blocked)).status, 'blocked');
  const home429 = { page: async () => ({ ok: false, status: 429 }) };
  assert.equal((await discoverDealer(dealer, ['9mm'], home429)).status, 'slow');
});
