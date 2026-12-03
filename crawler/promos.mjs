// Reads the discount banner on each dealer's HOME page ("Use code SAVE10 for 10% off", "Free shipping over $99").
// Plain text only; nothing is clicked, entered or applied. The result goes in data/promos.json and is shown in the app as a
// notice: the price lists never subtract a code, because a code usually has conditions (minimum order, certain items, an end date).

const clean = (s) => String(s ?? '').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;|&rsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&nbsp;/g, ' ').replace(/&#\d+;|&[a-z]+;/g, ' ').replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
const OFFER = /\b(promo(?:tion)?(?:al)? code|coupon|discount code|use code|enter code|apply code|with code|code:|\d{1,2}\s?% off|\$\s?\d+(?:\.\d\d)?\s+off|free shipping (?:on|over|for|with)|sale ends)/i;
const NOT = /\b(zip|postal|country|area|tracking|order|gift card|cookie|privacy)\s+code\b/i;
const CODE = /\b(?:code|coupon)\s*[:=]?\s*["']?([A-Z][A-Z0-9_-]{2,19}|[0-9]+[A-Z][A-Z0-9_-]{1,18})\b["']?/;

/** Up to 2 offers from a home page: [{ c?: 'CODE', t: 'short text' }]. Never throws. */
export function extractPromos(html) {
  try {
    const body = String(html ?? '').replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
    const chunks = body.split(/<\/?(?:div|p|li|span|a|h[1-6]|section|header|nav|button|br|td|tr)\b[^>]*>/i).map((c) => clean(c.replace(/<[^>]*>/g, ' ')));
    const out = []; const seen = new Set();
    for (const t of chunks) {
      if (t.length < 8 || t.length > 160 || !OFFER.test(t) || NOT.test(t)) continue;
      const m = CODE.exec(t);
      const key = (m?.[1] || t).toLowerCase(); if (seen.has(key)) continue; seen.add(key);
      out.push({ ...(m ? { c: m[1] } : {}), t });
      if (out.length >= 2) break;
    }
    return out;
  } catch { return []; }
}

const money = (t) => { const m = /\$\s?(\d{1,4}(?:,\d{3})?(?:\.\d{2})?)/.exec(t); return m ? Math.round(parseFloat(m[1].replace(',', '')) * 100) : null; };
/**
 * A dealer's shipping rule from its own text: { all: true } (always free), { free: cents } (free over $X), { flat: cents } (flat rate).
 * Only plain statements are used; anything with "excludes", "select", "some" etc. is skipped, so a wrong rule is rare. Never throws.
 */
export function extractShipping(html) {
  try {
    const text = clean(String(html ?? '').replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, '\n')).toLowerCase();
    const chunks = String(html ?? '').replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ').split(/<\/?(?:div|p|li|span|a|h[1-6]|section|header|nav|button|br|td|tr|strong|b)\b[^>]*>/i).map((c) => clean(c.replace(/<[^>]*>/g, ' ')).toLowerCase()).filter((c) => c.length >= 10 && c.length <= 200 && /shipping|ships free/.test(c));
    void text; const out = {};
    for (const c of chunks) {
      if (/exclud|select(ed)? items|some items|except|hazmat fee|alaska|hawaii|international|military|apo|gift card/.test(c)) continue;
      if (out.free == null && /free (?:ground )?shipping (?:on )?(?:all )?(?:orders? |purchases? )?(?:over|of|above|\$[\d.,]+\s*(?:\+|or more|and up))/.test(c)) { const v = money(c); if (v && v >= 1000 && v <= 100000) out.free = v; }
      if (!out.all && out.free == null && /(?:always free shipping|free shipping on (?:all|every) (?:orders?|ammo)|all (?:orders|ammo) ship free|free shipping[,!]? (?:no minimum|on everything))/.test(c)) out.all = true;
      if (out.flat == null && /flat[- ]rate shipping|shipping (?:is )?(?:just |only )?\$[\d.]+ flat|\$[\d.]+ flat[- ]rate/.test(c)) { const v = money(c); if (v != null && v <= 5000) out.flat = v; }
    }
    if (out.all) return { all: true };
    return Object.keys(out).length ? out : null;
  } catch { return null; }
}

/** One polite home-page request per dealer. dealers = [{ id, url }]. A failed fetch keeps the previous offer for up to 6 hours. */
export async function crawlPromos(web, dealers, { prev = null, now = new Date(), concurrency = 6 } = {}) {
  const out = {}; const ship = {}; let i = 0;
  const prevShip = prev?.ship || {};
  const prevFresh = prev && now.getTime() - Date.parse(prev.updated || 0) < 6 * 3600000 ? prev.dealers || {} : {};
  await Promise.all(Array.from({ length: Math.min(concurrency, dealers.length || 1) }, async () => {
    for (;;) {
      const d = dealers[i++]; if (!d) return;
      let r; try { r = await web.page(d.url); } catch { r = { ok: false }; }
      if (r.ok) {
        const p = extractPromos(r.body); if (p.length) out[d.id] = p;
        let sh = extractShipping(r.body);
        if (!sh?.all && (sh?.free == null || sh?.flat == null)) { // home page didn't say it all: read its shipping-policy page (one more request)
          const m = /<a\b[^>]*href\s*=\s*["']([^"']*shipping[^"']*)["'][^>]*>/i.exec(r.body);
          if (m) { try { const u = new URL(m[1], r.finalUrl || d.url); if (u.origin === new URL(r.finalUrl || d.url).origin) { const q = await web.page(u.href); if (q.ok) { const more = extractShipping(q.body); if (more) sh = more.all ? more : { ...more, ...(sh || {}) }; } } } catch { /* fine */ } }
        }
        if (sh) ship[d.id] = sh; else if (prevShip[d.id]) ship[d.id] = prevShip[d.id];
      } else { if (prevFresh[d.id]) out[d.id] = prevFresh[d.id]; if (prevShip[d.id]) ship[d.id] = prevShip[d.id]; }
    }
  }));
  return { format: 1, updated: now.toISOString(), dealers: out, ship };
}
