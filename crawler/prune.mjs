// Removes dealers that have had no usable prices for several weeks in a row from the app's dealer list (catalog.js).
//   node crawler/prune.mjs            # only lists who would be removed
//   node crawler/prune.mjs --apply    # removes them (also: --min-weeks 3)
// "Weeks failing" comes from crawler/coverage.json, which the weekly "Find dealer pages" check keeps up to date.
import fs from 'node:fs';

/** Statuses where the SITE is the problem (gone, refusing bots, or asking bots to stay out). "ok" and "slow" with no
 *  prices mean OUR page-finding fell short, so those dealers are never removed automatically. */
export const REMOVABLE = new Set(['unreachable', 'blocked', 'robots', 'retired']);
/** Ids of dealers whose site failed at least `minWeeks` weekly checks in a row. */
export function deadDealers(coverage, minWeeks = 3) {
  return Object.entries(coverage?.dealers || {}).filter(([, c]) => !(c.calibers > 0) && REMOVABLE.has(c.status) && (c.fails || 0) >= minWeeks).map(([id]) => id);
}

/** Drops those dealers' lines from catalog.js text (one dealer per line) and keeps the array valid. */
export function pruneCatalog(text, ids) {
  const drop = new Set(ids);
  const lines = text.split('\n');
  const isRow = (l) => /^\s*\["[a-z0-9-]+",/.test(l);
  const kept = lines.filter((l) => { const m = l.match(/^\s*\["([a-z0-9-]+)",/); return !(m && drop.has(m[1])); });
  // the last dealer row must not end with a comma, the others must
  const rows = kept.map((l, i) => (isRow(l) ? i : -1)).filter((i) => i >= 0);
  rows.forEach((i, n) => { kept[i] = kept[i].replace(/,\s*$/, '') + (n < rows.length - 1 ? ',' : ''); });
  return kept.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : null; };
  const covFile = new URL('./coverage.json', import.meta.url); const catFile = new URL('../catalog.js', import.meta.url);
  if (!fs.existsSync(covFile)) { console.log('No crawler/coverage.json yet. Run "Find dealer pages" first.'); process.exit(0); }
  const dead = deadDealers(JSON.parse(fs.readFileSync(covFile, 'utf8')), Number(arg('min-weeks')) || 3);
  if (!dead.length) { console.log('Nothing to remove: every dealer has worked within the last 3 weekly checks.'); process.exit(0); }
  console.log(`${dead.length} dealer(s) with no usable prices (site gone, blocking or asking bots to stay out) for ${Number(arg('min-weeks')) || 3}+ weekly check(s):\n  ${dead.join('\n  ')}`);
  if (!process.argv.includes('--apply')) { console.log('\nRun again with --apply to remove them from the dealer list.'); process.exit(0); }
  fs.writeFileSync(catFile, pruneCatalog(fs.readFileSync(catFile, 'utf8'), dead));
  console.log('Removed from catalog.js. They disappear from the app\'s Dealers list on the next publish.');
}
