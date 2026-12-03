// The robot's memory between runs (data/memory.json). Only the robot writes it; nobody edits it by hand.
// It makes the price lists get more accurate over time:
//   products  "this product comes in boxes of 50 at about 27¢/rd" — learned whenever ANY dealer states the count,
//             then used for listings of the same product that don't say how many rounds are in the box
//   rates     each caliber's going price per round (target / defense / premium), one figure per day, last 14 days,
//             so one odd run (a big sale, a dealer glitch) can't throw off the math
//   habits    how each caliber's ammo is usually boxed (e.g. 9mm target = mostly 50s), built up run after run
//   bad       counts that didn't add up for a product, so the same mistake isn't repeated
import { ammoClass } from '../lib.js';
import { signature } from './rounds.mjs';

export const MEMORY_FORMAT = 1;
const DAY = 86400000;
const KEEP_PRODUCT_DAYS = 90;      // forget a product nobody has listed for 3 months
const MAX_PRODUCTS_PER_CAL = 3000; // most-recently-seen kept
const MAX_FILE_BYTES = 3_000_000;   // hard ceiling for the whole memory file
const COMPACT_EVERY_DAYS = 7;
const RATE_DAYS = 14;
const HABIT_DECAY = 0.97;          // per run: older habits slowly fade so the memory follows the market

export const emptyMemory = () => ({ format: MEMORY_FORMAT, updated: null, compacted: null, products: {}, rates: {}, weekly: {}, habits: {}, bad: {} });

/** A memory file from the last run, checked and cleaned; anything odd is dropped rather than trusted. */
export function loadMemory(raw) {
  const m = emptyMemory();
  if (!raw || raw.format !== MEMORY_FORMAT || typeof raw !== 'object') return m;
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  for (const [cal, prods] of Object.entries(obj(raw.products))) {
    const out = {};
    for (const [k, v] of Object.entries(obj(prods))) {
      if (typeof k !== 'string' || k.length > 160 || !v || typeof v !== 'object') continue;
      const sizes = {};
      for (const [n, s] of Object.entries(obj(v.sizes))) {
        const size = Number(n); if (!(size >= 1 && size <= 20000) || !s || !(s.c > 0) || !Number.isFinite(s.lc)) continue;
        sizes[size] = { c: Math.min(1000, s.c), lc: s.lc };
      }
      if (Object.keys(sizes).length && typeof v.last === 'string') out[k] = { sizes, last: v.last };
    }
    m.products[cal] = out;
  }
  for (const [cal, byCls] of Object.entries(obj(raw.rates))) {
    m.rates[cal] = {};
    for (const [cls, days] of Object.entries(obj(byCls))) {
      if (!Array.isArray(days)) continue;
      m.rates[cal][cls] = days.filter((d) => d && /^\d{4}-\d\d-\d\d$/.test(d.d) && Number.isFinite(d.lc) && d.n > 0).slice(-RATE_DAYS);
    }
  }
  for (const [cal, byCls] of Object.entries(obj(raw.weekly))) {
    m.weekly[cal] = {};
    for (const [cls, weeks] of Object.entries(obj(byCls))) if (Array.isArray(weeks)) m.weekly[cal][cls] = weeks.filter((w) => w && /^\d{4}-\d\d-\d\d$/.test(w.d) && Number.isFinite(w.lc) && w.n > 0).slice(-8);
  }
  m.compacted = typeof raw.compacted === 'string' ? raw.compacted : null;
  for (const [cal, byCls] of Object.entries(obj(raw.habits))) {
    m.habits[cal] = {};
    for (const [cls, sizes] of Object.entries(obj(byCls))) {
      const out = {}; for (const [n, c] of Object.entries(obj(sizes))) if (Number(n) >= 1 && Number(n) <= 20000 && c > 0.05) out[n] = Math.min(10000, c);
      m.habits[cal][cls] = out;
    }
  }
  for (const [k, v] of Object.entries(obj(raw.bad))) if (typeof v === 'string' && k.length < 200) m.bad[k] = v;
  m.updated = typeof raw.updated === 'string' ? raw.updated : null;
  return m;
}

