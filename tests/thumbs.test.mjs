import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractProducts, extractShopify, imageOf } from '../proxy/extract.js';
import { thumbKey } from '../lib.js';
import { sniffImage, fetchImage, buildThumbs, listThumbs, attachThumbs, MAX_PER_RUN } from '../crawler/thumbs.mjs';
import { itemsFromPage, crawl } from '../crawler/crawl.mjs';
import { makeWeb } from '../crawler/web.js';
import { makeGate } from '../crawler/gate.js';
import { fetchPrev } from '../crawler/fetch-prev.mjs';
import { toListings } from '../snapshot.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
const WEBP = (n = 100) => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(n, 2)]);
const img = (buf, extra = {}) => new Response(buf, { status: 200, headers: { 'content-type': 'image/png', ...extra } });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'th-'));

test('extractors pick up the product picture (JSON-LD string/list/object, Shopify, og:image) and refuse junk', () => {
  const ld = (img) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'X 9mm', image: img, offers: { '@type': 'Offer', price: '10', priceCurrency: 'USD' } })}</script>`;
  assert.equal(extractProducts(ld('https://cdn.example/a.jpg'), 'https://s.example/').products[0].image, 'https://cdn.example/a.jpg');
  assert.equal(extractProducts(ld(['/img/b.jpg', 'x']), 'https://s.example/').products[0].image, 'https://s.example/img/b.jpg');
  assert.equal(extractProducts(ld({ url: 'https://cdn.example/c.png' }), 'https://s.example/').products[0].image, 'https://cdn.example/c.png');
  assert.equal(extractProducts(ld('javascript:alert(1)'), 'https://s.example/').products[0].image, null);
  assert.equal(extractProducts(ld('data:image/png;base64,AAAA'), 'https://s.example/').products[0].image, null);
  assert.equal(extractProducts(ld(12345), 'https://s.example/').products[0].image, null);
  const sh = extractShopify({ products: [{ title: 'A', handle: 'a', images: [{ src: 'https://cdn.shopify.com/a.jpg' }], variants: [{ price: '12.00', available: true }] }] }, 'https://s.example');
  assert.equal(sh[0].image, 'https://cdn.shopify.com/a.jpg');
  assert.equal(imageOf('x'.repeat(700), 'https://s.example'), null);
});

test('thumbKey: stable names per caliber + brand + product line; unknown brands get none', () => {
  assert.equal(thumbKey('Federal American Eagle 9mm Luger 115gr FMJ 1000 Rounds', '9mm'), '9mm/federal-american-eagle');
  assert.equal(thumbKey('Federal American Eagle 9mm 124gr FMJ 50 Round Box', '9mm'), '9mm/federal-american-eagle', 'pack size and grain do not change the key');
  assert.equal(thumbKey('Speer Gold Dot 9mm 124gr JHP 50 rounds', '9mm'), '9mm/speer-gold-dot');
  assert.equal(thumbKey('Federal 9mm 115gr FMJ', '9mm'), '9mm/federal-standard');
  assert.equal(thumbKey('Nobody Ammo 9mm', '9mm'), null); assert.equal(thumbKey('Federal 9mm', ''), null); assert.equal(thumbKey(null, '9mm'), null);
  for (const t of ['<img src=x onerror=1> Federal 9mm', '../../etc/passwd Federal 9mm', 'Federal "; DROP 9mm']) assert.match(thumbKey(t, '9mm') ?? '9mm/ok', /^[a-z0-9-]+\/[a-z0-9-]+$/);
});

test('sniffImage trusts bytes, not claims', () => {
  assert.equal(sniffImage(PNG), 'png'); assert.equal(sniffImage(WEBP()), 'webp');
  assert.equal(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')), null);
  assert.equal(sniffImage(Buffer.from('<html>hi</html> padding padding')), null); assert.equal(sniffImage(Buffer.alloc(3)), null); assert.equal(sniffImage(null), null);
});

test('fetchImage: https only, no private networks (also via redirect), size cap, real pictures only, robots respected', async () => {
  const ok = async () => img(PNG);
  assert.ok(await fetchImage('https://cdn.example/a.png', { fetchImpl: ok }));
  assert.equal(await fetchImage('http://cdn.example/a.png', { fetchImpl: ok }), null, 'plain http refused');
  assert.equal(await fetchImage('https://127.0.0.1/a.png', { fetchImpl: ok }), null); assert.equal(await fetchImage('https://192.168.1.5/a.png', { fetchImpl: ok }), null);
  assert.equal(await fetchImage('not a url', { fetchImpl: ok }), null);
  const redir = async (u) => (String(u).includes('cdn.example') ? new Response('', { status: 302, headers: { location: 'https://10.0.0.1/secret.png' } }) : img(PNG));
  assert.equal(await fetchImage('https://cdn.example/r.png', { fetchImpl: redir }), null, 'redirect into a private network refused');
  assert.equal(await fetchImage('https://cdn.example/big.png', { fetchImpl: async () => img(PNG, { 'content-length': '9999999' }) }), null);
  assert.equal(await fetchImage('https://cdn.example/big.png', { fetchImpl: async () => img(Buffer.concat([PNG, Buffer.alloc(1_600_000)])) }), null);
  assert.equal(await fetchImage('https://cdn.example/x.png', { fetchImpl: async () => img(Buffer.from('<svg><script>1</script></svg>')) }), null);
  assert.equal(await fetchImage('https://cdn.example/x.png', { fetchImpl: async () => new Response('no', { status: 404 }) }), null);
  assert.equal(await fetchImage('https://cdn.example/x.png', { fetchImpl: async () => { throw new Error('down'); } }), null);
  const loop = async () => new Response('', { status: 302, headers: { location: 'https://cdn.example/again' } });
  assert.equal(await fetchImage('https://cdn.example/l.png', { fetchImpl: loop }), null, 'redirect loops end');
  const web = makeWeb({ fetchImpl: async (u) => (String(u).endsWith('/robots.txt') ? new Response('User-agent: *\nDisallow: /private', { status: 200 }) : img(PNG)), gate: makeGate({ gapMs: 1 }) });
  assert.equal(await fetchImage('https://cdn.example/private/a.png', { fetchImpl: async () => img(PNG), web }), null, 'robots.txt applies to pictures too');
});

const fakeResize = async (buf) => WEBP(60);
test('buildThumbs: downloads each picture once, keeps old ones, honours the block list and the per-run cap', async () => {
  const out = tmp(), prev = tmp(); let hits = 0;
  const fetchImpl = async () => { hits++; return img(PNG); };
  const cand = { '9mm': { '9mm/federal-american-eagle': 'https://cdn.example/a.png', '9mm/speer-gold-dot': 'https://cdn.example/b.png', '9mm/bad key!': 'https://cdn.example/c.png', '45-acp/federal-standard': 'https://cdn.example/d.png' } };
  const r1 = await buildThumbs({ candidates: cand, outDir: out, resize: fakeResize, fetchImpl, blocklist: ['9mm/speer-gold-dot'] });
  assert.equal(r1.stats.added, 1); assert.equal(r1.stats.blocked, 1); assert.ok(r1.stats.skipped >= 2); assert.deepEqual(r1.th, { '9mm': ['federal-american-eagle'] }); assert.equal(hits, 1);
  // second run reads the previous output: nothing is downloaded again
  const r2 = await buildThumbs({ candidates: cand, prevDir: out, outDir: prev, resize: fakeResize, fetchImpl, blocklist: ['9mm/speer-gold-dot'] });
  assert.equal(hits, 1, 'no second download'); assert.equal(r2.stats.kept, 1); assert.deepEqual(r2.th, { '9mm': ['federal-american-eagle'] });
  // a brand that is out of stock today keeps its saved picture
  const r3 = await buildThumbs({ candidates: { '9mm': {} }, prevDir: prev, outDir: tmp(), resize: fakeResize, fetchImpl });
  assert.deepEqual(r3.th, { '9mm': ['federal-american-eagle'] });
  // blocking removes a saved picture
  const r4 = await buildThumbs({ candidates: {}, prevDir: prev, outDir: out, resize: fakeResize, fetchImpl, blocklist: ['9mm/federal-american-eagle'] });
  assert.deepEqual(r4.th, {});
  // cap per run
  const many = { '9mm': Object.fromEntries(Array.from({ length: MAX_PER_RUN + 40 }, (_, i) => [`9mm/brand-${i}`, `https://cdn.example/${i}.png`])) };
  const r5 = await buildThumbs({ candidates: many, outDir: tmp(), resize: fakeResize, fetchImpl }); assert.equal(r5.stats.added, MAX_PER_RUN);
  // resize failures, oversized or tiny results, and a missing resizer never break a run
  assert.equal((await buildThumbs({ candidates: cand, outDir: tmp(), resize: async () => { throw new Error('bad image'); }, fetchImpl })).stats.failed, 2);
  assert.equal((await buildThumbs({ candidates: cand, outDir: tmp(), resize: async () => Buffer.alloc(40_000), fetchImpl })).stats.added, 0);
  assert.deepEqual((await buildThumbs({ candidates: cand, outDir: tmp(), resize: null, fetchImpl })).th, {});
  assert.deepEqual((await buildThumbs({ candidates: null, outDir: tmp(), resize: fakeResize, fetchImpl })).th, {});
});

