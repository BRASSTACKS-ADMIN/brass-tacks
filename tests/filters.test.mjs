import test from 'node:test';
import assert from 'node:assert/strict';
import { detectCaliber, detectCasing, detectBrand, casingMatches, ALL_CALIBERS, CALIBER_GROUPS, CASING_LABEL } from '../lib.js';

// Calibers named on AmmoSeek's handgun / rifle / rimfire lists must all be recognised.
const AMMOSEEK = [
  ['9mm Luger 115gr FMJ', '9mm'], ['9x19 Parabellum', '9mm'], ['5.56x45mm NATO M193', '5.56 NATO'], ['.223 Remington 55gr', '.223 Rem'], ['.300 AAC Blackout 125gr', '.300 BLK'],
  ['.308 Winchester 168gr', '.308 Win'], ['7.62x51mm NATO', '7.62x51'], ['7.62x39 123gr', '7.62x39'], ['.45 ACP 230gr', '.45 ACP'], ['.45 Auto 230gr', '.45 ACP'], ['.380 Auto 95gr', '.380 ACP'],
  ['6.5 Creedmoor 140gr', '6.5 Creedmoor'], ['10mm Auto 180gr', '10mm'], ['.357 Magnum 158gr', '.357 Mag'], ['.40 S&W 180gr', '.40 S&W'], ['.38 Special 130gr', '.38 Special'],
  ['.30-06 Springfield', '.30-06'], ['5.7x28mm 40gr', '5.7x28'], ['12 Gauge 00 Buck', '12ga'], ['20 Gauge #6', '20ga'], ['.44 Magnum 240gr', '.44 Mag'], ['7.62x54R 148gr', '7.62x54R'],
  ['.32 ACP 71gr', '.32 ACP'], ['.32 Auto', '.32 ACP'], ['7.65 Browning', '.32 ACP'], ['.45 Long Colt 250gr', '.45 Colt'], ['.45 Colt', '.45 Colt'], ['.44 S&W Special 200gr', '.44 Special'],
  ['.32 S&W Long 98gr', '.32 S&W Long'], ['.38 Super Auto', '.38 Super'], ['9mm Makarov 9x18', '9mm Makarov'], ['.357 SIG 125gr', '.357 SIG'], ['7.62x25mm Tokarev', '7.62x25'],
  ['.30 Super Carry 100gr', '.30 Super Carry'], ['.32 H&R Magnum', '.32 H&R Mag'], ['7.5 FK 105gr', '7.5 FK'], ['8mm Mauser 8x57 JS', '8mm Mauser'], ['8x57 IS', '8mm Mauser'], ['.45-70 Government 405gr', '.45-70'],
  ['.300 Win Mag 180gr', '.300 Win Mag'], ['6.5 Grendel 123gr', '6.5 Grendel'], ['6mm ARC 108gr', '6mm ARC'], ['.243 Win 100gr', '.243 Win'], ['.300 PRC 225gr', '.300 PRC'], ['7mm PRC 175gr', '7mm PRC'],
  ['.270 Win 130gr', '.270 Win'], ['5.45x39 60gr', '5.45x39'], ['.30-30 Win 150gr', '.30-30 Win'], ['.240 Weatherby Mag', '.240 Weatherby'],
  ['.22 LR 40gr', '.22 LR'], ['.22LR 36gr', '.22 LR'], ['.22 Long Rifle', '.22 LR'], ['.22 Mag 40gr', '.22 WMR'], ['.22 WMR 40gr', '.22 WMR'], ['.17 HMR 17gr', '.17 HMR'], ['.17 WSM 20gr', '.17 WSM'],
  ['.22 Long 29gr', '.22 Long'], ['.22 Short 29gr', '.22 Short'], ['.17 HM2 17gr', '.17 HM2'], ['.22 CB', '.22 CB'], ['9mm Flobert', '9mm Flobert'], ['.25 Stevens', '.25 Stevens'],
];
test('every AmmoSeek-listed caliber is recognised from a typical title', () => {
  for (const [t, want] of AMMOSEEK) assert.equal(detectCaliber(t), want, t);
});
test('all pickable calibers can be detected from their own name, and are grouped once', () => {
  assert.equal(new Set(ALL_CALIBERS).size, ALL_CALIBERS.length);
  assert.equal(ALL_CALIBERS.length, 50);
  for (const g of ['Handgun', 'Rifle', 'Rimfire', 'Shotgun']) assert.ok(CALIBER_GROUPS[g].length >= 3, g);
  for (const c of ALL_CALIBERS) assert.equal(detectCaliber(`${c} 100gr FMJ`), c, c);
});
test('look-alike calibers are not confused', () => {
  assert.equal(detectCaliber('.22 Long Rifle 40gr'), '.22 LR');
  assert.equal(detectCaliber('.22 Short'), '.22 Short');
  assert.equal(detectCaliber('.357 SIG'), '.357 SIG'); assert.equal(detectCaliber('.357 Magnum'), '.357 Mag');
  assert.equal(detectCaliber('.30-06'), '.30-06'); assert.equal(detectCaliber('.30-30 Winchester'), '.30-30 Win');
  assert.equal(detectCaliber('.300 Win Mag'), '.300 Win Mag'); assert.equal(detectCaliber('.308 Win'), '.308 Win');
  assert.equal(detectCaliber('.44 Special'), '.44 Special'); assert.equal(detectCaliber('.44 Rem Mag'), '.44 Mag');
  assert.equal(detectCaliber('hello world'), null);
});