/** The product key: its identifying words (brand, line, bullet, weight), without the box size. */
export const productKey = (name) => [...signature(name)].sort().join(' ');

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Rolling going rate (log cents per round) for a caliber + type of ammo over the remembered days, or null. */
export function rollingRate(mem, cal, cls) {
  const days = (mem?.rates?.[cal]?.[cls] || []).map((d) => d.lc);
  const weeks = (mem?.weekly?.[cal]?.[cls] || []).slice(-4).map((w) => w.lc);   // older weeks steady it, recent days lead
  const all = [...days, ...days, ...weeks];
  return all.length ? median(all) : null;
}

/**
 * Box size for a listing that doesn't state one, from what's remembered about the SAME product:
 * the remembered size whose usual price per round matches this price best (within ±30%). Returns { n } or null.
 */
export function recallSize(mem, cal, name, priceCents) {
  const key = productKey(name); if (key.split(' ').length < 3) return null;   // too generic to be the same product
  const p = mem?.products?.[cal]?.[key]; if (!p) return null;
  let best = null;
  for (const [n, s] of Object.entries(p.sizes)) {
    if (mem.bad?.[`${cal}|${key}|${n}`]) continue;
    const d = Math.abs(Math.log(priceCents / Number(n)) - s.lc);
    if (d < Math.log(1.3) && (!best || d < best.d)) best = { n: Number(n), d };
  }
  return best ? { n: best.n } : null;
}

/** After a run: remember this caliber's stated counts, going rates, box habits and flagged mistakes. */
export function rememberRun(mem, cal, items, now = new Date()) {
  const today = now.toISOString().slice(0, 10); const iso = now.toISOString();
  const prods = (mem.products[cal] ||= {});
  const byCls = { target: [], defense: [], premium: [] };
  const habits = (mem.habits[cal] ||= {});
  for (const cls of Object.keys(habits)) for (const n of Object.keys(habits[cls])) { habits[cls][n] *= HABIT_DECAY; if (habits[cls][n] < 0.05) delete habits[cls][n]; }
  for (const it of items) {
    if (it.o) continue;                                   // old prices kept from an earlier run teach nothing new
    if (it.q && it.r) { mem.bad[`${cal}|${productKey(it.n)}|${it.r}`] = iso; continue; }
    if (!it.r || it.e) continue;                          // only counts the dealer itself stated
    const key = productKey(it.n); const lc = Math.log(it.p / it.r); const cls = ammoClass(it.n);
    byCls[cls].push(lc);
    const h = (habits[cls] ||= {}); h[it.r] = (h[it.r] || 0) + 1;
    if (key.split(' ').length < 3) continue;
    const p = (prods[key] ||= { sizes: {}, last: iso });
    const s = (p.sizes[it.r] ||= { c: 0, lc });
    s.lc = (s.lc * s.c + lc) / (s.c + 1); s.c = Math.min(1000, s.c + 1); p.last = iso;
  }
  const rates = (mem.rates[cal] ||= {});
  for (const [cls, lcs] of Object.entries(byCls)) {
    if (lcs.length < 6) continue;
    const days = (rates[cls] ||= []).filter((d) => d.d !== today);
    const prevToday = (rates[cls] || []).find((d) => d.d === today);
    const lc = median(lcs);
    days.push(prevToday ? { d: today, lc: (prevToday.lc * prevToday.n + lc * lcs.length) / (prevToday.n + lcs.length), n: prevToday.n + lcs.length } : { d: today, lc, n: lcs.length });
    rates[cls] = days.slice(-RATE_DAYS);
  }
  // forget products nobody lists anymore; keep the most recently seen
  const cutoff = now.getTime() - KEEP_PRODUCT_DAYS * DAY;
  for (const [k, p] of Object.entries(prods)) if (Date.parse(p.last) < cutoff) delete prods[k];
  const keys = Object.keys(prods);
  if (keys.length > MAX_PRODUCTS_PER_CAL) for (const k of keys.sort((a, b) => prods[a].last.localeCompare(prods[b].last)).slice(0, keys.length - MAX_PRODUCTS_PER_CAL)) delete prods[k];
  for (const [k, v] of Object.entries(mem.bad)) if (Date.parse(v) < cutoff) delete mem.bad[k];
  mem.updated = iso;
  if (!mem.compacted || now.getTime() - Date.parse(mem.compacted) >= COMPACT_EVERY_DAYS * DAY) compactMemory(mem, now);
  return mem;
}

