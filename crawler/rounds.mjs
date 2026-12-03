// Second pass over one caliber's items, after every dealer has been read. It LEARNS from the listings whose round count
// was stated (this run's real prices) and uses that to (1) fill in counts that were missing and (2) flag stated counts that
// don't add up. Item flags written to the data file:
//   e:2  count taken from the SAME product listed elsewhere with a stated count (strong: brand, grain, line and price agree)
//   e:1  count guessed from the price alone, using this run's typical cents-per-round for the caliber and type of ammo (weak)
//   q:1  the stated count gives a price per round far outside what everyone else charges (probably a misread or a box/case mix-up)
import { searchNorm, ammoClass, estimateRounds, PACKS, packGroup } from '../lib.js';

const NOISE = new Set(['ammo', 'ammunition', 'rd', 'box', 'boxes', 'case', 'cases', 'pack', 'bulk', 'new', 'sale', 'in', 'stock', 'the', 'of', 'and', 'for', 'with', 'per', 'w', 'x', 'free', 'shipping', 'cartridge', 'cartridges', 'round', 'rounds', 'lot', 'only', 'brand']);
const GENERIC = new Set(['fmj', 'tmj', 'jhp', 'hp', 'jsp', 'sp', 'fmj', 'lrn', 'rn', 'fn', 'brass', 'steel', 'nickel', 'aluminum', 'cased', 'casing', 'luger', 'nato', 'rem', 'win', 'acp', 'auto', 'sw', 'mag', 'magnum', 'special', 'spl', 'lr', 'ga', 'buck', 'shot', 'target', 'range', 'practice', 'training', 'grain', 'gr', 'bullet', 'jacket', 'jacketed', 'metal', 'full', 'lead', 'round', 'nose', 'flat', 'point', 'hollow', 'soft', 'cm', 'blk']);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Words that identify a product, without the pack size: "Blazer Brass 9mm 115gr FMJ 50 Rounds" → {blazer, brass, 9mm, 115gr, fmj}. */
export function signature(name) {
  const t = searchNorm(name).trim().split(' ').filter((w) => w && !NOISE.has(w) && !/^\d+rd$/.test(w) && !/^\d{1,5}$/.test(w));
  return new Set(t);
}
const grainOf = (sig) => [...sig].find((w) => /^\d{2,3}gr$/.test(w)) || null;
function similarity(a, b) {
  const ga = grainOf(a), gb = grainOf(b); if (ga && gb && ga !== gb) return 0;   // different bullet weight = different product
  let both = 0, named = 0; for (const w of a) if (b.has(w)) { both++; if (!GENERIC.has(w) && !/\d/.test(w)) named++; }
  if (!named) return 0;                                                      // must share a brand or product-line word, not just "9mm 115gr fmj"
  return both / (a.size + b.size - both || 1);
}

/** Typical cents per round seen this run, by class. Needs at least 6 stated listings per class (median, so outliers don't sway it). */
export function learnRates(items) {
  const by = { target: [], defense: [], premium: [] };
  for (const it of items) if (it.r && !it.e) by[ammoClass(it.n)].push(it.p / it.r);
  const out = {}; for (const [k, v] of Object.entries(by)) if (v.length >= 6) out[k] = median(v);
  return out;
}

export function inferRounds(items, cal) {
  const known = items.filter((it) => it.r && !it.e);
  const rates = learnRates(items);
  // 1. Stated counts that don't add up (e.g. "1000 Rounds" in the title but the price of one box of 50).
  for (const it of known) {
    const want = rates[ammoClass(it.n)]; if (!want) continue;
    const cpr = it.p / it.r;
    if (cpr < want * 0.35 || cpr > want * 4) it.q = 1; else delete it.q;
  }
  const trusted = known.filter((it) => !it.q).map((it) => ({ it, sig: signature(it.n), cpr: it.p / it.r }));
  const packs = PACKS[packGroup(cal)];
  for (const it of items) {
    if (it.r && !it.e) continue;
    delete it.r; delete it.e;
    // 2. Same product elsewhere: each close match votes for the pack size that makes this price line up with its price per round.
    const sig = signature(it.n); const votes = new Map();
    if (sig.size >= 3) {
      for (const k of trusted) {
        const sim = similarity(sig, k.sig); if (sim < 0.6) continue;
        const cands = [...new Set([k.it.r, ...packs])];
        let best = null; for (const n of cands) { const d = Math.abs(Math.log(it.p / n / k.cpr)); if (!best || d < best.d) best = { n, d }; }
        if (best.d < Math.log(1.3)) votes.set(best.n, (votes.get(best.n) || 0) + sim * (k.it.d === it.d ? 1.5 : 1)); // same dealer's other sizes count a bit more
      }
    }
    const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked.length && ranked[0][1] >= 0.6 && (!ranked[1] || ranked[0][1] >= ranked[1][1] * 2)) { it.r = ranked[0][0]; it.e = 2; continue; }
    // 3. Price alone, against this run's going rate (falls back to a built-in table when there aren't enough stated listings).
    const g = estimateRounds(it.n, it.p, cal, Object.keys(rates).length ? rates : null);
    if (g) { it.r = g; it.e = 1; }
  }
  return { rates, items };
}
