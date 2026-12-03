// Reads product LISTINGS (category / search pages) that carry no machine-readable data: finds each product link, its
// title and its price in the page's own markup. Also finds the "next page" link. Pure functions, no network.
// It only reads what the page already shows to any visitor; nothing here gets around a block.
import { decodeEntities, priceToCents } from './extract.js';

const A_RE = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
const PRICE_RE = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/g;
const attr = (attrs, name) => { const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs); return m ? decodeEntities(m[1] ?? m[2]) : ''; };
const text = (h) => decodeEntities(String(h).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/&raquo;/g, '»').replace(/&rsaquo;/g, '›').replace(/&rarr;/g, '→').replace(/\s+/g, ' ').trim();
const GENERIC = /^(add to (cart|bag|basket)|quick (view|shop|look)|read more|view( details| product| all)?|select options?|choose options?|compare|add to (wish ?list|compare)|sale|new|hot|sold out|out of stock|notify me.*|email me.*|login|log in|sign in|cart|checkout|home|shop( all| now)?|next|previous|prev|more info|details|learn more|contact us|skip to .*|back to top)$/i;
const SKIP_PATH = /\/(cart|checkout|account|login|register|wishlist|blog|news|contact|about|policies|customer|compare|search|tag|brand|brands|manufacturer)(\/|$|\?)/i;

/** Prices in a piece of markup, skipping per-round prices ("$0.42/rd"), savings ("save $5") and shipping. Integer cents. */
export function pricesIn(s) {
  const out = []; let m; PRICE_RE.lastIndex = 0;
  const t = String(s);
  while ((m = PRICE_RE.exec(t))) {
    const before = t.slice(Math.max(0, m.index - 14), m.index); const after = t.slice(m.index + m[0].length, m.index + m[0].length + 14);
    if (/^\s*(\/|per\b|each\b|ea\b|cpr\b|a round|rd\b|round)/i.test(after)) continue;
    if (/(save|savings|off|shipping|over|orders?|rebate|you save)\s*:?\s*$/i.test(before)) continue;
    const c = priceToCents(`${m[1]}${m[2] ? '.' + m[2] : ''}`); if (c) out.push(c);
  }
  return out;
}

/** Per-round price shown on a card ("$0.42/rd", "42¢ per round") -> cents-per-round as a decimal number, or null. */
export function perRoundIn(s) {
  const m = /\$\s?(\d?\.\d{2,4})\s*(?:\/|per\b|a\b)?\s*(?:rd|round|rnd|cpr)\b/i.exec(String(s));
  const v = m ? parseFloat(m[1]) : NaN;
  return v > 0.01 && v < 20 ? v : null;
}
const stockOf = (s) => {
  if (/\b(out of stock|sold out|unavailable|notify me|email me when|back ?order|currently unavailable|temporarily out)\b/i.test(s)) return false;
  if (/\b(add to (cart|bag|basket)|in stock|buy now|add to order)\b/i.test(s)) return true;
  return undefined;
};

