// Fetch + extract, with safety rails. Used by both the Cloudflare Worker and the Node server.
// Deliberately does NOT try to defeat CAPTCHAs, bot walls, logins or rate limits: if a site blocks
// automated access, we report that and stop.
import { extractProducts, extractShopify } from './extract.js';
import { extractCards, nextPageUrl } from './cards.js';

const UA = 'Mozilla/5.0 (compatible; AmmoCostLog/1.0; personal price check)';
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 5;

/** True for hostnames that must never be fetched (loopback, LAN, link-local, metadata…). */
export function isPrivateHost(hostname) {
  const h = String(hostname).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || h === 'localhost' || /\.(localhost|local|internal|lan|home|corp|intranet)$/.test(h)) return true;
  if (h.includes(':')) return true; // any IPv6 literal: refuse (public sites use hostnames)
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [+m[1], +m[2]];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || a >= 224;
  }
  return false;
}

const fail = (error, message, extra = {}) => ({ ok: false, error, message, ...extra });

async function readCapped(res) {
  const reader = res.body?.getReader?.();
  if (!reader) { const t = await res.text(); return t.slice(0, MAX_BYTES); }
  const dec = new TextDecoder(); let total = 0; let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    text += dec.decode(value, { stream: true });
    if (total > MAX_BYTES) { await reader.cancel(); break; }
  }
  return text + dec.decode();
}

export async function fetchPage(url, { checkHost, allowPrivate, fetchImpl, ua = UA }) {
  let current = new URL(url);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (!/^https?:$/.test(current.protocol)) throw Object.assign(new Error('Only http(s) addresses are allowed.'), { code: 'bad_url' });
    if (!allowPrivate && isPrivateHost(current.hostname)) throw Object.assign(new Error('That address points to a private or local network, which this proxy will not fetch.'), { code: 'forbidden_host' });
    if (checkHost) await checkHost(current.hostname);
    let res;
    try {
      res = await fetchImpl(current.href, { redirect: 'manual', signal: AbortSignal.timeout(9000), headers: { 'User-Agent': ua, Accept: 'text/html,application/json;q=0.9,*/*;q=0.5', 'Accept-Language': 'en-US,en;q=0.8' } });
    } catch (e) {
      throw Object.assign(new Error(e?.name === 'TimeoutError' ? 'The site took longer than 15 seconds to respond.' : `Could not reach the site (${e?.message || 'network error'}).`), { code: 'unreachable' });
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { current = new URL(res.headers.get('location'), current); continue; }
    const type = res.headers.get('content-type') || '';
    if (res.ok && !/html|json|xml|text\//i.test(type)) throw Object.assign(new Error(`Unsupported content type "${type}".`), { code: 'bad_content' });
    const ra = parseInt(res.headers.get('retry-after') || '', 10);
    return { status: res.status, retryAfter: Number.isFinite(ra) && ra >= 0 ? ra : null, finalUrl: current.href, type, body: res.ok || res.status >= 400 ? await readCapped(res) : '' };
  }
  throw Object.assign(new Error('Too many redirects.'), { code: 'redirects' });
}

const looksBlocked = (status, body) => status === 401 || status === 403 || status === 429 || status === 503
  || (body.length < 60000 && /captcha|cf-chl|attention required|access denied|just a moment|are you a robot|px-captcha|incapsula/i.test(body.slice(0, 20000)));

export async function scrapeUrl(rawUrl, { checkHost, allowPrivate = false, fetchImpl = fetch, ua = UA, cards = false } = {}) {
  let u;
  try { u = new URL(rawUrl); } catch { return fail('bad_url', 'That is not a valid web address.'); }
  let page;
  try { page = await fetchPage(u.href, { checkHost, allowPrivate, fetchImpl, ua }); }
  catch (e) { return fail(e.code || 'fetch_failed', e.message); }

  if (page.status === 404) return fail('not_found', 'The page was not found (HTTP 404). Check the address.', { status: 404 });
  if (page.status === 429) return fail('rate_limited', 'The site asked us to slow down (HTTP 429). That is not a refusal; the crawler waits and tries again later.', { status: 429, retryAfter: page.retryAfter });
  if (looksBlocked(page.status, page.body) && !/application\/ld\+json/i.test(page.body))
    return fail('blocked', `This site blocked automated access (HTTP ${page.status}). It may not allow price checks, so it can’t be compared automatically. This app doesn’t try to get around bot protection.`, { status: page.status });
  if (page.status >= 400) return fail('http_error', `The site returned HTTP ${page.status}.`, { status: page.status });

  const origin = new URL(page.finalUrl).origin;
  let products = []; let method = null;
  if (/json/i.test(page.type) || /\.json(\?|$)/.test(page.finalUrl)) {
    try { products = extractShopify(JSON.parse(page.body), origin); method = 'shopify-json'; } catch { /* fall through */ }
  }
  if (!products.length) ({ products, method } = extractProducts(page.body, page.finalUrl));

  if (products.length < 2 && /cdn\.shopify\.com|Shopify\.shop|myshopify\.com/i.test(page.body)) {
    const path = new URL(page.finalUrl).pathname.replace(/\/$/, '');
    const jsonUrl = `${origin}${/\/collections\/[^/]+$/.test(path) ? path : ''}/products.json?limit=250`;
    try {
      const j = await fetchPage(jsonUrl, { checkHost, allowPrivate, fetchImpl, ua });
      if (j.status === 200) { const sp = extractShopify(JSON.parse(j.body), origin); if (sp.length > products.length) { products = sp; method = 'shopify-json'; } }
    } catch { /* keep what we have */ }
  }

  // Listing pages with no machine-readable data (BigCommerce, Magento, custom carts): read the cards the page shows to everyone.
  if (cards && products.length < 3) {
    const c = extractCards(page.body, page.finalUrl);
    if (c.length > products.length) { products = c; method = 'cards'; }
  }

  // A page can claim any product URL. Keep only links on the same site as the page; otherwise point back at the page.
  const baseHost = new URL(page.finalUrl).hostname.replace(/^www\./i, '').toLowerCase();
  const sameSite = (u) => { try { const h = new URL(u).hostname.replace(/^www\./i, '').toLowerCase(); return h === baseHost || h.endsWith(`.${baseHost}`) || baseHost.endsWith(`.${h}`); } catch { return false; } };
  products = products.map((p) => (sameSite(p.url) && /^https?:/i.test(p.url) ? p : { ...p, url: page.finalUrl }));
  if (!products.length) return fail('no_products', 'Loaded the page but found no machine-readable product prices. The site may load prices with JavaScript or not publish them in a standard form. Try a category/search page on the site, or a different retailer.', { status: page.status });
  return { ok: true, finalUrl: page.finalUrl, method, count: products.length, products: products.slice(0, 500), next: cards ? nextPageUrl(page.body, page.finalUrl) : null };
}