test('casing: stated brass / steel / aluminum / nickel', () => {
  const cases = [['Federal 9mm 115gr FMJ Brass Case 1000 rd', 'brass'], ['Brass-cased 9mm', 'brass'], ['Blazer Brass 9mm', 'brass'], ['Tula 9mm Steel Case', 'steel'], ['9mm Steel-Cased 115gr', 'steel'],
    ['Blazer Aluminum 9mm', 'aluminum'], ['Aluminum Case 9mm', 'aluminum'], ['Nickel Plated Brass 9mm', 'nickel'], ['Nickel-plated case 9mm', 'nickel']];
  for (const [t, w] of cases) assert.equal(detectCasing(t), w, t);
  for (const k of ['brass', 'steel', 'aluminum', 'nickel']) assert.ok(CASING_LABEL[k]);
});
test('casing: steel cores/shot/jackets are NOT steel cases; unknown stays unknown', () => {
  assert.equal(detectCasing('5.56 M855 62gr steel core brass case'), 'brass');
  assert.equal(detectCasing('5.56 M855 62gr steel core'), null);
  assert.equal(detectCasing('12ga 1oz steel shot #4'), null);
  assert.equal(detectCasing('Federal 9mm 115gr FMJ'), null);
  assert.equal(detectCasing(''), null); assert.equal(detectCasing(null), null); assert.equal(detectCasing(undefined), null);
  assert.equal(detectCasing('Brown Bear 7.62x39 123gr'), 'steel'); // known steel-cased line
  assert.equal(detectCasing('Brown Bear 7.62x39 brass case'), 'brass'); // explicit wording wins
});
test('casing filter: only / no', () => {
  const C = [null, 'brass', 'steel', 'aluminum', 'nickel'];
  const keep = (f) => C.filter((c) => casingMatches(f, c));
  assert.deepEqual(keep(''), C);
  assert.deepEqual(keep('brass'), ['brass', 'nickel']);
  assert.deepEqual(keep('steel'), ['steel']);
  assert.deepEqual(keep('aluminum'), ['aluminum']);
  assert.deepEqual(keep('nosteel'), [null, 'brass', 'aluminum', 'nickel']);
  assert.deepEqual(keep('nobrass'), [null, 'steel', 'aluminum']);
  assert.deepEqual(keep('noalum'), [null, 'brass', 'steel', 'nickel']);
  assert.deepEqual(keep('bogus'), C);
});
test('brand detection, including caliber words that look like brands', () => {
  const B = [['Winchester 9mm White Box 115gr', 'Winchester'], ['Hornady .308 Winchester 168gr ELD', 'Hornady'], ['Federal .357 SIG 125gr', 'Federal'], ['.357 SIG 125gr FMJ', null],
    ['.223 Remington 55gr FMJ', null], ['Remington UMC 9mm', 'Remington'], ['PMC Bronze 9mm', 'PMC'], ['Sellier & Bellot 9mm 115gr', 'Sellier & Bellot'], ['S&B 9mm 115gr', 'Sellier & Bellot'],
    ['Speer Gold Dot .44 Special', 'Speer'], ['CCI Mini-Mag .22 LR', 'CCI'], ['Blazer Brass 9mm', 'Blazer'], ['Tula 9mm Steel Case', 'Tula'], ['American Eagle 9mm 124gr', 'Federal'],
    ['Fiocchi 9mm 115gr', 'Fiocchi'], ['Magtech 9mm', 'Magtech'], ['Aguila .22 LR', 'Aguila'], ['.17 Hornady Mach 2 17gr', null], ['7.65 Browning .32 ACP', null], ['Sig Sauer Elite Ball 9mm', 'Sig Sauer']];
  for (const [t, w] of B) assert.equal(detectBrand(t), w, t);
});
test('detectors never throw on junk and always return string|null', () => {
  const junk = [undefined, null, 0, NaN, {}, [], 'x'.repeat(100000), '\u0000\uD800', '🔫'.repeat(500), '((((((', '9mm'.repeat(5000)];
  for (const j of junk) for (const f of [detectCaliber, detectCasing, detectBrand]) { const r = f(j); assert.ok(r === null || typeof r === 'string'); }
});
test('detectors stay fast on huge titles (no regex blow-up)', () => {
  const t0 = Date.now();
  for (let i = 0; i < 200; i++) { const s = ('9mm Luger Federal Brass Case steel core ' + '1 '.repeat(2000)); detectCaliber(s); detectCasing(s); detectBrand(s); }
  assert.ok(Date.now() - t0 < 4000, `${Date.now() - t0} ms`);
});

