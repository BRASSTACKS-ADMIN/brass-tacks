// Gets a dealer suggestion/update to you. Free options, use any that are configured:
//   RESEND_API_KEY + FEEDBACK_TO (+ FEEDBACK_FROM) → an email to your inbox (Resend free plan)
//   FEEDBACK_KV (a Workers KV binding)              → a saved copy you can read in the Cloudflare dashboard
//   env.sink(msg)                                   → used by the Node server (writes a local log file) and tests
export async function deliver(env, msg) {
  let via = [];
  if (env.sink) { await env.sink(msg); via.push('sink'); }
  if (env.FEEDBACK_KV) { await env.FEEDBACK_KV.put(`fb:${Date.now()}:${crypto.randomUUID()}`, JSON.stringify(msg), { expirationTtl: 60 * 60 * 24 * 180 }); via.push('kv'); }
  if (env.RESEND_API_KEY && env.FEEDBACK_TO) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.FEEDBACK_FROM || 'Brass Tacks <onboarding@resend.dev>', to: [env.FEEDBACK_TO], subject: msg.subject, text: msg.text }),
    });
    if (!r.ok) throw new Error(`email service said ${r.status}`);
    via.push('email');
  }
  return via;
}
