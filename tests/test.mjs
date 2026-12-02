import assert from 'node:assert/strict';
import * as L from '../lib.js';

let pass = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ok  ', name); } catch (e) { console.error('  FAIL', name, '\n      ', e.message); process.exitCode = 1; } };

const base = { id: 'a', date: '2026-01-05', caliber: '9mm', brand: 'Acme', product: 'FMJ 115gr', quantity: 500,
  subtotalCents: 12000, discountCents: 1000, shippingCents: 1500, taxCents: 950, otherFeesCents: 0, notes: '' };

console.log('Calculations');
t('spec example: 500rd, $120 - $10 + $15 + $9.50 = $134.50', () => {
  assert.equal(L.totalPaidCents(base), 13450);
  assert.equal(L.centsToDollars(13450), '$134.50');
});
t('spec example: $0.269 per round', () => assert.equal(L.formatCpr(L.costPerRoundMills(13450, 500)), '$0.269'));
t('weighted average = combined total / combined rounds (not mean of CPRs)', () => {
  const b = { ...base, id: 'b', quantity: 100, subtotalCents: 5000, discountCents: 0, shippingCents: 0, taxCents: 0 }; // $0.500/rd
  const w = L.weightedAverage([base, b]);
  assert.equal(w.totalCents, 13450 + 5000);
  assert.equal(w.rounds, 600);
  assert.equal(L.formatCpr(w.mills), '$0.308'); // 18450/600 = 0.3075 -> 0.308 (half-up)
  assert.notEqual(L.formatCpr(w.mills), '$0.385'); // naive mean of 0.269 & 0.500
});
t('free shipping detection', () => {
  assert.ok(L.isFreeShipping({ ...base, shippingCents: 0 }));
  assert.ok(!L.isFreeShipping(base));
});
t('cost per round guards zero rounds', () => assert.equal(L.costPerRoundMills(100, 0), null));

console.log('Money parsing');
t('parses cents exactly', () => {
  assert.equal(L.parseMoney('134.50').cents, 13450);
  assert.equal(L.parseMoney('$1,200').cents, 120000);
  assert.equal(L.parseMoney('0.1').cents, 10);
  assert.equal(L.parseMoney('19.99').cents, 1999); // float math would give 1998.9999
  assert.equal(L.parseMoney('.5').cents, 50);
});
t('rejects bad money', () => {
  for (const s of ['abc', '-5', '1.234', '1..2', '12,34.5x']) assert.equal(L.parseMoney(s).ok, false, s);
});
t('quantity rejects zero / decimals / blank', () => {
  assert.equal(L.parseQuantity('0').ok, false);
  assert.equal(L.parseQuantity('12.5').ok, false);
  assert.equal(L.parseQuantity('').ok, false);
  assert.equal(L.parseQuantity('1,000').value, 1000);
});

console.log('Validation');
const goodRaw = { date: '2026-01-05', caliber: '9mm', brand: 'Acme', product: 'FMJ', quantity: '500', subtotal: '120', discount: '10', shipping: '15', tax: '9.50', otherFees: '', notes: '' };
t('valid purchase becomes integer cents', () => {
  const { errors, record } = L.validatePurchase(goodRaw);
  assert.deepEqual(errors, {});
  assert.equal(L.totalPaidCents(record), 13450);
  assert.equal(record.otherFeesCents, 0);
});
t('zero rounds rejected', () => assert.ok(L.validatePurchase({ ...goodRaw, quantity: '0' }).errors.quantity));
t('blank shipping rejected, explicit 0 accepted as free', () => {
  assert.ok(L.validatePurchase({ ...goodRaw, shipping: '' }).errors.shipping);
  const r = L.validatePurchase({ ...goodRaw, shipping: '0' });
  assert.deepEqual(r.errors, {}); assert.equal(r.record.shippingCents, 0);
});
t('required fields flagged', () => {
  const e = L.validatePurchase({}).errors;
  for (const k of ['date', 'caliber', 'brand', 'product', 'quantity', 'subtotal', 'shipping']) assert.ok(e[k], k);
});
t('impossible dates rejected', () => { assert.equal(L.validDate('2026-02-30'), false); assert.equal(L.validDate('2026-02-28'), true); });
t('negative total rejected', () => assert.ok(L.validatePurchase({ ...goodRaw, discount: '500' }).errors.discount));

