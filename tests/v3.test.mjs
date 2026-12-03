import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWeb } from '../crawler/web.js';
import { makeGate } from '../crawler/gate.js';
import { extractCards, nextPageUrl, pricesIn } from '../proxy/cards.js';
import { parseSitemap, categoryCandidates, sweepCandidates, sitemapLocs } from '../crawler/sitemap.mjs';
import { fetchCatalog, looksLikeSweep } from '../crawler/catalog.mjs';
import { discoverDealer, searchUrls } from '../crawler/discover.mjs';
import { crawl } from '../crawler/crawl.mjs';

const html = (b, status = 200) => new Response(b, { status, headers: { 'content-type': 'text/html' } });
const mk = (routes) => makeWeb({ fetchImpl: async (url) => { const u = new URL(url); if (u.pathname === '/robots.txt') return new Response('', { status: 404 }); const r = routes[u.pathname + u.search] ?? routes[u.pathname]; return r == null ? new Response('nf', { status: 404 }) : (typeof r === 'function' ? r(u) : html(r)); }, sleep: async () => {}, gate: makeGate({ gapMs: 0 }) });

// a BigCommerce / Magento-style listing: no JSON-LD, just cards
const card = (n, price, extra = '') => `<li class="product"><a href="/p/${encodeURIComponent(n)}.html"><img data-src="/img/${n.length}.jpg"></a><a class="name" href="/p/${encodeURIComponent(n)}.html">${n}</a><span class="price">${price}</span>${extra}<button>Add to cart</button></li>`;
const names9 = ['Federal 9mm Luger 115gr FMJ 100 Rounds', 'Winchester 9mm Luger 124gr FMJ 50 Rounds', 'Blazer Brass 9mm 115gr FMJ 1000 Rounds', 'PMC Bronze 9mm 115gr FMJ 50 Rounds'];
const page1 = `<html><body><ul>${names9.map((n, i) => card(n, `$${20 + i}.99`)).join('')}${card('Hornady .45 ACP 230gr XTP 20 Rounds', '<s>$30.00</s> $24.50')}${card('Sold Out Example 9mm 124gr 50 Rounds', '$99.00', '<span>Out of stock</span>')}</ul><a rel="next" href="/ammo?page=2">Next</a></body></html>`;

