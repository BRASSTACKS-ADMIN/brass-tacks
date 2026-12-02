// Cloudflare Worker entry. Deploy: see README ("Scraping proxy").
import { handle } from './handler.js';

// Edge cache (free, per data centre): keeps a scraped page for a few minutes.
const cache = {
  async get(key) { const r = await caches.default.match(new Request(`https://cache.invalid/scrape?u=${encodeURIComponent(key)}`)); return r ? r.json() : null; },
  async put(key, value, seconds) {
    await caches.default.put(new Request(`https://cache.invalid/scrape?u=${encodeURIComponent(key)}`), new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${seconds}` } }));
  },
};
export default { fetch: (request, env) => handle(request, { ...env, cache }) };