console.log('Inventory (ledger-derived)');
const adj = (o) => ({ id: Math.random().toString(), date: '2026-02-01', createdAt: 1, notes: '', ...o });
t('purchases add automatically; used subtracts; manual adjusts', () => {
  const inv = L.inventoryByCaliber([base], [adj({ caliber: '9mm', type: 'used', delta: -100 }), adj({ caliber: '9MM ', type: 'adjust', delta: 20 })]);
  assert.equal(inv.length, 1);
  assert.equal(inv[0].onHand, 420);
  assert.equal(inv[0].used, 100); assert.equal(inv[0].adjusted, 20);
});
t('editing a purchase does not duplicate inventory', () => {
  const edited = { ...base, quantity: 300 };
  assert.equal(L.inventoryByCaliber([edited], [])[0].onHand, 300); // replaced, not 500+300
  const moved = { ...base, caliber: '.223' };
  const inv = L.inventoryByCaliber([moved], []);
  assert.equal(inv.length, 1); assert.equal(inv[0].caliber, '.223');
});
t('duplicate then delete original leaves one purchase worth of rounds', () => {
  const dup = { ...base, id: 'dup' };
  assert.equal(L.inventoryByCaliber([base, dup], [])[0].onHand, 1000);
  assert.equal(L.inventoryByCaliber([dup], [])[0].onHand, 500);
});
t('cannot use more rounds than on hand', () => {
  assert.ok(L.validateAdjustment({ date: '2026-02-01', caliber: '9mm', type: 'used', rounds: '501' }, [base], []).errors.rounds);
  assert.deepEqual(L.validateAdjustment({ date: '2026-02-01', caliber: '9mm', type: 'used', rounds: '500' }, [base], []).errors, {});
});
t('grand total of in-stock rounds and estimated value', () => {
  const p2 = { ...base, id: 'p2', caliber: '.223', quantity: 200, subtotalCents: 10000, discountCents: 0, shippingCents: 0, taxCents: 0 };
  const rows = L.inventoryByCaliber([base, p2], [adj({ caliber: '9mm', type: 'used', delta: -250 })]);
  const tot = L.inventoryTotals(rows);
  assert.equal(tot.rounds, 250 + 200);
  assert.equal(tot.valueCents, 6725 + 10000); // 250 * 134.50/500 = 67.25
});

console.log('History filters & sort');
const A = { ...base, id: 'A', date: '2026-01-01', caliber: '9mm', shippingCents: 0 };                       // 119.50+... computed below
const B = { ...base, id: 'B', date: '2026-03-01', caliber: '.223', quantity: 100, subtotalCents: 4000, discountCents: 0, shippingCents: 800, taxCents: 0 };
const C = { ...base, id: 'C', date: '2026-02-01', caliber: '9mm', quantity: 1000, subtotalCents: 20000, discountCents: 0, shippingCents: 0, taxCents: 0 };
const all = [A, B, C];
t('filter caliber / date / free shipping', () => {
  assert.deepEqual(L.filterPurchases(all, { caliber: '9mm' }).map((p) => p.id).sort(), ['A', 'C']);
  assert.deepEqual(L.filterPurchases(all, { from: '2026-02-01', to: '2026-03-01' }).map((p) => p.id).sort(), ['B', 'C']);
  assert.deepEqual(L.filterPurchases(all, { shipping: 'free' }).map((p) => p.id).sort(), ['A', 'C']);
  assert.deepEqual(L.filterPurchases(all, { shipping: 'paid' }).map((p) => p.id), ['B']);
  assert.deepEqual(L.filterPurchases(all, { maxMills: 250 }).map((p) => p.id).sort(), ['A', 'C']); // .239 and .200
  assert.deepEqual(L.filterPurchases(all, { maxMills: 200 }).map((p) => p.id), ['C']);
});
t('sort newest / lowest total / lowest cost per round', () => {
  assert.deepEqual(L.sortPurchases(all, 'newest').map((p) => p.id), ['B', 'C', 'A']);
  assert.deepEqual(L.sortPurchases(all, 'total').map((p) => p.id), ['B', 'A', 'C']);
  // A: (12000-1000+0+950)/500 = .239 ; B: 4800/100=.48 ; C: 20000/1000=.20
  assert.deepEqual(L.sortPurchases(all, 'cpr').map((p) => p.id), ['C', 'A', 'B']);
});
t('filtered weighted average', () => {
  const w = L.weightedAverage(L.filterPurchases(all, { caliber: '9mm' }));
  assert.equal(w.rounds, 1500); assert.equal(w.totalCents, 11950 + 20000);
  assert.equal(L.formatCpr(w.mills), '$0.213'); // 31950/1500 = 0.213
});
t('product grouping gives best / latest / weighted', () => {
  const x = { ...base, id: 'x', date: '2026-01-01' };
  const y = { ...base, id: 'y', date: '2026-04-01', subtotalCents: 20000, discountCents: 0, shippingCents: 0, taxCents: 0 }; // .40
  const [g] = L.groupProducts([x, y]);
  assert.equal(g.purchases.length, 2);
  assert.equal(g.latest.id, 'y'); assert.equal(g.best.id, 'x');
  assert.equal(L.formatCpr(g.bestMills), '$0.269'); assert.equal(L.formatCpr(g.latestMills), '$0.400');
});

