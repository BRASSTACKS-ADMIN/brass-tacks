// Step 2 of the weekly dealer check: merge the parallel groups' results, rewrite HEALTH.md, and save dealer logos.
//   node crawler/merge-shards.mjs crawler/out            (folder holding shard-*.json files)
import fs from 'node:fs';
import path from 'node:path';
import { DEALERS } from '../catalog.js';
import { mergeShards, healthReport } from './discover.mjs';
import { makeWeb } from './web.js';
import { buildLogos } from './logos.mjs';
import { makeResizer } from './thumbs.mjs';

const dir = process.argv[2] || 'crawler/out';
const read = (u, dflt) => { try { return JSON.parse(fs.readFileSync(u, 'utf8')); } catch { return dflt; } };
const file = new URL('./pages.json', import.meta.url), covFile = new URL('./coverage.json', import.meta.url), catFile = new URL('./catalogs.json', import.meta.url);
const main = { pages: read(file, { updated: null, dealers: {} }), coverage: read(covFile, { dealers: {} }), catalogs: read(catFile, {}) };
const files = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => /shard-\d+\.json$/.test(f)) : [];
const partials = files.map((f) => read(path.join(dir, f), null)).filter((p) => p && typeof p === 'object');
console.log(`Merging ${partials.length} group result file(s): ${partials.map((p) => `group ${Number(p.shard) + 1} (${Object.keys(p.pages || {}).length} dealers)`).join(', ') || 'none'}`);
if (!partials.length) { console.log('Nothing to merge; the dealer files are left as they were.'); process.exit(0); }
mergeShards(main, partials);
fs.writeFileSync(file, JSON.stringify(main.pages, null, 1)); fs.writeFileSync(covFile, JSON.stringify(main.coverage, null, 1)); fs.writeFileSync(catFile, JSON.stringify(main.catalogs, null, 1));
fs.writeFileSync(new URL('./HEALTH.md', import.meta.url), healthReport(main.coverage));
fs.writeFileSync(new URL('./last-run.txt', import.meta.url), `${new Date().toISOString()}\n`);
const ok = Object.values(main.coverage.dealers).filter((c) => c.calibers > 0).length;
console.log(`${ok} of ${Object.keys(main.coverage.dealers).length} dealers have at least one caliber. Details: crawler/HEALTH.md`);
if (!process.argv.includes('--no-logos')) {
  const resize = await makeResizer();
  if (resize) { const s = await buildLogos({ dealers: DEALERS, web: makeWeb({}), resize, outDir: new URL('../logos/', import.meta.url).pathname }); console.log(`Logos: ${s.added} new, ${s.kept} already saved, ${s.none.length} without a usable icon`); }
  else console.log('Logos skipped (the "sharp" package is not installed)');
}