/**
 * Weekly clean-up so the memory never grows forever:
 *  - going rates: the last 7 days stay day by day; older days are squeezed into one figure per week (8 weeks kept)
 *  - products: sizes seen only once and not in the last 30 days are dropped; counts capped so new prices can still move them
 *  - habits: tiny leftovers removed; numbers rounded to keep the file small
 *  - finally, if the file is still over its size limit, the least-recently-seen products go first
 */
export function compactMemory(mem, now = new Date()) {
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const weekStart = (d) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - t.getUTCDay()); return t.toISOString().slice(0, 10); };
  const keepFrom = new Date(now.getTime() - 7 * DAY).toISOString().slice(0, 10);
  for (const [cal, byCls] of Object.entries(mem.rates)) for (const [cls, days] of Object.entries(byCls)) {
    const old = days.filter((d) => d.d < keepFrom); byCls[cls] = days.filter((d) => d.d >= keepFrom).map((d) => ({ ...d, lc: r3(d.lc) }));
    if (!old.length) continue;
    const weeks = ((mem.weekly[cal] ||= {})[cls] ||= []);
    const groups = new Map(); for (const d of old) { const w = weekStart(d.d); const g = groups.get(w) || { lc: 0, n: 0 }; g.lc += d.lc * d.n; g.n += d.n; groups.set(w, g); }
    for (const [w, g] of groups) { const ex = weeks.find((x) => x.d === w); if (ex) { ex.lc = r3((ex.lc * ex.n + g.lc) / (ex.n + g.n)); ex.n += g.n; } else weeks.push({ d: w, lc: r3(g.lc / g.n), n: g.n }); }
    weeks.sort((a, b) => a.d.localeCompare(b.d)); mem.weekly[cal][cls] = weeks.slice(-8);
  }
  const stale = now.getTime() - 30 * DAY;
  for (const prods of Object.values(mem.products)) for (const [k, p] of Object.entries(prods)) {
    for (const [n, s] of Object.entries(p.sizes)) { if (s.c <= 1 && Date.parse(p.last) < stale) delete p.sizes[n]; else { s.c = Math.min(50, s.c); s.lc = r3(s.lc); } }
    if (!Object.keys(p.sizes).length) delete prods[k];
  }
  for (const byCls of Object.values(mem.habits)) for (const sizes of Object.values(byCls)) for (const [n, c] of Object.entries(sizes)) { if (c < 0.2) delete sizes[n]; else sizes[n] = Math.round(c * 100) / 100; }
  // size ceiling: drop the least-recently-seen products across all calibers until it fits
  let size = JSON.stringify(mem).length;
  if (size > MAX_FILE_BYTES) {
    const all = Object.entries(mem.products).flatMap(([cal, prods]) => Object.entries(prods).map(([k, p]) => [cal, k, p.last])).sort((a, b) => a[2].localeCompare(b[2]));
    for (const [cal, k] of all) { if (size <= MAX_FILE_BYTES * 0.9) break; size -= JSON.stringify(mem.products[cal][k]).length + k.length + 6; delete mem.products[cal][k]; }
  }
  mem.compacted = now.toISOString();
  return mem;
}

/** Short summary for the run log. */
export function memoryStats(mem) {
  const products = Object.values(mem.products).reduce((a, p) => a + Object.keys(p).length, 0);
  const days = Math.max(0, ...Object.values(mem.rates).flatMap((c) => Object.values(c).map((d) => d.length)));
  return { products, calibers: Object.keys(mem.products).length, days };
}
