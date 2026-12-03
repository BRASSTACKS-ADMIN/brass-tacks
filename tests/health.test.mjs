import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shouldSkip, nextFails, healthReport } from '../crawler/discover.mjs';
import { iconCandidates, buildLogos } from '../crawler/logos.mjs';
import { csvTemplate, importCsv } from '../lib.js';

test('a dealer failing 3 weeks in a row is paused, then re-tried every 4th week', () => {
  assert.equal(shouldSkip(undefined), false);
  assert.equal(shouldSkip({ fails: 2 }), false);
  assert.equal(shouldSkip({ fails: 3 }), true);
  assert.equal(shouldSkip({ fails: 4 }), false);
  assert.equal(shouldSkip({ fails: 5 }), true);
  assert.equal(nextFails({ fails: 4 }, true), 0);
  assert.equal(nextFails({ fails: 2 }, false), 3);
  assert.equal(nextFails(undefined, false), 1);
});

test('health report sorts dealers into working / not working / paused', () => {
  const md = healthReport({ dealers: {
    a: { name: 'Alpha Ammo', status: 'ok', calibers: 5, fails: 0 },
    b: { name: 'Beta | Guns', status: 'blocked', calibers: 0, fails: 1, note: 'HTTP 403' },
    c: { name: 'Gamma', status: 'retired', calibers: 0, fails: 3 },
  } }, new Date('2026-12-02T00:00:00Z'));
  assert.match(md, /1 of 3 dealers have saved prices/);
  assert.ok(md.indexOf('Alpha Ammo') < md.indexOf('## Not working'));
  assert.ok(md.indexOf('Beta') > md.indexOf('## Not working') && md.indexOf('Beta') < md.indexOf('## Paused'));
  assert.ok(md.indexOf('Gamma') > md.indexOf('## Paused'));
  assert.ok(!md.includes('Beta | Guns'), 'pipes in names must not break the table');
});

test('icon candidates: touch icons first, svg/ico/http refused, common fallbacks added', () => {
  const html = '<link rel="icon" href="/f.ico"><link rel="icon" sizes="32x32" href="/f32.png"><link rel="apple-touch-icon" sizes="180x180" href="/t.png"><link rel="icon" href="/x.svg"><link rel="icon" href="http://a.com/insecure.png">';
  const c = iconCandidates(html, 'https://shop.example.com/');
  assert.equal(c[0], 'https://shop.example.com/t.png');
  assert.equal(c[1], 'https://shop.example.com/f32.png');
  assert.ok(!c.some((u) => /\.ico|\.svg|insecure/.test(u)));
  assert.ok(c.includes('https://shop.example.com/apple-touch-icon.png'));
});

test('logos are saved once, kept afterwards, and a dealer with no icon is reported', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logos-'));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
  const web = {
    permitted: async () => true, gate: { run: (_h, fn) => fn() },
    page: async (u) => (u.includes('good') ? { ok: true, body: '<link rel="apple-touch-icon" href="/t.png">', finalUrl: u } : u.includes('bad') ? { ok: true, body: '<p>no icon</p>', finalUrl: u } : { ok: false }),
  };
  const fetchImpl = async (u) => (u.includes('good') ? new Response(png, { status: 200 }) : new Response('', { status: 404 }));
  const resize = async () => Buffer.from('webp-bytes');
  const dealers = [{ id: 'good', url: 'https://good.example.com/' }, { id: 'bad', url: 'https://bad.example.com/' }, { id: 'down', url: 'https://down.example.com/' }];
  const s1 = await buildLogos({ dealers, web, resize, outDir: dir, fetchImpl });
  assert.equal(s1.added, 1); assert.deepEqual(s1.none.sort(), ['bad', 'down']);
  assert.ok(fs.existsSync(path.join(dir, 'good.webp')));
  const s2 = await buildLogos({ dealers: [dealers[0]], web, resize, outDir: dir, fetchImpl });
  assert.equal(s2.kept, 1); assert.equal(s2.added, 0);
});

test('CSV template imports cleanly and round-trips with extra rows', () => {
  const r = importCsv(csvTemplate('2026-01-15'));
  assert.deepEqual(r.errors, []); assert.equal(r.purchases.length, 1); assert.equal(r.adjustments.length, 1);
  assert.equal(r.adjustments[0].delta, 500);
});

import { deadDealers, pruneCatalog } from '../crawler/prune.mjs';
test('prune: only dealers whose SITE failed 3+ weeks are removed (never ok/slow ones), catalog stays valid JS', async () => {
  const cov = { dealers: { a: { calibers: 0, fails: 3, status: 'unreachable' }, b: { calibers: 4, fails: 0, status: 'ok' }, c: { calibers: 0, fails: 1, status: 'blocked' }, d: { calibers: 0, fails: 5, status: 'robots' }, e: { calibers: 0, fails: 9, status: 'ok' }, f: { calibers: 0, fails: 9, status: 'slow' } } };
  assert.deepEqual(deadDealers(cov).sort(), ['a', 'd']);
  const src = 'export const DEALERS = [\n  ["a", "A", "https://a.com", "email", "no"],\n  ["b", "B", "https://b.com", "email", "no"],\n  ["c", "C", "https://c.com", "email", "no"],\n  ["d", "D", "https://d.com", "contact", null]\n].map(([id]) => ({ id }));\n';
  const out = pruneCatalog(src, ['a', 'd']);
  assert.ok(!out.includes('"a"') && !out.includes('"d"') && out.includes('"b"') && out.includes('"c"'));
  const mod = await import('data:text/javascript,' + encodeURIComponent(out));
  assert.deepEqual(mod.DEALERS.map((d) => d.id), ['b', 'c']);
  assert.deepEqual(pruneCatalog(src, []), src);
});
