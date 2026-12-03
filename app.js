import * as install from './install.js';
import * as L from './lib.js';
import * as DB from './db.js';
import { initCompare } from './compare.js';
import { APP_VERSION } from './config.js';
import { initSettings } from './settings.js';
import { initMenu } from './help.js';
import { initProfile } from './profile.js';

// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const int = (n) => Math.round(n).toLocaleString('en-US');
const rounds = (n) => `${int(n)} ${Math.abs(n) === 1 ? 'round' : 'rounds'}`;
const uuid = () => (globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };
const money = L.centsToDollars;

const TITLES = { purchases: 'Purchases', history: 'Cost History', inventory: 'Inventory', search: 'Search Ammo' };
const state = {
  purchases: [], adjustments: [], sites: [], listings: [], proxy: null, tab: 'purchases', searchMode: 'compare',
  hist: { caliber: '', from: '', to: '', shipping: '', sort: 'newest' },
  plog: { caliber: '', brand: '', period: '', shipping: '', q: '', sort: 'newest' },
  search: { q: '', caliber: '', maxCpr: '', shipping: '', sort: 'cpr' },
};

// ---------- toast & sheet ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2600);
}

let sheetCtx = null;
function openSheet({ title, body, saveLabel = 'Save', onSubmit = null, onInput = null }) {
  $('#sheet-title').textContent = title;
  $('#sheet-body').innerHTML = body;
  $('#sheet-save').hidden = !onSubmit;
  $('#sheet-save').textContent = saveLabel;
  $('#sheet-cancel').textContent = onSubmit ? 'Cancel' : 'Close';
  $('.sheet-foot').classList.toggle('single', !onSubmit);
  sheetCtx = { onSubmit, onInput };
  $('#sheet').hidden = false;
  document.body.classList.add('lock');
  $('#sheet-body').scrollTop = 0;
  onInput?.();
}
function closeSheet() { $('#sheet').hidden = true; document.body.classList.remove('lock'); sheetCtx = null; }
$('#sheet-cancel').addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetCtx) closeSheet(); });
$('#sheet-form').addEventListener('input', (e) => {
  const f = e.target.closest?.('.field.invalid'); // clear a field's error as soon as it's edited
  if (f) { f.classList.remove('invalid'); const m = f.querySelector('.err'); if (m) { m.hidden = true; m.textContent = ''; } }
  sheetCtx?.onInput?.();
});
$('#sheet-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!sheetCtx?.onSubmit) return;
  const raw = Object.fromEntries(new FormData(e.target));
  try { if (await sheetCtx.onSubmit(raw)) closeSheet(); }
  catch (err) { console.error(err); toast(`Could not save: ${err.message || err}`); }
});

function showErrors(errors) {
  document.querySelectorAll('#sheet-body .field').forEach((f) => { f.classList.remove('invalid'); const e = f.querySelector('.err'); if (e) { e.hidden = true; e.textContent = ''; } });
  let first = null;
  for (const [name, msg] of Object.entries(errors)) {
    const f = document.querySelector(`#sheet-body [data-field="${name}"]`);
    if (!f) continue;
    f.classList.add('invalid');
    const e = f.querySelector('.err'); e.textContent = msg; e.hidden = false;
    first ??= f;
  }
  if (first) { first.scrollIntoView({ block: 'center', behavior: 'smooth' }); first.querySelector('input,select,textarea')?.focus({ preventScroll: true }); }
}

