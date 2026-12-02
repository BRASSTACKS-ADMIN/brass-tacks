// Shared by the app and the proxy: what a dealer suggestion / update looks like, how it is checked, and how it reads in your inbox.
export const TAX = { charged: 'Charged sales tax at checkout', none: 'No tax at checkout', unsure: 'Not sure' };
export const FFL = {
  upload: 'Upload FFL03 + COE on their site', email: 'Email FFL03 + COE', account: 'Account first, then send docs',
  contact: 'Contact them via their site', call: 'Phone call required', none: 'FFL03 + COE not required', unsure: 'Not sure',
};
export const SHIP = { flat: 'Flat-rate shipping', freeover: 'Free shipping over an amount', free: 'Always free shipping', unsure: 'Not sure' };
export const EXPERIENCES = {
  fees: 'Extra fees (hazmat, handling)', fast: 'Fast shipping', slow: 'Slow or delayed orders', support: 'Good customer service',
  prices: 'Good prices', stock: 'Good stock', ffl_ok: 'Ships to California with FFL03 + COE',
};
export const MAX_NOTE = 250;

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const money = (v) => { const s = clean(v, 12).replace(/^\$/, ''); return /^\d{1,4}(\.\d{1,2})?$/.test(s) ? s : ''; };
const pick = (v, table) => (Object.hasOwn(table, v) ? v : '');
const httpUrl = (v) => { try { const u = new URL(clean(v, 300)); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : ''; } catch { return ''; } };

/** Check + normalise. Only what really matters is required:
 *  suggestion → name, website, tax, FFL03 handling.   update → dealer, plus at least one of shipping / FFL / note. */
export function validateFeedback(raw) {
  const errors = {}; const r = {};
  r.type = raw?.type === 'update' ? 'update' : 'suggestion';
  r.name = clean(raw?.name, 80);
  r.site = httpUrl(raw?.site);
  r.dealerId = clean(raw?.dealerId, 60);
  r.tax = pick(raw?.tax, TAX); r.ffl = pick(raw?.ffl, FFL);
  r.shipKind = pick(raw?.shipKind, SHIP); r.shipFlat = money(raw?.shipFlat); r.shipFreeOver = money(raw?.shipFreeOver);
  r.experiences = (Array.isArray(raw?.experiences) ? raw.experiences : []).filter((k) => Object.hasOwn(EXPERIENCES, k)).slice(0, 10);
  r.note = clean(raw?.note, MAX_NOTE);
  if (!r.name) errors.name = 'Enter the dealer’s name';
  if (r.type === 'suggestion') {
    if (!r.site) errors.site = 'Enter the website, like https://example.com';
    if (!r.tax) errors.tax = 'Choose one (“Not sure” is fine)';
    if (!r.ffl) errors.ffl = 'Choose one (“Not sure” is fine)';
  } else if (!r.ffl && !r.shipKind && !r.shipFlat && !r.shipFreeOver && !r.note) {
    errors.note = 'Tell us about shipping or FFL03 + COE, or write a short note';
  }
  return { errors, record: Object.keys(errors).length ? null : r };
}

/** Plain-text email, laid out so you can review it quickly. */
export function formatFeedback(r) {
  const ship = [r.shipKind && SHIP[r.shipKind], r.shipFlat && `shipping $${r.shipFlat}`, r.shipFreeOver && `free over $${r.shipFreeOver}`].filter(Boolean).join(' · ');
  const lines = [
    r.type === 'update' ? 'DEALER UPDATE' : 'NEW DEALER SUGGESTION', '',
    `Dealer:    ${r.name}`, r.site ? `Website:   ${r.site}` : null, r.dealerId ? `List ID:   ${r.dealerId}` : null, '',
    `Tax:       ${r.tax ? TAX[r.tax] : '—'}`, `FFL03+COE: ${r.ffl ? FFL[r.ffl] : '—'}`, `Shipping:  ${ship || '—'}`,
    r.experiences.length ? `Experience: ${r.experiences.map((k) => EXPERIENCES[k]).join('; ')}` : 'Experience: —',
    '', r.note ? `Note: ${r.note}` : 'Note: —',
  ].filter((x) => x !== null);
  return { subject: `[Brass Tacks] ${r.type === 'update' ? 'Update' : 'Suggestion'}: ${r.name}`, text: lines.join('\n') };
}