test('a hostile saved folder is ignored (wrong names, oversize files)', async () => {
  const prev = tmp(); fs.mkdirSync(path.join(prev, 'thumbs/9mm'), { recursive: true });
  fs.writeFileSync(path.join(prev, 'thumbs/9mm/ok-one.webp'), WEBP()); fs.writeFileSync(path.join(prev, 'thumbs/9mm/Bad Name.webp'), WEBP()); fs.writeFileSync(path.join(prev, 'thumbs/9mm/huge.webp'), Buffer.alloc(40_000)); fs.writeFileSync(path.join(prev, 'thumbs/9mm/script.js'), 'x');
  const out = tmp(); const r = await buildThumbs({ candidates: {}, prevDir: prev, outDir: out, resize: fakeResize });
  assert.deepEqual(r.th, { '9mm': ['ok-one'] });
});

test('itemsFromPage collects one picture per key, https only, first one wins', () => {
  const d = { id: 'a', url: 'https://shop-a.example' }; const imgs = new Map();
  itemsFromPage(d, '9mm', 'https://shop-a.example/9mm', [
    { name: 'Federal American Eagle 9mm 115gr FMJ 1000 Rounds', url: 'https://shop-a.example/p/1', priceCents: 28000, inStock: true, currency: 'USD', image: 'https://cdn.example/1.jpg' },
    { name: 'Federal American Eagle 9mm 124gr FMJ 500 Rounds', url: 'https://shop-a.example/p/2', priceCents: 14000, inStock: true, currency: 'USD', image: 'https://cdn.example/2.jpg' },
    { name: 'Speer Gold Dot 9mm 124gr 50 Rounds', url: 'https://shop-a.example/p/3', priceCents: 3000, inStock: true, currency: 'USD', image: 'http://insecure.example/3.jpg' },
    { name: 'Hornady Critical Duty 9mm 135gr 25 Rounds', url: 'https://shop-a.example/p/4', priceCents: 3000, inStock: false, currency: 'USD', image: 'https://cdn.example/4.jpg' },
  ], imgs);
  assert.deepEqual(Object.fromEntries(imgs), { '9mm/federal-american-eagle': 'https://cdn.example/1.jpg' });
});

