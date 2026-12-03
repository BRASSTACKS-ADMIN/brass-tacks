// Pulls product name / price / stock out of a page. Pure functions, no network.
// Tries, in order: schema.org JSON-LD, Open Graph product tags. (Shopify JSON is handled in scrape.js.)

const ENT = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' };
export const decodeEntities = (s) => String(s ?? '')
  .replace(/&(?:amp|quot|#39|apos|lt|gt|nbsp);/g, (m) => ENT[m])
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));

/** "$1,299.99" | 19.99 | "19,99" → integer cents, or null. */
export function priceToCents(v) {
  if (v == null || v === '') return null;
  let s = String(v).replace(/[^0-9.,]/g, '');
  if (!s) return null;
  if (s.includes('.') && s.includes(',')) s = s.replace(/,/g, '');
  else if (s.includes(',')) s = /,\d{1,2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
  const n = parseFloat(s);
  return n > 0 && n < 1e7 ? Math.round(n * 100) : null;
}

export function availability(v) {
  const s = String(v ?? '');
  if (!s) return null;
  if (/OutOfStock|SoldOut|Discontinued|BackOrder|PreOrder|PreSale/i.test(s)) return false;
  if (/InStock|LimitedAvailability|OnlineOnly|InStoreOnly/i.test(s)) return true;
  return null;
}

const abs = (u, base) => { try { return new URL(u, base).href; } catch { return base; } };
const first = (v) => (Array.isArray(v) ? v[0] : v);

function fromOffers(offers, out) {
  for (const o of [].concat(offers ?? [])) {
    if (!o || typeof o !== 'object') continue;
    if (o.offers) fromOffers(o.offers, out);
    const price = o.price ?? o.lowPrice ?? first(o.priceSpecification)?.price;
    const cents = priceToCents(price);
    if (cents) out.push({ cents, currency: String(o.priceCurrency ?? first(o.priceSpecification)?.priceCurrency ?? '').toUpperCase(), inStock: availability(o.availability), url: o.url });
  }
}

/** First usable picture address from a JSON-LD image value (string, list, or {url}); https/http only. */
export function imageOf(v, base) {
  const first = Array.isArray(v) ? v[0] : v;
  const raw = typeof first === 'string' ? first : (first && typeof first === 'object' ? (first.url ?? first.contentUrl) : null);
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 600) return null;
  try { const u = new URL(raw.trim(), base); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; }
}
function walk(node, ctx, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 10) return;
  if (Array.isArray(node)) { node.forEach((n) => walk(n, ctx, depth + 1)); return; }
  const types = [].concat(node['@type'] ?? []).map(String);
  if (types.some((t) => /^(Product|IndividualProduct|ProductModel|ProductGroup)$/i.test(t))) {
    const offers = [];
    fromOffers(node.offers, offers);
    const name = decodeEntities(node.name ?? '').trim();
    for (const o of offers) {
      if (name) ctx.out.push({ name, url: abs(o.url || node.url || ctx.base, ctx.base), priceCents: o.cents, currency: o.currency || 'USD', inStock: o.inStock, image: imageOf(node.image, ctx.base), ...(typeof node.description === 'string' && node.description ? { desc: decodeEntities(node.description).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400) } : {}) });
    }
    if (node.hasVariant) walk(node.hasVariant, ctx, depth + 1);
    return;
  }
  for (const k of Object.keys(node)) if (k !== '@context') walk(node[k], ctx, depth + 1);
}

function jsonLdBlocks(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const txt = m[1].replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '').replace(/<!--|-->/g, '').trim();
    try { out.push(JSON.parse(txt)); } catch { /* malformed block: skip it */ }
  }
  return out;
}

function metaMap(html) {
  const map = {};
  const tags = html.match(/<meta\s[^>]*>/gi) || [];
  for (const t of tags) {
    const k = /(?:property|name|itemprop)=["']([^"']+)["']/i.exec(t)?.[1];
    const v = /content=["']([^"']*)["']/i.exec(t)?.[1];
    if (k && v != null && !(k in map)) map[k.toLowerCase()] = decodeEntities(v);
  }
  return map;
}

export function extractProducts(html, baseUrl) {
  const ctx = { out: [], base: baseUrl };
  for (const block of jsonLdBlocks(html)) walk(block, ctx);
  let method = 'json-ld';
  if (!ctx.out.length) {
    const m = metaMap(html);
    const cents = priceToCents(m['product:price:amount'] ?? m['og:price:amount']);
    const title = m['og:title'] ?? m['twitter:title'];
    if (cents && title) {
      ctx.out.push({ name: title.trim(), url: abs(m['og:url'] ?? baseUrl, baseUrl), priceCents: cents,
        currency: (m['product:price:currency'] ?? m['og:price:currency'] ?? 'USD').toUpperCase(), inStock: availability(m['product:availability'] ?? m['og:availability']), image: imageOf(m['og:image'], baseUrl) });
      method = 'open-graph';
    }
  }
  const seen = new Set();
  const products = ctx.out.filter((p) => { const k = `${p.url}|${p.name}|${p.priceCents}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return { products, method: products.length ? method : null };
}

/** Shopify /products.json → products. */
export function extractShopify(json, origin) {
  const out = [];
  const products = Array.isArray(json?.products) ? json.products : [];
  for (const p of products) {
    if (!p || typeof p !== 'object' || !Array.isArray(p.variants)) continue;
    for (const v of p.variants) {
      if (!v || typeof v !== 'object') continue;
      const cents = priceToCents(v.price);
      if (!cents) continue;
      const vt = v.title && v.title !== 'Default Title' ? ` - ${v.title}` : '';
      out.push({ name: `${p.title ?? ''}${vt}`.trim(), url: `${origin}/products/${encodeURIComponent(String(p.handle ?? ''))}`, priceCents: cents, currency: 'USD', inStock: typeof v.available === 'boolean' ? v.available : null, image: imageOf(p.images?.[0]?.src ?? p.image?.src, origin), ...(p.body_html ? { desc: String(p.body_html).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400) } : {}) });
    }
  }
  return out;
}