/** Products from a listing page's markup: [{ name, url, priceCents, currency, inStock?, image? }]. */
export function extractCards(html, baseUrl) {
  const src = String(html ?? '').replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  let base; try { base = new URL(baseUrl); } catch { return []; }
  const anchors = []; let m; A_RE.lastIndex = 0; let n = 0;
  while ((m = A_RE.exec(src)) && n++ < 8000) {
    const href = attr(m[1], 'href'); if (!href || /^(#|javascript:|mailto:|tel:)/i.test(href)) continue;
    let u; try { u = new URL(href, base); } catch { continue; }
    if (u.origin !== base.origin || SKIP_PATH.test(u.pathname) || /\.(jpe?g|png|gif|svg|webp|pdf|css|js)(\?|$)/i.test(u.pathname)) continue;
    u.hash = '';
    const img = /<img\b([^>]*)>/i.exec(m[2]);
    let image = null;
    if (img) { const s = attr(img[1], 'data-src') || attr(img[1], 'data-lazy-src') || attr(img[1], 'src'); if (s && !/^data:/i.test(s)) { try { const iu = new URL(s, base); if (/^https?:$/.test(iu.protocol)) image = iu.href; } catch { /* skip */ } } }
    const inner = text(m[2]);
    const title = attr(m[1], 'title') || attr(m[1], 'aria-label') || (img ? attr(img[1], 'alt') : '');
    anchors.push({ url: u.href, inner, title, image, start: m.index, end: m.index + m[0].length });
  }
  const imgBy = new Map(); for (const a of anchors) if (a.image && !imgBy.has(a.url)) imgBy.set(a.url, a.image);
  const nameOf = (a) => {
    let t = a.inner; const d = t.indexOf('$'); if (d > 0) t = t.slice(0, d).trim();
    if (t.length < 10 || GENERIC.test(t)) t = a.title || '';
    t = t.replace(/\s+/g, ' ').trim();
    return t.length >= 10 && t.length <= 220 && /[a-z]/i.test(t) && !GENERIC.test(t) ? t : '';
  };
  const titled = anchors.map((a) => ({ ...a, name: nameOf(a) })).filter((a) => a.name);
  const out = new Map();
  for (let i = 0; i < titled.length; i++) {
    const a = titled[i]; if (out.has(a.url)) continue;
    const nextStart = titled.slice(i + 1).find((b) => b.url !== a.url)?.start ?? Infinity;
    const seg = src.slice(a.end, Math.min(nextStart, a.end + 2200));
    const own = pricesIn(a.inner);
    const prices = own.length ? own : pricesIn(text(seg));
    if (!prices.length) continue;
    const inStock = stockOf(`${a.inner} ${text(seg)}`);
    // The title may not say how many rounds; the card's per-round price can (price / per-round, accepted only when it is a whole number).
    let name = a.name;
    if (!/\b\d{1,5}\s*-?\s*(rounds?|rds?|ct|count|pk)\b/i.test(name)) {
      const pr = perRoundIn(`${a.inner} ${text(seg)}`); const price = Math.min(...prices) / 100;
      const raw = pr ? price / pr : 0; const n = Math.round(raw);
      if (n >= 5 && n <= 20000 && Math.abs(raw - n) < Math.max(0.15, n * 0.002)) name = `${name} - ${n} Rounds`;
    }
    out.set(a.url, { name, url: a.url, priceCents: Math.min(...prices), currency: 'USD', ...(inStock === undefined ? {} : { inStock }), ...(imgBy.get(a.url) ? { image: imgBy.get(a.url) } : {}) });
    if (out.size >= 400) break;
  }
  return [...out.values()];
}

const PAGEISH = /([?&](p|page|pg|paged|pagenum|start|offset)=\d+|\/page[/-]?\d+|\/p\d+\/?$)/i;

/** The "next page" address of a listing (rel=next, or a Next / › / » link that points at a page number); same site only. */
export function nextPageUrl(html, baseUrl) {
  const s = String(html ?? ''); let base; try { base = new URL(baseUrl); } catch { return null; }
  const ok = (raw) => { try { const u = new URL(decodeEntities(raw), base); if (u.origin !== base.origin) return null; u.hash = ''; return u.href === base.href ? null : u.href; } catch { return null; } };
  const link = /<link\b[^>]*>/gi; let m;
  while ((m = link.exec(s))) if (/\brel\s*=\s*["']?next\b/i.test(m[0])) { const h = attr(m[0], 'href'); const u = h && ok(h); if (u) return u; }
  A_RE.lastIndex = 0;
  while ((m = A_RE.exec(s))) {
    const a = m[1];
    if (/aria-disabled\s*=\s*["']?true/i.test(a) || /\bdisabled\b/i.test(attr(a, 'class'))) continue;
    const href = attr(a, 'href'); if (!href || href === '#') continue;
    const label = text(m[2]) || attr(a, 'aria-label') || attr(a, 'title');
    const rel = /\brel\s*=\s*["'][^"']*\bnext\b/i.test(a);
    const looksNext = rel || /^(next( page)?|next\s*[›»>→]|[›»>→]|&gt;)$/i.test(label.trim()) || /\bnext\b/i.test(attr(a, 'aria-label'));
    if (!looksNext) continue;
    const u = ok(href); if (u && (rel || PAGEISH.test(u))) return u;
  }
  return null;
}
