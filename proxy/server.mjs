// Same proxy as a plain Node server (Node 18+): for local testing or any host that runs Node.
//   TOKEN=choose-a-long-secret ALLOWED_ORIGIN=https://your-app.example node proxy/server.mjs
import http from 'node:http';
import fs from 'node:fs';
import dns from 'node:dns/promises';
import { handle } from './handler.js';
import { isPrivateHost } from './scrape.js';

const env = {
  RESEND_API_KEY: process.env.RESEND_API_KEY, FEEDBACK_TO: process.env.FEEDBACK_TO, FEEDBACK_FROM: process.env.FEEDBACK_FROM,
  // FEEDBACK_LOG=/path/file.jsonl keeps every message in a local file you can read (free, no email service needed)
  sink: process.env.FEEDBACK_LOG ? (m) => fs.appendFileSync(process.env.FEEDBACK_LOG, JSON.stringify(m) + '\n') : undefined,
  TOKEN: process.env.TOKEN, ALLOWED_ORIGIN: process.env.ALLOWED_ORIGIN || '', ALLOW_PRIVATE: process.env.ALLOW_PRIVATE || '',
  // Node can resolve DNS, so also refuse public-looking names that resolve to private addresses.
  async checkHost(hostname) {
    if (process.env.ALLOW_PRIVATE === '1') return;
    const addrs = await dns.lookup(hostname, { all: true }).catch(() => []);
    if (addrs.some((a) => isPrivateHost(a.address) || a.address.includes(':') && /^(::1|fc|fd|fe80)/i.test(a.address))) {
      throw Object.assign(new Error('That address resolves to a private network, which this proxy will not fetch.'), { code: 'forbidden_host' });
    }
  },
};
// small in-memory cache (3 minutes, at most 500 pages) so repeat searches are instant
const store = new Map();
env.cache = {
  async get(key) { const e = store.get(key); if (!e) return null; if (e.until < Date.now()) { store.delete(key); return null; } return e.value; },
  async put(key, value, seconds) { if (store.size >= 500) store.delete(store.keys().next().value); store.set(key, { value, until: Date.now() + seconds * 1000 }); },
};
const port = Number(process.env.PORT || 8787);
http.createServer(async (req, res) => {
  const chunks = []; if (req.method === 'POST') { for await (const c of req) { chunks.push(c); if (chunks.length > 64) break; } }
  const request = new Request(`http://${req.headers.host || 'localhost'}${req.url}`, { method: req.method, headers: req.headers, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
  const r = await handle(request, env).catch((e) => new Response(JSON.stringify({ ok: false, error: 'server', message: String(e.message || e) }), { status: 500, headers: { 'Content-Type': 'application/json' } }));
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, () => console.log(`proxy listening on :${port}${env.TOKEN ? '' : '  (WARNING: TOKEN not set, every request will fail)'}`));
