// Politeness: at most `perHost` requests at once to one website, with a pause between requests, and an overall cap.
// A site that answers "slow down" (HTTP 429) gets a longer pause and one request at a time for the rest of the run.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function makeGate({ perHost = 2, gapMs = 400, global = 12 } = {}) {
  const hosts = new Map(); let active = 0;
  const state = (host) => hosts.get(host) || (hosts.set(host, { n: 0, last: 0, gap: gapMs, max: perHost }), hosts.get(host));
  return {
    async run(host, fn) {
      const h = state(host);
      for (;;) {
        const wait = h.last + h.gap - Date.now();
        if (active < global && h.n < h.max && wait <= 0) break;
        await sleep(Math.max(15, Math.min(wait > 0 ? wait : 15, 100)));
      }
      active++; h.n++; h.last = Date.now();
      try { return await fn(); } finally { active--; h.n--; h.last = Date.now(); }
    },
    /** The site said "slow down": double the pause between requests (up to 8 s) and go one at a time. */
    slowDown(host) { const h = state(host); h.gap = Math.min(8000, h.gap * 2); h.max = 1; },
    gapFor: (host) => state(host).gap,
    stats: () => ({ active }),
  };
}
export { sleep };
