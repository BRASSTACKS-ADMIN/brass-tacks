// Request handling shared by the Cloudflare Worker and the Node server.
import { scrapeUrl } from './scrape.js';
import { validateFeedback, formatFeedback } from '../feedback-spec.js';
import { deliver } from './deliver.js';

const hits = new Map(); // tiny per-instance throttle: 20 feedback messages / hour / caller
function throttled(key) {
  const now = Date.now(); const a = (hits.get(key) || []).filter((t) => now - t < 3600000);
  if (a.length >= 20) { hits.set(key, a); return true; }
  a.push(now); hits.set(key, a); if (hits.size > 500) hits.clear(); return false;
}

function timingSafeEqual(a, b) {
  a = String(a ?? ''); b = String(b ?? '');
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** env: { TOKEN, ALLOWED_ORIGIN (comma separated, or "*"), ALLOW_PRIVATE?, checkHost? } */
export const CACHE_SECONDS = 180;
export async function handle(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  const originOk = origin && (allowed.includes('*') || allowed.includes(origin));
  const cors = {
    'Access-Control-Allow-Headers': 'X-Token, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '600', Vary: 'Origin', ...(originOk ? { 'Access-Control-Allow-Origin': origin } : {}),
  };
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors } });

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const isPost = request.method === 'POST';
  if (request.method !== 'GET' && !isPost) return json({ ok: false, error: 'method', message: 'Use GET (or POST for /feedback).' }, 405);
  if (!env.TOKEN) return json({ ok: false, error: 'not_configured', message: 'The proxy has no TOKEN secret set.' }, 500);
  if (origin && !originOk) return json({ ok: false, error: 'origin', message: 'This proxy does not allow requests from that website.' }, 403);
  if (!timingSafeEqual(request.headers.get('X-Token'), env.TOKEN)) return json({ ok: false, error: 'unauthorized', message: 'Wrong or missing token.' }, 401);

  const url = new URL(request.url);
  if (isPost && url.pathname !== '/feedback') return json({ ok: false, error: 'method', message: 'POST is only for /feedback.' }, 405);
  if (url.pathname === '/feedback') {
    if (!isPost) return json({ ok: false, error: 'method', message: 'Use POST.' }, 405);
    if (!(env.RESEND_API_KEY && env.FEEDBACK_TO) && !env.FEEDBACK_KV && !env.sink) return json({ ok: false, error: 'not_configured', message: 'This proxy is not set up to receive dealer messages yet.' }, 501);
    if (throttled(request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'local')) return json({ ok: false, error: 'rate_limited', message: 'Too many messages. Try again later.' }, 429);
    const text = await request.text();
    if (text.length > 8000) return json({ ok: false, error: 'too_large', message: 'Message too large.' }, 413);
    let body; try { body = JSON.parse(text); } catch { return json({ ok: false, error: 'bad_json', message: 'Could not read the message.' }, 400); }
    const { errors, record } = validateFeedback(body);
    if (!record) return json({ ok: false, error: 'invalid', message: 'Some details are missing.', errors }, 422);
    try { const via = await deliver(env, { ...formatFeedback(record), record, at: new Date().toISOString() }); return json({ ok: true, via }); }
    catch (e) { return json({ ok: false, error: 'delivery', message: `Could not deliver: ${e.message || e}` }, 502); }
  }
  if (url.pathname === '/health') return json({ ok: true, service: 'ammo-cost-log-proxy' });
  if (url.pathname === '/scrape') {
    const target = url.searchParams.get('url');
    if (!target) return json({ ok: false, error: 'bad_url', message: 'Missing url parameter.' }, 400);
    // Short shared cache: the same dealer page asked for again within a few minutes is answered instantly
    // (and every friend/family member who searches benefits). `fresh=1` skips it.
    const fresh = url.searchParams.get('fresh') === '1';
    if (!fresh && env.cache) { const hit = await env.cache.get(target).catch(() => null); if (hit?.ok) return json({ ...hit, cached: true }, 200); }
    const result = await scrapeUrl(target, { checkHost: env.checkHost, allowPrivate: env.ALLOW_PRIVATE === '1' });
    if (result.ok && env.cache) await env.cache.put(target, result, CACHE_SECONDS).catch(() => {});
    return json(result, 200);
  }
  return json({ ok: false, error: 'not_found', message: 'Unknown path.' }, 404);
}
