// One polite way to talk to dealer websites: robots.txt respected, per-site rate limit, honest User-Agent.
import { fetchPage, scrapeUrl } from '../proxy/scrape.js';
import { parseRobots } from './robots.js';
import { makeGate, sleep as realSleep } from './gate.js';
import { ADMIN_EMAIL } from '../config.js';

export const BOT_UA = `Mozilla/5.0 (compatible; BrassTacksPriceBot/1.0; hourly price list for shoppers; contact ${ADMIN_EMAIL})`;

const RETRIES = 3;

export function makeWeb({ fetchImpl = fetch, gate = makeGate(), ua = BOT_UA, allowPrivate = false, sleep = realSleep } = {}) {
  const robots = new Map(); // host -> Promise<{allowed(path)}|null>
  const hostOf = (u) => new URL(u).host.toLowerCase();
  /** Run a request; if the site says 429, slow down, wait (Retry-After, else 2 s, 4 s, 8 s) and try again. */
  async function withBackoff(host, fn, limited) {
    for (let a = 0; ; a++) {
      const r = await fn();
      if (!limited(r) || a >= RETRIES) return r;
      gate.slowDown?.(host);
      await sleep(Math.min(30000, Math.max(1000, r.retryAfter ? r.retryAfter * 1000 : 2000 * 2 ** a)));
    }
  }
  async function robotsFor(url) {
    const u = new URL(url); const key = u.origin;
    if (!robots.has(key)) {
      robots.set(key, (async () => {
        try {
          const r = await withBackoff(u.host, () => gate.run(u.host, () => fetchPage(`${u.origin}/robots.txt`, { allowPrivate, fetchImpl, ua })), (x) => x.status === 429);
          if (r.status === 200) return parseRobots(r.body);
          if (r.status >= 500 || r.status === 429) return { allowed: () => false }; // site is unhealthy: leave it alone this run
          return null; // 404 etc: no rules
        } catch { return null; }
      })());
    }
    return robots.get(key);
  }
  const permitted = async (url) => { const u = new URL(url); const r = await robotsFor(url); return !r || r.allowed(u.pathname + u.search); };
  async function scrape(url) {
    if (!(await permitted(url))) return { ok: false, error: 'robots', message: 'The site’s robots.txt asks automated tools not to fetch this page.' };
    return withBackoff(hostOf(url), () => gate.run(hostOf(url), () => scrapeUrl(url, { allowPrivate, fetchImpl, ua, cards: true })), (x) => x.error === 'rate_limited');
  }
  const pageUrl = (url, kind, n) => { const u = new URL(url); if (kind === 'page') u.searchParams.set('page', n); else if (kind === 'p') u.searchParams.set('p', n); else u.pathname = `${u.pathname.replace(/\/(page\/\d+\/?)?$/, '')}/page/${n}/`; return u.href; };
  /**
   * A whole listing: follows "next page" links (same site, never the same page twice, stops when a page adds nothing new).
   * No Next link on a full first page? Stores often still page with ?page=2, ?p=2 or /page/2/; those are tried once and kept
   * only if they bring NEW products. First page failing = the failure. A later page failing = what we have, flagged `partial`.
   */
  async function listing(url, { maxPages = 8 } = {}) {
    const seenPages = new Set(); const seenProducts = new Set(); const products = []; let cur = url; let first = null; let pages = 0; let partial = false; let kind = null; let queued = null; const methods = new Set();
    while (cur && pages < maxPages && !seenPages.has(cur)) {
      seenPages.add(cur);
      const r = queued || await scrape(cur); queued = null;
      if (!r.ok) { if (!first) return r; partial = true; break; }
      first ||= r; pages++; methods.add(r.method);
      let fresh = 0;
      for (const p of r.products) { if (!seenProducts.has(p.url)) { seenProducts.add(p.url); products.push(p); fresh++; } }
      if (!fresh) break;
      cur = r.next || null;
      if (!cur && kind) cur = pageUrl(first.finalUrl, kind, pages + 1);
      if (!cur && pages === 1 && r.products.length >= 8) {
        for (const k of ['page', 'p', 'path']) {
          let g; try { g = pageUrl(first.finalUrl, k, 2); } catch { continue; }
          if (seenPages.has(g)) continue;
          const t = await scrape(g);
          if (t.ok && t.products.some((p) => !seenProducts.has(p.url))) { kind = k; cur = g; queued = t; break; }
        }
      }
    }
    if (cur && pages >= maxPages) partial = true;
    return { ok: true, finalUrl: first.finalUrl, products, pages, partial, method: [...methods].join('+') };
  }
  return {
    gate,
    permitted,
    listing,
    /** Product list from ONE page (JSON-LD / Shopify / meta / page cards). Result shape = proxy/scrape.js, plus error 'robots'. */
    scrape,
    /** Raw page (for finding menu links). */
    async page(url) {
      if (!(await permitted(url))) return { ok: false, error: 'robots' };
      try { const r = await withBackoff(hostOf(url), () => gate.run(hostOf(url), () => fetchPage(url, { allowPrivate, fetchImpl, ua })), (x) => x.status === 429); return { ok: r.status === 200, ...(r.status === 429 ? { error: 'rate_limited' } : {}), ...r }; }
      catch (e) { return { ok: false, error: e.code || 'fetch_failed', message: e.message }; }
    },
  };
}
