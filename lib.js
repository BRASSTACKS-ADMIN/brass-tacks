// Pure logic for Ammo Cost Log. No DOM, no storage — safe to unit test in Node.
// All money is integer cents. Cost per round is carried as integer "mills"
// (tenths of a cent) so $0.269 is 269 and nothing drifts through floats.

// ---------- money ----------

/** Parse a dollar string ("12.5", "$1,200.00", "") into integer cents.
 *  Returns {ok:true, cents} or {ok:false, error}. Blank => blank:true. */
export function parseMoney(input) {
  const raw = String(input ?? '').trim();
  if (raw === '') return { ok: true, blank: true, cents: 0 };
  const cleaned = raw.replace(/^\$/, '').replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$|^\.\d{1,2}$/.test(cleaned)) {
    if (/^-/.test(cleaned)) return { ok: false, error: 'cannot be negative' };
    if (/^\d*\.\d{3,}$/.test(cleaned)) return { ok: false, error: 'use at most 2 decimal places' };
    return { ok: false, error: `"${raw}" is not a dollar amount (example: 12.50)` };
  }
  const [d, c = ''] = cleaned.split('.');
  const cents = (parseInt(d || '0', 10)) * 100 + parseInt((c + '00').slice(0, 2), 10);
  if (!Number.isSafeInteger(cents) || cents > 100_000_000_00) return { ok: false, error: 'amount is too large' };
  return { ok: true, blank: false, cents };
}

export function parseQuantity(input) {
  const raw = String(input ?? '').trim().replace(/,/g, '');
  if (raw === '') return { ok: false, error: 'is required' };
  if (!/^\d+$/.test(raw)) return { ok: false, error: `"${raw}" must be a whole number of rounds` };
  const n = parseInt(raw, 10);
  if (n <= 0) return { ok: false, error: 'must be at least 1 round (zero-round purchases are not allowed)' };
  if (n > 10_000_000) return { ok: false, error: 'is unrealistically large' };
  return { ok: true, value: n };
}

export function parseSignedInt(input) {
  const raw = String(input ?? '').trim().replace(/,/g, '');
  if (!/^[+-]?\d+$/.test(raw)) return { ok: false, error: `"${raw}" must be a whole number` };
  const n = parseInt(raw, 10);
  if (n === 0) return { ok: false, error: 'cannot be 0' };
  if (Math.abs(n) > 10_000_000) return { ok: false, error: 'is unrealistically large' };
  return { ok: true, value: n };
}

export function centsToDollars(cents) {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const s = `${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`;
  return `${neg ? '-' : ''}$${s}`;
}

