import assert from 'node:assert/strict';
import { extractProducts, extractShopify, priceToCents } from '../proxy/extract.js';
import { isPrivateHost, scrapeUrl } from '../proxy/scrape.js';
import { handle } from '../proxy/handler.js';

let pass = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ', name); } catch (e) { console.error('  FAIL', name, '\n      ', e.message); process.exitCode = 1; } };
const page = (body, type = 'text/html') => new Response(body, { status: 200, headers: { 'content-type': type } });
const ld = (o) => `<html><head><script type="application/ld+json">${JSON.stringify(o)}</script></head></html>`;

console.log('Extraction');
await t('priceToCents handles formats', () => {
  assert.equal(priceToCents('$1,299.99'), 129999); assert.equal(priceToCents(19.99), 1999); assert.equal(priceToCents('19,99'), 1999);
  assert.equal(priceToCents('0'), null); assert.equal(priceToCents('free'), null);
});
await t('JSON-LD ItemList of products with offers + availability', () => {
  const html = ld({ '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: [
    { '@type': 'ListItem', position: 1, item: { '@type': 'Product', name: 'Federal 9mm 115gr &amp; FMJ 50 Rounds', url: '/p/1', offers: { '@type': 'Offer', price: '17.99', priceCurrency: 'USD', availability: 'https://schema.org/InStock' } } },
    { '@type': 'ListItem', position: 2, item: { '@type': 'Product', name: 'Blazer 9mm 1000 Rounds', url: '/p/2', offers: [{ '@type': 'Offer', price: 289, priceCurrency: 'USD', availability: 'https://schema.org/OutOfStock' }] } },
  ] });
  const { products, method } = extractProducts(html, 'https://shop.test/9mm');
  assert.equal(method, 'json-ld'); assert.equal(products.length, 2);
  assert.equal(products[0].name, 'Federal 9mm 115gr & FMJ 50 Rounds'); assert.equal(products[0].priceCents, 1799); assert.equal(products[0].url, 'https://shop.test/p/1'); assert.equal(products[0].inStock, true);
  assert.equal(products[1].priceCents, 28900); assert.equal(products[1].inStock, false);
});
await t('JSON-LD @graph, AggregateOffer lowPrice, ProductGroup variants, malformed block skipped', () => {
  const html = '<script type="application/ld+json">{not json</script>' + ld({ '@graph': [
    { '@type': 'Product', name: 'Bulk .223', url: 'https://s.test/a', offers: { '@type': 'AggregateOffer', lowPrice: '0.45', priceCurrency: 'USD' } },
    { '@type': 'ProductGroup', name: 'Group', hasVariant: [{ '@type': 'Product', name: 'Var 20 rd', offers: { price: '9.99', priceCurrency: 'USD' } }] },
  ] });
  const { products } = extractProducts(html, 'https://s.test/');
  assert.equal(products.length, 2); assert.deepEqual(products.map((p) => p.priceCents).sort((a, b) => a - b), [45, 999]);
});
await t('Open Graph fallback and no-data case', () => {
  const og = '<meta property="og:title" content="Winchester 9mm 100 Rounds"><meta property="product:price:amount" content="29.99"><meta property="product:price:currency" content="USD">';
  const r = extractProducts(`<html><head>${og}</head></html>`, 'https://s.test/x');
  assert.equal(r.method, 'open-graph'); assert.equal(r.products[0].priceCents, 2999);
  assert.equal(extractProducts('<html>nothing</html>', 'https://s.test').products.length, 0);
});
await t('Shopify products.json variants', () => {
  const ps = extractShopify({ products: [{ title: 'PMC 9mm', handle: 'pmc-9mm', variants: [{ title: '50 Rounds', price: '14.99', available: true }, { title: '1000 Rounds', price: '259.00', available: false }] }] }, 'https://s.test');
  assert.equal(ps.length, 2); assert.equal(ps[1].name, 'PMC 9mm - 1000 Rounds'); assert.equal(ps[1].priceCents, 25900); assert.equal(ps[1].inStock, false); assert.equal(ps[0].url, 'https://s.test/products/pmc-9mm');
});

console.log('Safety');
await t('private / local hosts are refused', () => {
  for (const h of ['localhost', '127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '169.254.169.254', '[::1]', 'nas.local', 'db.internal', '100.64.0.1', '0.0.0.0'])
    assert.ok(isPrivateHost(h), h);
  for (const h of ['example.com', '8.8.8.8', 'shop.sub.example.co.uk']) assert.ok(!isPrivateHost(h), h);
  assert.ok(isPrivateHost(new URL('http://2130706433/').hostname)); // decimal IP normalises to 127.0.0.1
});
await t('scrapeUrl refuses private targets and non-http schemes', async () => {
  const calls = [];
  const f = async (u) => { calls.push(u); return page('x'); };
  assert.equal((await scrapeUrl('http://169.254.169.254/latest/meta-data', { fetchImpl: f })).error, 'forbidden_host');
  assert.equal((await scrapeUrl('file:///etc/passwd', { fetchImpl: f })).error, 'bad_url');
  assert.equal((await scrapeUrl('not a url', { fetchImpl: f })).error, 'bad_url');
  assert.equal(calls.length, 0);
});
await t('redirects to a private address are refused (SSRF via redirect)', async () => {
  const f = async (u) => (u.startsWith('https://evil.test') ? new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/admin' } }) : page('should not get here'));
  assert.equal((await scrapeUrl('https://evil.test/r', { fetchImpl: f })).error, 'forbidden_host');
});
await t('blocked sites are reported, not bypassed', async () => {
  const f = async () => new Response('<html>Attention Required! | Cloudflare</html>', { status: 403, headers: { 'content-type': 'text/html' } });
  const r = await scrapeUrl('https://shop.test/x', { fetchImpl: f });
  assert.equal(r.ok, false); assert.equal(r.error, 'blocked'); assert.match(r.message, /doesn’t try to get around/);
});
await t('no-products and 404 give actionable messages', async () => {
  assert.equal((await scrapeUrl('https://s.test/', { fetchImpl: async () => page('<html>js app</html>') })).error, 'no_products');
  assert.equal((await scrapeUrl('https://s.test/', { fetchImpl: async () => new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } }) })).error, 'not_found');
});
await t('shopify fallback is used when the page itself has no structured data', async () => {
  const f = async (u) => (u.includes('products.json') ? page(JSON.stringify({ products: [{ title: 'A', handle: 'a', variants: [{ title: 'Default Title', price: '10.00', available: true }] }, { title: 'B', handle: 'b', variants: [{ title: 'Default Title', price: '20.00', available: true }] }] }), 'application/json')
    : page('<html><script src="https://cdn.shopify.com/x.js"></script></html>'));
  const r = await scrapeUrl('https://s.test/collections/9mm', { fetchImpl: f });
  assert.equal(r.ok, true); assert.equal(r.method, 'shopify-json'); assert.equal(r.count, 2);
});

