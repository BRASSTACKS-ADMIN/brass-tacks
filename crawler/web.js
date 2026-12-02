// One polite way to talk to dealer websites: robots.txt respected, per-site rate limit, honest User-Agent.
import { fetchPage, scrapeUrl } from '../proxy/scrape.js';
import { parseRobots } from './robots.js';
import { makeGate } from './gate.js';
import { ADMIN_EMAIL } from '../config.js';

export const BOT_UA = `Mozilla/5.0 (compatible; BrassTacksPriceBot/1.0; hourly price list for shoppers; contact ${ADMIN_EMAIL})`;

export function makeWeb({ fetchImpl = fetch, gate = makeGate(), ua = BOT_UA, allowPrivate = false } = {}) {
  const robots = new Map(); // host -> Promise<{allowed(path)}|null>
  const hostOf = (u) => new URL(u).host.toLowerCase();
  async function robotsFor(url) {
    const u = new URL(url); const key = u.origin;
    if (!robots.has(key)) {
      robots.set(key, (async () => {
        try {
          const r = await gate.run(u.host, () => fetchPage(`${u.origin}/robots.txt`, { allowPrivate, fetchImpl, ua }));
          if (r.status === 200) return parseRobots(r.body);
          if (r.status >= 500) return { allowed: () => false }; // site is unhealthy: leave it alone this run
          return null; // 404 etc: no rules
        } catch { return null; }
      })());
    }
    return robots.get(key);
  }
  const permitted = async (url) => { const u = new URL(url); const r = await robotsFor(url); return !r || r.allowed(u.pathname + u.search); };
  return {
    gate,
    permitted,
    /** Product list from a page (JSON-LD / Shopify / meta). Result shape = proxy/scrape.js, plus error 'robots'. */
    async scrape(url) {
      if (!(await permitted(url))) return { ok: false, error: 'robots', message: 'The site’s robots.txt asks automated tools not to fetch this page.' };
      return gate.run(hostOf(url), () => scrapeUrl(url, { allowPrivate, fetchImpl, ua }));
    },
    /** Raw page (for finding menu links). */
    async page(url) {
      if (!(await permitted(url))) return { ok: false, error: 'robots' };
      try { const r = await gate.run(hostOf(url), () => fetchPage(url, { allowPrivate, fetchImpl, ua })); return { ok: r.status === 200, ...r }; }
      catch (e) { return { ok: false, error: e.code || 'fetch_failed', message: e.message }; }
    },
  };
}