import { detectGrain } from '../lib.js';
test('grain is read from titles, and only when it looks like a bullet weight', () => {
  assert.equal(detectGrain('Federal 9mm 115gr FMJ'), 115); assert.equal(detectGrain('Hornady 124 Grain XTP'), 124);
  assert.equal(detectGrain('Win 55-gr .223'), 55); assert.equal(detectGrain('Speer 9mm 147 GR'), 147);
  assert.equal(detectGrain('Tula 9x19 1000 rounds'), null); assert.equal(detectGrain('9mm 8gr'), null); assert.equal(detectGrain(null), null);
});
test('new calibers are not confused with their neighbours', () => {
  assert.equal(detectCaliber('Hornady 6.5 PRC 143gr ELD-X'), '6.5 PRC');
  assert.equal(detectCaliber('Hornady 6.5 Creedmoor 140gr ELD Match'), '6.5 Creedmoor');
  assert.equal(detectCaliber('Hornady 22 Creedmoor 88gr ELD Match'), '.22 Creedmoor');
  assert.equal(detectCaliber('Federal .22-250 Rem 55gr'), '.22-250');
  assert.equal(detectCaliber('CCI Mini-Mag .22 LR 40gr'), '.22 LR');
  assert.equal(detectCaliber('Remington 7mm-08 Rem 140gr Core-Lokt'), '7mm-08');
  assert.equal(detectCaliber('Winchester .350 Legend 150gr Power Max'), '.350 Legend');
  assert.equal(detectCaliber('Hornady 6mm Creedmoor 108gr ELD'), '6mm Creedmoor');
});
