// Reads the hourly price files published by the crawler (one small file per caliber). Everything here is read-only and
// defensive: a missing, old, broken or hostile file just means "no saved prices", never an error screen.
import * as L from './lib.js';
import { cleanProduct } from './links.js';

export const FORMAT = 1;
export const STALE_MS = 36 * 3600000; // older than this → not shown (the crawler itself drops dealers after 24 h)
const slug = (cal) => String(cal).toLowerCase().replace(/&/g, 'and').replace(/\./g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const fileFor = (cal) => `${slug(cal)}.json`;

async function getJson(url, fetchImpl, ms = 12000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetchImpl(url, { cache: 'no-cache', signal: ctl.signal, credentials: 'omit' });
    if (!r.ok) return null;
    const text = await r.text(); if (text.length > 6_000_000) return null;
    return JSON.parse(text);
  } catch { return null; } finally { clearTimeout(t); }
}
const base = (b) => (b ? (b.endsWith('/') ? b : `${b}/`) : '');

export async function loadIndex(dataBase, fetchImpl = fetch) {
  if (!base(dataBase)) return null;
  const j = await getJson(`${base(dataBase)}index.json`, fetchImpl);
  if (!j || j.format !== FORMAT || !Array.isArray(j.calibers)) return null;
  return { updated: Date.parse(j.updated) || 0, calibers: j.calibers.filter((c) => c && typeof c.name === 'string'), dealers: Array.isArray(j.dealers) ? j.dealers.filter((x) => typeof x === 'string').slice(0, 500) : null };
}
/** Discount notices from each dealer's home page: { dealerId: [{ c?: 'CODE', t: 'text' }] }. Always re-checked; anything odd is dropped. */
/**
 * Dealer notes from each home page: { offers: { id: [{ c?, t }] }, ship: { id: { all? | free? | flat? } } }.
 * Offers older than 12 h are dropped (they change often); shipping rules are kept up to 7 days. Anything odd is dropped.
 */
export async function loadDealerNotes(dataBase, fetchImpl = fetch) {
  const res = { offers: {}, ship: {} };
  if (!base(dataBase)) return res;
  const j = await getJson(`${base(dataBase)}promos.json`, fetchImpl);
  if (!j || j.format !== FORMAT || typeof j.dealers !== 'object' || !j.dealers) return res;
  const age = Date.now() - (Date.parse(j.updated) || 0); const okId = (id) => /^[a-z0-9-]{1,60}$/.test(id);
  if (age <= 12 * 3600000) for (const [id, list] of Object.entries(j.dealers)) {
    if (!okId(id) || !Array.isArray(list)) continue;
    const ok = list.slice(0, 2).map((x) => ({ c: typeof x?.c === 'string' && /^[A-Z0-9_-]{3,20}$/.test(x.c) ? x.c : null, t: typeof x?.t === 'string' ? x.t.replace(/[^\x20-\x7E]/g, ' ').trim().slice(0, 160) : '' })).filter((x) => x.t.length >= 8);
    if (ok.length) res.offers[id] = ok;
  }
  const cents = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);
  if (age <= 7 * 86400000 && j.ship && typeof j.ship === 'object') for (const [id, r] of Object.entries(j.ship)) {
    if (!okId(id) || !r || typeof r !== 'object') continue;
    if (r.all === true) { res.ship[id] = { all: true }; continue; }
    const free = cents(r.free, 100000), flat = cents(r.flat, 5000);
    if (free != null || flat != null) res.ship[id] = { ...(free != null ? { free } : {}), ...(flat != null ? { flat } : {}) };
  }
  return res;
}
export async function loadPromos(dataBase, fetchImpl = fetch) { return (await loadDealerNotes(dataBase, fetchImpl)).offers; }
export async function loadCaliber(dataBase, cal, fetchImpl = fetch) {
  if (!base(dataBase) || !cal) return null;
  const j = await getJson(`${base(dataBase)}${fileFor(cal)}`, fetchImpl);
  if (!j || j.format !== FORMAT || j.caliber !== cal || !Array.isArray(j.items) || typeof j.dealers !== 'object' || !j.dealers) return null;
  return j;
}