function field(name, label, { type = 'text', inputmode, placeholder = '', hint = '', value = '', required = false, list = '', rows = 0 } = {}) {
  const common = `id="f-${name}" name="${name}" aria-describedby="e-${name}" autocomplete="off"`;
  const control = rows
    ? `<textarea ${common} rows="${rows}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
    : `<input ${common} type="${type}" ${inputmode ? `inputmode="${inputmode}"` : ''} ${list ? `list="${list}"` : ''} placeholder="${esc(placeholder)}" value="${esc(value)}" ${type === 'text' ? 'autocapitalize="none" spellcheck="false"' : ''}>`;
  return `<div class="field" data-field="${name}"><label for="f-${name}">${esc(label)}${required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</label>${control}${hint ? `<p class="hint">${hint}</p>` : ''}<p class="err" id="e-${name}" role="alert" hidden></p></div>`;
}
/** Caliber chooser: your own calibers first, then the app's 50 by type, and "Other…" to type any caliber. */
function caliberPicker(value, label = 'Caliber') {
  const mine = [...L.caliberNames(state.purchases, state.adjustments).values()].sort();
  const known = new Set([...mine, ...L.ALL_CALIBERS].map((c) => L.calKey(c)));
  const v = String(value || ''); const listed = !v || known.has(L.calKey(v));
  const opt = (c) => `<option value="${esc(c)}" ${L.calKey(c) === L.calKey(v) ? 'selected' : ''}>${esc(c)}</option>`;
  const groups = Object.entries(L.CALIBER_GROUPS).map(([g, list]) => `<optgroup label="${esc(g)}">${list.filter((c) => !mine.some((m) => L.calKey(m) === L.calKey(c))).map(opt).join('')}</optgroup>`).join('');
  return `<div class="field" data-field="caliber"><label for="f-calsel">${esc(label)} <span class="req" aria-hidden="true">*</span></label>
    <select id="f-calsel"><option value="" ${v ? '' : 'selected'} disabled>Choose a caliber…</option>${mine.length ? `<optgroup label="In your records">${mine.map(opt).join('')}</optgroup>` : ''}${groups}<option value="__other" ${listed ? '' : 'selected'}>Other (type it)…</option></select>
    <input id="f-caliber" name="caliber" type="text" value="${esc(v)}" placeholder="Type the caliber, e.g. .25 ACP" autocapitalize="none" spellcheck="false" autocomplete="off" aria-describedby="e-caliber" ${listed ? 'hidden' : ''} style="margin-top:8px">
    <p class="err" id="e-caliber" role="alert" hidden></p></div>`;
}
// Block pinch-zoom (iPhone Safari ignores the page's "no zoom" setting, so the gesture itself is cancelled) and double-tap zoom.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
{ const v = document.getElementById('app-version'); if (v) v.textContent = `Brass Tacks ${APP_VERSION}`; }
let invLogOpen = false; // the adjustment log stays folded until you open it, and stays open while you edit
document.addEventListener('toggle', (e) => { if (e.target.id === 'inv-log') invLogOpen = e.target.open; if (e.target.id === 'p-more') state.plogOpen = e.target.open; }, true);
document.addEventListener('change', (e) => {
  if (e.target.id !== 'f-calsel') return;
  const inp = $('#f-caliber'); if (!inp) return;
  if (e.target.value === '__other') { inp.hidden = false; inp.value = ''; inp.focus(); } else { inp.hidden = true; inp.value = e.target.value; }
  inp.dispatchEvent(new Event('input', { bubbles: true }));
});
const caliberList = () => `<datalist id="cal-list">${[...L.caliberNames(state.purchases, state.adjustments).values()].sort().map((c) => `<option value="${esc(c)}">`).join('')}</datalist>`;

// ---------- data ----------
const invRows = () => L.inventoryByCaliber(state.purchases, state.adjustments);
let appReady = false; // true once the app is unlocked and showing your data
const upsert = (arr, rec) => { const i = arr.findIndex((r) => r.id === rec.id); i >= 0 ? (arr[i] = rec) : arr.push(rec); };

const compare = initCompare({ state, $, esc, int, rounds, money, fmtDate, uuid, toast, openSheet, closeSheet, showErrors, field });
const profile = {}; // filled in just below (settings and profile refer to each other)
const settings = initSettings({ state, $, esc, int, toast, openSheet, closeSheet, showErrors, field, openData: () => openData(), compare, profile });
Object.assign(profile, initProfile({ $, state, settings, toast }));
const menu = initMenu({ $, openSheet, settings, openData: () => openData(), compare });

// ---------- rendering ----------
function shipChip(p) {
  return L.isFreeShipping(p) ? '<span class="chip ship">Free shipping</span>' : `<span class="chip paid">Shipping ${money(p.shippingCents)}</span>`;
}

function purchaseCard(p) {
  const total = L.totalPaidCents(p);
  const cpr = L.costPerRoundMills(total, p.quantity);
  return `<article class="card" data-id="${esc(p.id)}">
    <div class="card-top"><span class="chip">${esc(p.caliber)}</span><span class="muted">${esc(fmtDate(p.date))}</span></div>
    <div><h3>${esc(p.brand)} · ${esc(p.product)}</h3><p class="muted">${rounds(p.quantity)}</p></div>
    <div class="stats">
      <div class="stat"><span class="label">Total paid</span><strong>${money(total)}</strong></div>
      <div class="stat"><span class="label">Per round</span><strong>${L.formatCpr(cpr)}</strong></div>
    </div>
    <div>${shipChip(p)}</div>
    <p class="breakdown">Subtotal ${money(p.subtotalCents)} − discount ${money(p.discountCents)} + shipping ${money(p.shippingCents)} + tax ${money(p.taxCents)} + fees ${money(p.otherFeesCents)}</p>
    ${p.notes ? `<p class="notes">${esc(p.notes)}</p>` : ''}
    <div class="actions">
      <button class="btn secondary" data-action="edit-purchase" data-id="${esc(p.id)}" aria-label="Edit ${esc(p.brand)} ${esc(p.product)}">Edit</button>
      <button class="btn secondary" data-action="dup-purchase" data-id="${esc(p.id)}" aria-label="Duplicate ${esc(p.brand)} ${esc(p.product)}">Duplicate</button>
      <button class="btn danger" data-action="del-purchase" data-id="${esc(p.id)}" aria-label="Delete ${esc(p.brand)} ${esc(p.product)}">Delete</button>
    </div>
  </article>`;
}

const PLOG_DEFAULT = { caliber: '', brand: '', period: '', shipping: '', q: '', sort: 'newest' };
function renderPurchases() {
  const p = state.plog;
  if (!state.purchases.length) {
    $('#screen-purchases').innerHTML = `<button class="btn primary block" data-action="new-purchase">＋ Log purchase</button>
      <div class="card empty"><strong>No purchases yet</strong>Tap “Log purchase” to add your first one, or restore a backup from <em>Data &amp; Help</em> → Import CSV.</div>`;
    return;
  }
  const cals = [...L.caliberNames(state.purchases, []).entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  const brands = [...new Map(state.purchases.map((x) => [String(x.brand).trim().toLowerCase(), String(x.brand).trim()])).values()].filter(Boolean).sort((a, b) => a.localeCompare(b));
  if (p.caliber && !cals.some(([k]) => k === p.caliber)) p.caliber = '';
  if (p.brand && !brands.some((b) => b.toLowerCase() === p.brand.toLowerCase())) p.brand = '';
  const opt = (v, t, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(t)}</option>`;
  const more = [p.brand, p.period, p.shipping, p.q.trim()].filter(Boolean).length;
  $('#screen-purchases').innerHTML = `
    <button class="btn primary block" data-action="new-purchase">＋ Log purchase</button>
    <div class="card filters" role="search" aria-label="Find purchases">
      <div class="field"><label for="p-cal">Caliber</label><select id="p-cal" data-plog="caliber">${opt('', 'All calibers', p.caliber)}${cals.map(([k, n]) => opt(k, n, p.caliber)).join('')}</select></div>
      <div class="field"><label for="p-sort">Sort by</label><select id="p-sort" data-plog="sort">${L.PURCHASE_SORTS.map(([v, t]) => opt(v, t, p.sort)).join('')}</select></div>
      <details class="help full" id="p-more" ${more || state.plogOpen ? 'open' : ''}><summary>More ways to find${more ? ` (${more})` : ''}</summary>
        <div class="filters" style="padding:0;border:0;background:none;box-shadow:none">
          <div class="field"><label for="p-brand">Brand</label><select id="p-brand" data-plog="brand">${opt('', 'Any brand', p.brand)}${brands.map((b) => opt(b, b, p.brand)).join('')}</select></div>
          <div class="field"><label for="p-period">When</label><select id="p-period" data-plog="period">${[['', 'Any time'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'], ['year', 'This year'], ['lastyear', 'Last year']].map(([v, t]) => opt(v, t, p.period)).join('')}</select></div>
          <div class="field"><label for="p-ship">Shipping</label><select id="p-ship" data-plog="shipping">${opt('', 'Any', p.shipping)}${opt('free', 'Free shipping', p.shipping)}${opt('paid', 'Paid shipping', p.shipping)}</select></div>
          <div class="field"><label for="p-q">Words</label><input id="p-q" type="search" data-plog="q" value="${esc(p.q)}" placeholder="product, notes, order #…" autocapitalize="none" autocomplete="off"></div>
          <button type="button" class="btn secondary full" data-action="clear-plog">Clear</button>
        </div>
      </details>
    </div>
    <div id="plog-results" aria-live="polite"></div>`;
  renderPurchaseResults();
}
function renderPurchaseResults() {
  const p = state.plog; const box = $('#plog-results'); if (!box) return;
  const range = L.periodRange(p.period);
  const list = L.sortPurchases(L.filterPurchases(state.purchases, { caliber: p.caliber, brand: p.brand, shipping: p.shipping, q: p.q.trim(), from: range.from, to: range.to }), p.sort);
  const w = L.weightedAverage(list);
  const filtered = list.length !== state.purchases.length;
  box.innerHTML = `
    <p class="muted">${int(list.length)}${filtered ? ` of ${int(state.purchases.length)}` : ''} purchase${list.length === 1 ? '' : 's'} · ${rounds(w.rounds)} · ${money(w.totalCents)} paid${list.length ? ` · ${L.formatCpr(w.mills)}/rd average` : ''}</p>
    ${list.length ? list.map(purchaseCard).join('') : '<div class="card empty"><strong>No purchases match</strong>Try another caliber, or tap “Clear” under “More ways to find”.</div>'}`;
}

// --- Cost History
function historyControls() {
  const names = [...L.caliberNames(state.purchases, []).entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  const h = state.hist;
  if (h.caliber && !names.some(([k]) => k === h.caliber)) h.caliber = '';
  return `
    <div class="card filters" role="search" aria-label="Cost history filters">
      <div class="field full"><label for="h-caliber">Caliber</label><select id="h-caliber" data-hist="caliber"><option value="">All calibers</option>${names.map(([k, n]) => `<option value="${esc(k)}" ${h.caliber === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div class="field"><label for="h-from">From</label><input id="h-from" type="date" data-hist="from" value="${esc(h.from)}"></div>
      <div class="field"><label for="h-to">To</label><input id="h-to" type="date" data-hist="to" value="${esc(h.to)}"></div>
      <div class="field full"><label for="h-ship">Shipping</label><select id="h-ship" data-hist="shipping">
        <option value="" ${h.shipping === '' ? 'selected' : ''}>Any</option><option value="free" ${h.shipping === 'free' ? 'selected' : ''}>Free shipping only</option><option value="paid" ${h.shipping === 'paid' ? 'selected' : ''}>Paid shipping only</option></select></div>
      <div class="field full"><label for="h-sort">Sort by</label><select id="h-sort" data-hist="sort">${L.PURCHASE_SORTS.map(([v, t]) => `<option value="${v}" ${h.sort === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
      <button class="btn secondary full" data-action="clear-hist">Clear filters</button>
    </div>
    <div id="history-results" class="screen" aria-live="polite"></div>`;
}
function renderHistoryResults() {
  const h = state.hist;
  const filtered = L.sortPurchases(L.filterPurchases(state.purchases, { caliber: h.caliber, from: h.from, to: h.to, shipping: h.shipping }), h.sort);
  const w = L.weightedAverage(filtered);
  const bad = h.from && h.to && h.from > h.to;
  $('#history-results').innerHTML = `
    ${bad ? '<div class="banner warn" style="margin:0">“From” is after “To”, so nothing can match. Swap the dates.</div>' : ''}
    <div class="card summary">
      <span class="label">Weighted average per round</span>
      <span class="big">${L.formatCpr(w.mills)}</span>
      <div class="stats"><div class="stat"><span class="label">Total paid</span><strong>${money(w.totalCents)}</strong></div><div class="stat"><span class="label">Rounds</span><strong>${int(w.rounds)}</strong></div></div>
      <span class="label">${int(w.count)} purchase${w.count === 1 ? '' : 's'} in this view · combined total ÷ combined rounds</span>
    </div>
    ${filtered.length ? filtered.map(purchaseCard).join('') : `<div class="card empty"><strong>${state.purchases.length ? 'No purchases match these filters' : 'No purchases yet'}</strong>${state.purchases.length ? 'Try clearing a filter.' : 'Log one on the Purchases screen.'}</div>`}`;
}
function renderHistory() { $('#screen-history').innerHTML = historyControls(); renderHistoryResults(); }

// --- Inventory
function renderInventory() {
  const rows = invRows(); const tot = L.inventoryTotals(rows);
  const acts = [...state.adjustments].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
  $('#screen-inventory').innerHTML = `
    <div class="card summary">
      <span class="label">Total in stock</span>
      <span class="big">${int(tot.rounds)} <small style="font-size:16px;font-weight:600">rounds</small></span>
      <span class="label">${tot.calibers} caliber${tot.calibers === 1 ? '' : 's'} · est. value ${money(tot.valueCents)}</span>
    </div>
    <button class="btn primary block" data-action="new-adjust">Adjust rounds</button>
    ${rows.length ? rows.map((r) => `
      <article class="card ${r.onHand < 0 ? 'neg' : ''}">
        <div class="card-top"><h3>${esc(r.caliber)}</h3><span class="muted">${r.avgMills != null ? `avg ${L.formatCpr(r.avgMills)}/rd` : 'no purchases'}</span></div>
        <div class="big-num">${int(r.onHand)} <small>rounds on hand</small></div>
        ${r.onHand < 0 ? '<p class="err">More rounds were logged out than in. Add the missing purchase or a manual adjustment.</p>' : ''}
        <p class="breakdown">Purchased ${int(r.purchased)}${r.used ? ` · Used ${int(r.used)}` : ''} · Adjusted ${r.adjusted >= 0 ? '+' : '−'}${int(Math.abs(r.adjusted))}${r.valueCents ? ` · Est. value ${money(r.valueCents)}` : ''}</p>
        <button class="btn secondary block" data-action="new-adjust" data-cal="${esc(r.caliber)}">Adjust rounds</button>
      </article>`).join('') : '<div class="card empty"><strong>Nothing in stock yet</strong>Purchases are added to inventory automatically. Log one first, then use “Adjust rounds” to keep the count current.</div>'}
    ${acts.length ? `<details class="help adjlog" id="inv-log"${invLogOpen ? ' open' : ''}><summary>Adjustment log (${int(acts.length)})</summary>${acts.map((a) => `
      <article class="card">
        <div class="card-top"><span class="chip">${esc(a.caliber)}</span><span class="muted">${esc(fmtDate(a.date))}</span></div>
        <h3>${a.delta < 0 ? '−' : '+'}${rounds(Math.abs(a.delta))} <span class="muted">· ${a.type === 'used' ? 'used' : 'adjustment'}</span></h3>
        ${a.notes ? `<p class="notes">${esc(a.notes)}</p>` : ''}
        <div class="actions two"><button class="btn secondary" data-action="edit-adj" data-id="${esc(a.id)}">Edit</button><button class="btn danger" data-action="del-adj" data-id="${esc(a.id)}">Delete</button></div>
      </article>`).join('')}</details>` : ''}`;
}

// --- Search
function parseMaxCpr(s) {
  s = String(s).trim().replace(/^\$/, '');
  if (!s) return { ok: true, mills: null };
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return { ok: false };
  return { ok: true, mills: Math.round(parseFloat(s) * 1000) };
}
function searchControls() {
  const names = [...L.caliberNames(state.purchases, []).entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  const s = state.search;
  if (s.caliber && !names.some(([k]) => k === s.caliber)) s.caliber = '';
  return `
    <div id="stock-card"></div>
    <div class="card filters" role="search" aria-label="Search your ammo">
      <div class="field full"><label for="s-q">Search brand, product or caliber</label><input id="s-q" type="search" data-search="q" value="${esc(s.q)}" placeholder="e.g. 115gr or Federal" autocomplete="off" autocapitalize="none" enterkeyhint="search"></div>
      <div class="field"><label for="s-cal">Caliber</label><select id="s-cal" data-search="caliber"><option value="">All calibers</option>${names.map(([k, n]) => `<option value="${esc(k)}" ${s.caliber === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div class="field" data-field="maxCpr"><label for="s-cpr">Max $ / round</label><input id="s-cpr" type="text" inputmode="decimal" data-search="maxCpr" value="${esc(s.maxCpr)}" placeholder="e.g. 0.30"><p class="err" id="s-cpr-err" hidden>Enter a number like 0.30</p></div>
      <div class="field full"><label for="s-ship">Shipping</label><select id="s-ship" data-search="shipping"><option value="" ${s.shipping === '' ? 'selected' : ''}>Any</option><option value="free" ${s.shipping === 'free' ? 'selected' : ''}>Free shipping only</option><option value="paid" ${s.shipping === 'paid' ? 'selected' : ''}>Paid shipping only</option></select></div>
      <div class="field full"><label for="s-sort">Sort by</label><select id="s-sort" data-search="sort"><option value="cpr" ${s.sort === 'cpr' ? 'selected' : ''}>Lowest per round</option><option value="recent" ${s.sort === 'recent' ? 'selected' : ''}>Most recently bought</option><option value="name" ${s.sort === 'name' ? 'selected' : ''}>Name A–Z</option></select></div>
      <button class="btn secondary full" data-action="clear-search">Clear</button>
    </div>
    <p class="hint">Searches the purchases you’ve logged — prices are what <em>you</em> paid, delivered (shipping, tax and fees included). Filters apply to each purchase’s delivered cost per round.</p>
    <div id="search-results" class="screen" aria-live="polite"></div>`;
}
function renderStockCard() {
  const rows = invRows().filter((r) => r.onHand > 0); const tot = L.inventoryTotals(invRows());
  $('#stock-card').innerHTML = `<div class="card summary">
    <span class="label">Grand total in stock</span>
    <span class="big">${int(tot.rounds)} <small style="font-size:16px;font-weight:600">rounds</small></span>
    <span class="label">Est. value ${money(tot.valueCents)} · at your average delivered cost</span>
    ${rows.length ? `<div class="chips">${rows.map((r) => `<span class="chip">${esc(r.caliber)}: ${int(r.onHand)}</span>`).join('')}</div>` : ''}
  </div>`;
}
function renderSearchResults() {
  const s = state.search; const cap = parseMaxCpr(s.maxCpr);
  $('#s-cpr-err').hidden = cap.ok; $('#s-cpr').closest('.field').classList.toggle('invalid', !cap.ok);
  const stock = new Map(invRows().map((r) => [r.key, r.onHand]));
  const filtered = L.filterPurchases(state.purchases, { q: s.q.trim(), caliber: s.caliber, shipping: s.shipping, maxMills: cap.ok ? cap.mills : null });
  let groups = L.groupProducts(filtered);
  if (s.sort === 'recent') groups.sort((a, b) => b.latest.date.localeCompare(a.latest.date));
  else if (s.sort === 'name') groups.sort((a, b) => `${a.brand} ${a.product}`.localeCompare(`${b.brand} ${b.product}`));
  else groups.sort((a, b) => a.bestMills - b.bestMills || a.brand.localeCompare(b.brand));
  $('#search-results').innerHTML = !state.purchases.length
    ? '<div class="card empty"><strong>Nothing to search yet</strong>Log a purchase and it will show up here.</div>'
    : groups.length
      ? `<p class="muted">${int(groups.length)} product${groups.length === 1 ? '' : 's'} · ${int(filtered.length)} purchase${filtered.length === 1 ? '' : 's'}</p>` + groups.map((g) => {
        const free = g.purchases.filter(L.isFreeShipping).length; const inStock = stock.get(L.calKey(g.caliber)) ?? 0;
        return `<article class="card">
          <div class="card-top"><span class="chip">${esc(g.caliber)}</span><span class="muted">${int(Math.max(0, inStock))} ${esc(g.caliber)} in stock</span></div>
          <h3>${esc(g.brand)} · ${esc(g.product)}</h3>
          <div class="stats three">
            <div class="stat"><span class="label">Best</span><strong>${L.formatCpr(g.bestMills)}</strong></div>
            <div class="stat"><span class="label">Latest</span><strong>${L.formatCpr(g.latestMills)}</strong></div>
            <div class="stat"><span class="label">Avg</span><strong>${L.formatCpr(g.avg.mills)}</strong></div>
          </div>
          <p class="muted">${g.purchases.length} purchase${g.purchases.length === 1 ? '' : 's'} · ${rounds(g.avg.rounds)} total · best on ${esc(fmtDate(g.best.date))} · last bought ${esc(fmtDate(g.latest.date))}</p>
          <div>${free === g.purchases.length ? '<span class="chip ship">Free shipping every time</span>' : free ? `<span class="chip ship">Free shipping on ${free} of ${g.purchases.length}</span>` : '<span class="chip paid">Shipping paid every time</span>'}</div>
          <button class="btn secondary block" data-action="dup-purchase" data-id="${esc(g.latest.id)}">Log another purchase like this</button>
        </article>`;
      }).join('')
      : '<div class="card empty"><strong>No matches</strong>Loosen the search, caliber, price or shipping filters.</div>';
}
function renderSearch() {
  // Search = compare dealer prices. Your own rounds and past purchases live in the Inventory and Purchases tabs.
  state.searchMode = 'compare';
  $('#screen-search').innerHTML = '<div id="search-body" class="screen"></div>';
  compare.render($('#search-body')); compare.autoRefresh();
}

function render() { renderPurchases(); renderHistory(); renderInventory(); renderSearch(); }

// ---------- tabs ----------
function setTab(tab, { updateHash = true } = {}) {
  if (!TITLES[tab]) tab = 'purchases';
  state.tab = tab;
  for (const t of Object.keys(TITLES)) $(`#screen-${t}`).hidden = t !== tab;
  document.querySelectorAll('.tab').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === tab) || b.removeAttribute('aria-current'));
  document.querySelectorAll('.tab').forEach((b) => { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); });
  $('#screen-title').textContent = TITLES[tab];
  if (updateHash) history.replaceState(null, '', `#${tab}`);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => setTab(location.hash.slice(1), { updateHash: false }));

// ---------- purchase form ----------
function purchaseForm(p, { title, isNew }) {
  const plain = (c) => (c == null ? '' : L.centsToPlain(c));
  const v = p || {};
  return {
    title,
    body: `${caliberList()}
      ${field('date', 'Date', { type: 'date', value: v.date || today(), required: true })}
      ${caliberPicker(v.caliber || '')}
      <div class="grid2">${field('brand', 'Brand', { value: v.brand || '', required: true })}${field('product', 'Product name', { value: v.product || '', placeholder: 'FMJ 115gr', required: true })}</div>
      ${field('quantity', 'Quantity (rounds)', { inputmode: 'numeric', value: v.quantity ?? '', placeholder: '500', required: true })}
      <div class="grid2">
        ${field('subtotal', 'Item subtotal $', { inputmode: 'decimal', value: p ? plain(v.subtotalCents) : '', placeholder: '120.00', required: true })}
        ${field('discount', 'Discount $', { inputmode: 'decimal', value: p ? plain(v.discountCents) : '', placeholder: '0.00' })}
        ${field('shipping', 'Shipping paid $', { inputmode: 'decimal', value: p ? plain(v.shippingCents) : '', placeholder: '0 = free', required: true, hint: 'Enter 0 for “Free shipping”.' })}
        ${field('tax', 'Sales tax $', { inputmode: 'decimal', value: p ? plain(v.taxCents) : '', placeholder: '0.00' })}
      </div>
      ${field('otherFees', 'Other fees $', { inputmode: 'decimal', value: p ? plain(v.otherFeesCents) : '', placeholder: '0.00', hint: 'Hazmat, handling, FFL transfer, etc.' })}
      <div id="preview" class="preview" aria-live="polite"></div>
      ${field('notes', 'Notes (optional)', { rows: 3, value: v.notes || '' })}`,
    onInput() {
      const f = Object.fromEntries(new FormData($('#sheet-form')));
      const m = (k, req) => { const r = L.parseMoney(f[k]); return r.ok && (!r.blank || !req) ? r.cents : null; };
      const q = L.parseQuantity(f.quantity); const el = $('#preview'); if (!el) return;
      const rec = { subtotalCents: m('subtotal', true), discountCents: m('discount'), shippingCents: m('shipping', true), taxCents: m('tax'), otherFeesCents: m('otherFees') };
      if (!q.ok || Object.values(rec).includes(null)) { el.className = 'preview'; el.textContent = 'Total paid and cost per round appear as you fill this in'; return; }
      const total = L.totalPaidCents(rec);
      if (total < 0) { el.className = 'preview bad'; el.textContent = 'Discount is larger than the rest — total would be negative'; return; }
      el.className = 'preview';
      el.textContent = `Total paid ${money(total)} · ${L.formatCpr(L.costPerRoundMills(total, q.value))} per round${rec.shippingCents === 0 ? ' · Free shipping' : ''}`;
    },
    async onSubmit(raw) {
      const { errors, record } = L.validatePurchase(raw);
      if (!record) { showErrors(errors); return false; }
      const existing = isNew ? null : p;
      const rec = { ...record, id: existing?.id ?? uuid(), createdAt: existing?.createdAt ?? Date.now() };
      await DB.put('purchases', rec);
      upsert(state.purchases, rec); render();
      toast(existing ? 'Purchase updated — inventory adjusted automatically' : 'Purchase saved — added to inventory');
      return true;
    },
  };
}
const openPurchase = (cfg) => openSheet({ ...purchaseForm(cfg.p, cfg), saveLabel: 'Save purchase' });

// ---------- adjustment form ----------
function openAdjust({ kind = 'remove', caliber = '', editing = null }) {
  const e = editing;
  if (e) kind = e.delta < 0 ? 'remove' : 'add'; // older "used" entries open as a plain removal
  const seg = (val, label) => `<input type="radio" id="k-${val}" name="kind" value="${val}" ${kind === val ? 'checked' : ''}><label for="k-${val}">${label}</label>`;
  openSheet({
    title: e ? 'Edit adjustment' : 'Adjust rounds',
    saveLabel: 'Save',
    body: `${caliberList()}
      <div class="field"><label>What happened</label><div class="seg two" role="radiogroup">${seg('remove', 'Remove rounds')}${seg('add', 'Add rounds')}</div></div>
      ${field('date', 'Date', { type: 'date', value: e?.date || today(), required: true })}
      ${caliberPicker(e?.caliber || caliber)}
      ${field('rounds', 'Rounds', { inputmode: 'numeric', value: e ? Math.abs(e.delta) : '', placeholder: '100', required: true })}
      <div id="preview" class="preview" aria-live="polite"></div>
      ${field('notes', 'Notes (optional)', { rows: 2, value: e?.notes || '', placeholder: 'Range day, gift, recount…' })}`,
    onInput() {
      const f = Object.fromEntries(new FormData($('#sheet-form'))); const el = $('#preview'); if (!el) return;
      const key = L.calKey(f.caliber); const row = invRows().find((r) => r.key === key);
      let have = row ? row.onHand : 0;
      if (e && L.calKey(e.caliber) === key) have -= e.delta;
      const n = parseInt(String(f.rounds).replace(/\D/g, ''), 10);
      el.className = 'preview';
      if (!key) { el.textContent = 'Pick a caliber to see what’s on hand'; return; }
      const after = Number.isFinite(n) ? have + (f.kind === 'add' ? n : -n) : null;
      el.textContent = `${f.caliber.trim()} on hand: ${int(have)}${after != null ? ` → ${int(after)}` : ''}`;
      if (after != null && after < 0) el.classList.add('bad');
    },
    async onSubmit(raw) {
      const digits = String(raw.rounds ?? '').trim().replace(/^[+-]/, '');
      const input = { date: raw.date, caliber: raw.caliber, notes: raw.notes, type: 'adjust', rounds: raw.kind === 'remove' ? `-${digits}` : digits };
      const { errors, record } = L.validateAdjustment(input, state.purchases, state.adjustments, e?.id ?? null);
      if (!record) { showErrors(errors); return false; }
      const rec = { ...record, id: e?.id ?? uuid(), createdAt: e?.createdAt ?? Date.now() };
      await DB.put('adjustments', rec); upsert(state.adjustments, rec); render();
      toast('Inventory updated');
      return true;
    },
  });
}

// ---------- backup / import / help ----------
const csvName = () => `ammo-cost-log-${today()}.csv`;
const csvText = () => L.toCsv(state.purchases, state.adjustments);

async function doExport(share) {
  if (!state.purchases.length && !state.adjustments.length) { toast('Nothing to export yet'); return; }
  const text = csvText(); const name = csvName();
  try {
    if (share) {
      const file = new File([text], name, { type: 'text/csv' });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Ammo Cost Log backup' }); }
      else { toast('Sharing files isn’t supported here — use Export instead'); return; }
    } else {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    await DB.setMeta('lastExport', new Date().toISOString());
    toast('Backup file created'); refreshBackupLine();
  } catch (err) { if (err?.name !== 'AbortError') toast(`Export failed: ${err.message}`); }
}

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([L.csvTemplate(today())], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: 'brass-tacks-import-template.csv' });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast('Template downloaded');
}

async function refreshBackupLine() {
  const el = $('#backup-line'); if (!el) return;
  const t = await DB.getMeta('lastExport').catch(() => null);
  el.textContent = t ? `Last backup file created: ${new Date(t).toLocaleString()}` : 'You haven’t exported a backup yet.';
}

function renderImportErrors(res) {
  const el = $('#import-result'); if (!el) return;
  if (res.fatal) { el.innerHTML = `<div class="errbox"><strong>Nothing was imported.</strong><p>${esc(res.fatal)}</p></div>`; return; }
  const shown = res.errors.slice(0, 40);
  el.innerHTML = `<div class="errbox"><strong>Nothing was imported — ${res.errors.length} problem${res.errors.length === 1 ? '' : 's'} found.</strong>
    <p>Fix these in your CSV (rows are numbered as in a spreadsheet, header = row 1), then import again:</p>
    <ul class="errlist">${shown.map((e) => `<li><b>Row ${e.row}:</b> ${esc(e.message)}</li>`).join('')}</ul>
    ${res.errors.length > shown.length ? `<p>…and ${res.errors.length - shown.length} more.</p>` : ''}</div>`;
}

async function handleImport(file) {
  const el = $('#import-result'); el.innerHTML = '';
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) { el.innerHTML = '<div class="errbox"><strong>Nothing was imported.</strong><p>That file is over 10 MB. Split it into smaller CSV files.</p></div>'; return; }
  let text; try { text = await file.text(); } catch { el.innerHTML = '<div class="errbox"><strong>Could not read that file.</strong><p>Re-select it, or save it again as CSV.</p></div>'; return; }
  const res = L.importCsv(text);
  if (res.fatal || res.errors.length) { renderImportErrors(res); return; }
  const replace = $('#import-replace').checked;
  const n = res.purchases.length + res.adjustments.length;
  if (!n) { el.innerHTML = '<div class="errbox"><strong>Nothing to import.</strong><p>The file has a header row but no data rows.</p></div>'; return; }
  const msg = replace
    ? `Replace ALL data on this device with ${res.purchases.length} purchases and ${res.adjustments.length} usage/adjustment entries from this file?`
    : `Import ${res.purchases.length} purchases and ${res.adjustments.length} usage/adjustment entries? Rows whose id already exists will update that record instead of duplicating it.`;
  if (!confirm(msg)) return;
  await DB.bulkImport(res.purchases, res.adjustments, replace);
  Object.assign(state, await DB.loadAll()); render();
  el.innerHTML = `<div class="okbox">Imported ${res.purchases.length} purchases and ${res.adjustments.length} usage/adjustment entries.</div>`;
  toast('Import complete');
}

function openData() {
  openSheet({
    title: 'Data & Help',
    body: `
      <p class="sect">Backup &amp; transfer</p>
      <p class="muted">Your records live only in this browser on this device. Export a CSV regularly — it’s your backup, and how you move to a new phone.</p>
      <p class="muted" id="backup-line"></p>
      <div class="row"><button type="button" class="btn primary" data-action="export">Export CSV</button><button type="button" class="btn secondary" data-action="share">Share / Save to Files</button></div>
      <p class="sect">Import CSV</p>
      <p class="muted">Add past purchases or update your inventory from a spreadsheet. Download the template, fill it in (one row per purchase; use an <b>adjustment</b> row to set starting stock or fix a count), delete the two example rows, then choose the file below.</p>
      <div class="row"><button type="button" class="btn secondary" data-action="template">Download template</button></div>
      <label class="check"><input type="checkbox" id="import-replace"> Replace everything on this device</label>
      <input type="file" id="import-file" accept=".csv,text/csv,text/plain" aria-label="Choose CSV file to import">
      <div id="import-result" aria-live="polite"></div>
      <p class="hint">Columns: ${esc(L.CSV_COLUMNS.join(', '))}. Dollar amounts as 12.34. Leaving out the <b>id</b> column imports as new records; keeping it makes re-imports safe (no duplicates).</p>
      <p class="sect">Add to iPhone Home Screen</p>
      <details class="help" open><summary>Install steps</summary>
        <ol><li>Open this page in <b>Safari</b> (it must be Safari, not an in-app browser).</li>
        <li>Tap the <b>Share</b> button (square with an up arrow).</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
        <li>Leave “Open as Web App” on, tap <b>Add</b>. Launch it from the new icon.</li>
        <li>Open it once while online so it can cache itself — after that it works offline.</li></ol>
      </details>
      <details class="help"><summary>Privacy &amp; storage</summary>
        <ul><li>No accounts, no tracking, no data leaves your phone unless you export a file.</li>
        <li>Deleting the Home Screen icon or clearing Safari website data erases your records — export first.</li>
        <li>The Home Screen copy and the Safari tab keep <b>separate</b> data on iPhone. Pick one to use; use CSV to copy between them.</li></ul>
      </details>
      <p class="sect">Danger zone</p>
      <button type="button" class="btn danger" data-action="delete-all">Delete all data on this device</button>`,
  });
  refreshBackupLine();
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const tabBtn = e.target.closest('[data-tab]'); if (tabBtn) { setTab(tabBtn.dataset.tab); return; }
  const b = e.target.closest('[data-action]'); if (!b) return;
  const id = b.dataset.id; const find = (arr) => arr.find((r) => r.id === id);
  try {
    switch (b.dataset.action) {
      case 'open-data': openData(); break;
      case 'open-settings': settings.open(); break;
      case 'new-purchase': openPurchase({ p: null, title: 'Log purchase', isNew: true }); break;
      case 'edit-purchase': openPurchase({ p: find(state.purchases), title: 'Edit purchase', isNew: false }); break;
      case 'dup-purchase': openPurchase({ p: { ...find(state.purchases), date: today() }, title: 'Duplicate purchase', isNew: true }); break;
      case 'del-purchase': {
        const p = find(state.purchases); if (!p) break;
        const row = invRows().find((r) => r.key === L.calKey(p.caliber));
        const after = (row?.onHand ?? 0) - p.quantity;
        if (!confirm(`Delete ${p.brand} ${p.product} (${rounds(p.quantity)}, ${money(L.totalPaidCents(p))})?\n\nYour ${p.caliber} inventory drops by ${int(p.quantity)}${after < 0 ? ` and goes negative (${int(after)})` : ''}. This can’t be undone.`)) break;
        await DB.remove('purchases', id); state.purchases = state.purchases.filter((r) => r.id !== id); render(); toast('Purchase deleted'); break;
      }
      case 'new-adjust': openAdjust({ kind: 'remove', caliber: b.dataset.cal || '' }); break;
      case 'edit-adj': openAdjust({ editing: find(state.adjustments) }); break;
      case 'del-adj': {
        const a = find(state.adjustments); if (!a || !confirm(`Delete this adjustment entry (${a.delta > 0 ? '+' : ''}${int(a.delta)} ${a.caliber})? Inventory will change by ${a.delta > 0 ? '−' : '+'}${int(Math.abs(a.delta))}.`)) break;
        await DB.remove('adjustments', id); state.adjustments = state.adjustments.filter((r) => r.id !== id); render(); toast('Entry deleted'); break;
      }
      case 'clear-plog': state.plog = { ...PLOG_DEFAULT }; state.plogOpen = true; renderPurchases(); break;
      case 'clear-hist': state.hist = { caliber: '', from: '', to: '', shipping: '', sort: 'newest' }; renderHistory(); break;
      case 'clear-search': state.search = { q: '', caliber: '', maxCpr: '', shipping: '', sort: 'cpr' }; renderSearch(); break;
      case 'export': doExport(false); break;
      case 'share': doExport(true); break;
      case 'template': downloadTemplate(); break;
      case 'delete-all':
        if (confirm('Delete ALL purchases and usage entries on this device? Export a CSV first if you want a backup.') && confirm('Really delete everything? This cannot be undone.')) {
          await DB.clearAll(); state.purchases = []; state.adjustments = []; render(); closeSheet(); toast('All data deleted');
        }
        break;
    }
  } catch (err) { console.error(err); toast(`Something went wrong: ${err.message || err}`); }
});

document.addEventListener('input', (e) => {
  const h = e.target.dataset?.hist; if (h) { state.hist[h] = e.target.value; renderHistoryResults(); }
  const pl = e.target.dataset?.plog; if (pl) { state.plog[pl] = e.target.value; renderPurchaseResults(); }
});
document.addEventListener('change', (e) => {
  if (e.target.dataset?.smode) { state.searchMode = e.target.dataset.smode; renderSearch(); return; }
  if (e.target.id === 'import-file') { handleImport(e.target.files[0]).catch((err) => toast(`Import failed: ${err.message}`)).finally(() => { e.target.value = ''; }); }
  const h = e.target.dataset?.hist; if (h) { state.hist[h] = e.target.value; renderHistoryResults(); }
  const s = e.target.dataset?.search; if (s) { state.search[s] = e.target.value; renderSearchResults(); }
});

// ---------- boot ----------
async function boot() {
  await install.requireHomeScreen(); // iPhone in a Safari tab: explain how to add the app to the Home Screen first
  try {
    Object.assign(state, await DB.loadAll());
    await settings.load();
    await profile.load();
    await compare.load();
    await compare.pruneOld();
    navigator.storage?.persist?.().catch(() => {});
  } catch (err) {
    const f = $('#fatal'); f.hidden = false;
    f.textContent = `Local storage isn’t available (${err.message}). Records can’t be saved in this browsing mode. Open the app in normal (non-private) Safari or from the Home Screen icon.`;
  }
  // Updates: checked the moment the app opens (and whenever you come back to it). A new version that is ready before
  // you've unlocked just loads; after that a small "Update" bar appears instead, so you're never thrown out mid-use.
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller; let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      if (!appReady) { reloading = true; location.reload(); return; }
      if ($('#update-bar')) return;
      const bar = document.createElement('div'); bar.id = 'update-bar'; bar.setAttribute('role', 'status');
      bar.innerHTML = '<span>New version ready</span><button type="button" class="btn primary">Update</button>';
      bar.querySelector('button').addEventListener('click', () => { reloading = true; location.reload(); });
      document.body.appendChild(bar);
    });
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      const check = () => reg.update().catch(() => {});
      check();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      setInterval(check, 30 * 60000);
    }).catch((err) => console.warn('Offline cache unavailable:', err));
  }
  setTab(location.hash.slice(1) || state.settings.startTab || 'purchases', { updateHash: false });
  const hadPin = !!(await DB.getMeta('pin').catch(() => null));
  if (!hadPin) profile.showSplash(); // no PIN: logo + "Welcome, Name" while the app loads (also hinted before first paint)
  else $('#splash').hidden = true;
  await settings.requireUnlock(); // PIN is asked only here — i.e. when the app is opened fresh
  await menu.requireTerms();     // first open (or changed terms): short summary + agree
  const onboarded = await profile.requireProfile(); // until a username + PIN exist
  render();
  if (onboarded) $('#splash').hidden = true; else if (!hadPin) await profile.endSplash();
  document.body.classList.remove('booting');
  appReady = true;
}
boot();