console.log('Auth & CORS');
const env = { TOKEN: 'secret-token-123', ALLOWED_ORIGIN: 'https://app.test' };
const req = (path, headers = {}, method = 'GET') => new Request(`https://proxy.test${path}`, { method, headers });
await t('rejects missing/wrong token, accepts the right one', async () => {
  assert.equal((await handle(req('/health', { Origin: 'https://app.test' }), env)).status, 401);
  assert.equal((await handle(req('/health', { Origin: 'https://app.test', 'X-Token': 'nope' }), env)).status, 401);
  const ok = await handle(req('/health', { Origin: 'https://app.test', 'X-Token': env.TOKEN }), env);
  assert.equal(ok.status, 200); assert.equal(ok.headers.get('access-control-allow-origin'), 'https://app.test');
});
await t('unknown origins are blocked; preflight works; unconfigured proxy fails closed', async () => {
  const bad = await handle(req('/health', { Origin: 'https://evil.test', 'X-Token': env.TOKEN }), env);
  assert.equal(bad.status, 403); assert.equal(bad.headers.get('access-control-allow-origin'), null);
  const pre = await handle(req('/scrape', { Origin: 'https://app.test' }, 'OPTIONS'), env);
  assert.equal(pre.status, 204); assert.match(pre.headers.get('access-control-allow-headers'), /X-Token/);
  assert.equal((await handle(req('/health', { 'X-Token': 'x' }), { ALLOWED_ORIGIN: '*' })).status, 500);
});
await t('/scrape requires a url and refuses private targets through the handler', async () => {
  const h = { Origin: 'https://app.test', 'X-Token': env.TOKEN };
  assert.equal((await handle(req('/scrape', h), env)).status, 400);
  const r = await (await handle(req('/scrape?url=' + encodeURIComponent('http://localhost:22/'), h), env)).json();
  assert.equal(r.error, 'forbidden_host');
});

console.log(`\n${pass} proxy checks passed`);

// ---------- shared page cache ----------
import { handle as handleCache } from '../proxy/handler.js';
{
  const mk = () => { const store = new Map(); let calls = 0; return { calls: () => calls, cache: { get: async (k) => store.get(k) ?? null, put: async (k, v) => { calls++; store.set(k, v); } } }; };
  const html = '<script type="application/ld+json">{"@type":"Product","name":"9mm 500 Round","url":"/p","offers":{"price":"100"}}</script>';
  const realFetch = globalThis.fetch; let upstream = 0;
  globalThis.fetch = async () => { upstream++; return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }); };
  const req = (q) => new Request(`https://proxy.test/scrape?url=${encodeURIComponent('https://www.example-ammo.com/9mm')}${q}`, { headers: { 'X-Token': 't', Origin: 'https://app.test' } });
  const c = mk(); const env = { TOKEN: 't', ALLOWED_ORIGIN: 'https://app.test', cache: c.cache };
  const a = await (await handleCache(req(''), env)).json(); const b = await (await handleCache(req(''), env)).json();
  console.assert(a.ok && !a.cached, 'first request is live'); console.assert(b.ok && b.cached === true, 'second request is served from cache');
  console.assert(upstream === 1, `dealer fetched once (got ${upstream})`);
  const f = await (await handleCache(req('&fresh=1'), env)).json(); console.assert(f.ok && !f.cached && upstream === 2, 'fresh=1 skips the cache');
  globalThis.fetch = async () => new Response('nope', { status: 500 });
  const e1 = mk(); const envE = { TOKEN: 't', ALLOWED_ORIGIN: 'https://app.test', cache: e1.cache };
  await handleCache(req(''), envE); console.assert(e1.calls() === 0, 'failed fetches are never cached');
  const broken = { TOKEN: 't', ALLOWED_ORIGIN: 'https://app.test', cache: { get: async () => { throw new Error('x'); }, put: async () => { throw new Error('y'); } } };
  globalThis.fetch = async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
  const ok = await (await handleCache(req(''), broken)).json(); console.assert(ok.ok, 'a broken cache never breaks a search');
  globalThis.fetch = realFetch; console.log('4 cache checks passed');
}