console.log('CSV');
t('round trip preserves everything incl. commas, quotes, newlines, ids', () => {
  const p = { ...base, id: 'p-1', product: 'FMJ, "Value" pack', notes: 'line1\nline2' };
  const a = adj({ id: 'a-1', caliber: '9mm', type: 'used', delta: -50, notes: 'range day' });
  const out = L.importCsv(L.toCsv([p], [a]));
  assert.deepEqual(out.errors, []);
  assert.equal(out.purchases[0].product, 'FMJ, "Value" pack');
  assert.equal(out.purchases[0].notes, 'line1\nline2');
  assert.equal(out.purchases[0].id, 'p-1');
  assert.equal(L.totalPaidCents(out.purchases[0]), 13450);
  assert.equal(out.adjustments[0].delta, -50); assert.equal(out.adjustments[0].type, 'used');
});
t('free shipping survives round trip', () => {
  const out = L.importCsv(L.toCsv([{ ...base, shippingCents: 0 }], []));
  assert.equal(out.purchases[0].shippingCents, 0);
});
t('formula-looking notes are neutralised on export and restored on import', () => {
  const csv = L.toCsv([{ ...base, notes: '=HYPERLINK("x")' }], []);
  assert.ok(csv.includes(`'=HYPERLINK`));
  assert.equal(L.importCsv(csv).purchases[0].notes, '=HYPERLINK("x")');
});
t('negative round counts export as plain numbers (no apostrophe guard on numeric columns)', () => {
  const csv = L.toCsv([], [adj({ id: 'n1', caliber: '9mm', type: 'used', delta: -250 })]);
  assert.ok(/,used,-250\r\n$/.test(csv), csv);
  assert.equal(L.importCsv(csv).adjustments[0].delta, -250);
});
t('actionable errors with row numbers; nothing partially imported', () => {
  const csv = 'date,caliber,brand,product,quantity_rounds,item_subtotal,discount,shipping_paid,sales_tax,other_fees,notes\n' +
    '2026-01-05,9mm,Acme,FMJ,500,120,10,15,9.50,0,ok\n' +
    '2026-13-40,9mm,Acme,FMJ,0,abc,,,,,bad\n';
  const out = L.importCsv(csv);
  assert.equal(out.purchases.length, 1);
  const msgs = out.errors.map((e) => `${e.row}:${e.message}`).join('|');
  assert.ok(out.errors.every((e) => e.row === 3), msgs);
  assert.ok(/real date/.test(msgs) && /zero-round/.test(msgs) && /not a dollar amount/.test(msgs) && /Shipping is required/.test(msgs), msgs);
});
t('missing columns reported with expected header', () => {
  const out = L.importCsv('foo,bar\n1,2\n');
  assert.ok(/Missing columns?: .*date/.test(out.fatal));
});
t('empty file and unterminated quote reported', () => {
  assert.ok(L.importCsv('').fatal);
  assert.ok(L.importCsv('date,caliber\n"oops').fatal);
});
t('handles CRLF, BOM, header aliases', () => {
  const csv = '﻿Date,Caliber,Brand,Product Name,Rounds,Subtotal,Shipping\r\n2026-01-05,9mm,Acme,FMJ,500,120,0\r\n';
  const out = L.importCsv(csv);
  assert.deepEqual(out.errors, []); assert.equal(out.purchases[0].shippingCents, 0);
});
t('duplicate ids inside one file flagged', () => {
  const csv = L.toCsv([base, { ...base }], []);
  assert.ok(L.importCsv(csv).errors.some((e) => /Duplicate id/.test(e.message)));
});


