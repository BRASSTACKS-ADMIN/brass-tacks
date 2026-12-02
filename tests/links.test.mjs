import test from 'node:test';
import assert from 'node:assert/strict';
import { safeLink, pageAllowed, cleanProduct, sameSite, hostOf, looksTooCheap, BLOCKED_HOSTS } from '../links.js';
import { DEALERS } from '../catalog.js';
import { extractProducts, extractShopify, priceToCents } from '../proxy/extract.js';
import { scrapeUrl } from '../proxy/scrape.js';

const HOME = ['https://www.example-ammo.com'];

test('safeLink: same site, subdomains and www all pass', () => {
  assert.equal(safeLink('https://www.example-ammo.com/p/1', HOME).host, 'example-ammo.com');
  assert.equal(safeLink('https://example-ammo.com/p/1', HOME).href, 'https://example-ammo.com/p/1');
  assert.equal(safeLink('https://shop.example-ammo.com/x', HOME).host, 'shop.example-ammo.com');
});
test('safeLink: look-alike and foreign hosts are rejected', () => {
  for (const u of ['https://example-ammo.com.evil.io/x', 'https://evil.io/example-ammo.com', 'https://examp1e-ammo.com', 'https://notexample-ammo.com', 'https://example-ammo.co',
    'https://xn--exmple-ammo-9ib.com', 'https://example-ammo.com@evil.io/', 'https://user:pw@example-ammo.com/']) assert.equal(safeLink(u, HOME), null, u);
});
test('safeLink: dangerous schemes and junk are rejected', () => {
  for (const u of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>1</script>', 'mailto:a@b.c', 'tel:555', 'file:///etc/passwd', 'ftp://example-ammo.com', '//example-ammo.com/x', '/relative', '', '   ', null, undefined, 42, {}, [], 'https://', 'http://127.0.0.1/', 'http://10.0.0.1/', 'https://localhost/', 'https://[::1]/'])
    assert.equal(safeLink(u, ['https://example-ammo.com', 'http://127.0.0.1', 'https://localhost']), null, String(u));
});
test('safeLink: http is upgraded to https when the dealer uses https; kept when the dealer is http only', () => {
  assert.equal(safeLink('http://www.example-ammo.com/a', HOME).href, 'https://www.example-ammo.com/a');
  assert.equal(safeLink('http://old-shop.com/a', ['http://old-shop.com']).href, 'http://old-shop.com/a');
});
test('safeLink: blocked hosts are refused even on their own site', () => {
  assert.equal(safeLink('https://bad.example/x', ['https://bad.example'], ['bad.example']), null);
  assert.equal(safeLink('https://shop.bad.example/x', ['https://bad.example'], ['bad.example']), null);
  assert.ok(Array.isArray(BLOCKED_HOSTS));
});
test('safeLink: control characters / unicode tricks do not escape the host check', () => {
  for (const u of ['https://example-ammo.com\u0000.evil.io/', 'https://example-ammo.com%2eevil.io/', 'https://example-ammo.com\\@evil.io/', 'https://evil.io\\.example-ammo.com/', 'https://example‐ammo.com/', 'https://ехample-ammo.com/'])
    { const r = safeLink(u, HOME); assert.ok(r === null || sameSite(r.host, 'example-ammo.com'), `${u} -> ${r && r.href}`); }
});
test('pageAllowed: user pages must be on the dealer site', () => {
  assert.equal(pageAllowed('https://www.example-ammo.com/9mm', 'https://example-ammo.com'), true);
  assert.equal(pageAllowed('https://evil.io/9mm', 'https://example-ammo.com'), false);
  assert.equal(pageAllowed('javascript:1', 'https://example-ammo.com'), false);
  assert.equal(pageAllowed('https://anything.com/x', ''), true);
});
test('cleanProduct: bad records are dropped, foreign links are replaced by the page', () => {
  const page = 'https://www.example-ammo.com/9mm';
  assert.equal(cleanProduct(null, HOME, page), null);
  assert.equal(cleanProduct({ name: '', priceCents: 100, url: page }, HOME, page), null);
  assert.equal(cleanProduct({ name: 'x', priceCents: 0, url: page }, HOME, page), null);
  assert.equal(cleanProduct({ name: 'x', priceCents: 12.5, url: page }, HOME, page), null);
  assert.equal(cleanProduct({ name: 'x', priceCents: NaN, url: page }, HOME, page), null);
  assert.equal(cleanProduct({ name: 'x', priceCents: -5, url: page }, HOME, page), null);
  const ok = cleanProduct({ name: ' 9mm  FMJ \n 500 rd ', priceCents: 12000, url: 'https://evil.io/phish', inStock: 'yes' }, HOME, page);
  assert.equal(ok.url, page); assert.equal(ok.name, '9mm FMJ 500 rd'); assert.equal(ok.inStock, null); assert.equal(ok.linkFixed, true);
  assert.equal(cleanProduct({ name: 'a'.repeat(900), priceCents: 5, url: page }, HOME, page).name.length, 200);
  assert.equal(cleanProduct({ name: 'x', priceCents: 5, url: 'javascript:1' }, HOME, 'data:x'), null);
});
test('looksTooCheap flags only absurdly low prices', () => {
  assert.equal(looksTooCheap(10), true); assert.equal(looksTooCheap(39), true);
  for (const m of [40, 120, 269, 0, -1, NaN, Infinity]) assert.equal(looksTooCheap(m), false, String(m));
});
test('every catalog dealer has a valid, public https/http home and a unique id', () => {
  const ids = new Set();
  for (const d of DEALERS) {
    assert.ok(!ids.has(d.id), `dup id ${d.id}`); ids.add(d.id);
    const lk = safeLink(d.url, [d.url]);
    assert.ok(lk, `bad home for ${d.name}: ${d.url}`);
    assert.ok(!/\s/.test(d.url));
    for (const p of d.pages) assert.ok(pageAllowed(p, d.url), `${d.name} page ${p}`);
  }
  assert.ok(DEALERS.length >= 20);
});

// ---------- extractor fuzz: hostile / broken pages must never throw ----------
const rnd = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
test('extractProducts never throws on garbage, truncated or hostile HTML', () => {
  const r = rnd(7);
  const frags = ['<script type="application/ld+json">', '</script>', '{"@type":"Product","name":"x","offers":{"price":"12.5"}}', '{"@type":', '[[[[', '<meta property="og:price:amount" content="9">', '<meta ', '\u0000', '"', '{{{', 'null', '<![CDATA[', '-->', '<!--', 'Infinity', '{"offers":[null,1,"a",{"price":{}}]}', '&#xZZ;', '&#99999999999;', '<script type="application/ld+json">{"@type":["Product"],"name":{"a":1},"offers":[{"price":"1,5"}]}</script>'];
  for (let i = 0; i < 3000; i++) {
    let html = ''; for (let k = 0, n = 1 + Math.floor(r() * 12); k < n; k++) html += frags[Math.floor(r() * frags.length)];
    assert.doesNotThrow(() => extractProducts(html, 'https://example-ammo.com/p'), html);
  }
  assert.doesNotThrow(() => extractProducts('', 'https://x.com'));
  assert.doesNotThrow(() => extractProducts('<script type="application/ld+json">' + '['.repeat(5000) + '</script>', 'https://x.com'));
});
test('extractShopify and priceToCents tolerate nonsense', () => {
  for (const j of [null, undefined, 5, 'x', [], {}, { products: null }, { products: [null, 1, { variants: 'x' }, { variants: [null, { price: 'abc' }, { price: '9.99', title: 't' }], title: 'T', handle: 'h' }] }])
    assert.doesNotThrow(() => extractShopify(j, 'https://x.com'));
  for (const v of [null, undefined, '', 'abc', '$', '1e9', {}, [], NaN, Infinity, '-5', '0', '1,2,3', '$1,299.99', 19.99, '12,50']) assert.doesNotThrow(() => priceToCents(v));
  assert.equal(priceToCents('$1,299.99'), 129999); assert.equal(priceToCents('12,50'), 1250); assert.equal(priceToCents('0'), null);
});

// ---------- scraper: links on a page may not point off-site ----------
test('scrapeUrl keeps product links on the dealer site', async () => {
  const html = `<script type="application/ld+json">${JSON.stringify([
    { '@type': 'Product', name: 'Good 9mm 500 rd', url: '/p/good', offers: { price: '120.00', availability: 'InStock' } },
    { '@type': 'Product', name: 'Phish 9mm 500 rd', url: 'https://evil.io/phish', offers: { price: '9.99', availability: 'InStock' } },
    { '@type': 'Product', name: 'Script 9mm', url: 'javascript:alert(1)', offers: { price: '50' } }])}</script>`;
  const fetchImpl = async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
  const r = await scrapeUrl('https://www.example-ammo.com/9mm', { fetchImpl });
  assert.equal(r.ok, true);
  for (const p of r.products) assert.ok(/^https:\/\/www\.example-ammo\.com\//.test(p.url), p.url);
  assert.equal(r.products.find((p) => p.name.startsWith('Good')).url, 'https://www.example-ammo.com/p/good');
});
