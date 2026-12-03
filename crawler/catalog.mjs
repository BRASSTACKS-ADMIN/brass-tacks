// Reads a dealer's WHOLE product list in one pass (instead of hunting for one page per caliber), then sorts the
// products into calibers by name. Works for stores that publish their catalog in the standard machine-readable
// form: Shopify (/products.json) and WooCommerce (/wp-json/wc/store/v1/products). It goes through the same polite
// web layer as everything else (robots.txt, slow-down on HTTP 429); nothing here tries to get past a block.
import { extractShopify, priceToCents } from '../proxy/extract.js';
import { detectCaliber } from '../lib.js';

export const PAGE_CAP = 40;          // at most 40 pages per dealer per run (10,000 Shopify products / 4,000 WooCommerce)
const PRODUCT_CAP = 20000;

const decode = (s) => String(s ?? '').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&#8211;|&ndash;/g, '-').replace(/&#8243;|&#8217;/g, "'").replace(/&nbsp;/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** WooCommerce Store API items -> the same product shape the rest of the crawler uses. */
export function extractWoo(json, origin) {
  const out = [];
  for (const p of Array.isArray(json) ? json : []) {
    if (!p || typeof p !== 'object' || !p.prices) continue;
    const minor = Number.isInteger(p.prices.currency_minor_unit) ? p.prices.currency_minor_unit : 2;
    const raw = Number(p.prices.price);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const cents = Math.round((raw / 10 ** minor) * 100);
    const name = decode(p.name); if (!name || !p.permalink) continue;
    out.push({ name, url: String(p.permalink), priceCents: cents, currency: String(p.prices.currency_code || 'USD').toUpperCase(), inStock: p.is_in_stock === true ? true : p.is_in_stock === false ? false : undefined, image: p.images?.[0]?.src, ...((p.short_description || p.description) ? { desc: decode(p.short_description || p.description).slice(0, 400) } : {}) });
  }
  void origin; void priceToCents;
  return out;
}

const pageUrl = (e, n) => (e.kind === 'shopify' ? `${e.base}/products.json?limit=250&page=${n}` : `${e.base}/wp-json/wc/store/v1/products?per_page=100&page=${n}`);
const pageSize = (e) => (e.kind === 'shopify' ? 250 : 100);

/** Does this site publish a standard catalog? Returns { kind, base } or null. Two small requests. */
export async function detectCatalog(web, origin) {
  const s = await web.page(`${origin}/products.json?limit=1`);
  if (s.ok) { try { if (Array.isArray(JSON.parse(s.body)?.products)) return { kind: 'shopify', base: origin }; } catch { /* not JSON */ } }
  const w = await web.page(`${origin}/wp-json/wc/store/v1/products?per_page=1`);
  if (w.ok) { try { const j = JSON.parse(w.body); if (Array.isArray(j) && (j.length === 0 || j[0]?.prices)) return { kind: 'woo', base: origin }; } catch { /* not JSON */ } }
  return null;
}

/**
 * Every product the catalog lists. If ANY page fails the whole read fails (so a half-read catalog can never wipe out
 * prices; the crawler then keeps the last good prices, marked old, for up to a day).
 */
export async function fetchCatalog(web, entry, { maxPages = PAGE_CAP } = {}) {
  if (entry.kind === 'sweep') return fetchSweep(web, entry, { maxPages });
  const products = []; let truncated = false;
  for (let n = 1; n <= maxPages; n++) {
    const r = await web.page(pageUrl(entry, n));
    if (!r.ok) return { ok: false, error: r.error || `http_${r.status ?? 'error'}`, status: r.status };
    let json; try { json = JSON.parse(r.body); } catch { return { ok: false, error: 'not_json' }; }
    const items = entry.kind === 'shopify' ? extractShopify(json, entry.base) : extractWoo(json, entry.base);
    const rows = entry.kind === 'shopify' ? (Array.isArray(json?.products) ? json.products : null) : (Array.isArray(json) ? json : null);
    if (!rows) return { ok: false, error: 'not_catalog' };
    products.push(...items);
    if (products.length >= PRODUCT_CAP) { truncated = true; break; }
    if (rows.length < pageSize(entry)) return { ok: true, products, truncated: false };
    if (n === maxPages) truncated = true;
  }
  return { ok: true, products, truncated };
}

/** Group products by the caliber their name says (in-stock or unknown stock only). Map<caliber, product[]>. */
export function groupByCaliber(products) {
  const m = new Map();
  for (const p of products) { if (p.inStock === false) continue; const c = detectCaliber(p.name); if (c) (m.get(c) || m.set(c, []).get(c)).push(p); }
  return m;
}

export const SWEEP_PAGES = 30;       // listing pages read per "all ammo" address per run

/**
 * Stores with no product-list feed: read their "all ammo" listing pages (every page, via the Next links), all calibers at once.
 * A half-read listing counts as a failed read, so it can never wipe out prices.
 */
export async function fetchSweep(web, entry, { maxPages = SWEEP_PAGES } = {}) {
  const seen = new Set(); const products = [];
  for (const url of entry.urls || []) {
    const r = await web.listing(url, { maxPages });
    if (!r.ok) return { ok: false, error: r.error || `http_${r.status ?? 'error'}`, status: r.status };
    if (r.partial) return { ok: false, error: 'partial_listing' };
    for (const p of r.products) if (!seen.has(p.url)) { seen.add(p.url); products.push(p); }
  }
  return { ok: true, products, truncated: false };
}

/** Do these products look like a real all-ammo listing? Enough items spread over more than one caliber. */
export function looksLikeSweep(products) {
  const cals = new Set(); let n = 0;
  for (const p of products) { const c = detectCaliber(p.name); if (c) { cals.add(c); n++; } }
  return { ok: n >= 12 && cals.size >= 2, calibers: cals.size, matched: n };
}