console.log('Comparison: title parsing');
t('parseRounds understands common listing titles', () => {
  const cases = [
    ['Federal American Eagle 9mm 115gr FMJ - 50 Round Box', 50],
    ['Blazer Brass 9mm Luger 115gr FMJ, 1,000 Rounds', 1000],
    ['PMC Bronze 5.56x45 55gr FMJ Case of 1000', 1000],
    ['Winchester White Box .223 Rem 55gr - 20rd', 20],
    ['Magtech .45 ACP 230gr FMJ 50ct', 50],
    ['Tula 7.62x39 122gr 10 x 20 rd', 200],
    ['CCI Mini-Mag .22 LR 36gr HP (10 boxes of 100 rounds)', 1000],
    ['Remington 12 Gauge 2-3/4" Buckshot 5 Round Box', 5],
  ];
  for (const [title, n] of cases) assert.equal(L.parseRounds(title), n, title);
  assert.equal(L.parseRounds('Hornady 9mm 115gr XTP'), null);
});
t('7.62x39 / calibers with "x" are not mistaken for pack math', () => {
  assert.equal(L.parseRounds('Wolf 7.62x39 122gr FMJ 20 Rounds'), 20);
});
t('detectCaliber maps titles to canonical names', () => {
  const cases = [
    ['Federal 9mm Luger 115gr', '9mm'], ['9x19 NATO ammo', '9mm'], ['.380 Auto 95gr FMJ', '.380 ACP'], ['45 ACP 230gr', '.45 ACP'],
    ['.223 Remington 55gr', '.223 Rem'], ['5.56x45mm NATO M193', '5.56 NATO'], ['308 Winchester 168gr', '.308 Win'],
    ['7.62x39mm 124gr', '7.62x39'], ['300 AAC Blackout 125gr', '.300 BLK'], ['22 LR 40gr', '.22 LR'], ['12 Gauge #8 Birdshot', '12ga'],
    ['6.5 Creedmoor 140gr', '6.5 Creedmoor'], ['.40 S&W 180gr', '.40 S&W'], ['10mm Auto 180gr', '10mm'], ['9mm Makarov 95gr', '9mm Makarov'],
  ];
  for (const [title, cal] of cases) assert.equal(L.detectCaliber(title), cal, title);
  assert.equal(L.detectCaliber('Pistol cleaning kit'), null);
});
t('caliberCanon lines your own names up with store names', () => {
  assert.equal(L.caliberCanon('9mm Luger'), '9mm'); assert.equal(L.caliberCanon('223'), '.223 Rem'); assert.equal(L.caliberCanon('Weird Custom'), 'Weird Custom');
});

console.log('Comparison: site rules & estimates');
t('validateSite: normalises urls, requires shipping, parses tax', () => {
  const ok = L.validateSite({ name: '', urls: 'example.com/9mm\nhttps://www.example.com/9mm  https://shop.test/x', shipping: '9.99', freeOver: '99', tax: '8.25%' });
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.record.urls.length, 3); assert.equal(ok.record.name, 'example.com');
  assert.equal(ok.record.shippingFlatCents, 999); assert.equal(ok.record.freeOverCents, 9900); assert.equal(ok.record.taxBps, 825);
  const bad = L.validateSite({ urls: 'ftp://x.com\n', shipping: '', tax: 'abc' }).errors;
  assert.ok(bad.urls && bad.shipping && bad.tax);
  assert.equal(L.validateSite({ urls: 'a.com', shipping: '0' }).record.freeOverCents, null);
});
t('estimateOrder: flat shipping + tax reproduces the $0.269 example', () => {
  const site = { shippingFlatCents: 1500, freeOverCents: null, taxBps: 0 };
  const e = L.estimateOrder({ priceCents: 11000, rounds: 500 }, site, 500); // 110 + 15 = 125 → .25
  assert.equal(e.totalCents, 12500); assert.equal(L.formatCpr(e.mills), '$0.250');
  const withTax = L.estimateOrder({ priceCents: 12000, rounds: 500 }, { shippingFlatCents: 1500, freeOverCents: null, taxBps: 0 }, 500);
  assert.equal(withTax.totalCents, 13500);
});
t('estimateOrder: free-shipping threshold depends on order size', () => {
  const site = { shippingFlatCents: 1295, freeOverCents: 10000, taxBps: 800 };
  const small = L.estimateOrder({ priceCents: 2500, rounds: 50 }, site, 100);   // 2 boxes = $50 < $100
  assert.equal(small.shippingCents, 1295); assert.equal(small.units, 2);
  const big = L.estimateOrder({ priceCents: 2500, rounds: 50 }, site, 200);     // 4 boxes = $100 → free
  assert.equal(big.shippingCents, 0); assert.ok(big.freeShipping); assert.equal(big.taxCents, 800);
  assert.equal(big.totalCents, 10800); assert.equal(L.formatCpr(big.mills), '$0.540');
});
t('estimateOrder: buys whole cases (rounds up units)', () => {
  const e = L.estimateOrder({ priceCents: 50000, rounds: 1000 }, { shippingFlatCents: 0, freeOverCents: null, taxBps: 0 }, 500);
  assert.equal(e.units, 1); assert.equal(e.totalRounds, 1000);
});
t('parsePercent', () => {
  assert.equal(L.parsePercent('8.25').bps, 825); assert.equal(L.parsePercent('').bps, 0);
  assert.equal(L.parsePercent('30').ok, false); assert.equal(L.parsePercent('x').ok, false);
});
console.log(`\n${pass} checks passed${process.exitCode ? ' (with failures)' : ''}`);