/**
 * Turn a snapshot into listing objects for the dealers the person switched on.
 * `sites` are the person's saved sites; only ones from the standard list (catalogId) match a snapshot dealer.
 * Every item is re-checked here — name, price, and that the link stays on the dealer's own website.
 */
export function toListings(snap, sites, now = Date.now()) {
  const out = []; const info = { dealers: 0, oldest: Infinity, newest: 0 };
  if (!snap || !Array.isArray(snap.items)) return { listings: out, info: { ...info, oldest: 0 } };
  const bySnap = new Map(); for (const s of sites) if (s.catalogId && s.enabled && s.homeUrl) bySnap.set(s.catalogId, s);
  const stamp = (id) => Date.parse(snap.dealers?.[id]?.at) || Date.parse(snap.updated) || 0;
  const pics = new Set(Array.isArray(snap.th) ? snap.th.filter((k) => typeof k === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(k)) : []);
  const seenDealers = new Set(); const seen = new Set();
  for (const it of snap.items) {
    try {
      if (!it || typeof it !== 'object') continue;
      const site = bySnap.get(it.d); if (!site) continue;
      const at = stamp(it.d); if (!at || now - at > STALE_MS) continue;
      const home = site.homeUrl;
      const p = cleanProduct({ name: it.n, url: it.u, priceCents: it.p, inStock: it.s === 1 ? true : null, currency: 'USD' }, [home], home);
      if (!p) continue;
      if (!L.isAmmoTitle(p.name)) continue;   // older price files may still hold magazines, guns, holsters…
      let r = Number.isInteger(it.r) && it.r > 0 && it.r <= 100000 ? it.r : (L.roundsFromSuffix(p.name) ?? L.parseRounds(p.name));
      if (!r) { const c = L.suffixCount(p.name); if (c && L.priceFitsCount(p.name, p.priceCents, snap.caliber, c.n)) r = c.n; }   // "- 5200" only if the price fits
      const id = `${site.id}|${p.url}|${p.name}`; if (seen.has(id)) continue; seen.add(id);
      const tk = pics.size ? L.thumbKey(p.name, snap.caliber) : null; const tail = tk ? tk.split('/')[1] : null;
      const thumb = tail && pics.has(tail) ? `thumbs/${slug(snap.caliber)}/${tail}.webp` : null;
      out.push({ id, siteId: site.id, pageUrl: home, name: p.name, url: p.url, priceCents: p.priceCents, inStock: p.inStock, rounds: r, estRounds: it.e === 1 && Number.isInteger(it.r), matchedRounds: it.e === 2 && Number.isInteger(it.r), oddCount: it.q === 1, caliber: snap.caliber, override: null, scrapedAt: at, fromSnapshot: true, old: it.o === 1, thumb });
      seenDealers.add(it.d); info.oldest = Math.min(info.oldest, at); info.newest = Math.max(info.newest, at);
    } catch { /* one bad item never matters */ }
  }
  info.dealers = seenDealers.size; if (!out.length) info.oldest = 0;
  return { listings: out, info };
}

/** "12 minutes ago", "3 hours ago" … */
export function ago(ms, now = Date.now()) {
  const m = Math.max(0, Math.round((now - ms) / 60000));
  if (m < 2) return 'just now'; if (m < 90) return `${m} minutes ago`;
  const h = Math.round(m / 60); return h < 36 ? `${h} hours ago` : `${Math.round(h / 24)} days ago`;
}

/** Which of a site's pages are worth fetching live for this caliber? (Used when someone taps "Check live".) */
export function pageRelevant(url, caliber, listingsOnPage) {
  if (!caliber) return true;
  if (L.aliasesFor(caliber).some((a) => L.mentions(url, a))) return true;
  if (!listingsOnPage.length) return true; // nothing known about this page yet → give it a chance
  return listingsOnPage.some((l) => (l.override?.caliber ? L.caliberCanon(l.override.caliber) : l.caliber) === caliber);
}