test('cards: titles, prices (sale price wins), stock, images from a page with no structured data', () => {
  const out = extractCards(page1, 'https://shop.example/ammo');
  assert.equal(out.length, 6);
  const f = out.find((p) => /Federal/.test(p.name)); assert.equal(f.priceCents, 2099); assert.equal(f.inStock, true); assert.match(f.image, /^https:\/\/shop\.example\/img\//);
  assert.equal(out.find((p) => /Hornady/.test(p.name)).priceCents, 2450, 'lowest shown price (the sale price) is used');
  assert.equal(out.find((p) => /Sold Out/.test(p.name)).inStock, false);
});

test('cards: per-round prices, savings and nav links are not mistaken for the price', () => {
  assert.deepEqual(pricesIn('$0.42/rd  $42.00  Save $5.00'), [4200]);
  const out = extractCards('<a href="/cart">Cart $12.00</a><a href="/p/1">Federal 9mm 115gr FMJ 100 Rounds</a> <b>$29.99</b> <i>$0.30 per round</i>', 'https://s.example/');
  assert.equal(out.length, 1); assert.equal(out[0].priceCents, 2999);
});

test('nextPageUrl: rel=next, a Next link that is a page number, and never a dead or off-site link', () => {
  assert.equal(nextPageUrl('<link rel="next" href="/ammo?page=3">', 'https://s.example/ammo?page=2'), 'https://s.example/ammo?page=3');
  assert.equal(nextPageUrl('<a href="/ammo/page/2/">Next &raquo;</a>', 'https://s.example/ammo/'), 'https://s.example/ammo/page/2/');
  assert.equal(nextPageUrl('<a href="/ammo/page/2/">Next</a>', 'https://s.example/ammo/'), 'https://s.example/ammo/page/2/');
  assert.equal(nextPageUrl('<a href="/other">Next</a>', 'https://s.example/ammo'), null, 'not a page link');
  assert.equal(nextPageUrl('<a href="https://evil.example/?page=2" rel="next">Next</a>', 'https://s.example/ammo'), null);
  assert.equal(nextPageUrl('<a class="next disabled" href="?page=2">Next</a>', 'https://s.example/ammo'), null);
});

test('listing follows Next links, never repeats a page, and flags a half-read listing as partial', async () => {
  const p2 = `<ul>${card('Remington UMC 9mm 115gr FMJ 100 Rounds', '$27.99')}${card('Sig 9mm 124gr FMJ 50 Rounds', '$22.00')}</ul>`;
  const web = mk({ '/ammo': page1, '/ammo?page=2': p2 });
  const r = await web.listing('https://shop.example/ammo');
  assert.equal(r.ok, true); assert.equal(r.pages, 2); assert.equal(r.products.length, 8); assert.equal(r.partial, false);
  const looped = mk({ '/ammo': `${p2}<a rel="next" href="/ammo">Next</a>` });
  assert.equal((await looped.listing('https://shop.example/ammo')).pages, 1, 'a Next that points back is ignored');
  const half = mk({ '/ammo': page1, '/ammo?page=2': () => new Response('down', { status: 500 }) });
  const h = await half.listing('https://shop.example/ammo');
  assert.equal(h.ok, true); assert.equal(h.partial, true);
  assert.equal((await mk({}).listing('https://shop.example/ammo')).ok, false, 'first page failing is a failure');
});

test('sitemap: index files are followed, caliber category pages found, single product pages and non-ammo pages ignored', async () => {
  assert.equal(parseSitemap('<sitemapindex><sitemap><loc>https://s.example/a.xml</loc></sitemap></sitemapindex>').index, true);
  const web = mk({
    '/sitemap.xml': '<sitemapindex><sitemap><loc>https://s.example/sitemap-products.xml</loc></sitemap><sitemap><loc>https://s.example/sitemap-categories.xml</loc></sitemap></sitemapindex>',
    '/sitemap-categories.xml': '<urlset><url><loc>https://s.example/ammo/9mm-luger</loc></url><url><loc>https://s.example/ammunition</loc></url><url><loc>https://s.example/handgun-ammo</loc></url><url><loc>https://s.example/about</loc></url></urlset>',
    '/sitemap-products.xml': '<urlset><url><loc>https://s.example/federal-9mm-luger-115gr-fmj-100-rounds</loc></url></urlset>',
  });
  const locs = await sitemapLocs(web, 'https://s.example');
  assert.ok(locs.includes('https://s.example/ammo/9mm-luger') && !locs.some((u) => /federal-9mm/.test(u)), 'product sitemap is skipped');
  assert.deepEqual(categoryCandidates(locs.concat(['https://s.example/federal-9mm-luger-115gr-fmj-100-rounds']), ['-9mm-']), ['https://s.example/ammo/9mm-luger']);
  assert.deepEqual(sweepCandidates(locs).sort(), ['https://s.example/ammo/9mm-luger'].filter(() => false).concat(['https://s.example/ammunition', 'https://s.example/handgun-ammo']).sort());
});

test('discovery: a store with no feed gets an "all ammo" sweep; the crawl then fills EVERY caliber from it', async () => {
  const many = (cal, n, base) => Array.from({ length: n }, (_, i) => card(`${base} ${cal} ${100 + i}gr FMJ ${50 * (i + 1)} Rounds`, `$${20 + i}.00`)).join('');
  const listing = `<ul>${many('9mm Luger', 5, 'Federal')}${many('.223 Remington', 5, 'PMC')}${many('.308 Winchester', 4, 'Hornady')}${many('12 Gauge', 3, 'Fiocchi')}</ul>`;
  const web = mk({ '/': '<a href="/ammo">Ammo</a><a href="/about">About</a>', '/ammo': listing });
  const d = { id: 'custom', name: 'Custom', url: 'https://custom.example' };
  const r = await discoverDealer(d, ['9mm', '.223 Rem', '.308 Win', '12ga', '.45 ACP'], web);
  assert.deepEqual(r.catalog, { kind: 'sweep', urls: ['https://custom.example/ammo'] });
  assert.ok(r.catalogCalibers >= 3 && r.total >= 3, `covered ${r.catalogCalibers}`);
  const cat = await fetchCatalog(web, r.catalog); assert.equal(cat.ok, true); assert.equal(cat.products.length, 17);
  const { files } = await crawl({ pages: { dealers: {} }, web, calibers: ['9mm', '.223 Rem', '.308 Win'], catalogs: { custom: r.catalog }, dealers: [d] });
  assert.equal(files['9mm.json'].items.length, 5); assert.equal(files['223-rem.json'].items.length, 5); assert.equal(files['308-win.json'].items.length, 4);
  assert.equal(files['9mm.json'].dealers.custom.ok, true);
});

test('a sweep that only half loads fails the whole read (old prices are kept, never wiped)', async () => {
  const web = mk({ '/ammo': page1, '/ammo?page=2': () => new Response('down', { status: 500 }) });
  const r = await fetchCatalog(web, { kind: 'sweep', urls: ['https://shop.example/ammo'] });
  assert.equal(r.ok, false); assert.equal(r.error, 'partial_listing');
});

test('a landing page of tiles (not products) is not taken for an all-ammo listing', () => {
  assert.equal(looksLikeSweep([{ name: 'Federal 9mm 115gr 100 Rounds' }]).ok, false);
  assert.equal(looksLikeSweep(Array.from({ length: 20 }, (_, i) => ({ name: `Brand 9mm 115gr ${i} Rounds` }))).ok, false, 'one caliber only');
});

test('discovery falls back to the store search for a caliber with no menu link, and search URLs fit the platform', async () => {
  assert.ok(searchUrls('https://s.example', 'cdn.shopify.com', '9mm')[0].includes('/search?type=product&q=9mm'));
  assert.ok(searchUrls('https://s.example', 'woocommerce', '9mm')[0].includes('?s=9mm&post_type=product'));
  assert.ok(searchUrls('https://s.example', 'Magento', '9mm')[0].includes('/catalogsearch/result/?q=9mm'));
  assert.ok(searchUrls('https://s.example', 'bigcommerce', '9mm')[0].includes('/search.php?search_query=9mm'));
  const web = mk({ '/': '<html><body>no menu, no sitemap</body></html>', '/search?q=9mm': `<ul>${names9.map((n, i) => card(n, `$${20 + i}.99`)).join('')}</ul>` });
  const r = await discoverDealer({ id: 's', name: 'S', url: 'https://s.example' }, ['9mm'], web);
  assert.deepEqual(r.pages['9mm'], ['https://s.example/search?q=9mm']);
});

test('a store with no Next link still gets paged (?page=N), and a fake page that repeats page 1 is not followed', async () => {
  const mkPage = (n) => `<ul>${Array.from({ length: 8 }, (_, i) => card(`Brand 9mm ${n}${i} 115gr FMJ 50 Rounds`, `$${20 + i}.00`)).join('')}</ul>`;
  const web = mk({ '/ammo': mkPage(1), '/ammo?page=2': mkPage(2), '/ammo?page=3': mkPage(3), '/ammo?page=4': () => html('<ul></ul>') });
  const r = await web.listing('https://shop.example/ammo', { maxPages: 8 });
  assert.equal(r.products.length, 24); assert.equal(r.pages, 3);
  const fake = mk({ '/ammo': mkPage(1) }); // every ?page=N address 404s or repeats: nothing extra
  assert.equal((await fake.listing('https://shop.example/ammo')).pages, 1);
  const same = mk({ '/ammo': mkPage(1), '/ammo?page=2': mkPage(1), '/ammo?p=2': mkPage(1) });
  assert.equal((await same.listing('https://shop.example/ammo')).pages, 1, 'a site that ignores the page number is not looped');
});

test('cards: a title without a round count gets one from the per-round price; wrong arithmetic is ignored', () => {
  const ok = extractCards('<a href="/p/1">Federal American Eagle 9mm 115gr FMJ</a> <b>$21.00</b> <i>$0.42/rd</i>', 'https://s.example/');
  assert.match(ok[0].name, /50 Rounds$/);
  const bad = extractCards('<a href="/p/2">Federal American Eagle 9mm 115gr FMJ</a> <b>$21.00</b> <i>$0.40/rd</i>', 'https://s.example/');
  assert.doesNotMatch(bad[0].name, /Rounds$/);
  const has = extractCards('<a href="/p/3">Federal 9mm 115gr FMJ 100 Rounds</a> <b>$42.00</b> <i>$0.42/rd</i>', 'https://s.example/');
  assert.equal(has[0].name, 'Federal 9mm 115gr FMJ 100 Rounds');
});

test('homepage "Rifle / Pistol / Rimfire / Shotgun" sections: their caliber menus are followed to each caliber page', async () => {
  const tile = (cal) => `<ul>${[1, 2, 3, 4].map((i) => card(`Brand ${cal} ${100 + i}gr FMJ ${50 * i} Rounds`, `$${20 + i}.00`)).join('')}</ul>`;
  const web = mk({
    '/': '<nav><a href="/pistol-ammo">Pistol Ammo</a><a href="/rifle-ammo">Rifle Ammo</a><a href="/shotgun-ammo">Shotgun Ammo</a></nav>',
    '/pistol-ammo': '<h1>Pistol</h1><a href="/pistol-ammo/9mm-luger">9mm Luger</a><a href="/pistol-ammo/45-acp">.45 ACP</a>',
    '/rifle-ammo': '<h1>Rifle</h1><a href="/rifle-ammo/223-remington">.223 Remington</a><a href="/rifle-ammo/308-winchester">.308 Winchester</a>',
    '/shotgun-ammo': '<h1>Shotgun</h1><a href="/shotgun-ammo/12-gauge">12 Gauge</a>',
    '/pistol-ammo/9mm-luger': tile('9mm Luger'), '/pistol-ammo/45-acp': tile('.45 ACP'),
    '/rifle-ammo/223-remington': tile('.223 Remington'), '/rifle-ammo/308-winchester': tile('.308 Winchester'), '/shotgun-ammo/12-gauge': tile('12 Gauge'),
  });
  const r = await discoverDealer({ id: 'h', name: 'H', url: 'https://hub.example' }, ['9mm', '.45 ACP', '.223 Rem', '.308 Win', '12ga'], web);
  assert.deepEqual(Object.keys(r.pages).sort(), ['.223 Rem', '.308 Win', '.45 ACP', '12ga', '9mm']);
});

test('a store whose only way in is its search box gets a separate search for every caliber', async () => {
  const tile = (cal) => `<ul>${[1, 2, 3, 4].map((i) => card(`Brand ${cal} ${100 + i}gr FMJ ${50 * i} Rounds`, `$${20 + i}.00`)).join('')}</ul>`;
  const web = mk({ '/': '<html><body>no menu</body></html>', '/search': (u) => html(/223/.test(u.searchParams.get('q')) ? tile('.223 Remington') : /308/.test(u.searchParams.get('q')) ? tile('.308 Winchester') : /9mm/.test(u.searchParams.get('q')) ? tile('9mm Luger') : '<p>nothing</p>') });
  const r = await discoverDealer({ id: 'q', name: 'Q', url: 'https://q.example' }, ['9mm', '.223 Rem', '.308 Win'], web);
  assert.deepEqual(Object.keys(r.pages).sort(), ['.223 Rem', '.308 Win', '9mm']);
});

test('rounds per pack: title first, then the description; two different counts in the text is "unknown", never a guess', async () => {
  const { roundsFromText } = await import('../lib.js');
  assert.equal(roundsFromText('Brass-cased target ammo. Box of 50 rounds, 9mm Luger.'), 50);
  assert.equal(roundsFromText('Only $0.31 per round! 1,000 rounds per case'), 1000);
  assert.equal(roundsFromText('50 rounds per box, 1000 rounds per case'), null);
  assert.equal(roundsFromText('Great ammo, 115 grain FMJ'), null);
  const { itemsFromPage } = await import('../crawler/crawl.mjs');
  const items = itemsFromPage({ id: 'd', url: 'https://d.example' }, '9mm', 'https://d.example/a', [
    { name: 'Federal 9mm Luger 115gr FMJ', url: 'https://d.example/p/1', priceCents: 1999, currency: 'USD', inStock: true, desc: 'Range-ready 9mm. 50 rounds per box.' },
    { name: 'PMC 9mm Luger 115gr FMJ', url: 'https://d.example/p/2', priceCents: 1999, currency: 'USD', inStock: true },
  ]);
  assert.equal(items[0].r, 50); assert.equal(items[1].r, undefined);
});

test('discount banners: codes and offers are read from a home page; zip/tracking codes and junk are ignored; the app drops anything odd', async () => {
  const { extractPromos, crawlPromos } = await import('../crawler/promos.mjs');
  const p = extractPromos('<div class="bar">Use code <b>SAVE10</b> for 10% off your order!</div><p>Enter your zip code</p><span>Free shipping on orders over $99</span><script>var code="HACK12 10% off"</script><a>Track order code ABC123 here</a>');
  assert.equal(p.length, 2); assert.equal(p[0].c, 'SAVE10'); assert.ok(/10% off/.test(p[0].t)); assert.equal(p[1].c, undefined); assert.ok(/Free shipping/.test(p[1].t));
  assert.deepEqual(extractPromos('<p>Welcome to our store of fine ammunition</p>'), []);
  const web = mk({ '/': '<div>Promo code: BULK5 takes 5% off</div>' });
  const r = await crawlPromos(web, [{ id: 'a', url: 'https://a.example' }, { id: 'b', url: 'https://nothere.example/x' }]);
  assert.equal(r.dealers.a[0].c, 'BULK5');
  const SN = await import('../snapshot.js');
  const fresh = new Date().toISOString();
  const got = await SN.loadPromos('https://x/data', async () => new Response(JSON.stringify({ format: 1, updated: fresh, dealers: { good: [{ c: 'SAVE10', t: 'Use code SAVE10 for 10% off' }, { c: '<img>', t: '<script>alert(1)</script> big sale' }], 'BAD ID!': [{ t: 'Use code X for 10% off' }] } })));
  assert.deepEqual(Object.keys(got), ['good']); assert.equal(got.good[0].c, 'SAVE10'); assert.equal(got.good[1].c, null);
  const old = await SN.loadPromos('https://x/data', async () => new Response(JSON.stringify({ format: 1, updated: '2020-01-01T00:00:00Z', dealers: { good: [{ t: 'Use code SAVE10 for 10% off' }] } })));
  assert.deepEqual(old, {});
});

test('guessed pack size: price must point to ONE standard pack of that caliber; defense/hunting loads are expected to cost about double', async () => {
  const { estimateRounds } = await import('../lib.js');
  assert.equal(estimateRounds('Federal 9mm Luger 115gr FMJ', 1349, '9mm'), 50);          // ~27¢/rd
  assert.equal(estimateRounds('Federal HST 9mm 124gr JHP', 2699, '9mm'), 50);            // defense: ~54¢/rd
  assert.equal(estimateRounds('Federal HST 9mm 124gr JHP', 1349, '9mm'), null);          // 20 or 25 rounds both fit: ambiguous, so no guess
  assert.equal(estimateRounds('CCI Standard .22 LR 40gr', 1999, '.22 LR'), 325);
  assert.equal(estimateRounds('Nosler AccuBond .308 Win 168gr', 7999, '.308 Win'), 50); // premium rifle: ~$1.60/rd
  assert.equal(estimateRounds('Mystery 9mm ammo', 100, '9mm'), null);                    // $1 box: no believable pack
  assert.equal(estimateRounds('Some .30-30 Win ammo', 2500, '.30-30 Win'), null);        // caliber not in the price table
  const { itemsFromPage } = await import('../crawler/crawl.mjs');
  const it = itemsFromPage({ id: 'd', url: 'https://d.example' }, '9mm', 'https://d.example/a', [{ name: 'Federal 9mm Luger 115gr FMJ', url: 'https://d.example/p/1', priceCents: 1349, currency: 'USD', inStock: true }]);
  assert.equal(it[0].r, undefined);                     // the page pass never guesses...
  const { inferRounds } = await import('../crawler/rounds.mjs');
  inferRounds(it, '9mm'); assert.equal(it[0].r, 50); assert.ok([1, 2].includes(it[0].e));   // ...the learning pass does, and flags it (2 = confident)
  const real = itemsFromPage({ id: 'd', url: 'https://d.example' }, '9mm', 'https://d.example/a', [{ name: 'Federal 9mm Luger 115gr FMJ 100 Rounds', url: 'https://d.example/p/2', priceCents: 2599, currency: 'USD', inStock: true }]);
  assert.equal(real[0].r, 100); assert.equal(real[0].e, undefined);
});

test('search box: words in any order, grain/rounds/Luger spellings and punctuation don\'t matter', async () => {
  const { matchesQuery } = await import('../lib.js');
  const t = 'Federal Premium HST 9mm Luger 124 Grain JHP - 50 Rounds';
  assert.ok(matchesQuery(t, 'hst 124gr federal'));
  assert.ok(matchesQuery(t, '9x19 124 grain'));
  assert.ok(matchesQuery(t, '50 rds'));
  assert.ok(!matchesQuery(t, 'hst 147'));
  assert.ok(matchesQuery('Hornady .45 ACP 230gr XTP', '45 acp xtp'));
  assert.ok(matchesQuery('Winchester 6.5 Creedmoor 140gr', '6 5 cm'));
  assert.ok(matchesQuery('anything', '   '));
});


test('learning pass: the same product elsewhere sets the count; this run\'s prices beat the built-in table; odd stated counts are flagged', async () => {
  const { inferRounds, signature, learnRates } = await import('../crawler/rounds.mjs');
  const mk = (d, n, p, r) => ({ d, n, u: `https://${d}.example/${encodeURIComponent(n)}${p}`, p, ...(r ? { r } : {}) });
  const items = [
    mk('a', 'Blazer Brass 9mm Luger 115gr FMJ 50 Rounds', 1499, 50), mk('b', 'Blazer Brass 9mm 115 Grain FMJ - 1000 Rounds', 27999, 1000),
    mk('c', 'Winchester White Box 9mm 115gr FMJ 100 Rounds', 2899, 100), mk('d', 'PMC Bronze 9mm 115gr FMJ 50 Rounds', 1399, 50),
    mk('e', 'Remington UMC 9mm 115gr FMJ 50 Rounds', 1449, 50), mk('f', 'Magtech 9mm 115gr FMJ 50 Rounds', 1349, 50), mk('g', 'Fiocchi 9mm 124gr FMJ 50 Rounds', 1599, 50),
    mk('h', 'Blazer Brass 9mm 115gr FMJ', 27499),               // no count: price only fits the 1000-round case of the same product
    mk('i', 'Federal American Eagle 9mm 115gr FMJ 1000 Rounds', 1499, 1000), // title says 1000 but it's one box's price → flagged
    mk('j', 'Mystery Ammo 9mm 115gr FMJ', 2799),                // no match: price-only guess using THIS run's ~28¢/rd → 100
  ];
  assert.ok(signature('Blazer Brass 9mm 115gr FMJ 50 Rounds').has('blazer') && !signature('Blazer Brass 9mm 115gr FMJ 50 Rounds').has('50rd'));
  const { rates } = inferRounds(items, '9mm');
  assert.ok(rates.target > 25 && rates.target < 32, `rate ${rates.target}`);
  const by = Object.fromEntries(items.map((x) => [x.d, x]));
  assert.equal(by.h.r, 1000); assert.equal(by.h.e, 2);
  assert.equal(by.i.q, 1); assert.equal(by.a.q, undefined);
  assert.equal(by.j.r, 100); assert.ok([1, 2].includes(by.j.e));
  // a different bullet weight is a different product: 147gr never borrows the 115gr count
  const { similarity } = await import('../crawler/rounds.mjs');
  assert.equal(similarity(signature('Blazer Brass 9mm 115gr FMJ 50 Rounds'), signature('Blazer Brass 9mm 147gr FMJ')), 0);
  void learnRates;
});

test('a variant suffix decides the count ("50 Rounds - Case of 1000 Rounds" is the case price)', async () => {
  const { itemsFromPage } = await import('../crawler/crawl.mjs');
  const it = itemsFromPage({ id: 'd', url: 'https://d.example' }, '9mm', 'https://d.example/a', [{ name: 'Blazer Brass 9mm 115gr FMJ 50 Rounds - Case of 1000 Rounds', url: 'https://d.example/p/1', priceCents: 27999, currency: 'USD', inStock: true }]);
  assert.equal(it[0].r, 1000);
});

test('deep menus: Shop → Ammunition → Handgun / Rifle → caliber pages three clicks from home are all found', async () => {
  const tile = (cal) => `<ul>${[1, 2, 3, 4].map((i) => card(`Brand ${cal} ${100 + i}gr FMJ ${50 * i} Rounds`, `$${20 + i}.00`)).join('')}</ul>`;
  const web = mk({
    '/': '<nav><a href="/shop">Shop</a><a href="/about">About us</a><a href="/blog">Blog</a></nav>',
    '/shop': '<a href="/shop/firearms">Firearms</a><a href="/shop/ammunition">Ammunition</a><a href="/shop/optics">Optics</a>',
    '/shop/firearms': '<a href="/shop/firearms/9mm-pistols">9mm Pistols</a>',
    '/shop/ammunition': '<a href="/shop/ammunition/handgun">Handgun</a><a href="/shop/ammunition/rifle">Rifle</a><a href="/shop/ammunition/shotgun">Shotgun</a>',
    '/shop/ammunition/handgun': '<a href="/c/9mm-luger">9mm Luger</a><a href="/c/380-acp">.380 ACP</a>',
    '/shop/ammunition/rifle': '<a href="/c/223-rem">.223 Remington</a><a href="/c/6-5-creedmoor">6.5 Creedmoor</a>',
    '/shop/ammunition/shotgun': '<a href="/c/12-gauge">12 Gauge</a>',
    '/c/9mm-luger': tile('9mm Luger'), '/c/380-acp': tile('.380 ACP'), '/c/223-rem': tile('.223 Remington'), '/c/6-5-creedmoor': tile('6.5 Creedmoor'), '/c/12-gauge': tile('12 Gauge'),
    '/shop/firearms/9mm-pistols': '<p>guns, not ammo</p>',
  });
  const r = await discoverDealer({ id: 'deep', name: 'Deep', url: 'https://deep.example' }, ['9mm', '.380 ACP', '.223 Rem', '6.5 Creedmoor', '12ga'], web);
  assert.deepEqual(Object.keys(r.pages).sort(), ['.223 Rem', '.380 ACP', '12ga', '6.5 Creedmoor', '9mm']);
  assert.deepEqual(r.pages['9mm'], ['https://deep.example/c/9mm-luger']);
});

test('the store\'s own search box is read from its HTML (any address and field name) and used for each caliber', async () => {
  const { searchFormUrls } = await import('../crawler/discover.mjs');
  const homeHtml = '<form action="/find" method="get" role="search"><input type="hidden" name="cat" value="ammo"><input type="text" name="keyword" placeholder="Search"></form><form method="post" action="/newsletter"><input name="email"></form>';
  assert.deepEqual(searchFormUrls(homeHtml, 'https://f.example/', '9mm'), ['https://f.example/find?cat=ammo&keyword=9mm']);
  assert.deepEqual(searchFormUrls('<form action="https://evil.example/s"><input type="search" name="q"></form>', 'https://f.example/', '9mm'), []);
  const tile = (cal) => `<ul>${[1, 2, 3, 4].map((i) => card(`Brand ${cal} ${100 + i}gr FMJ ${50 * i} Rounds`, `$${20 + i}.00`)).join('')}</ul>`;
  const web = mk({ '/': homeHtml, '/find': (u) => html(u.searchParams.get('keyword')?.includes('9mm') ? tile('9mm Luger') : u.searchParams.get('keyword')?.includes('308') ? tile('.308 Winchester') : '<p>No results</p>') });
  const r = await discoverDealer({ id: 'f', name: 'F', url: 'https://f.example' }, ['9mm', '.308 Win', '.45 ACP'], web);
  assert.deepEqual(Object.keys(r.pages).sort(), ['.308 Win', '9mm']);
  assert.ok(r.pages['9mm'][0].startsWith('https://f.example/find?'));
});

test('caliber accuracy: a search page mixing calibers only yields the right caliber, and a "9mm pistols" gun page is never taken for ammo', async () => {
  const mixed = `<ul>${['Federal .380 ACP 95gr FMJ 50 Rounds', 'Federal 9mm Luger 115gr FMJ 50 Rounds', 'Federal 9mm Makarov 95gr 50 Rounds', 'Blazer 9mm 124gr FMJ 50 Rounds', 'PMC 9mm 115gr FMJ 50 Rounds'].map((n, i) => card(n, `$${18 + i}.00`)).join('')}</ul>`;
  const web = mk({ '/': '<a href="/c/9mm">9mm</a>', '/c/9mm': mixed });
  const r = await discoverDealer({ id: 'm', name: 'M', url: 'https://m.example' }, ['9mm'], web);
  assert.deepEqual(r.pages['9mm'], ['https://m.example/c/9mm']);
  const { files } = await crawl({ pages: { dealers: { m: r.pages } }, web, calibers: ['9mm'], dealers: [{ id: 'm', name: 'M', url: 'https://m.example' }] });
  assert.deepEqual(files['9mm.json'].items.map((x) => x.n).sort(), ['Blazer 9mm 124gr FMJ 50 Rounds', 'Federal 9mm Luger 115gr FMJ 50 Rounds', 'PMC 9mm 115gr FMJ 50 Rounds']);
});

test('shipping rules are read from the dealer\'s own text; vague or conditional offers are ignored; the app keeps only clean numbers', async () => {
  const { extractShipping, crawlPromos } = await import('../crawler/promos.mjs');
  assert.deepEqual(extractShipping('<div>FREE SHIPPING on orders over $99!</div>'), { free: 9900 });
  assert.deepEqual(extractShipping('<p>Free shipping on all orders</p>'), { all: true });
  assert.deepEqual(extractShipping('<span>Flat rate shipping $9.95</span><span>Free shipping over $149</span>'), { flat: 995, free: 14900 });
  assert.equal(extractShipping('<p>Free shipping on select items</p>'), null);
  assert.equal(extractShipping('<p>Free shipping over $99 (excludes Alaska and Hawaii)</p>'), null);
  const web = mk({ '/': '<a href="/shipping-policy">Shipping</a>', '/shipping-policy': '<p>All orders ship for a flat rate shipping fee of $12.00</p><p>Free shipping on orders over $250</p>' });
  const r = await crawlPromos(web, [{ id: 'a', url: 'https://a.example' }]);
  assert.deepEqual(r.ship.a, { flat: 1200, free: 25000 });
  const SN = await import('../snapshot.js');
  const notes = await SN.loadDealerNotes('https://x/data', async () => new Response(JSON.stringify({ format: 1, updated: new Date().toISOString(), dealers: {}, ship: { a: { free: 9900 }, b: { all: true }, c: { flat: -5 }, 'BAD!': { all: true } } })));
  assert.deepEqual(notes.ship, { a: { free: 9900 }, b: { all: true } });
});

test('parallel dealer check: every dealer lands in exactly one of 4 groups, groups are balanced, and merging keeps everyone else', async () => {
  const { shardOf, mergeShards } = await import('../crawler/discover.mjs');
  const { DEALERS } = await import('../catalog.js');
  const counts = [0, 0, 0, 0]; for (const d of DEALERS) counts[shardOf(d.id, 4)]++;
  assert.equal(counts.reduce((a, b) => a + b), DEALERS.length);
  for (const c of counts) assert.ok(c > DEALERS.length / 4 * 0.6 && c < DEALERS.length / 4 * 1.4, `groups ${counts}`);
  assert.equal(shardOf('ammo-asap', 4), shardOf('ammo-asap', 4));
  const main = { pages: { dealers: { a: { '9mm': ['old'] }, b: { '9mm': ['keep'] } } }, coverage: { dealers: { a: { calibers: 1 }, b: { calibers: 1 } } }, catalogs: { a: { kind: 'sweep', urls: ['x'] }, b: { kind: 'shopify', base: 'y' } } };
  mergeShards(main, [{ pages: { a: { '9mm': ['new'] } }, coverage: { a: { calibers: 3 } }, catalogs: { a: null } }, { pages: { c: { '.22 LR': ['z'] } }, coverage: { c: { calibers: 1 } }, catalogs: {} }]);
  assert.deepEqual(main.pages.dealers, { a: { '9mm': ['new'] }, b: { '9mm': ['keep'] }, c: { '.22 LR': ['z'] } });
  assert.equal(main.catalogs.a, undefined); assert.equal(main.catalogs.b.kind, 'shopify'); assert.equal(main.coverage.dealers.a.calibers, 3);
});

test('ammo only: magazines, guns, holsters, scopes and reloading parts are dropped; real ammo is kept', async () => {
  const { isAmmoTitle } = await import('../lib.js');
  for (const t of ['WE THE PEOPLE HOLSTER IWB RH KIMBER MICRO 9MM BLACK - 1', 'MG G171500A Mag GLK G17 9MM 15R', 'Tipton Snap Cap Pistol 9MM 5 Pack', 'Barnes Bullets 9mm 147 SJHP 50/10',
    'Hornady Unprimed Brass 9mm Luger 200ct', 'Kimber Micro 9 Sylva', 'Henry H27 Homesteader 9mm Carbine', 'TRIJICON ACOG 2X20', 'Sig Sauer P365 9mm Pistol', 'BC Cleaning Mop / 380 38 & 9MM']) assert.equal(isAmmoTitle(t), false, t);
  for (const t of ['K7 9mm Luger 124 Grain FMJ', 'Kaiser 9mm Luger 115 Grain FMJ Steel Case Ammo - 50', 'Hornady .357 Mag 125gr FTX Critical Defense', 'CCI 22 Mag 40gr',
    'Winchester 12 Gauge 00 Buck 5 Rounds', 'Remington UMC 9mm Pistol 115gr FMJ', 'Unknown stock 9mm 50 Round Box', 'Federal Syntech 9mm 150gr']) assert.equal(isAmmoTitle(t), true, t);
});

test('round count from the end of the title: "- 50", "-50", "- 50-HV-6-…", "- 20HV"; never a caliber like 30-06 or a speed/weight', async () => {
  const { roundsFromSuffix } = await import('../lib.js');
  const cases = { 'Kaiser 9mm Luger 115 Grain FMJ Polished Steel Case Ammo - 50': 50, 'Federal LE 9mm Luger Ammo 124 Grain +P HST 1200 FPS - 50-HV-6-BDL-202648': 50,
    'Winchester 9mm 115gr FMJ -50': 50, 'PMC .223 Rem 55gr FMJ – 20': 20, 'Hornady 6.5 Creedmoor 140gr ELD-M - 20HV': 20, 'CCI .22 LR 40gr - 50/box': 50,
    'Remington .30-06 Springfield 150gr Core-Lokt': null, 'Federal .22-250 Rem 55gr': null, 'Remington 7mm-08 140gr': null, 'Hornady 9mm 115gr - 1100 FPS': null, 'Speer 9mm 124gr - 124 Grain': null, 'Holster - 1': null, 'CCI Blazer Brass 9mm 115gr FMJ - 5200': null, 'Hornady 9mm 115gr FTX - 3450': null, 'CCI .22 LR 40gr - 325': 325, 'Federal .22 LR 36gr - 1400': 1400, 'Winchester 9mm 115gr - 500': 500 };
  for (const [t, n] of Object.entries(cases)) assert.equal(roundsFromSuffix(t), n, t);
});

test('an unusual number at the end ("- 5200") becomes the round count only when the price fits the going rate', async () => {
  const { itemsFromPage } = await import('../crawler/crawl.mjs');
  const { inferRounds } = await import('../crawler/rounds.mjs');
  const mk = (n, p, u) => ({ name: n, url: `https://d.example/p/${u}`, priceCents: p, currency: 'USD', inStock: true });
  const items = itemsFromPage({ id: 'd', url: 'https://d.example' }, '9mm', 'https://d.example/a', [
    mk('Federal 9mm 115gr FMJ 50 Rounds', 1499, 1), mk('PMC 9mm 115gr FMJ 50 Rounds', 1399, 2), mk('Magtech 9mm 115gr FMJ 50 Rounds', 1349, 3),
    mk('Remington 9mm 115gr FMJ 50 Rounds', 1449, 4), mk('Winchester 9mm 115gr FMJ 100 Rounds', 2799, 5), mk('Fiocchi 9mm 124gr FMJ 50 Rounds', 1599, 6),
    mk('CCI Blazer Brass 9mm 115gr FMJ - 5200', 145000, 7),   // a real 5,200-round pallet price (~28¢/rd): accepted
    mk('CCI Blazer Brass 9mm 124gr FMJ - 5201', 1699, 8),     // a product code on a $16.99 box: rejected as a count
  ]);
  assert.equal(items[6].c, 5200); assert.equal(items[6].r, undefined);
  inferRounds(items, '9mm');
  assert.equal(items[6].r, 5200); assert.equal(items[6].e, 2);
  assert.notEqual(items[7].r, 5201);
});

test('memory: a product seen once WITH its box size is recognised in later runs without it; going rates and mistakes are remembered', async () => {
  const { crawl } = await import('../crawler/crawl.mjs');
  const { loadMemory, recallSize, rollingRate, productKey } = await import('../crawler/memory.mjs');
  const { inferRounds } = await import('../crawler/rounds.mjs');
  const mem = loadMemory(null);
  const card2 = (n, p, u) => `<li class="product"><a class="name" href="/p/${u}.html">${n}</a><span class="price">${p}</span><button>Add to cart</button></li>`;
  // run 1: a dealer states "Kaiser 9mm Luger 115gr FMJ Steel Case 50 Rounds"
  const run1 = mk({ '/c/9mm': `<ul>${[['Kaiser 9mm Luger 115gr FMJ Steel Case 50 Rounds', '$12.99', 1], ['Federal 9mm 115gr FMJ 50 Rounds', '$14.99', 2], ['PMC 9mm 115gr FMJ 50 Rounds', '$13.99', 3], ['Magtech 9mm 115gr FMJ 50 Rounds', '$13.49', 4], ['Remington 9mm 115gr FMJ 50 Rounds', '$14.49', 5], ['Fiocchi 9mm 124gr FMJ 50 Rounds', '$15.99', 6], ['Winchester 9mm 115gr FMJ 100 Rounds', '$27.99', 7]].map(([n, p, u]) => card2(n, p, u)).join('')}</ul>` });
  const pages = { dealers: { a: { '9mm': ['https://a.example/c/9mm'] } } }; const dealers = [{ id: 'a', name: 'A', url: 'https://a.example' }];
  const r1 = await crawl({ pages, web: run1, calibers: ['9mm'], dealers, memory: mem, now: new Date('2026-12-01T10:00:00Z') });
  assert.ok(r1.files['memory.json'].products['9mm'][productKey('Kaiser 9mm Luger 115gr FMJ Steel Case 50 Rounds')]);
  assert.ok(rollingRate(mem, '9mm', 'target') != null);
  // a week later another dealer lists the same product with no count at all, at a slightly different price
  assert.deepEqual(recallSize(mem, '9mm', 'Kaiser 9mm Luger 115 Grain FMJ Steel Case', 1349), { n: 50 });
  const later = [{ d: 'b', n: 'Kaiser 9mm Luger 115 Grain FMJ Steel Case', u: 'x', p: 1349 }];
  inferRounds(later, '9mm', mem); assert.equal(later[0].r, 50); assert.equal(later[0].e, 2);
  // a remembered mistake is flagged again straight away
  mem.bad[`9mm|${productKey('Federal American Eagle 9mm 115gr FMJ 1000 Rounds')}|1000`] = new Date().toISOString();
  const again = [{ d: 'c', n: 'Federal American Eagle 9mm 115gr FMJ 1000 Rounds', u: 'y', p: 1549, r: 1000 }];
  inferRounds(again, '9mm', mem); assert.equal(again[0].q, 1);
  // junk memory is never trusted
  assert.deepEqual(loadMemory({ format: 1, products: { '9mm': { 'a b c': { sizes: { '-5': { c: 1, lc: 1 } }, last: 'x' } } } }).products['9mm'], {});
});

test('memory clean-up: weekly compaction folds old days into weekly figures, drops stale one-off sizes, and keeps the file under its size limit', async () => {
  const { loadMemory, compactMemory, rememberRun, rollingRate } = await import('../crawler/memory.mjs');
  const mem = loadMemory(null);
  const day = (n) => new Date(Date.UTC(2026, 10, 1 + n)).toISOString().slice(0, 10);
  mem.rates['9mm'] = { target: Array.from({ length: 14 }, (_, i) => ({ d: day(i), lc: Math.log(28), n: 10 })) };
  mem.products['9mm'] = { 'old once a b': { sizes: { 50: { c: 1, lc: 3.3 } }, last: '2026-09-01T00:00:00Z' }, 'busy x y z': { sizes: { 50: { c: 900, lc: 3.33333333 } }, last: '2026-11-14T00:00:00Z' } };
  mem.habits['9mm'] = { target: { 50: 12.3456, 20: 0.1 } };
  compactMemory(mem, new Date('2026-11-15T12:00:00Z'));
  assert.ok(mem.rates['9mm'].target.length <= 8, 'only the last week stays day by day');
  assert.ok(mem.weekly['9mm'].target.length >= 1, 'older days became weekly figures');
  assert.ok(Math.abs(Math.exp(rollingRate(mem, '9mm', 'target')) - 28) < 0.5, 'going rate unchanged by compaction');
  assert.equal(mem.products['9mm']['old once a b'], undefined, 'a size seen once, long ago, is forgotten');
  assert.equal(mem.products['9mm']['busy x y z'].sizes[50].c, 50, 'counts capped so new prices can still move them');
  assert.equal(mem.habits['9mm'].target[20], undefined);
  // size ceiling
  const big = loadMemory(null); big.products['9mm'] = {};
  for (let i = 0; i < 60000; i++) big.products['9mm'][`brand${i} line${i} 115gr fmj`] = { sizes: { 50: { c: 3, lc: 3.3 } }, last: new Date(Date.UTC(2026, 10, 1, 0, i % 1440)).toISOString() };
  compactMemory(big, new Date('2026-11-02T00:00:00Z'));
  assert.ok(JSON.stringify(big).length <= 3_000_000);
  // rememberRun compacts by itself once a week
  const m2 = loadMemory(null); rememberRun(m2, '9mm', [], new Date('2026-12-01T00:00:00Z'));
  assert.ok(m2.compacted);
});

test('purchase log: every sort order, brand filter and date ranges', async () => {
  const L = await import('../lib.js');
  const P = [
    { id: 1, caliber: '9mm', brand: 'Federal', product: 'AE', quantity: 1000, subtotalCents: 27999, shippingCents: 0, taxCents: 0, discountCents: 0, otherFeesCents: 0, date: '2026-11-20' },
    { id: 2, caliber: '9mm', brand: 'Blazer', product: 'Brass', quantity: 50, subtotalCents: 1499, shippingCents: 999, taxCents: 0, discountCents: 0, otherFeesCents: 0, date: '2026-12-01' },
    { id: 3, caliber: '.223 Rem', brand: 'PMC', product: 'X-Tac', quantity: 500, subtotalCents: 19999, shippingCents: 0, taxCents: 1500, discountCents: 0, otherFeesCents: 0, date: '2025-06-01' },
  ];
  const ids = (m) => L.sortPurchases(P, m).map((p) => p.id).join('');
  assert.equal(ids('newest'), '213'); assert.equal(ids('oldest'), '312');
  assert.equal(ids('cpr'), '132'); assert.equal(ids('cpr-desc'), '231');
  assert.equal(ids('total'), '231'); assert.equal(ids('total-desc'), '132');
  assert.equal(ids('rounds'), '231'); assert.equal(ids('rounds-desc'), '132');
  assert.equal(ids('brand'), '213'); assert.equal(ids('caliber'), '321');
  assert.deepEqual(L.filterPurchases(P, { brand: 'blazer' }).map((p) => p.id), [2]);
  const today = new Date('2026-12-03T12:00:00Z');
  assert.deepEqual(L.periodRange('lastyear', today), { from: '2025-01-01', to: '2025-12-31' });
  assert.deepEqual(L.filterPurchases(P, L.periodRange('30d', today)).map((p) => p.id).sort(), [1, 2]);
  assert.deepEqual(L.filterPurchases(P, L.periodRange('year', today)).map((p) => p.id).sort(), [1, 2]);
});