test('crawl returns picture candidates and the full pipeline attaches th lists to the price files', async () => {
  const html = `<script type="application/ld+json">${JSON.stringify([{ '@type': 'Product', name: 'Federal American Eagle 9mm Luger 115gr FMJ 1000 Rounds', image: 'https://cdn.example/fed.png', offers: { '@type': 'Offer', price: '280', priceCurrency: 'USD', availability: 'https://schema.org/InStock' } }]).replace(/</g, '\\u003c')}</script>`;
  const fetchImpl = async (u) => { const x = new URL(u); if (x.host === 'cdn.example') return img(PNG); if (x.pathname === '/9mm') return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }); return new Response('no', { status: 404 }); };
  const web = makeWeb({ fetchImpl, gate: makeGate({ gapMs: 1 }) });
  const dealers = [{ id: 'a', name: 'A', url: 'https://shop-a.example' }];
  const { files, candidates } = await crawl({ pages: { dealers: { a: { '9mm': ['https://shop-a.example/9mm'] } } }, web, calibers: ['9mm'], dealers });
  assert.deepEqual(candidates['9mm'], { '9mm/federal-american-eagle': 'https://cdn.example/fed.png' });
  const out = tmp(); const { th } = await buildThumbs({ candidates, outDir: out, web, resize: fakeResize, fetchImpl });
  attachThumbs(files, th); assert.deepEqual(files['9mm.json'].th, ['federal-american-eagle']);
});

test('fetchPrev also restores the pictures listed in each price file, ignoring bad ones', async () => {
  const dir = tmp();
  const f = async (u) => {
    if (u.endsWith('/9mm.json')) return new Response(JSON.stringify({ format: 1, caliber: '9mm', items: [], th: ['good-one', 'bad-one', '../evil', 'x y'] }));
    if (u.endsWith('/thumbs/9mm/good-one.webp')) return new Response(WEBP()); if (u.endsWith('/thumbs/9mm/bad-one.webp')) return new Response('<html>');
    return new Response('no', { status: 404 });
  };
  await fetchPrev('https://x.example/data/', dir, f);
  assert.deepEqual(listThumbs(dir), { '9mm': ['good-one'] });
});

test('toListings attaches a thumbnail only when the price file lists it', () => {
  const sites = [{ id: 's1', catalogId: 'a', enabled: true, homeUrl: 'https://shop-a.example' }];
  const at = new Date().toISOString();
  const snap = { format: 1, caliber: '9mm', updated: at, dealers: { a: { ok: true, at } }, th: ['federal-american-eagle', '../x', 5], items: [
    { d: 'a', n: 'Federal American Eagle 9mm 115gr FMJ 1000 Rounds', u: 'https://shop-a.example/p/1', p: 28000, r: 1000, s: 1 },
    { d: 'a', n: 'Speer Gold Dot 9mm 124gr 50 Rounds', u: 'https://shop-a.example/p/2', p: 3000, r: 50, s: 1 }] };
  const { listings } = toListings(snap, sites);
  assert.equal(listings[0].thumb, 'thumbs/9mm/federal-american-eagle.webp'); assert.equal(listings[1].thumb, null);
  assert.equal(toListings({ ...snap, th: undefined }, sites).listings[0].thumb, null);
});
