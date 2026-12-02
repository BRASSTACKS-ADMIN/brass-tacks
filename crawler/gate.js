// Politeness: at most `perHost` requests at once to one website, with a pause between requests, and an overall cap.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function makeGate({ perHost = 2, gapMs = 400, global = 12 } = {}) {
  const hosts = new Map(); let active = 0;
  return {
    async run(host, fn) {
      const h = hosts.get(host) || (hosts.set(host, { n: 0, last: 0 }), hosts.get(host));
      for (;;) {
        const wait = h.last + gapMs - Date.now();
        if (active < global && h.n < perHost && wait <= 0) break;
        await sleep(Math.max(15, Math.min(wait > 0 ? wait : 15, 100)));
      }
      active++; h.n++; h.last = Date.now();
      try { return await fn(); } finally { active--; h.n--; h.last = Date.now(); }
    },
    stats: () => ({ active }),
  };
}
export { sleep };
