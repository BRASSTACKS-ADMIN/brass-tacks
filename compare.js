// "Compare sites" view: the dealers a person has switched on, the hourly saved prices, and cost-per-round comparison.
// Prices are scraped item prices; shipping/tax are ESTIMATED from the rules you save for each site.
import * as L from './lib.js';
import * as DB from './db.js';
import { DEALERS, PAPERWORK } from './catalog.js';
import { EMAILS, DATA_BASE } from './config.js';
import * as FB from './feedback-spec.js';
import { safeLink, looksTooCheap } from './links.js';
import * as SN from './snapshot.js';

export function initCompare(ctx) {
  const { state, $, esc, int, rounds, money, fmtDate, uuid, toast, openSheet, closeSheet, showErrors, field } = ctx;
  state.sites ??= []; state.listings ??= []; state.proxy ??= null; state.recent ??= []; state.snaps ??= {};
  state.cmp = { caliber: '', want: '1000', maxCpr: '', ship: '', showAll: false, q: '', docs: '', maxShip: '', freeAt: '', ffl: '', casing: '', brand: '', view: 'cards' };

  let root = null; 
  // Sections the person opened or closed stay that way when results re-render (e.g. after a search finishes).
  const detState = {};
  const isOpen = (id, dflt) => (id in detState ? detState[id] : dflt) ? ' open' : '';
  document.addEventListener('click', (e) => { const sm = e.target.closest?.('details[data-keep] > summary'); if (sm) detState[sm.parentElement.id] = !sm.parentElement.open; });
  const isoOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const when = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const plain = (c) => L.centsToPlain(c);
  const deltaMills = (m) => `${m >= 0 ? '+' : '−'}$${(Math.abs(m) / 1000).toFixed(3)}`;
  // Every link that leaves the app goes through safeLink(): only the dealer's own website, https/http only.
  const homesOf = (s, extra) => [s?.homeUrl, ...(s?.urls || []), extra].filter(Boolean);
  const linkFor = (l, s) => safeLink(l?.url, homesOf(s, l?.pageUrl)) || safeLink(s?.homeUrl, homesOf(s));
  const openBtn = (lk, label = 'Open on site') => (lk
    ? `<a class="btn secondary hostbtn" href="${esc(lk.href)}" target="_blank" rel="noopener noreferrer" data-host="${esc(lk.host)}">${esc(label)} ↗<small class="hostline">${esc(lk.host)}</small></a>`
    : '<span class="chip warn">Link unavailable</span>');
  const copyBtn = (lk) => (lk ? `<button type="button" class="btn secondary" data-cmp="copy" data-url="${esc(lk.href)}">Copy link</button>` : '');
  const tryHtml = (fn, fallback = '') => { try { return fn(); } catch (e) { console.error(e); return fallback; } };
  const parseCap = (s) => { s = String(s).trim().replace(/^\$/, ''); if (!s) return { ok: true, mills: null }; return /^(\d+\.?\d*|\.\d+)$/.test(s) ? { ok: true, mills: Math.round(parseFloat(s) * 1000) } : { ok: false }; };
  const wantRounds = () => { const n = parseInt(String(state.cmp.want).replace(/[^\d]/g, ''), 10); return n >= 1 ? n : 1000; };

  // Standard dealers: tax comes from the sheet ('no' → 0%, 'yes' → your rate in Settings) until you edit the site yourself.
  const eff = (s) => (s.taxAuto ? { ...s, taxBps: s.catalogTax === 'yes' ? (state.settings?.taxBps ?? 0) : 0 } : s);
  const shipKnown = (s) => s.shipSet !== false;
  const fflState = (s) => (s.ffl === 'yes' || s.ffl === 'no' ? s.ffl : s.paperwork ? 'yes' : 'unknown');
  const centsOf = (str) => { const r = L.parseMoney(str); return r.ok && !r.blank ? r.cents : null; };
  const updateLink = (s) => (!shipKnown(s) || fflState(s) === 'unknown' ? `<button type="button" class="linkbtn" data-cmp="update-dealer" data-id="${esc(s.id)}">Update dealer</button>` : '');
  const docsGroup = (s) => (s.paperwork === 'upload' ? 'upload' : s.paperwork === 'email' ? 'email' : s.paperwork ? 'other' : '');

  // ---------- saved hourly prices (published by the crawler; read-only, shared by everyone) ----------
  const SNAP_FRESH_MS = 10 * 60000;
  const snapOf = (e) => (e.derived ??= SN.toListings(e.snap, state.sites));
  const dropDerived = () => { for (const e of Object.values(state.snaps)) e.derived = null; };
  /** The saved hourly prices for the dealers switched on (nothing else is ever shown). */
  function allListings() {
    const extra = []; const have = new Set(state.listings.map((l) => `${l.siteId}|${l.url}`));
    for (const e of Object.values(state.snaps)) { if (!e.snap) continue; for (const l of snapOf(e).listings) if (!have.has(`${l.siteId}|${l.url}`)) extra.push(l); }
    return extra.length ? state.listings.concat(extra) : state.listings;
  }
  async function ensureSnap(force = false) {
    const cal = state.cmp.caliber; if (!cal || !DATA_BASE) return;
    for (const k of Object.keys(state.snaps)) if (k !== cal) delete state.snaps[k]; // only the picked caliber is held in memory
    const e = (state.snaps[cal] ??= { snap: null, at: 0, loading: false, failed: false });
    if (e.loading || (!force && e.snap && Date.now() - e.at < SNAP_FRESH_MS)) return;
    e.loading = true; tryHtml(renderSnapLine);
    try {
      const j = await SN.loadCaliber(DATA_BASE, cal);
      if (j) { e.snap = j; e.derived = null; e.failed = false; e.offline = false; e.at = Date.now(); DB.setMeta('lastSnap', { cal, snap: j }).catch(() => {}); } // keeps only the most recent caliber for offline use
      else if (!e.snap) {
        const last = await DB.getMeta('lastSnap').catch(() => null);
        if (last?.cal === cal && last.snap?.caliber === cal) { e.snap = last.snap; e.derived = null; e.offline = true; e.failed = false; } else e.failed = true;
        e.at = Date.now();
      } else e.at = Date.now();
    }
    catch (err) { console.error(err); if (!e.snap) e.failed = true; }
    finally { e.loading = false; tryHtml(renderSnapLine); if (root?.isConnected && $('#cmp-results')) { fillBrands(); safeResults(); } }
  }
  function renderSnapLine() {
    const el = $('#cmp-snap'); if (!el) return;
    const cal = state.cmp.caliber; const e = cal ? state.snaps[cal] : null;
    if (!cal) { el.innerHTML = '<p class="hint">Pick a caliber to see the latest saved prices for it.</p>'; return; }
    if (!e || e.loading && !e.snap) { el.innerHTML = '<p class="hint">Loading saved prices…</p>'; return; }
    if (!e.snap) { el.innerHTML = '<p class="hint">No saved prices for this caliber yet.</p>'; return; }
    const { info } = snapOf(e);
    el.innerHTML = info.dealers ? `<p class="hint${Date.now() - (Date.parse(e.snap.updated) || e.at) > 6 * 3600000 ? ' warn-text' : ''}">${e.offline ? 'Offline copy' : 'Saved prices'} from ${info.dealers} dealer${info.dealers === 1 ? '' : 's'} · updated ${esc(SN.ago(Date.parse(e.snap.updated) || e.at))}. Only in-stock items are listed. Prices can change — the dealer’s page is the final word.</p>`
      : '<p class="hint">No saved prices for the dealers you turned on. Turn on more under “Dealers”.</p>';
  }

  // ---------- derived data ----------
  function compute() {
    const sites = new Map(state.sites.map((s) => [s.id, s]));
    const f = state.cmp; const cap = parseCap(f.maxCpr); const want = wantRounds(); const maxShip = centsOf(f.maxShip); const freeAt = centsOf(f.freeAt);
    const rows = []; const review = [];
    for (const l of allListings()) {
      const site0 = sites.get(l.siteId);
      if (!site0 || !site0.enabled) continue;
      const site = eff(site0);
      if (f.docs && docsGroup(site0) !== f.docs) continue;
      const r = l.override?.rounds ?? l.rounds;
      const cal = l.override?.caliber ? L.caliberCanon(l.override.caliber) : l.caliber;
      if (f.q && !`${l.name} ${site.name}`.toLowerCase().includes(f.q.toLowerCase().trim())) continue;
      if (!r || !cal) { if (l.fromSnapshot) continue; review.push({ l, site, missing: !r && !cal ? 'rounds and caliber' : !r ? 'rounds per pack' : 'caliber' }); continue; }
      if (l.inStock === false) continue; // only in-stock items are ever shown
      if (f.caliber && cal !== f.caliber) continue;
      if (f.casing && !L.casingMatches(f.casing, L.casingOf(l))) continue;
      if (f.brand && L.brandOf(l) !== f.brand) continue;
      const est = L.estimateOrder({ priceCents: l.priceCents, rounds: r }, site, want);
      if (cap.ok && cap.mills != null && est.mills > cap.mills) continue;
      const known = shipKnown(site0);
      if (f.ship === 'unknown' ? known : false) continue;
      if (f.ship === 'free' && !(known && est.freeShipping)) continue;
      if (f.ship === 'paid' && !(known && !est.freeShipping)) continue;
      if (maxShip != null && !(known && est.shippingCents <= maxShip)) continue;
      if (freeAt != null) { const th = known ? (site.shippingFlatCents === 0 ? 0 : site.freeOverCents) : null; if (th == null || th > freeAt) continue; }
      if (f.ffl && fflState(site0) !== f.ffl) continue;
      rows.push({ l, site, cal, rounds: r, est });
    }
    return { rows, review, cap, want };
  }
  function fillBrands() {
    const bs = allBrands(); if (state.cmp.brand && !bs.includes(state.cmp.brand)) state.cmp.brand = '';
    const sel = $('#c-brand'); if (sel) sel.innerHTML = `<option value="">Any brand</option>${bs.map((b) => `<option value="${esc(b)}" ${state.cmp.brand === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}`;
  }
  // brands seen in saved listings for the chosen caliber (so the list only offers what can match)
  const allBrands = () => {
    const sites = new Map(state.sites.map((s) => [s.id, s]));
    const set = new Set();
    for (const l of allListings()) {
      if (!sites.get(l.siteId)?.enabled) continue;
      const c = l.override?.caliber ? L.caliberCanon(l.override.caliber) : l.caliber;
      if (state.cmp.caliber && c !== state.cmp.caliber) continue;
      const b = L.brandOf(l); if (b) set.add(b);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  };
  const ownAvg = (cal) => { const ps = state.purchases.filter((p) => L.caliberCanon(p.caliber) === cal); return ps.length ? L.weightedAverage(ps) : null; };

  // ---------- rendering ----------
  function infoChips(s) {
    const out = [];
    if (s.paperwork && PAPERWORK[s.paperwork]) out.push(`<span class="chip">${esc(PAPERWORK[s.paperwork])}</span>`);
    if (s.catalogTax === 'no') out.push('<span class="chip ship">No tax at checkout</span>');
    else if (s.catalogTax === 'yes') out.push('<span class="chip paid">Charges tax</span>');
    if (s.warn) out.push(`<span class="chip warn">⚠ ${esc(s.warn)}</span>`);
    const ff = fflState(s);
    if (!s.paperwork && ff === 'yes') out.push('<span class="chip">FFL03+COE required</span>');
    else if (ff === 'no') out.push('<span class="chip ship">No FFL03 needed</span>');
    else if (ff === 'unknown') out.push('<span class="chip warn">FFL03 unknown</span>');
    if (s.shipSet === false) out.push('<span class="chip warn">Shipping unknown</span>');
    return out.join(' ');
  }
  function siteCard(s) {
    const e = eff(s);
    const rule = `Shipping ${s.shipSet === false ? 'unknown' : money(s.shippingFlatCents)}${s.freeOverCents != null ? ` · free over ${money(s.freeOverCents)}` : ''} · tax ${(e.taxBps / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
    return `<article class="card sitebox ${s.enabled ? '' : 'paused'}">
      <div class="card-top"><h3>${esc(s.name)}</h3></div>
      <div>${infoChips(s)} ${updateLink(s)}</div>
      <p class="breakdown">${esc(rule)} (used for estimates)</p>
      <div class="actions"><button class="btn secondary" data-cmp="site-edit" data-id="${esc(s.id)}">Edit</button><button class="btn secondary" data-cmp="site-toggle" data-id="${esc(s.id)}">Hide</button></div>
      ${tryHtml(() => openBtn(safeLink(s.homeUrl, homesOf(s)), 'Open site'))}
      <button class="btn danger" data-cmp="site-del" data-id="${esc(s.id)}">Delete site</button>
    </article>`;
  }

  function render(container) {
    root = container ?? root; if (!root) return;
    const f = state.cmp;
    if (f.caliber && !L.ALL_CALIBERS.includes(f.caliber)) f.caliber = '';
    const brands = allBrands(); if (f.brand && !brands.includes(f.brand)) f.brand = '';
    const calOpts = (list) => list.map((c) => `<option value="${esc(c)}" ${f.caliber === c ? 'selected' : ''}>${esc(c)}</option>`).join('');
    const calSelect = `<option value="">Pick a caliber…</option>${Object.entries(L.CALIBER_GROUPS).map(([g, list]) => `<optgroup label="${g}">${calOpts(list)}</optgroup>`).join('')}`;
    root.innerHTML = `
      <div class="row"><button class="btn primary" data-cmp="dealers">Dealers</button></div>
      <button class="btn secondary" data-cmp="suggest">Suggest a dealer</button>
      <details class="help" id="cmp-ca" data-keep${isOpen('cmp-ca', false)}><summary>Buying in California? Read this first</summary><div class="screen" style="padding-bottom:12px">
        <p class="muted">California law (Prop 63 / SB 1235) has required ammo bought from out of state to be shipped to a <b>California-licensed ammunition vendor or FFL</b>, with a background check at pickup, and many dealers won’t ship to a California home address. Court rulings have gone back and forth, so the rules can change quickly. Before you pay, confirm on the dealer’s checkout page that they’ll ship to your delivery option, and check the California DOJ Bureau of Firearms site. Prices here don’t include a local dealer’s transfer or background-check fee. This is general information, not legal advice.</p>
        <p class="muted">Staying safe: be careful with any price that looks too good, with sites that only take wire, Zelle, crypto or gift cards, and with sites that show no phone number or business address. Use a credit card where you can. Use the Update dealer link on a dealer to report a problem.</p>
      </div></details>
      <details class="help" id="cmp-sites" data-keep${isOpen('cmp-sites', !state.sites.length)}><summary>Your sites (${state.sites.filter((s) => s.enabled).length} on)</summary>
        <div class="screen" style="padding-bottom:12px">
          ${state.sites.some((s) => s.enabled) ? state.sites.filter((s) => s.enabled).map(siteCard).join('') : '<p class="muted" style="padding-bottom:8px">No sites turned on. Tap <b>Dealers</b> to pick from the standard list. Hidden dealers keep their saved rules.</p>'}
          <button class="btn secondary" data-cmp="proxy">Proxy settings</button>
        </div>
      </details>
      <div id="cmp-recent"></div>
      <div class="card filters" role="search" aria-label="Compare filters">
        <div class="field full"><label for="c-q">Search listings</label><input id="c-q" type="search" data-cmpf="q" value="${esc(f.q)}" placeholder="brand, grain, site…" autocapitalize="none" autocomplete="off"></div>
        <div class="field"><label for="c-cal">Caliber</label><select id="c-cal" data-cmpf="caliber">${calSelect}</select></div>
        <div class="field"><label for="c-casing">Casing</label><select id="c-casing" data-cmpf="casing">${[['', 'Any'], ['brass', 'Brass only'], ['steel', 'Steel only'], ['aluminum', 'Aluminum only'], ['nosteel', 'No steel'], ['nobrass', 'No brass'], ['noalum', 'No aluminum']].map(([v, t]) => `<option value="${v}" ${f.casing === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="field"><label for="c-brand">Brand</label><select id="c-brand" data-cmpf="brand"><option value="">Any brand</option>${brands.map((b) => `<option value="${esc(b)}" ${f.brand === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
        <div class="field"><label for="c-want">Order size (rounds)</label><input id="c-want" type="text" inputmode="numeric" data-cmpf="want" value="${esc(f.want)}"></div>
        <div class="field" data-field="cmpcap"><label for="c-cpr">Max $ / round</label><input id="c-cpr" type="text" inputmode="decimal" data-cmpf="maxCpr" value="${esc(f.maxCpr)}" placeholder="e.g. 0.30"><p class="err" id="c-cpr-err" hidden>Enter a number like 0.30</p></div>
        <div class="field"><label for="c-ship">Shipping (at this order size)</label><select id="c-ship" data-cmpf="ship"><option value="" ${f.ship === '' ? 'selected' : ''}>Any</option><option value="free" ${f.ship === 'free' ? 'selected' : ''}>Free shipping only</option><option value="paid" ${f.ship === 'paid' ? 'selected' : ''}>Paid shipping only</option><option value="unknown" ${f.ship === 'unknown' ? 'selected' : ''}>Shipping unknown</option></select></div>
        <div class="field"><label for="c-maxship">Max shipping $</label><input id="c-maxship" type="text" inputmode="decimal" data-cmpf="maxShip" value="${esc(f.maxShip)}" placeholder="e.g. 10"></div>
        <div class="field"><label for="c-freeat">Free shipping at or under $</label><input id="c-freeat" type="text" inputmode="decimal" data-cmpf="freeAt" value="${esc(f.freeAt)}" placeholder="e.g. 199"></div>
        <div class="field full"><label for="c-ffl">FFL03 + COE</label><select id="c-ffl" data-cmpf="ffl"><option value="" ${f.ffl === '' ? 'selected' : ''}>Any</option><option value="yes" ${f.ffl === 'yes' ? 'selected' : ''}>Required</option><option value="no" ${f.ffl === 'no' ? 'selected' : ''}>Not required</option><option value="unknown" ${f.ffl === 'unknown' ? 'selected' : ''}>Unknown</option></select></div>
        <div class="field full"><label for="c-docs">FFL03 paperwork</label><select id="c-docs" data-cmpf="docs"><option value="" ${f.docs === '' ? 'selected' : ''}>Any</option><option value="upload" ${f.docs === 'upload' ? 'selected' : ''}>Upload on the dealer’s site</option><option value="email" ${f.docs === 'email' ? 'selected' : ''}>Email copy</option><option value="other" ${f.docs === 'other' ? 'selected' : ''}>Account / phone / contact first</option></select></div>
        <div class="field full"><label for="c-view">How to show results</label><select id="c-view" data-cmpf="view"><option value="cards" ${f.view !== 'list' ? 'selected' : ''}>Cards (full detail)</option><option value="list" ${f.view === 'list' ? 'selected' : ''}>Compact list (easy scrolling)</option></select></div>
        <label class="check full"><input type="checkbox" data-cmpf="showAll" ${f.showAll ? 'checked' : ''}> Show every listing, not just the best per site</label>
      </div>
      <p class="hint">Casing and brand are read from each product’s title. If a dealer doesn’t say, the listing counts as “not stated”: “Brass only” hides it, “No steel” keeps it. Check the dealer’s page before you buy.</p>
      <p class="hint">Estimates = scraped price × packs needed for your order size + each site’s saved shipping rule + tax rate. Real checkout totals can differ (promos, state tax rules, hazmat fees) — confirm at checkout.</p>
      <div id="cmp-snap" aria-live="polite"></div>
      <div id="cmp-results" class="screen" aria-live="polite"></div>`;
    tryHtml(renderRecent); tryHtml(renderSnapLine); safeResults(); ensureSnap();
  }
  function safeResults() {
    try { renderResults(); } catch (e) {
      console.error(e);
      const el = $('#cmp-results'); if (el) el.innerHTML = '<div class="card empty"><strong>Couldn’t show results</strong>Something in the saved prices looks off. Pick the caliber again, or check back after the next hourly update.</div>';
    }
  }

  /** One compact line per offer, for quick scrolling. The whole row opens the dealer's page. */
  function offerRow(r, rank) {
    const { l, site, est } = r; const lk = linkFor(l, site);
    const b = L.brandOf(l), g = L.grainOf(l), c = L.casingOf(l);
    const tags = [b, g ? `${g} gr` : null, c ? L.CASING_LABEL[c] : null, `${int(r.rounds)} rds/pack`].filter(Boolean).map(esc).join(' · ');
    const inner = `${thumbImg(l, 'row')}<span class="l-main"><b class="l-name">${esc(l.name)}</b><small class="l-tags">${tags}</small><small class="l-site">${logo(site)}${esc(site.name)}${l.inStock === true ? '' : ' · stock not stated'}${l.old ? ' · older price' : ''}${shipKnown(site) ? '' : ' · shipping unknown'}${looksTooCheap(l.priceCents * 10 / r.rounds) ? ' · ⚠ unusually low' : ''}</small></span><span class="l-price"><b class="${rank === 0 && !bait(r) ? 'good' : ''}">${L.formatCpr(est.mills)}</b><small>/rd</small><small>${money(est.totalCents)}</small></span>`;
    return lk ? `<a class="lrow ${rank === 0 && !bait(r) ? 'best' : ''}" href="${esc(lk.href)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(l.name)} on ${esc(lk.host)}">${inner}</a>` : `<div class="lrow">${inner}</div>`;
  }
  /** Small dealer logo (saved once on our own site); a letter badge shows if there isn't one. */
  const logo = (site) => { const id = site?.catalogId; const ch = esc(String(site?.name || '?').trim().charAt(0).toUpperCase() || '?');
    return `<span class="logo" aria-hidden="true">${ch}${id && /^[a-z0-9-]+$/.test(id) ? `<img src="logos/${esc(id)}.webp" width="22" height="22" loading="lazy" decoding="async" alt="">` : ''}</span>`; };
  const thumbImg = (l, cls) => (l.thumb ? `<img class="thumb ${cls}" src="${esc(DATA_BASE.replace(/\/?$/, '/') + l.thumb)}" width="56" height="56" loading="lazy" decoding="async" alt="">` : '');
  document.addEventListener('error', (e) => { if (e.target?.classList?.contains('thumb') || (e.target?.tagName === 'IMG' && e.target.parentElement?.classList?.contains('logo'))) e.target.remove(); }, true); // a missing picture just disappears
  const bait = (r) => (looksTooCheap(r.l.priceCents * 10 / r.rounds) ? 1 : 0);
  function offerCard(r, rank, best, bench) {
    const { l, site, cal, est } = r;
    const lk = linkFor(l, site);
    const stock = l.inStock === true ? '<span class="chip">In stock</span>' : '<span class="chip paid">Stock not stated</span>';
    const oldChip = l.old ? ' <span class="chip warn">Older price</span>' : '';
    const vs = rank === 0
      ? (bench ? `<span class="${est.mills <= bench.mills ? 'good' : 'bad-text'}">${deltaMills(est.mills - bench.mills)}/rd vs your average ${L.formatCpr(bench.mills)}</span>` : '')
      : `<span class="muted">${deltaMills(est.mills - best.est.mills)}/rd vs cheapest</span>`;
    return `<article class="card ${rank === 0 && !bait(r) ? 'winner' : ''}">
      <div class="card-top"><span class="chip ${rank === 0 ? 'best' : ''}">${logo(site)}${rank === 0 && !bait(r) ? 'Cheapest · ' : ''}${esc(site.name)}</span>${stock}${oldChip}</div>
      <div class="nameline">${thumbImg(l, 'card')}<h3>${esc(l.name)}</h3></div>
      <div>${tryHtml(() => { const c = L.casingOf(l), b = L.brandOf(l), g = L.grainOf(l); return `${b ? `<span class="chip">${esc(b)}</span> ` : ''}${g ? `<span class="chip">${esc(String(g))} gr</span> ` : ''}<span class="chip ${c === 'steel' ? 'warn' : ''}">${c ? esc(L.CASING_LABEL[c]) : 'Casing not stated'}</span>`; })}</div>
      <div><span class="cpr">${L.formatCpr(est.mills)}<small> /round est.</small></span><div>${vs}</div></div>
      <div class="stats"><div class="stat"><span class="label">Est. total${shipKnown(site) ? '' : ' (no shipping)'}</span><strong>${money(est.totalCents)}</strong></div><div class="stat"><span class="label">You get</span><strong>${int(est.totalRounds)} rds</strong></div></div>
      <p class="breakdown">${est.units} × ${rounds(r.rounds)} @ ${money(l.priceCents)} = ${money(est.subtotalCents)} + shipping ${shipKnown(site) ? money(est.shippingCents) : 'unknown (not included)'} + tax ${money(est.taxCents)} (est.)</p>
      <div>${!shipKnown(site) ? '<span class="chip warn">Shipping unknown</span>' : est.freeShipping ? '<span class="chip ship">Free shipping</span>' : `<span class="chip paid">Shipping ${money(est.shippingCents)}</span>`} <span class="muted">· price as of ${esc(fmtDate(isoOf(l.scrapedAt)))}</span></div>
      <div>${infoChips(site)} ${updateLink(site)}</div>
      ${looksTooCheap(l.priceCents * 10 / r.rounds) ? '<p class="banner warn" style="margin:0">⚠ Unusually low price for ammo. Check the dealer’s reputation and what the page says before you pay.</p>' : ''}
      <div class="actions two">${openBtn(lk)}${copyBtn(lk)}</div>
      ${l.fromSnapshot ? '' : `<button class="btn secondary" data-cmp="fix" data-id="${esc(l.id)}">Fix details</button>`}
    </article>`;
  }

  function renderResults() {
    const el = $('#cmp-results'); if (!el) return;
    const { rows, review, cap, want } = compute();
    $('#c-cpr-err').hidden = cap.ok; $('#c-cpr').closest('.field').classList.toggle('invalid', !cap.ok);
    if (!state.sites.some((s) => s.enabled)) { el.innerHTML = '<div class="card empty"><strong>Pick your dealers</strong>Tap “Dealers” and turn on the ones you want to compare, then pick a caliber. The latest saved prices appear automatically.</div>'; return; }
    if (!allListings().length) {
      const loading = state.cmp.caliber && state.snaps[state.cmp.caliber]?.loading;
      el.innerHTML = loading ? '<div class="card empty"><strong>Loading saved prices…</strong>One moment.</div>'
        : !state.cmp.caliber ? '<div class="card empty"><strong>Pick a caliber</strong>Choose one above and the latest in-stock prices from your dealers appear right away.</div>'
        : '<div class="card empty"><strong>No prices yet</strong>There are no saved in-stock prices for this caliber from your dealers. Try another caliber, turn on more dealers, or check back after the next hourly update.</div>'; return;
    }

    const byCal = new Map();
    for (const r of rows) { if (!byCal.has(r.cal)) byCal.set(r.cal, []); byCal.get(r.cal).push(r); }
    let html = '';
    const sites = new Set(rows.map((r) => r.site.id));
    html += `<p class="muted">${int(rows.length)} offer${rows.length === 1 ? '' : 's'} from ${sites.size} site${sites.size === 1 ? '' : 's'} · for an order of about ${int(want)} rounds</p>`;
    for (const cal of [...byCal.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      // too-good-to-be-true prices never win the "Cheapest" spot: they sort after every normal-looking offer
      let list = byCal.get(cal).sort((a, b) => bait(a) - bait(b) || a.est.totalCents * b.est.totalRounds - b.est.totalCents * a.est.totalRounds || a.site.name.localeCompare(b.site.name));
      if (!state.cmp.showAll) { const seen = new Set(); list = list.filter((r) => (seen.has(r.site.id) ? false : (seen.add(r.site.id), true))); }
      const bench = ownAvg(cal);
      html += `<div class="cmp-h"><h2>${esc(cal)}</h2><span class="muted">${bench ? `you’ve paid ${L.formatCpr(bench.mills)}/rd avg · ` : ''}${new Set(list.map((r) => r.site.id)).size} site${new Set(list.map((r) => r.site.id)).size === 1 ? '' : 's'}</span></div>`;
      html += state.cmp.view === 'list' ? `<div class="lrows">${list.map((r, i) => tryHtml(() => offerRow(r, i))).join('')}</div>` : list.map((r, i) => tryHtml(() => offerCard(r, i, list[0], bench))).join('');
    }
    if (!rows.length) html += '<div class="card empty"><strong>Nothing matches</strong>Loosen a filter, or fix the listings under “Needs a quick look”.</div>';
    if (review.length) {
      html += `<details class="help" id="cmp-review" data-keep${isOpen('cmp-review', false)}><summary>Needs a quick look (${review.length})</summary><div class="screen" style="padding-bottom:12px"><p class="muted">I couldn’t tell the rounds per pack or caliber from these titles. Set them once and they’re remembered.</p>${review.slice(0, 60).map(({ l, site, missing }) => `<article class="card"><div class="card-top"><span class="chip paid">${esc(site.name)}</span><span class="muted">${money(l.priceCents)}</span></div><h3>${esc(l.name)}</h3><p class="muted">Missing: ${esc(missing)}</p><button class="btn secondary" data-cmp="fix" data-id="${esc(l.id)}">Set details</button></article>`).join('')}${review.length > 60 ? `<p class="muted">…and ${review.length - 60} more (narrow with the search box).</p>` : ''}</div></details>`;
    }
    el.innerHTML = html;
  }

  const refresh = () => { if (root?.isConnected) render(root); };

  // ---------- keeping storage small ----------
  /** Prices are never stored on the device any more (only one offline copy of the last caliber, which is replaced each time).
   *  Anything an older version saved is removed. */
  async function pruneOld() {
    if (!state.listings.length) return 0;
    const n = state.listings.length;
    await DB.clearListings().catch(() => {}); state.listings = []; return n;
  }

  // ---------- recent searches (newest 5, tap to re-apply the same filters) ----------
  const FKEYS = ['q', 'caliber', 'want', 'maxCpr', 'ship', 'showAll', 'docs', 'maxShip', 'freeAt', 'ffl', 'casing', 'brand'];
  const isBlank = (f) => !f.q.trim() && !f.caliber && !String(f.maxCpr).trim() && !f.ship && !f.docs && !String(f.maxShip).trim() && !String(f.freeAt).trim() && !f.ffl && !f.casing && !f.brand;
  const CASING_WORD = { brass: 'brass', steel: 'steel', aluminum: 'aluminum', nosteel: 'no steel', nobrass: 'no brass', noalum: 'no aluminum' };
  const recentLabel = (f) => [f.caliber, f.brand, CASING_WORD[f.casing], (f.q || '').trim() && `“${f.q.trim()}”`, String(f.maxCpr).trim() && `≤ $${String(f.maxCpr).trim().replace(/^\$/, '')}`, f.ship === 'free' ? 'free ship' : f.ship === 'paid' ? 'paid ship' : f.ship === 'unknown' ? 'ship unknown' : '', String(f.maxShip).trim() && `ship ≤ $${String(f.maxShip).trim().replace(/^\$/, '')}`, String(f.freeAt).trim() && `free ≤ $${String(f.freeAt).trim().replace(/^\$/, '')}`, f.ffl === 'yes' ? 'FFL req.' : f.ffl === 'no' ? 'no FFL' : f.ffl === 'unknown' ? 'FFL unknown' : '', f.docs === 'upload' ? 'upload docs' : f.docs === 'email' ? 'email docs' : f.docs === 'other' ? 'other docs' : '', `${int(wantRounds())} rds`].filter(Boolean).join(' · ');
  let recentTimer = 0;
  function rememberSearch() {
    clearTimeout(recentTimer);
    recentTimer = setTimeout(async () => {
      const f = Object.fromEntries(FKEYS.map((k) => [k, state.cmp[k]]));
      if (isBlank(f) || parseCap(f.maxCpr).ok === false) return;
      const key = JSON.stringify(f);
      state.recent = [f, ...state.recent.filter((r) => JSON.stringify(r) !== key)].slice(0, 5);
      await DB.setMeta('recent', state.recent).catch(() => {});
      renderRecent();
    }, 1500);
  }
  function renderRecent() {
    const el = $('#cmp-recent'); if (!el) return;
    el.innerHTML = state.recent.length ? `<p class="label">Recent searches</p><div class="chips recent">${state.recent.map((r, i) => `<span class="rchip"><button type="button" class="chip" data-cmp="recent" data-i="${i}">${esc(recentLabel(r))}</button><button type="button" class="rx" data-cmp="recent-del" data-i="${i}" aria-label="Remove this search">×</button></span>`).join('')}</div>` : '';
  }

  /** Opening the app only reads the latest saved prices (published hourly). Nothing is ever fetched from dealers by the app. */
  function autoRefresh() { ensureSnap(); }

  // ---------- dealers manager: standard list + your own sites, each switched on/off per person ----------
  const siteForCat = (id) => state.sites.find((s) => s.catalogId === id);
  let tracked = null; // dealer ids that have saved prices (from the hourly index), once known
  function dealerRows(q) {
    q = q.trim().toLowerCase();
    const mine = state.sites.filter((s) => !s.catalogId).map((s) => ({ key: s.id, name: s.name, site: s, cat: null }));
    const std = DEALERS.map((d) => ({ key: `cat:${d.id}`, name: d.name, site: siteForCat(d.id) ?? null, cat: d }));
    const rows = [...mine, ...std].filter((r) => !q || r.name.toLowerCase().includes(q));
    const row = (r) => {
      const on = !!r.site?.enabled; const c = r.cat;
      const chips = c ? infoChips({ paperwork: c.paperwork, catalogTax: c.tax, warn: c.warn }) : '<span class="chip">Your site</span>';
      const none = c && Array.isArray(tracked) && !tracked.includes(c.id) ? ' <span class="chip warn">No saved prices yet</span>' : '';
      return `<div class="dealer ${on ? 'on' : ''}"><label class="check"><input type="checkbox" data-dealer="${esc(r.key)}" ${on ? 'checked' : ''}> <b>${esc(r.name)}</b></label><div>${chips}${none}</div></div>`;
    };
    return rows.map(row).join('') || '<p class="muted">No dealers match.</p>';
  }
  function dealerCount() { const el = $('#dl-count'); if (el) el.textContent = `${state.sites.filter((s) => s.enabled).length} on of ${DEALERS.length + state.sites.filter((s) => !s.catalogId).length}`; }
  function repaintDealers() { const l = $('#dl-list'); if (l) { l.innerHTML = dealerRows($('#dl-q')?.value ?? ''); dealerCount(); } }
  function openDealers() {
    SN.loadIndex(DATA_BASE).then((ix) => { if (ix?.dealers) { tracked = ix.dealers; repaintDealers(); } }).catch(() => {});
    openSheet({ title: 'Dealers', body: `
      <p class="muted">Standard list: California FFL03 + COE-friendly dealers (community sheet). Turn on the ones you want to compare — hidden ones are never scraped or shown, and turning one back on restores its saved rules and pages. <b id="dl-count"></b></p>
      <div class="field"><label for="dl-q">Find a dealer</label><input id="dl-q" type="search" autocomplete="off" autocapitalize="none" placeholder="name…"></div>
      <div class="row"><button type="button" class="btn secondary" data-cmp="dealers-off">Hide all</button><button type="button" class="btn secondary" data-cmp="suggest">Suggest a dealer</button></div>
      <div id="dl-list" class="dealers">${dealerRows('')}</div>
      <p class="hint">“No tax at checkout” is what the dealer reports; California use tax may still be owed. Paperwork rules change — confirm with the dealer. Missing a dealer? Use Suggest a dealer and it can be added for everyone. Add each dealer’s ammo page link so the app can read its prices.</p>` });
    dealerCount();
  }
  async function setDealer(key, on) {
    let s = key.startsWith('cat:') ? siteForCat(key.slice(4)) : state.sites.find((x) => x.id === key);
    if (!s && on) {
      const d = DEALERS.find((x) => x.id === key.slice(4)); if (!d) return;
      s = { id: uuid(), name: d.name, urls: [...(d.pages || [])], shippingFlatCents: 0, shipSet: false, freeOverCents: null, taxBps: 0, taxAuto: true, catalogId: d.id, catalogTax: d.tax, paperwork: d.paperwork, warn: d.warn, homeUrl: d.url, enabled: true, createdAt: Date.now(), status: {} };
      state.sites.push(s);
    } else if (s) s.enabled = on;
    if (s) await DB.put('sites', s);
    dropDerived();
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('Link copied'); return; } catch { /* fall back below */ }
    try {
      const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;top:0;opacity:0';
      document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy'); t.remove(); toast(ok ? 'Link copied' : 'Press and hold the link to copy it');
    } catch { toast('Press and hold the link to copy it'); }
  }
  function sendMail(to, subject, body) {
    const a = document.createElement('a');
    a.href = `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    document.body.appendChild(a); a.click(); a.remove();
  }
  /** Send through the proxy (free, inside the app). If that isn't possible, open the person's email app instead. */
  async function submitFeedback(raw, mailTo) {
    const { errors, record } = FB.validateFeedback(raw);
    if (!record) return { errors };
    const msg = FB.formatFeedback(record);
    try {
      if (!state.proxy?.url || !state.proxy?.token) throw new Error('no proxy');
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
      const res = await fetch(`${state.proxy.url.replace(/\/+$/, '')}/feedback`, { method: 'POST', headers: { 'X-Token': state.proxy.token, 'Content-Type': 'application/json' }, body: JSON.stringify(record), signal: ctl.signal }).finally(() => clearTimeout(t));
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.ok) { toast('Sent — thanks! I’ll review it before the next update.'); return { sent: true }; }
      if (res.status === 422 && j.errors) return { errors: j.errors };
      throw new Error(j.message || `status ${res.status}`);
    } catch {
      sendMail(mailTo, msg.subject, msg.text);
      toast('Couldn’t send directly — your email app opened instead. Press Send there.');
      return { sent: true, viaMail: true };
    }
  }
  const sel = (name, label, table, { required = false, value = '', blank = 'Choose…' } = {}) => `<div class="field" data-field="${name}"><label for="f-${name}">${esc(label)}${required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</label><select id="f-${name}" name="${name}"><option value="">${esc(blank)}</option>${Object.entries(table).map(([k, v]) => `<option value="${k}" ${value === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select><p class="err" id="e-${name}" role="alert" hidden></p></div>`;
  const noteField = (required) => field('note', 'Anything else (optional)', { rows: 3, hint: `<span id="msg-count">0 / ${FB.MAX_NOTE}</span>` });
  const noteInput = () => { const t = $('#f-note'); if (!t) return; if (t.value.length > FB.MAX_NOTE) t.value = t.value.slice(0, FB.MAX_NOTE); const n = $('#msg-count'); if (n) n.textContent = `${t.value.length} / ${FB.MAX_NOTE}`; };
  const shipFields = (s) => `<p class="sect">Shipping (if you know)</p>
    ${sel('shipKind', 'How does shipping work?', FB.SHIP, { blank: 'Skip' })}
    <div class="grid2">${field('shipFlat', 'Shipping $', { inputmode: 'decimal', placeholder: 'e.g. 9.99' })}${field('shipFreeOver', 'Free over $', { inputmode: 'decimal', placeholder: 'e.g. 199' })}</div>`;
  const afterSend = (r) => { if (r.errors) { showErrors(r.errors); return false; } return true; };
  const sendNote = `<p class="hint">Sent straight from the app. Your name and details are not included. Only fields marked * are required.</p>`;

  // ---------- "Suggest a dealer": the list is curated by the app's maker; people send suggestions instead of adding sites ----------
  function openSuggest() {
    openSheet({
      title: 'Suggest a dealer', saveLabel: 'Send',
      body: `<p class="muted">Know a dealer that isn’t on the list? Tell us the basics. New dealers arrive with app updates for everyone.</p>
        ${field('name', 'Dealer name', { required: true, placeholder: 'e.g. Example Ammo' })}
        ${field('site', 'Website', { type: 'url', inputmode: 'url', required: true, placeholder: 'https://…' })}
        ${sel('tax', 'Tax at checkout', FB.TAX, { required: true })}
        ${sel('ffl', 'How they handle FFL03 + COE', FB.FFL, { required: true })}
        ${shipFields()}
        <p class="sect">What did you run into? (optional)</p>
        <div class="checks">${Object.entries(FB.EXPERIENCES).map(([k, l]) => `<label class="check"><input type="checkbox" name="x_${k}" value="1"> ${esc(l)}</label>`).join('')}</div>
        ${noteField()}${sendNote}`,
      onInput: noteInput,
      async onSubmit(raw) {
        const exp = Object.keys(FB.EXPERIENCES).filter((k) => raw[`x_${k}`]);
        const dup = DEALERS.find((d) => hostKey(d.url) === hostKey(String(raw.site ?? '')) && hostKey(d.url));
        if (dup) { showErrors({ site: `${dup.name} is already on the list` }); return false; }
        return afterSend(await submitFeedback({ ...raw, type: 'suggestion', experiences: exp }, EMAILS.dealerSuggestions));
      },
    });
    const t = $('#f-note'); if (t) t.maxLength = FB.MAX_NOTE;
  }
  const hostKey = (u) => { try { return new URL(/^https?:/i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };

  // ---------- "Update dealer": correct or fill in shipping / FFL03 + COE for a dealer already on the list ----------
  function openUpdateDealer(s) {
    const missing = [!shipKnown(s) && 'shipping', fflState(s) === 'unknown' && 'FFL03 + COE rules'].filter(Boolean);
    openSheet({
      title: 'Update dealer', saveLabel: 'Send',
      body: `<p class="muted"><b>${esc(s.name)}</b>${missing.length ? ` — we don’t know its ${esc(missing.join(' or '))}.` : ''} If you’ve ordered here, tell us what you experienced. Fill in whatever you know.</p>
        ${sel('ffl', 'How they handle FFL03 + COE', FB.FFL, { blank: 'Skip' })}
        ${shipFields()}
        ${sel('tax', 'Tax at checkout', FB.TAX, { blank: 'Skip' })}
        ${noteField()}${sendNote}`,
      onInput: noteInput,
      async onSubmit(raw) {
        return afterSend(await submitFeedback({ ...raw, type: 'update', name: s.name, site: s.homeUrl || s.urls[0] || '', dealerId: s.catalogId || '' }, EMAILS.dealerUpdates));
      },
    });
    const t = $('#f-note'); if (t) t.maxLength = FB.MAX_NOTE;
  }

  // ---------- forms ----------
  function openSite(existing) {
    const s = existing; if (!s) return; // sites can't be created by users any more — they come from the curated dealer list
    openSheet({
      title: s ? 'Edit site' : 'Add site', saveLabel: s ? 'Save site' : 'Add site',
      body: `
        ${field('name', 'Site name (optional)', { value: s?.name || '', placeholder: 'defaults to the web address' })}
        <p class="sect">Rules used to estimate your checkout total</p>
        <div class="grid2">
          ${field('shipping', 'Shipping $', { inputmode: 'decimal', value: s && s.shipSet !== false ? plain(s.shippingFlatCents) : '', placeholder: '0 = always free', required: true })}
          ${field('freeOver', 'Free over $', { inputmode: 'decimal', value: s?.freeOverCents != null ? plain(s.freeOverCents) : '', placeholder: 'optional' })}
        </div>
        <div class="field" data-field="ffl"><label for="f-ffl">FFL03 + COE required to ship to you?</label><select id="f-ffl" name="ffl"><option value="" ${!s?.ffl ? 'selected' : ''}>Unknown</option><option value="yes" ${s?.ffl === 'yes' ? 'selected' : ''}>Yes, required</option><option value="no" ${s?.ffl === 'no' ? 'selected' : ''}>No, not required</option></select></div>
        ${field('tax', 'Sales tax %', { inputmode: 'decimal', value: s && eff(s).taxBps ? String(eff(s).taxBps / 100) : '', placeholder: '0', hint: 'Your rate at this retailer (many collect tax; some don’t).' })}`,
      async onSubmit(raw) {
        const { errors, record } = L.validateSite({ ...raw, urls: (s.urls.length ? s.urls : [s.homeUrl]).join('\n') });
        if (!record) { showErrors(errors); return false; }
        const rec = { ...(s || {}), ...record, id: s?.id ?? uuid(), shipSet: true, taxAuto: false, ffl: raw.ffl || '', enabled: s?.enabled ?? true, createdAt: s?.createdAt ?? Date.now(), status: s?.status ?? {} };
        const gone = state.listings.filter((l) => l.siteId === rec.id && !rec.urls.includes(l.pageUrl));
        for (const l of gone) await DB.remove('listings', l.id);
        state.listings = state.listings.filter((l) => !gone.includes(l));
        rec.status = Object.fromEntries(Object.entries(rec.status).filter(([u]) => rec.urls.includes(u)));
        await DB.put('sites', rec);
        const i = state.sites.findIndex((x) => x.id === rec.id); i >= 0 ? (state.sites[i] = rec) : state.sites.push(rec);
        toast('Site saved');
        refresh(); return true;
      },
    });
  }

  function openProxy() {
    const p = state.proxy || {};
    openSheet({
      title: 'Proxy settings', saveLabel: 'Save',
      body: `<p class="muted">Optional. The proxy is a tiny service you deploy once (see the README). The app uses it only to send your dealer corrections and suggestions to the admin. Your token is stored only on this device.</p>
        ${field('url', 'Proxy address', { type: 'url', inputmode: 'url', value: p.url || '', placeholder: 'https://ammo-cost-log-proxy.you.workers.dev', required: true })}
        ${field('token', 'Token', { type: 'password', value: p.token || '', required: true, hint: 'The TOKEN secret you set on the proxy.' })}
        <button type="button" class="btn secondary" data-cmp="test">Test connection</button><div id="proxy-test" aria-live="polite"></div>`,
      async onSubmit(raw) {
        const v = readProxy(raw);
        if (v.errors) { showErrors(v.errors); return false; }
        await DB.setMeta('proxy', v.value); state.proxy = v.value; toast('Proxy saved'); refresh(); return true;
      },
    });
  }
  function readProxy(raw) {
    const errors = {};
    const n = L.normalizeUrl(raw.url);
    let url = '';
    if (!n.ok) errors.url = `Proxy address ${n.error}`;
    else {
      const u = new URL(n.url); url = u.origin;
      if (u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) errors.url = 'The proxy must use https:// (your token travels with each request)';
    }
    const token = String(raw.token ?? '').trim();
    if (!token) errors.token = 'Token is required';
    return Object.keys(errors).length ? { errors } : { value: { url, token } };
  }
  async function testProxy() {
    const out = $('#proxy-test'); if (!out) return;
    const v = readProxy(Object.fromEntries(new FormData($('#sheet-form'))));
    if (v.errors) { showErrors(v.errors); return; }
    out.innerHTML = '<p class="muted">Testing…</p>';
    try {
      const r = await fetch(`${v.value.url}/health`, { headers: { 'X-Token': v.value.token } });
      const j = await r.json().catch(() => ({}));
      out.innerHTML = r.ok && j.ok ? '<div class="okbox">Connected — the proxy is working.</div>'
        : `<div class="errbox">${r.status === 401 ? 'The proxy is there but rejected the token.' : r.status === 403 ? 'The proxy refused this app’s address — add it to ALLOWED_ORIGIN on the proxy.' : esc(j.message || `HTTP ${r.status}`)}</div>`;
    } catch { out.innerHTML = '<div class="errbox">Can’t reach that address. Check the spelling, that the proxy is deployed, and ALLOWED_ORIGIN matches this app’s address exactly.</div>'; }
  }

  function openFix(l) {
    const detected = (l.rounds ? `${l.rounds} rounds` : 'rounds not detected') + ' · ' + (l.caliber ?? 'caliber not detected');
    openSheet({
      title: 'Fix listing details', saveLabel: 'Save',
      body: `<div class="card"><h3>${esc(l.name)}</h3><p class="muted">${money(l.priceCents)} · detected: ${esc(detected)}</p></div>
        ${field('rounds', 'Rounds in this pack', { inputmode: 'numeric', value: l.override?.rounds ?? '', placeholder: l.rounds ? String(l.rounds) : 'e.g. 50', hint: 'Leave blank to use the detected value.' })}
        ${field('caliber', 'Caliber', { value: l.override?.caliber ?? '', placeholder: l.caliber ?? 'e.g. 9mm', hint: 'Leave blank to use the detected value.' })}`,
      async onSubmit(raw) {
        const errors = {}; let r = null;
        if (String(raw.rounds).trim()) { const q = L.parseQuantity(raw.rounds); if (!q.ok) errors.rounds = `Rounds ${q.error}`; else r = q.value; }
        if (Object.keys(errors).length) { showErrors(errors); return false; }
        const c = L.calClean(raw.caliber) || null;
        l.override = r || c ? { rounds: r, caliber: c } : null;
        await DB.put('listings', l); toast('Saved — remembered for future scrapes'); refresh(); return true;
      },
    });
  }

  // ---------- events ----------
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cmp]'); if (!b) return;
    const id = b.dataset.id; const site = state.sites.find((s) => s.id === id);
    try {
      switch (b.dataset.cmp) {
        case 'site-edit': if (site) openSite(site); break;
        case 'site-toggle': if (site) { site.enabled = !site.enabled; await DB.put('sites', site); refresh(); } break;
        case 'site-del': {
          if (!site) break;
          const n = state.listings.filter((l) => l.siteId === id).length;
          if (!confirm(`Delete “${site.name}” and its ${n} saved listing${n === 1 ? '' : 's'}? Your purchases and inventory are not affected.`)) break;
          await DB.removeSite(id); state.sites = state.sites.filter((s) => s.id !== id); state.listings = state.listings.filter((l) => l.siteId !== id);
          toast('Site deleted'); refresh(); break;
        }
        case 'recent': { const r = state.recent[+b.dataset.i]; if (r) { Object.assign(state.cmp, { casing: '', brand: '' }, r); render(root); rememberSearch(); } break; }
        case 'recent-del': { state.recent.splice(+b.dataset.i, 1); await DB.setMeta('recent', state.recent); renderRecent(); break; }
        case 'dealers': openDealers(); break;
        case 'suggest': openSuggest(); break;
        case 'update-dealer': if (site) openUpdateDealer(site); break;
        case 'dealers-off': for (const s of state.sites) if (s.enabled) { s.enabled = false; await DB.put('sites', s); } repaintDealers(); refresh(); break;
        case 'copy': await copyText(b.dataset.url); break;
        case 'proxy': openProxy(); break;
        case 'test': testProxy(); break;
        case 'fix': { const l = state.listings.find((x) => x.id === id); if (l) openFix(l); break; }
      }
    } catch (err) { console.error(err); toast(`Something went wrong: ${err.message || err}`); }
  });
  const onFilter = (e) => {
    const k = e.target.dataset?.cmpf; if (!k) return;
    state.cmp[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'caliber') { // the brand list follows the caliber
      fillBrands();
    }
    if (k === 'caliber') { tryHtml(renderSnapLine); ensureSnap(); }
    safeResults(); rememberSearch();
  };
  document.addEventListener('input', (e) => { if (e.target.id === 'dl-q') repaintDealers(); });
  document.addEventListener('change', async (e) => { const k = e.target.dataset?.dealer; if (!k) return; await setDealer(k, e.target.checked); repaintDealers(); refresh(); });
  document.addEventListener('input', onFilter);
  document.addEventListener('change', onFilter);

  return { render, pruneOld, autoRefresh, refresh, openUpdateDealer, openSuggest, async load() { state.proxy = await DB.getMeta('proxy').catch(() => null); state.recent = (await DB.getMeta('recent').catch(() => null)) || []; state.sites.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)); } };
}
