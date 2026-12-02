import assert from 'node:assert/strict';
import { validateFeedback, formatFeedback, MAX_NOTE } from '../feedback-spec.js';
import { handle } from '../proxy/handler.js';

const t = async (name, fn) => { try { await fn(); console.log('  ok  ', name); } catch (e) { console.error('  FAIL', name, '\n      ', e.message); process.exitCode = 1; } };
const ENV = (extra = {}) => ({ TOKEN: 'tok', ALLOWED_ORIGIN: 'https://app.test', ...extra });
const post = (body, { token = 'tok', env = ENV(), origin = 'https://app.test', path = '/feedback' } = {}) =>
  handle(new Request(`https://p.test${path}`, { method: 'POST', headers: { 'X-Token': token, Origin: origin, 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }), env);
const good = { type: 'suggestion', name: 'Example Ammo', site: 'https://exampleammo.com', tax: 'none', ffl: 'upload' };

console.log('Feedback validation');
await t('suggestion needs only name, website, tax, FFL handling', () => {
  assert.ok(validateFeedback(good).record);
  for (const k of ['name', 'site', 'tax', 'ffl']) { const { errors } = validateFeedback({ ...good, [k]: '' }); assert.ok(errors[k], k); }
  assert.deepEqual(Object.keys(validateFeedback({ type: 'suggestion' }).errors).sort(), ['ffl', 'name', 'site', 'tax']);
});
await t('"Not sure" counts as an answer; shipping, experiences and note stay optional', () => {
  assert.ok(validateFeedback({ ...good, tax: 'unsure', ffl: 'unsure' }).record);
});
await t('update needs dealer + at least one of shipping / FFL / note', () => {
  assert.ok(validateFeedback({ type: 'update', name: 'X' }).errors.note);
  for (const extra of [{ ffl: 'email' }, { shipKind: 'flat' }, { shipFlat: '9.99' }, { shipFreeOver: '150' }, { note: 'hi' }]) assert.ok(validateFeedback({ type: 'update', name: 'X', ...extra }).record, JSON.stringify(extra));
});
await t('rejects unknown choices, non-http sites; sanitises text, amounts and note length', () => {
  assert.ok(validateFeedback({ ...good, tax: 'maybe' }).errors.tax);
  assert.ok(validateFeedback({ ...good, site: 'javascript:alert(1)' }).errors.site);
  assert.ok(validateFeedback({ ...good, site: 'http://localhost' }).errors.site);
  const { record } = validateFeedback({ ...good, name: ' A\u0000\nB ', note: 'x'.repeat(900), shipFlat: '$9.99', shipFreeOver: '1e9', experiences: ['fast', 'bogus', 'slow'] });
  assert.equal(record.name, 'A B'); assert.equal(record.note.length, MAX_NOTE); assert.equal(record.shipFlat, '9.99'); assert.equal(record.shipFreeOver, ''); assert.deepEqual(record.experiences, ['fast', 'slow']);
});
await t('email text is tidy and has subject', () => {
  const { subject, text } = formatFeedback(validateFeedback({ ...good, shipKind: 'freeover', shipFreeOver: '199', experiences: ['fast'], note: 'Quick.' }).record);
  assert.equal(subject, '[Brass Tacks] Suggestion: Example Ammo');
  for (const s of ['NEW DEALER SUGGESTION', 'Dealer:    Example Ammo', 'Website:   https://exampleammo.com/', 'Tax:       No tax at checkout', 'FFL03+COE: Upload FFL03 + COE on their site', 'free over $199', 'Fast shipping', 'Note: Quick.']) assert.ok(text.includes(s), s);
  assert.ok(!/\n\n\n/.test(text));
});

console.log('Feedback endpoint');
await t('delivers a valid message and returns ok', async () => {
  const got = []; const r = await post(good, { env: ENV({ sink: (m) => got.push(m) }) });
  assert.equal(r.status, 200); assert.equal((await r.json()).ok, true);
  assert.equal(got.length, 1); assert.equal(got[0].record.name, 'Example Ammo'); assert.match(got[0].subject, /Suggestion/);
});
await t('needs the token, an allowed origin, and POST', async () => {
  const sink = () => { throw new Error('must not deliver'); };
  assert.equal((await post(good, { token: 'bad', env: ENV({ sink }) })).status, 401);
  assert.equal((await post(good, { origin: 'https://evil.test', env: ENV({ sink }) })).status, 403);
  assert.equal((await handle(new Request('https://p.test/feedback', { headers: { 'X-Token': 'tok' } }), ENV({ sink }))).status, 405);
  assert.equal((await post(good, { path: '/scrape', env: ENV({ sink }) })).status, 405);
});
await t('CORS preflight allows POST', async () => {
  const r = await handle(new Request('https://p.test/feedback', { method: 'OPTIONS', headers: { Origin: 'https://app.test' } }), ENV());
  assert.equal(r.status, 204); assert.match(r.headers.get('Access-Control-Allow-Methods'), /POST/);
});
await t('invalid → 422 with field errors; bad JSON → 400; huge → 413; none delivered', async () => {
  const sink = () => { throw new Error('must not deliver'); };
  const r = await post({ type: 'suggestion', name: 'X' }, { env: ENV({ sink }) }); assert.equal(r.status, 422); const j = await r.json(); assert.ok(j.errors.site && j.errors.tax && j.errors.ffl);
  assert.equal((await post('{nope', { env: ENV({ sink }) })).status, 400);
  assert.equal((await post('x'.repeat(9000), { env: ENV({ sink }) })).status, 413);
});
await t('not configured → 501 so the app can fall back to email', async () => {
  const r = await post(good, { env: ENV() }); assert.equal(r.status, 501); assert.equal((await r.json()).error, 'not_configured');
});
await t('email delivery goes to your inbox through the email service; failures → 502', async () => {
  const calls = []; const real = globalThis.fetch;
  globalThis.fetch = async (u, o) => { calls.push([u, o]); return new Response('{}', { status: calls.length === 1 ? 200 : 500 }); };
  try {
    const env = ENV({ RESEND_API_KEY: 'k', FEEDBACK_TO: 'me@example.test' });
    const r = await post(good, { env }); assert.equal(r.status, 200); assert.deepEqual((await r.json()).via, ['email']);
    const sent = JSON.parse(calls[0][1].body); assert.deepEqual(sent.to, ['me@example.test']); assert.match(sent.subject, /Example Ammo/); assert.equal(calls[0][1].headers.Authorization, 'Bearer k');
    assert.equal((await post(good, { env })).status, 502);
  } finally { globalThis.fetch = real; }
});
await t('KV copy is saved when a KV binding exists', async () => {
  const kv = new Map(); const env = ENV({ FEEDBACK_KV: { put: async (k, v) => kv.set(k, v) } });
  assert.equal((await post(good, { env })).status, 200); assert.equal(kv.size, 1); assert.equal(JSON.parse([...kv.values()][0]).record.site, 'https://exampleammo.com/');
});
await t('throttles a caller after 20 messages', async () => {
  const env = ENV({ sink: () => {} }); let last;
  for (let i = 0; i < 22; i++) last = await handle(new Request('https://p.test/feedback', { method: 'POST', headers: { 'X-Token': 'tok', 'CF-Connecting-IP': '9.9.9.9' }, body: JSON.stringify(good) }), env);
  assert.equal(last.status, 429);
});