/** Plain "12.34" for CSV / form fields. */
export function centsToPlain(cents) {
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

// ---------- calculations ----------

/** total paid = subtotal - discount + shipping + tax + other fees (cents) */
export function totalPaidCents(p) {
  return p.subtotalCents - p.discountCents + p.shippingCents + p.taxCents + p.otherFeesCents;
}

/** cost per round in mills (tenths of a cent), rounded half-up. */
export function costPerRoundMills(totalCents, rounds) {
  if (!rounds || rounds <= 0) return null;
  return Math.round((totalCents * 10) / rounds);
}

export function formatCpr(mills) {
  if (mills == null) return '—';
  return `$${(mills / 1000).toFixed(3)}`;
}

/** Weighted average = combined total paid / combined rounds. */
export function weightedAverage(purchases) {
  let total = 0, rounds = 0;
  for (const p of purchases) { total += totalPaidCents(p); rounds += p.quantity; }
  return { totalCents: total, rounds, mills: costPerRoundMills(total, rounds), count: purchases.length };
}

export const isFreeShipping = (p) => p.shippingCents === 0;

// ---------- calibers ----------

export const calKey = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
export const calClean = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');

/** Map of key -> display name (first spelling seen wins, sorted for stability). */
export function caliberNames(purchases, adjustments = []) {
  const m = new Map();
  for (const r of [...purchases, ...adjustments]) {
    const k = calKey(r.caliber);
    if (k && !m.has(k)) m.set(k, calClean(r.caliber));
  }
  return m;
}

// ---------- validation ----------

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
export function validDate(s) {
  if (!isoDate.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 1900 && y <= 2100;
}

/** Validate raw form strings. Returns {errors:{field:msg}, record|null}. */
export function validatePurchase(raw) {
  const errors = {};
  const out = {};
  const date = String(raw.date ?? '').trim();
  if (!date) errors.date = 'Date is required';
  else if (!validDate(date)) errors.date = 'Use a real date (YYYY-MM-DD)';
  out.date = date;

  for (const [f, label] of [['caliber', 'Caliber'], ['brand', 'Brand'], ['product', 'Product name']]) {
    const v = calClean(raw[f]);
    if (!v) errors[f] = `${label} is required`;
    out[f] = v;
  }

  const q = parseQuantity(raw.quantity);
  if (!q.ok) errors.quantity = `Rounds ${q.error}`;
  else out.quantity = q.value;

  const money = [
    ['subtotal', 'subtotalCents', 'Item subtotal', true],
    ['discount', 'discountCents', 'Discount', false],
    ['shipping', 'shippingCents', 'Shipping', true],
    ['tax', 'taxCents', 'Sales tax', false],
    ['otherFees', 'otherFeesCents', 'Other fees', false],
  ];
  for (const [f, key, label, required] of money) {
    const r = parseMoney(raw[f]);
    if (!r.ok) errors[f] = `${label} ${r.error}`;
    else if (r.blank && required) errors[f] = f === 'shipping' ? 'Shipping is required — enter 0 for free shipping' : `${label} is required`;
    else out[key] = r.cents;
  }

  out.notes = String(raw.notes ?? '').trim();

  if (!Object.keys(errors).length) {
    if (totalPaidCents(out) < 0) errors.discount = 'Discount is larger than everything else combined (total would be negative)';
  }
  return { errors, record: Object.keys(errors).length ? null : out };
}

// ---------- inventory (derived from the ledger, never stored) ----------
// On hand = sum(purchase rounds) + sum(adjustment deltas), per caliber.
// Because it is recomputed from the records every time, editing or deleting a
// purchase can never double count or leave stale inventory behind.

export function inventoryByCaliber(purchases, adjustments) {
  const names = caliberNames(purchases, adjustments);
  const inv = new Map();
  const get = (k) => {
    if (!inv.has(k)) inv.set(k, { key: k, caliber: names.get(k), purchased: 0, used: 0, adjusted: 0, onHand: 0, totalCents: 0, boughtRounds: 0 });
    return inv.get(k);
  };
  for (const p of purchases) {
    const r = get(calKey(p.caliber));
    r.purchased += p.quantity; r.onHand += p.quantity;
    r.totalCents += totalPaidCents(p); r.boughtRounds += p.quantity;
  }
  for (const a of adjustments) {
    const r = get(calKey(a.caliber));
    if (a.type === 'used') r.used += -a.delta; else r.adjusted += a.delta;
    r.onHand += a.delta;
  }
  for (const r of inv.values()) {
    r.avgMills = costPerRoundMills(r.totalCents, r.boughtRounds);
    // estimated value of stock at that caliber's weighted-average delivered cost
    r.valueCents = r.boughtRounds && r.onHand > 0 ? Math.round((r.onHand * r.totalCents) / r.boughtRounds) : 0;
  }
  return [...inv.values()].sort((a, b) => a.caliber.localeCompare(b.caliber, undefined, { numeric: true }));
}

export function inventoryTotals(rows) {
  return {
    rounds: rows.reduce((s, r) => s + Math.max(0, r.onHand), 0),
    valueCents: rows.reduce((s, r) => s + r.valueCents, 0),
    calibers: rows.filter((r) => r.onHand > 0).length,
  };
}

export function validateAdjustment(raw, purchases, adjustments, editingId = null) {
  const errors = {};
  const out = { type: raw.type === 'used' ? 'used' : 'adjust' };
  const date = String(raw.date ?? '').trim();
  if (!validDate(date)) errors.date = 'Use a real date';
  out.date = date;
  const cal = calClean(raw.caliber);
  if (!cal) errors.caliber = 'Caliber is required';
  out.caliber = cal;
  out.notes = String(raw.notes ?? '').trim();

  if (out.type === 'used') {
    const q = parseQuantity(raw.rounds);
    if (!q.ok) errors.rounds = `Rounds used ${q.error}`;
    else out.delta = -q.value;
  } else {
    const s = parseSignedInt(raw.rounds);
    if (!s.ok) errors.rounds = `Adjustment ${s.error} (use + or −, e.g. 50 or -20)`;
    else out.delta = s.value;
  }
  if (!errors.rounds && !errors.caliber && out.delta < 0) {
    const others = adjustments.filter((a) => a.id !== editingId);
    const row = inventoryByCaliber(purchases, others).find((r) => r.key === calKey(cal));
    const have = row ? row.onHand : 0;
    if (have + out.delta < 0) {
      errors.rounds = `Only ${have.toLocaleString('en-US')} rounds of ${cal} on hand. Log the missing purchase or add a manual adjustment first.`;
    }
  }
  return { errors, record: Object.keys(errors).length ? null : out };
}

// ---------- history filtering / sorting ----------

export function filterPurchases(list, f = {}) {
  return list.filter((p) => {
    if (f.caliber && calKey(p.caliber) !== f.caliber) return false;
    if (f.from && p.date < f.from) return false;
    if (f.to && p.date > f.to) return false;
    if (f.shipping === 'free' && !isFreeShipping(p)) return false;
    if (f.shipping === 'paid' && isFreeShipping(p)) return false;
    if (f.maxMills != null && costPerRoundMills(totalPaidCents(p), p.quantity) > f.maxMills) return false;
    if (f.q) {
      const hay = `${p.brand} ${p.product} ${p.caliber} ${p.notes || ''}`.toLowerCase();
      if (!f.q.toLowerCase().split(/\s+/).filter(Boolean).every((t) => hay.includes(t))) return false;
    }
    return true;
  });
}

export function sortPurchases(list, mode) {
  const arr = [...list];
  const byNewest = (a, b) => (b.date.localeCompare(a.date)) || ((b.createdAt || 0) - (a.createdAt || 0));
  if (mode === 'total') arr.sort((a, b) => totalPaidCents(a) - totalPaidCents(b) || byNewest(a, b));
  else if (mode === 'cpr') {
    // exact comparison via cross-multiplication (no rounding involved)
    arr.sort((a, b) => totalPaidCents(a) * b.quantity - totalPaidCents(b) * a.quantity || byNewest(a, b));
  } else arr.sort(byNewest);
  return arr;
}

/** Group purchases by caliber+brand+product for the Search screen. */
export function groupProducts(purchases) {
  const map = new Map();
  for (const p of purchases) {
    const k = `${calKey(p.caliber)}|${calKey(p.brand)}|${calKey(p.product)}`;
    if (!map.has(k)) map.set(k, { key: k, caliber: p.caliber, brand: p.brand, product: p.product, purchases: [] });
    map.get(k).purchases.push(p);
  }
  return [...map.values()].map((g) => {
    const byDate = [...g.purchases].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
    const best = g.purchases.reduce((m, p) => (totalPaidCents(p) * m.quantity < totalPaidCents(m) * p.quantity ? p : m));
    return {
      ...g,
      latest: byDate[0],
      best,
      avg: weightedAverage(g.purchases),
      latestMills: costPerRoundMills(totalPaidCents(byDate[0]), byDate[0].quantity),
      bestMills: costPerRoundMills(totalPaidCents(best), best.quantity),
    };
  });
}

// ---------- CSV ----------

export const CSV_COLUMNS = [
  'record_type', 'id', 'date', 'caliber', 'brand', 'product', 'quantity_rounds',
  'item_subtotal', 'discount', 'shipping_paid', 'sales_tax', 'other_fees', 'notes',
  'adjustment_type', 'rounds_change',
];

const csvCell = (v, isText = false) => {
  let s = String(v ?? '');
  if (isText && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formula injection (text columns only)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const T = (v) => csvCell(v, true);
const csvUnguard = (s) => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s);

export function toCsv(purchases, adjustments) {
  const rows = [CSV_COLUMNS.join(',')];
  for (const p of [...purchases].sort((a, b) => a.date.localeCompare(b.date))) {
    rows.push([
      'purchase', csvCell(p.id), p.date, T(p.caliber), T(p.brand), T(p.product), p.quantity,
      centsToPlain(p.subtotalCents), centsToPlain(p.discountCents), centsToPlain(p.shippingCents),
      centsToPlain(p.taxCents), centsToPlain(p.otherFeesCents), T(p.notes || ''), '', '',
    ].join(','));
  }
  for (const a of [...adjustments].sort((x, y) => x.date.localeCompare(y.date))) {
    rows.push(['adjustment', csvCell(a.id), a.date, T(a.caliber), '', '', '', '', '', '', '', '', T(a.notes || ''), a.type, a.delta].join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

/** RFC 4180-ish parser: quotes, escaped quotes, CRLF/LF, embedded newlines, BOM. */
export function parseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  const rows = [];
  let row = [], cell = '', inQ = false, i = 0;
  const pushCell = () => { row.push(cell); cell = ''; };
  const pushRow = () => { pushCell(); rows.push(row); row = []; };
  while (i < text.length) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === '') { inQ = true; i++; continue; }
    if (ch === ',') { pushCell(); i++; continue; }
    if (ch === '\r') { if (text[i + 1] === '\n') i++; pushRow(); i++; continue; }
    if (ch === '\n') { pushRow(); i++; continue; }
    cell += ch; i++;
  }
  if (inQ) throw new Error('The file ends inside a quoted value. Look for a stray " character near the end of the file.');
  if (cell !== '' || row.length) pushRow();
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const HEADER_ALIASES = {
  record_type: ['record_type', 'type', 'record'],
  id: ['id'],
  date: ['date', 'purchase_date'],
  caliber: ['caliber', 'calibre'],
  brand: ['brand', 'manufacturer'],
  product: ['product', 'product_name', 'name'],
  quantity_rounds: ['quantity_rounds', 'quantity', 'rounds', 'qty'],
  item_subtotal: ['item_subtotal', 'subtotal', 'item_total'],
  discount: ['discount'],
  shipping_paid: ['shipping_paid', 'shipping'],
  sales_tax: ['sales_tax', 'tax'],
  other_fees: ['other_fees', 'fees'],
  notes: ['notes', 'note'],
  adjustment_type: ['adjustment_type'],
  rounds_change: ['rounds_change', 'delta'],
};

const newId = () => (globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);

/** A ready-to-fill CSV: the header plus two example rows (a purchase and a starting-stock adjustment). Delete the examples before importing. */
export function csvTemplate(today = new Date().toISOString().slice(0, 10)) {
  const blank = (n) => Array(n).fill('');
  const purchase = ['purchase', '', today, '9mm', 'Federal', 'American Eagle 115 gr FMJ', '1000', '215.00', '0', '12.50', '0', '0', 'EXAMPLE - delete this row', '', ''];
  const stock = ['adjustment', '', today, '9mm', ...blank(8), 'Starting stock EXAMPLE - delete this row', 'adjust', '500'];
  return [CSV_COLUMNS.join(','), purchase.join(','), stock.join(',')].join('\r\n') + '\r\n';
}

/** Parse + validate a whole CSV. Nothing is imported unless every row is valid.
 *  Returns {purchases, adjustments, errors:[{row, message}], fatal?:string} */
export function importCsv(text) {
  const result = { purchases: [], adjustments: [], errors: [] };
  let rows;
  try { rows = parseCsv(text); } catch (e) { result.fatal = e.message; return result; }
  if (rows.length === 0) { result.fatal = 'The file is empty. Export a CSV from this app first to see the expected format.'; return result; }

  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  const idx = {};
  for (const [canon, aliases] of Object.entries(HEADER_ALIASES)) {
    const at = header.findIndex((h) => aliases.includes(h));
    if (at >= 0) idx[canon] = at;
  }
  const needed = ['date', 'caliber', 'brand', 'product', 'quantity_rounds', 'item_subtotal', 'shipping_paid'];
  const missing = needed.filter((n) => idx[n] === undefined);
  if (missing.length) {
    result.fatal = `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Header found: ${rows[0].join(', ') || '(blank)'}. Expected: ${CSV_COLUMNS.join(', ')}.`;
    return result;
  }
  const g = (r, k) => (idx[k] === undefined ? '' : csvUnguard((r[idx[k]] ?? '').trim()));
  const seen = new Set();

  rows.slice(1).forEach((r, n) => {
    const rowNo = n + 2; // 1-based incl. header
    const kind = (g(r, 'record_type') || (g(r, 'adjustment_type') ? 'adjustment' : 'purchase')).toLowerCase();
    const id = g(r, 'id') || newId();
    if (seen.has(id)) { result.errors.push({ row: rowNo, message: `Duplicate id "${id}" already used earlier in this file.` }); return; }
    seen.add(id);

    if (kind === 'purchase') {
      const { errors, record } = validatePurchase({
        date: g(r, 'date'), caliber: g(r, 'caliber'), brand: g(r, 'brand'), product: g(r, 'product'),
        quantity: g(r, 'quantity_rounds'), subtotal: g(r, 'item_subtotal'), discount: g(r, 'discount'),
        shipping: g(r, 'shipping_paid'), tax: g(r, 'sales_tax'), otherFees: g(r, 'other_fees'), notes: g(r, 'notes'),
      });
      const msgs = Object.values(errors);
      if (msgs.length) msgs.forEach((m) => result.errors.push({ row: rowNo, message: m }));
      else result.purchases.push({ ...record, id, createdAt: Date.now() + n });
    } else if (kind === 'adjustment') {
      const type = g(r, 'adjustment_type').toLowerCase() === 'used' ? 'used' : 'adjust';
      const delta = parseSignedInt(g(r, 'rounds_change'));
      const errs = [];
      if (!validDate(g(r, 'date'))) errs.push(`Date "${g(r, 'date')}" is not a real date (use YYYY-MM-DD)`);
      if (!calClean(g(r, 'caliber'))) errs.push('Caliber is required');
      if (!delta.ok) errs.push(`rounds_change ${delta.error}`);
      else if (type === 'used' && delta.value > 0) errs.push('A "used" adjustment must be negative (rounds removed)');
      if (errs.length) errs.forEach((m) => result.errors.push({ row: rowNo, message: m }));
      else result.adjustments.push({ id, type, date: g(r, 'date'), caliber: calClean(g(r, 'caliber')), delta: delta.value, notes: g(r, 'notes'), createdAt: Date.now() + n });
    } else {
      result.errors.push({ row: rowNo, message: `Unknown record_type "${kind}". Use "purchase" or "adjustment".` });
    }
  });
  return result;
}

// ---------- comparison: reading product titles ----------
// Order matters: more specific patterns first. First hit wins.
// Names follow AmmoSeek's caliber list (handgun / rifle / rimfire) plus common shotgun gauges.
const CAL_PATTERNS = [
  // rimfire (before the generic .22 / 9mm rules)
  ['9mm Flobert', /9\s?mm\s*(?:flobert|bird)/i],
  ['.17 HM2', /(?:^|[^\d])\.?17\s*(?:hm2|mach\s*2|hornady\s*mach)/i],
  ['.17 HMR', /(?:^|[^\d])\.?17\s*(?:hmr|hornady\s*magnum)/i],
  ['.17 WSM', /(?:^|[^\d])\.?17\s*(?:wsm|win(?:chester)?\s*super)/i],
  ['.22 WMR', /(?:^|[^\d])\.?22\s*(?:wmr|win\s*mag|magnum|mag\b)/i],
  ['.22 LR', /(?:^|[^\d])\.?22\s*-?\s*(?:lr|l\.r\.|long rifle|s\/l\/lr)\b/i],
  ['.22 CB', /(?:^|[^\d])\.?22\s*cb\b/i],
  ['.22 Short', /(?:^|[^\d])\.?22\s*short\b/i],
  ['.22 Long', /(?:^|[^\d])\.?22\s*long\b(?!\s*rifle)/i],
  ['.25 Stevens', /(?:^|[^\d])\.?25\s*stevens/i],
  // handgun
  ['9mm Makarov', /9\s?x\s?18|9\s?mm\s*mak/i],
  ['.357 SIG', /357\s*sig/i],
  ['.30 Super Carry', /30\s*super\s*carry/i],
  ['.380 ACP', /(?:^|[^\d])\.?380\s*(?:acp|auto)\b/i],
  ['9mm', /\b9\s?mm\b|\b9\s?x\s?19\b/i],
  ['.45 GAP', /(?:^|[^\d])\.?45\s*gap\b/i],
  ['.45-70', /(?:^|[^\d])\.?45\s*[-/]\s*70\b/i],
  ['.45 ACP', /(?:^|[^\d])\.?45\s*(?:acp|auto)\b/i],
  ['.45 Colt', /(?:^|[^\d])\.?45\s*(?:lc|long colt|colt)\b/i],
  ['.40 S&W', /(?:^|[^\d])\.?40\s*(?:s\s*&\s*w|sw|smith)/i],
  ['10mm', /\b10\s?mm\b/i],
  ['.38 Super', /(?:^|[^\d])\.?38\s*super\b/i],
  ['.38 Special', /(?:^|[^\d])\.?38\s*(?:spl|special)\b/i],
  ['.357 Mag', /(?:^|[^\d])\.?357\s*(?:mag|magnum)\b/i],
  ['.44 Special', /(?:^|[^\d])\.?44\s*(?:s\s*&\s*w\s*)?(?:spl|special)\b/i],
  ['.44 Mag', /(?:^|[^\d])\.?44\s*(?:rem\s*)?mag/i],
  ['.454 Casull', /454\s*casull/i],
  ['.500 S&W', /(?:^|[^\d])\.?500\s*(?:s\s*&\s*w|sw|smith)/i],
  ['.32 ACP', /(?:^|[^\d])\.?32\s*(?:acp|auto)\b|7\.65\s*(?:mm\s*)?browning/i],
  ['.32 S&W Long', /(?:^|[^\d])\.?32\s*(?:s\s*&\s*w|sw)\s*long/i],
  ['.32 H&R Mag', /(?:^|[^\d])\.?32\s*h\s*&?\s*r/i],
  ['.25 ACP', /(?:^|[^\d])\.?25\s*(?:acp|auto)\b/i],
  ['5.7x28', /5\.7\s?x\s?28/i],
  ['7.62x25', /7\.62\s?x\s?25|tokarev/i],
  ['7.5 FK', /7\.5\s*fk/i],
  // rifle
  ['.300 Win Mag', /300\s*win(?:chester)?\s*mag/i],
  ['.300 PRC', /300\s*prc/i],
  ['.300 BLK', /300\s*(?:aac\s*)?(?:blackout|blk)|300\s*aac/i],
  ['7mm PRC', /7\s?mm\s*prc/i],
  ['7mm Rem Mag', /7\s?mm\s*rem(?:ington)?\s*mag/i],
  ['.308 Win', /(?:^|[^\d])\.?308\s*(?:win|winchester)?\b/i],
  ['7.62x51', /7\.62\s?x\s?51|7\.62\s*nato/i],
  ['7.62x39', /7\.62\s?x\s?39/i],
  ['7.62x54R', /7\.62\s?x\s?54/i],
  ['5.56 NATO', /5\.56/],
  ['.223 Rem', /(?:^|[^\d])\.?223\s*(?:rem|remington)?\b/i],
  ['6.5 Creedmoor', /6\.5\s*(?:creedmoor|cm)\b/i],
  ['6.5 Grendel', /6\.5\s*grendel/i],
  ['6mm ARC', /6\s?mm\s*arc\b/i],
  ['.30-06', /(?:^|[^\d])\.?30\s*-?\s*06\b/i],
  ['.30-30 Win', /(?:^|[^\d])\.?30\s*-\s*30\b/i],
  ['.30 Carbine', /(?:^|[^\d])\.?30\s*carbine/i],
  ['.243 Win', /(?:^|[^\d])\.?243\s*(?:win)?\b/i],
  ['.270 Win', /(?:^|[^\d])\.?270\s*win/i],
  ['.240 Weatherby', /240\s*weatherby/i],
  ['8mm Mauser', /8\s?mm\s*mauser|8\s?x\s?57/i],
  ['5.45x39', /5\.45\s?x\s?39/i],
  ['.450 Bushmaster', /450\s*bushmaster/i],
  ['.50 BMG', /(?:^|[^\d])\.?50\s*bmg/i],
  // shotgun
  ['12ga', /\b12\s*-?\s*(?:ga|gauge)\b/i],
  ['16ga', /\b16\s*-?\s*(?:ga|gauge)\b/i],
  ['20ga', /\b20\s*-?\s*(?:ga|gauge)\b/i],
  ['28ga', /\b28\s*-?\s*(?:ga|gauge)\b/i],
  ['.410 bore', /(?:^|[^\d])\.410\b/i],
];

/** For the caliber picker: every caliber the app can recognise, in sensible groups. */
export const CALIBER_GROUPS = (() => {
  const names = CAL_PATTERNS.map(([n]) => n);
  const pick = (list) => list.filter((n) => names.includes(n));
  const handgun = pick(['9mm', '.45 ACP', '.380 ACP', '10mm', '.357 Mag', '.40 S&W', '.38 Special', '5.7x28', '.44 Mag', '.32 ACP', '.45 Colt', '.44 Special', '.32 S&W Long', '.38 Super', '9mm Makarov', '.357 SIG', '7.62x25', '.30 Super Carry', '.32 H&R Mag', '7.5 FK', '.45 GAP', '.454 Casull', '.500 S&W', '.25 ACP']);
  const rifle = pick(['5.56 NATO', '.223 Rem', '.300 BLK', '.308 Win', '7.62x51', '7.62x39', '6.5 Creedmoor', '.30-06', '7.62x54R', '8mm Mauser', '.45-70', '.300 Win Mag', '6.5 Grendel', '6mm ARC', '.243 Win', '.300 PRC', '7mm PRC', '.270 Win', '5.45x39', '.30-30 Win', '.240 Weatherby', '.30 Carbine', '7mm Rem Mag', '.450 Bushmaster', '.50 BMG']);
  const rimfire = pick(['.22 LR', '.22 WMR', '.17 HMR', '.17 WSM', '.22 Long', '.22 Short', '.17 HM2', '.22 CB', '9mm Flobert', '.25 Stevens']);
  const shotgun = pick(['12ga', '20ga', '16ga', '28ga', '.410 bore']);
  return { Handgun: handgun, Rifle: rifle, Rimfire: rimfire, Shotgun: shotgun };
})();
export const ALL_CALIBERS = Object.values(CALIBER_GROUPS).flat();

// ---------- casing and brand, read from the product title ----------
/** 'brass' | 'steel' | 'aluminum' | 'nickel' | null (not stated). Steel *cores*, *shot* or *jackets* don't count. */
export function detectCasing(text) {
  const s = String(text ?? '').toLowerCase();
  if (/alumin(?:um|ium)[\s-]*(?:case|cased|casing)|blazer\s+alumin/.test(s)) return 'aluminum';
  if (/nickel[\s-]*(?:plated[\s-]*)?(?:brass|case|cased)/.test(s)) return 'nickel';
  if (/steel[\s-]*(?:case|cased|casing)\b/.test(s)) return 'steel';
  if (/brass[\s-]*(?:case|cased|casing)\b/.test(s)) return 'brass';
  if (/\bbrass\b(?!\s*(?:jacket|bullet|shot|fmj\s*bullet))/.test(s)) return 'brass';
  if (/\b(?:tul\s?ammo|tula|barnaul|brown\s*bear|silver\s*bear|golden\s*tiger|red\s*army)\b/.test(s)) return 'steel'; // these lines are steel-cased
  return null;
}
export const CASING_LABEL = { brass: 'Brass case', steel: 'Steel case', aluminum: 'Aluminum case', nickel: 'Nickel-plated brass' };

const BRAND_PATTERNS = [
  ['Sellier & Bellot', /sellier|(?:^|[^a-z])s\s?&\s?b(?:[^a-z]|$)/i],
  ['Prvi Partizan', /prvi|(?:^|[^a-z])ppu(?:[^a-z]|$)/i],
  ['Brown Bear', /brown\s*bear/i], ['Silver Bear', /silver\s*bear/i], ['Golden Tiger', /golden\s*tiger/i], ['Red Army Standard', /red\s*army/i],
  ['Tula', /tul\s?ammo|\btula\b/i], ['Barnaul', /barnaul/i], ['Wolf', /\bwolf\b/i],
  ['Federal', /federal|american\s*eagle|syntech|hydra-?shok|punch\b/i],
  ['Winchester', /winchester|white\s*box|usa\s*forged|\bpdx1\b/i],
  ['Remington', /remington|\bumc\b|golden\s*saber/i],
  ['Hornady', /hornady|critical\s*(?:defense|duty)|\bxtp\b/i],
  ['CCI', /\bcci\b|\bmini[-\s]?mag\b|\bstinger\b/i],
  ['Speer', /speer|gold\s*dot|lawman/i],
  ['Blazer', /blazer/i],
  ['Fiocchi', /fiocchi/i], ['Magtech', /magtech/i], ['PMC', /(?:^|[^a-z])pmc(?:[^a-z]|$)/i], ['Aguila', /aguila/i], ['Armscor', /armscor/i],
  ['Sig Sauer', /sig\s*sauer|elite\s*(?:performance|ball)/i], ['Black Hills', /black\s*hills/i], ['Barnes', /barnes/i], ['Nosler', /nosler/i],
  ['Underwood', /underwood/i], ['Lehigh Defense', /lehigh/i], ['Norma', /norma\b/i], ['Geco', /\bgeco\b/i], ['RWS', /\brws\b/i], ['Hirtenberger', /hirtenberger/i],
  ['Igman', /igman/i], ['MKEK', /\bmkek\b/i], ['MaxxTech', /maxx\s?tech/i], ['Monarch', /monarch/i], ['Freedom Munitions', /freedom\s*munitions/i],
  ['Ammo Inc', /ammo,?\s*inc/i], ['Fort Scott', /fort\s*scott/i], ['Browning', /browning/i], ['Herter’s', /herter/i], ['Perfecta', /perfecta/i],
  ['Century Arms', /century\s*arms/i], ['Lapua', /lapua/i], ['Eley', /\beley\b/i], ['Atlanta Arms', /atlanta\s*arms/i], ['Capitol', /capitol\s*ammun/i],
  ['Sako', /\bsako\b/i], ['Privi', /\bprivi\b/i], ['Zero', /\bzero\s*ammunition|\bzero\b.*\bammo\b/i], ['American Tactical', /american\s*tactical/i],
  ['Liberty', /liberty\s*(?:ammunition|civil|defense)/i], ['NovX', /\bnovx\b/i], ['Rio', /\brio\s*(?:ammunition|royal|game)/i], ['Challenger', /challenger/i],
  ['Bear', /\bbear\b/i],
];
/** Brand from a product title, or null. Caliber words like ".308 Winchester" or ".357 SIG" are ignored first. */
export function detectBrand(text) {
  const s = String(text ?? '').replace(/(?:^|[^\d])\.?\d{2,3}\s*(?:win(?:chester)?|rem(?:ington)?|weatherby|sig|hornady|browning|s\s*&\s*w|smith)\b/gi, ' ').replace(/7\.65\s*browning/gi, ' ');
  for (const [name, re] of BRAND_PATTERNS) if (re.test(s)) return name;
  return null;
}
export const brandOf = (l) => detectBrand(l?.name);
export const casingOf = (l) => detectCasing(l?.name);
/** Casing filter: '', 'brass' (brass or nickel-plated), 'steel', 'aluminum', 'nosteel', 'nobrass', 'noalum'. */
export function casingMatches(filter, c) {
  switch (filter) {
    case 'brass': return c === 'brass' || c === 'nickel';
    case 'steel': return c === 'steel';
    case 'aluminum': return c === 'aluminum';
    case 'nosteel': return c !== 'steel';
    case 'nobrass': return c !== 'brass' && c !== 'nickel';
    case 'noalum': return c !== 'aluminum';
    default: return true;
  }
}

/** Detected caliber (canonical name) from free text, or null. */
export function detectCaliber(text) {
  const s = String(text ?? '');
  for (const [name, re] of CAL_PATTERNS) if (re.test(s)) return name;
  return null;
}

/** Canonical caliber for matching your purchases against store listings ("9mm Luger" → "9mm"). */
export const caliberCanon = (s) => detectCaliber(s) ?? calClean(s);

/** Rounds per unit sold, from a product title ("Case of 1000", "50 Round Box", "10 x 50 rd"). */
export function parseRounds(title) {
  const s = String(title ?? '').replace(/(\d),(\d{3})\b/g, '$1$2');
  let m = s.match(/(\d{1,4})\s*(?:boxes|bx|packs?|cartons?)\s*(?:of|x|@)?\s*(\d{1,4})\s*(?:rounds?|rds?|ct|count)\b/i)
    || s.match(/(\d{1,4})\s*[x×]\s*(\d{1,4})\s*(?:rounds?|rds?|ct|count)\b/i);
  if (m) { const n = +m[1] * +m[2]; if (n >= 1 && n <= 100000) return n; }
  const pats = [
    /(\d{1,6})\s*-?\s*(?:rounds?|rds?|cartridges?|shells?)\b/i,
    /(?:box|case|pack|bulk|carton|tray|bag|can)\s*(?:of|-|:)?\s*(\d{1,6})\b/i,
    /(\d{1,6})\s*-?\s*(?:ct|count|pk)\b/i,
  ];
  for (const re of pats) {
    const mm = s.match(re);
    if (mm) { const n = +mm[1]; if (n >= 1 && n <= 100000) return n; }
  }
  return null;
}

// ---------- comparison: site rules & estimated checkout ----------

/** "8.25" or "8.25%" → basis points (825). Blank → 0. */
export function parsePercent(input) {
  const raw = String(input ?? '').trim().replace(/%$/, '').trim();
  if (raw === '') return { ok: true, bps: 0 };
  if (!/^\d{1,2}(\.\d{1,3})?$/.test(raw)) return { ok: false, error: 'must be a percentage like 8.25' };
  const bps = Math.round(parseFloat(raw) * 100);
  if (bps > 2500) return { ok: false, error: 'looks too high (max 25%)' };
  return { ok: true, bps };
}

const hostOf = (u) => new URL(u).hostname.replace(/^www\./, '');

/** Normalize a typed web address: adds https:// when missing. Returns {ok,url,error}. */
export function normalizeUrl(input) {
  let s = String(input ?? '').trim();
  if (!s) return { ok: false, error: 'is empty' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol)) return { ok: false, error: `"${input}" must start with http:// or https://` };
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return { ok: false, error: `"${input}" doesn’t look like a website address` };
    return { ok: true, url: u.href };
  } catch { return { ok: false, error: `"${input}" isn’t a valid web address` }; }
}

/** Validate the Add/Edit site form. Pages = one address per line. */
export function validateSite(raw) {
  const errors = {}; const out = {};
  const lines = String(raw.urls ?? '').split(/\s+/).filter(Boolean);
  const urls = [];
  if (!lines.length) errors.urls = 'Add at least one page address (a category or search page works best)';
  for (const l of lines) {
    const r = normalizeUrl(l);
    if (!r.ok) { errors.urls = `Page address ${r.error}`; break; }
    if (!urls.includes(r.url)) urls.push(r.url);
  }
  if (urls.length > 25) errors.urls = 'Up to 25 pages per site';
  out.urls = urls;
  out.name = calClean(raw.name) || (urls[0] ? hostOf(urls[0]) : '');
  const ship = parseMoney(raw.shipping);
  if (!ship.ok) errors.shipping = `Shipping ${ship.error}`;
  else if (ship.blank) errors.shipping = 'Shipping is required — enter 0 if this site always ships free';
  else out.shippingFlatCents = ship.cents;
  const free = parseMoney(raw.freeOver);
  if (!free.ok) errors.freeOver = `Free-shipping threshold ${free.error}`;
  else out.freeOverCents = free.blank ? null : free.cents;
  const tax = parsePercent(raw.tax);
  if (!tax.ok) errors.tax = `Tax ${tax.error}`; else out.taxBps = tax.bps;
  return { errors, record: Object.keys(errors).length ? null : out };
}

/** Estimated delivered cost if you buy ~wantRounds at this site: whole units only,
 *  shipping from the site's rule (flat, or free once subtotal reaches the threshold),
 *  tax on the item subtotal. All integer cents. */
export function estimateOrder({ priceCents, rounds }, site, wantRounds) {
  const units = Math.max(1, Math.ceil(Math.max(1, wantRounds) / rounds));
  const subtotalCents = units * priceCents;
  const shippingCents = site.freeOverCents != null && subtotalCents >= site.freeOverCents ? 0 : site.shippingFlatCents;
  const taxCents = Math.round((subtotalCents * site.taxBps) / 10000);
  const totalCents = subtotalCents + shippingCents + taxCents;
  const totalRounds = units * rounds;
  return { units, totalRounds, subtotalCents, shippingCents, taxCents, totalCents,
    mills: costPerRoundMills(totalCents, totalRounds), freeShipping: shippingCents === 0 };
}

// ---- caliber words used in dealer page addresses and menus (shared by the app and the crawler) ----
const ALIAS_EXTRA = {
  '9mm': ['9mm', '9mm-luger', '9x19'], '5.56 NATO': ['5.56', '5.56x45', '5.56-nato', '556'], '.223 Rem': ['223', '223-rem', '223-remington'],
  '.22 LR': ['22lr', '22-lr', '22-long-rifle', '22-l-r'], '12ga': ['12-gauge', '12ga', '12-ga', '12gauge'], '20ga': ['20-gauge', '20ga', '20-ga', '20gauge'],
  '.308 Win': ['308', '308-win', '308-winchester', '7.62x51', '7.62-nato'], '7.62x39': ['7.62x39', '762x39'], '.45 ACP': ['45-acp', '45acp', '45-auto'],
  '.380 ACP': ['380', '380-acp', '380-auto'], '.300 BLK': ['300-blackout', '300-blk', '300-aac-blackout', '300blk'], '6.5 Creedmoor': ['6.5-creedmoor', '65-creedmoor', '6.5cm'],
  '10mm': ['10mm', '10mm-auto'], '.357 Mag': ['357-mag', '357-magnum'], '.40 S&W': ['40-s-w', '40-sw', '40sw', '40-smith-wesson'], '.38 Special': ['38-special', '38-spl'],
  '.30-06': ['30-06', '3006', '30-06-springfield'], '5.7x28': ['5.7x28', '57x28'], '.44 Mag': ['44-mag', '44-magnum', '44-remington-magnum'], '7.62x54R': ['7.62x54r', '762x54r'],
  '.22 WMR': ['22-wmr', '22-magnum', '22-win-mag'], '.17 HMR': ['17-hmr'], '.243 Win': ['243', '243-win', '243-winchester'], '.45 Colt': ['45-colt', '45-long-colt'],
};
/** Normalised search words for a caliber: "5.56" → "5-56". */
export function aliasesFor(cal) {
  const base = String(cal).toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '');
  const list = new Set([...(ALIAS_EXTRA[cal] || []), base]);
  return [...list].map(norm).filter(Boolean);
}
/** Lower-case, every run of non-letters/digits becomes one dash, wrapped in dashes: "/9mm-Ammo/" → "-9mm-ammo-". */
export const norm = (s) => `-${String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}-`;
export const mentions = (text, alias) => norm(text).includes(alias);

/** Bullet weight in grains from a product title ("115gr", "124 grain", "55-gr"), or null. */
export function detectGrain(text) {
  const m = String(text ?? '').match(/(?:^|[^\d.])(\d{2,3}(?:\.\d)?)\s*[- ]?(?:gr\b|grains?\b|gn\b)/i);
  if (!m) return null; const g = parseFloat(m[1]);
  return g >= 15 && g <= 750 ? g : null;
}
export const grainOf = (l) => detectGrain(l?.name);

/** Key for a product's thumbnail: caliber + brand + product line ("american eagle", "gold dot"). Null when the brand is unknown.
 *  Same function runs in the crawler (to name files) and in the app (to find them). */
export function thumbKey(name, caliber) {
  const brand = detectBrand(name); if (!brand || !caliber) return null;
  const sl = (x) => String(x).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  let s = String(name ?? '').replace(/<[^>]*>/g, ' ');
  for (const [n, re] of BRAND_PATTERNS) if (n === brand) { s = s.replace(re, ' '); break; }
  s = s.toLowerCase().replace(/\b\d[\d,.]*\s*(?:gr|grains?|gn|rounds?|rds?|ct|count|pack|box|case|oz|ga|gauge)\b/g, ' ')
    .replace(/\b(?:ammo|ammunition|rounds?|box|case|bulk|loose|per|of|new|cartridges?|handgun|rifle|pistol|centerfire|rimfire|brass|steel|aluminum|nickel|casing|cased|fmj|jhp|hp|lrn|sp|jsp|tmj|ftx)\b/g, ' ')
    .replace(/[^a-z\s]/g, ' ');
  const words = s.split(/\s+/).filter((w) => w.length > 1 && !/^(mm|acp|auto|luger|win|winchester|rem|remington|nato|lr|mag|magnum|special|spl|sw|sig|colt|blk|blackout|creedmoor|x)$/.test(w));
  const line = sl(words.slice(0, 3).join(' ')) || 'standard';
  return `${sl(caliber)}/${sl(brand)}-${line}`;
}
