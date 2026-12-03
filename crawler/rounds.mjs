// Second pass over one caliber's items, after every dealer has been read. It LEARNS from the listings whose round count
// was stated (this run's real prices) and uses that to (1) fill in counts that were missing and (2) flag stated counts that
// don't add up. Item flags written to the data file:
//   e:2  count confirmed by price: an unusual trailing number that matches the going rate, or the SAME product listed elsewhere with a stated count (strong: brand, grain, line and price agree)
//   e:1  count guessed from the price alone, using this run's typical cents-per-round for the caliber and type of ammo (weak)
//   q:1  the stated count gives a price per round far outside what everyone else charges (probably a misread or a box/case mix-up)
import { searchNorm, ammoClass, estimateRounds, priceFitsCount, typicalCpr, PACKS, packGroup } from '../lib.js';
import { recallSize, rollingRate, productKey } from './memory.mjs';

const NOISE = new Set(['ammo', 'ammunition', 'rd', 'box', 'boxes', 'case', 'cases', 'pack', 'bulk', 'new', 'sale', 'in', 'stock', 'the', 'of', 'and', 'for', 'with', 'per', 'w', 'x', 'free', 'shipping', 'cartridge', 'cartridges', 'round', 'rounds', 'lot', 'only', 'brand']);
const GENERIC = new Set(['fmj', 'tmj', 'jhp', 'hp', 'jsp', 'sp', 'fmj', 'lrn', 'rn', 'fn', 'brass', 'steel', 'nickel', 'aluminum', 'cased', 'casing', 'luger', 'nato', 'rem', 'win', 'acp', 'auto', 'sw', 'mag', 'magnum', 'special', 'spl', 'lr', 'ga', 'buck', 'shot', 'target', 'range', 'practice', 'training', 'grain', 'gr', 'bullet', 'jacket', 'jacketed', 'metal', 'full', 'lead', 'round', 'nose', 'flat', 'point', 'hollow', 'soft', 'cm', 'blk']);
// How each kind of ammo is usually boxed (pseudo-counts). This hour's listings with a stated count are added on top,
// so the habits of each caliber are learned from real data; these defaults only matter when a caliber has few listings.
const BOX_HABITS = {
  pistol: { target: { 50: 6, 20: 1, 25: 1, 100: 2, 200: 1, 250: 1, 500: 1, 1000: 2 }, defense: { 20: 5, 25: 4, 50: 3, 10: 1 }, premium: { 20: 5, 25: 3, 50: 3 } },
  rifle: { target: { 20: 6, 50: 2, 100: 1, 200: 1, 500: 1, 1000: 1, 10: 1 }, defense: { 20: 7, 50: 1, 10: 1 }, premium: { 20: 8, 10: 1, 50: 1 } },
  rimfire: { target: { 50: 4, 100: 2, 325: 2, 500: 3, 525: 1, 1000: 1, 1400: 1, 5000: 1 }, defense: { 50: 4, 100: 1 }, premium: { 50: 4, 100: 1 } },
  shotgun: { target: { 25: 6, 250: 2, 100: 1, 10: 1, 5: 1 }, defense: { 5: 6, 10: 3, 25: 2, 250: 1 }, premium: { 25: 3, 10: 2, 5: 2 } },
};
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Words that identify a product, without the pack size: "Blazer Brass 9mm 115gr FMJ 50 Rounds" → {blazer, brass, 9mm, 115gr, fmj}. */
export function signature(name) {
  const t = searchNorm(name).trim().split(' ').filter((w) => w && !NOISE.has(w) && !/^\d+rd$/.test(w) && !/^\d{1,5}$/.test(w));
  return new Set(t);
}
const grainOf = (sig) => [...sig].find((w) => /^\d{2,3}gr$/.test(w)) || null;
export function similarity(a, b) {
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

/**
 * Learn, for one caliber, the going price per round and the usual box sizes for each type of ammo, from listings that state
 * their count. Used to work out the box size of a listing that doesn't: the size that best fits BOTH its price and how
 * that kind of ammo is normally boxed.
 */
export function learnMarket(items, cal, mem = null) {
  const group = packGroup(cal); const by = { target: [], defense: [], premium: [] };
  for (const it of items) if (it.r && !it.e && !it.q) by[ammoClass(it.n)].push(it);
  const out = {};
  for (const cls of Object.keys(by)) {
    const logs = by[cls].map((it) => Math.log(it.p / it.r));
    const now = logs.length >= 6 ? median(logs) : null; const past = rollingRate(mem, cal, cls);
    // this run's rate, steadied by the remembered days (so one odd run can't swing it); memory alone when this run is thin
    const med = now != null && past != null ? (now * 2 + past) / 3 : now ?? past;
    const sigma = logs.length >= 6 ? Math.min(0.6, Math.max(0.2, 1.4826 * median(logs.map((x) => Math.abs(x - med))))) : 0.4;
    const habits = { ...(BOX_HABITS[group]?.[cls] || {}) };
    for (const it of by[cls]) habits[it.r] = (habits[it.r] || 0) + 1;
    for (const [n, c] of Object.entries(mem?.habits?.[cal]?.[cls] || {})) habits[n] = (habits[n] || 0) + c * 0.5;   // learned over past runs
    out[cls] = { med, sigma, habits, n: logs.length };
  }
  // a type of ammo with too few listings borrows the target-ammo rate (×2 defense, ×2.2 premium) or the built-in table
  const mult = { target: 1, defense: group === 'shotgun' ? 1.7 : 2, premium: 2.2 };
  for (const cls of Object.keys(out)) if (out[cls].med == null) {
    const t = out.target.med; const table = typicalCpr(cal);
    out[cls].med = t != null ? t + Math.log(mult[cls]) : (table ? Math.log(table * mult[cls]) : null);
  }
  return out;
}
/** { n, confidence } for a listing with no stated count, or null. confidence = share of the evidence the winning size gets. */
export function boxSizeFromPrice(it, cal, market) {
  const m = market[ammoClass(it.n)]; if (!m || m.med == null) return null;
  const sizes = new Set([...PACKS[packGroup(cal)], ...Object.keys(m.habits).map(Number)]);
  const total = Object.values(m.habits).reduce((a, b) => a + b, 0) + sizes.size * 0.2;
  const scored = [...sizes].filter((n) => n > 0).map((n) => {
    const z = (Math.log(it.p / n) - m.med) / m.sigma;
    return { n, s: -0.5 * z * z + Math.log(((m.habits[n] || 0) + 0.2) / total) };
  }).sort((a, b) => b.s - a.s);
  if (!scored.length) return null;
  const top = scored[0]; const z = Math.abs((Math.log(it.p / top.n) - m.med) / m.sigma);
  if (z > 2.5) return null;                                            // even the best size gives a strange price per round
  const sum = scored.reduce((a, x) => a + Math.exp(x.s - top.s), 0);
  return { n: top.n, confidence: 1 / sum };
}

export function inferRounds(items, cal, mem = null) {
  const known = items.filter((it) => it.r && !it.e);
  const rates = learnRates(items);
  // 1. Stated counts that don't add up (e.g. "1000 Rounds" in the title but the price of one box of 50).
  for (const it of known) {
    const past = rollingRate(mem, cal, ammoClass(it.n));
    const want = past != null ? Math.exp(past) : rates[ammoClass(it.n)]; if (!want) continue;   // the steadier remembered rate first
    if (mem?.bad?.[`${cal}|${productKey(it.n)}|${it.r}`]) { it.q = 1; continue; }              // this exact mistake was seen before
    const cpr = it.p / it.r;
    if (cpr < want * 0.35 || cpr > want * 4) it.q = 1; else delete it.q;
  }
  const trusted = known.filter((it) => !it.q).map((it) => ({ it, sig: signature(it.n), cpr: it.p / it.r }));
  const packs = PACKS[packGroup(cal)];
  const market = learnMarket(items, cal, mem);
  for (const it of items) {
    if (it.r && !it.e) continue;
    delete it.r; delete it.e;
    // 1b. An unusual number at the end of the title ("- 5200"): believe it only if the price per round matches the going rate.
    if (it.c) { const c = it.c; delete it.c; if (priceFitsCount(it.n, it.p, cal, c, rates)) { it.r = c; it.e = 2; continue; } }
    // 1c. Memory: the same product was listed before WITH a box size; use the remembered size whose price per round fits.
    if (mem) { const m = recallSize(mem, cal, it.n, it.p); if (m) { it.r = m.n; it.e = 2; continue; } }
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
    // 3. Price + how this caliber's ammo is usually boxed, both learned from this hour's listings.
    //    Clear winner (≥ 70% of the evidence) → e:2, ranked like any other listing; a likely answer (≥ 40%) → e:1, ranked after.
    const g = boxSizeFromPrice(it, cal, market);
    if (g && g.confidence >= 0.7) { it.r = g.n; it.e = 2; } else if (g && g.confidence >= 0.4) { it.r = g.n; it.e = 1; }
  }
  return { rates, items };
}
