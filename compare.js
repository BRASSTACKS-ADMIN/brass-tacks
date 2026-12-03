// "Compare sites" view: the dealers a person has switched on, the hourly saved prices, and cost-per-round comparison.
// Prices are scraped item prices; shipping/tax are ESTIMATED from the rules you save for each site.
import * as L from './lib.js';
import * as DB from './db.js';
import { DEALERS, PAPERWORK } from './catalog.js';
import { BADGE_LEGEND_HTML } from './badges.js';
import { EMAILS, DATA_BASE } from './config.js';
import * as FB from './feedback-spec.js';
import { safeLink, looksTooCheap } from './links.js';
import * as SN from './snapshot.js';

export function initCompare(ctx) {
  const { state, $, esc, int, rounds, money, fmtDate, uuid, toast, openSheet, closeSheet, showErrors, field } = ctx;
  state.sites ??= []; state.listings ??= []; state.proxy ??= null; state.recent ??= []; state.snaps ??= {};
  state.cmp = { caliber: '', pack: '', sort: 'cpr', want: '', maxCpr: '', ship: '', showAll: false, q: '', docs: '', maxShip: '', freeAt: '', ffl: '', casing: '', brand: '', view: 'list', noCa: true };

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
  // Box size: '' = any size (listings ranked purely by price per round); a number = only boxes of exactly that many; '1001' = cases over 1,000.
  const PACK_SIZES = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  const packLabel = (v) => (!v ? 'Any size' : v === '1001' ? 'Over 1,000' : `${int(+v)} rounds`);
  const SORTS = [['cpr', 'Price per round: lowest'], ['cpr-desc', 'Price per round: highest'], ['price', 'Box price: lowest'], ['price-desc', 'Box price: highest'], ['rounds', 'Rounds per box: fewest'], ['rounds-desc', 'Rounds per box: most']];
  const sortLabel = (v) => (SORTS.find(([k]) => k === v) || SORTS[0])[1];
  /** Order within a caliber. Suspicious prices and guessed counts always go last, whatever the order. */
  const sorter = (mode) => (a, b) => {
    const t = bait(a) - bait(b); if (t) return t;
    const cpr = a.est.mills - b.est.mills, price = a.l.priceCents - b.l.priceCents, rnd = a.rounds - b.rounds;
    const d = mode === 'cpr-desc' ? -cpr : mode === 'price' ? price || cpr : mode === 'price-desc' ? -price || cpr : mode === 'rounds' ? rnd || cpr : mode === 'rounds-desc' ? -rnd || cpr : cpr;
    return d || a.est.totalCents - b.est.totalCents || a.site.name.localeCompare(b.site.name);
  };
  const packOk = (v, r) => !v || (v === '1001' ? r > 1000 : r === +v);
  const wantRounds = () => { const n = parseInt(String(state.cmp.want).replace(/[^\d]/g, ''), 10); return n >= 1 ? n : 1000; };

  // Standard dealers: tax comes from the sheet ('no' → 0%, 'yes' → your rate in Settings) until you edit the site yourself.
  // Shipping: your own rule wins. If you haven't set one, the rule read from the dealer's own site is used ("est. from site").
  const autoShipOf = (s) => (s.shipSet === false && s.catalogId ? state.autoShip?.[s.catalogId] || null : null);
  const CAT_BY_ID = new Map(DEALERS.map((d) => [d.id, d]));
  const eff = (s) => {
    // Sheet data (FFL03 + COE paperwork, tax at checkout, warnings) always comes from the CURRENT dealer list, so updates reach every phone.
    const cat = s.catalogId ? CAT_BY_ID.get(s.catalogId) : null;
    if (cat) s = { ...s, paperwork: cat.paperwork ?? null, catalogTax: cat.tax ?? null, warn: cat.warn ?? null };
    let e = s.taxAuto ? { ...s, taxBps: s.catalogTax === 'yes' ? (state.settings?.taxBps ?? 0) : 0 } : s;
    if (state.settings?.exciseCA) e = { ...e, taxBps: (e.taxBps || 0) + 1100, excise: true };
    const a = autoShipOf(s);
    if (a) e = { ...e, autoShip: a, shippingFlatCents: a.all ? 0 : (a.flat ?? 0), freeOverCents: a.all ? 0 : (a.free ?? null) };
    return e;
  };
  /** Is the shipping in this estimate known? Your rule: yes. Site rule: yes when it covers this order (flat rate given, or over the free threshold). */
  const shipKnownFor = (site, est) => site.shipSet !== false || (!!site.autoShip && (site.autoShip.all || site.autoShip.flat != null || (site.autoShip.free != null && est.subtotalCents >= site.autoShip.free)));
  const noCaShip = (s) => !!s.warn && /not (?:to )?ship[^.]*california|no longer ships[^.]*california|won.?t ship[^.]*california/i.test(s.warn);
  const shipKnown = (s) => s.shipSet !== false;
  const fflState = (s) => (s.ffl === 'yes' || s.ffl === 'no' ? s.ffl : s.paperwork ? 'yes' : 'unknown');
  const centsOf = (str) => { const r = L.parseMoney(str); return r.ok && !r.blank ? r.cents : null; };
  const updateLink = (s) => (!shipKnown(s) || fflState(s) === 'unknown' ? `<button type="button" class="linkbtn" data-cmp="update-dealer" data-id="${esc(s.id)}">Update dealer</button>` : '');
  const docsGroup = (s) => (s.paperwork === 'upload' ? 'upload' : s.paperwork === 'email' ? 'email' : s.paperwork ? 'other' : '');

  // ---------- saved hourly prices (published by the crawler; read-only, shared by everyone) ----------
  const SNAP_FRESH_MS = 10 * 60000;
  /** A dealer's home-page discount banner, shown as a notice only. It is NOT subtracted from any price above. */
  const promoShown = new Set();
  const promoLine = (site) => { const list = (state.promos || {})[site?.catalogId]; if (!list?.length) return ''; const p = list[0]; return `<small class="s-promo">🏷 ${p.c ? `Code <b>${esc(p.c)}</b>: ` : ''}${esc(p.t.length > 70 ? `${p.t.slice(0, 68)}…` : p.t)}</small>`; };
  const promoNote = (site) => {
    const list = (state.promos || {})[site?.catalogId]; if (!list?.length) return '';
    return `<p class="banner" style="margin:0">🏷 ${list.map((p) => `${p.c ? `Code <b>${esc(p.c)}</b> — ` : ''}${esc(p.t)}`).join(' · ')}<br><small class="muted">Seen on the dealer’s home page, so check the terms (minimum order, certain items, end date). If it applies at checkout your total and cost per round come out lower than shown here; prices above do not include it.</small></p>`;
  };
  const okey = (l) => `${l.siteId}|${l.url}`;
  /** Your corrections ("this pack is 50 rounds") are kept on the device and re-applied to every price update. */
  const snapOf = (e) => (e.derived ??= (() => { const d = SN.toListings(e.snap, state.sites); for (const l of d.listings) l.override = null; return d; })());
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
      const wantPromos = !state.promoAt || Date.now() - state.promoAt > SNAP_FRESH_MS || force;
      const [j, pr] = await Promise.all([SN.loadCaliber(DATA_BASE, cal), wantPromos ? SN.loadDealerNotes(DATA_BASE).catch(() => null) : null]);
      if (pr) { state.promoAt = Date.now(); state.promos = pr.offers; state.autoShip = pr.ship; dropDerived(); }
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
    const f = state.cmp; f.q = ''; const cap = parseCap(f.maxCpr); const want = wantRounds(); const maxShip = centsOf(f.maxShip); const freeAt = centsOf(f.freeAt);
    const rows = []; const review = [];
    for (const l of allListings()) {
      const site0 = sites.get(l.siteId);
      if (!site0 || !site0.enabled) continue;
      const site = eff(site0);
      if (f.docs && docsGroup(site0) !== f.docs) continue;
      if (f.noCa && noCaShip(eff(site0))) continue;
      const r = l.override?.rounds ?? l.rounds;
      const cal = l.override?.caliber ? L.caliberCanon(l.override.caliber) : l.caliber;
      if (f.q && f.q.trim() && !L.matchesQuery(`${l.name} ${site.name} ${L.brandOf(l) || ''}`, f.q)) continue;
      if (!r || !cal) continue;   // no readable pack size: left out (the robot keeps learning; nobody edits listings by hand)
      if (l.inStock === false) continue; // only in-stock items are ever shown
      if (f.caliber && cal !== f.caliber) continue;
      if (f.casing && !L.casingMatches(f.casing, L.casingOf(l))) continue;
      if (f.brand && L.brandOf(l) !== f.brand) continue;
      if (!packOk(f.pack, r)) continue;
      const est = L.estimateOrder({ priceCents: l.priceCents, rounds: r }, site, r);   // one box, delivered
      est.deliveredMills = est.mills; est.mills = Math.round(l.priceCents * 10 / r);   // ranking/display: price per round of the box itself
      if (cap.ok && cap.mills != null && est.mills > cap.mills) continue;
      const known = shipKnownFor(site, est);
      if (f.ship === 'unknown' ? known : false) continue;
      if (f.ship === 'free' && !(known && est.freeShipping)) continue;
      if (f.ship === 'paid' && !(known && !est.freeShipping)) continue;
      if (maxShip != null && !(known && est.shippingCents <= maxShip)) continue;
      if (freeAt != null) { const th = known ? (site.shippingFlatCents === 0 ? 0 : site.freeOverCents) : null; if (th == null || th > freeAt) continue; }
      if (f.ffl && fflState(site) !== f.ffl) continue;
      rows.push({ l, site, cal, rounds: r, est, shipKnown: known });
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
  // ---------- compact badges: California shipping · FFL03 + COE · tax · shipping ----------
  const BADGE = (cls, text, label) => `<span class="bdg ${cls}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${text}</span>`;
  function badges(site, r = null) {
    const ff = fflState(site); const out = [];
    // CA: ✕ when reported not to ship to California; ✓ when it takes FFL03 + COE paperwork (the list's CA-friendly dealers); else ?
    if (noCaShip(site)) out.push(BADGE('no', 'CA ✕', 'Reported not to ship ammo to California'));
    else if (site.paperwork || ff === 'yes' || ff === 'no') out.push(BADGE('ok', 'CA ✓', 'Ships ammo to California (FFL / ammo vendor, or FFL03 + COE)'));
    else out.push(BADGE('unk', 'CA ?', 'California shipping not confirmed. Check with the dealer'));
    // FFL03 + COE
    if (/ffl03/i.test(site.warn || '')) out.push(BADGE('no', '03 ✕', site.warn));
    else if (ff === 'no') out.push(BADGE('ok', 'No FFL', 'Ships to you without an FFL03 + COE'));
    else if (ff === 'yes') out.push(BADGE('mid', '03+COE', `Ships to you with FFL03 + COE${site.paperwork && PAPERWORK[site.paperwork] ? ` · ${PAPERWORK[site.paperwork]}` : ''}`));
    else out.push(BADGE('unk', '03 ?', 'FFL03 + COE handling unknown'));
    // tax
    const tb = eff(site).taxBps - (state.settings?.exciseCA ? 1100 : 0);
    if (tb > 0) out.push(BADGE('mid', `Tax ${(tb / 100).toFixed(2).replace(/\.?0+$/, '')}%`, `Charges sales tax (${(tb / 100).toFixed(2)}% used in the estimate)`));
    else if (site.catalogTax === 'yes') out.push(BADGE('mid', 'Tax', 'Charges sales tax. Set your rate in Settings to include it'));
    else if (site.catalogTax === 'no' || site.taxAuto === false) out.push(BADGE('ok', 'No tax', 'No sales tax at checkout'));
    else out.push(BADGE('unk', 'Tax ?', 'Sales tax not known'));
    if (state.settings?.exciseCA) out.push(BADGE('mid', 'CA 11%', 'California’s 11% ammo excise tax is included in the delivered estimate (Settings)'));
    // shipping for this order
    if (r) {
      const auto = site.autoShip && site.shipSet === false ? ' (from dealer site)' : '';
      if (!r.shipKnown) out.push(BADGE('unk', 'Ship ?', 'Shipping cost unknown, not included in the total'));
      else if (r.est.freeShipping) out.push(BADGE('ok', 'Free ship', `Free shipping on one box${auto}`));
      else out.push(BADGE('mid', `Ship ${money(r.est.shippingCents)}`, `Shipping ${money(r.est.shippingCents)} included in the total${auto}`));
    }
    return `<span class="bdgs">${out.join('')}</span>`;
  }
  const badgeKey = () => `<details class="bdg-key" id="cmp-key" data-keep${isOpen('cmp-key', false)}><summary>What do the badges mean?</summary>${BADGE_LEGEND_HTML}</details>`;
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
      <div class="card filters quick" role="search" aria-label="Compare">
        <div class="field"><label for="c-cal">Caliber</label><select id="c-cal" data-cmpf="caliber">${calSelect}</select></div>
        <div class="field"><label for="c-pack">Box size</label><select id="c-pack" data-cmpf="pack">${['', ...PACK_SIZES.map(String), '1001'].map((v) => `<option value="${v}" ${String(f.pack || '') === v ? 'selected' : ''}>${esc(packLabel(v))}</option>`).join('')}</select></div>
        <div class="field full"><label for="c-sort">Sort by</label><select id="c-sort" data-cmpf="sort">${SORTS.map(([v, t]) => `<option value="${v}" ${(f.sort || 'cpr') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
        <div class="row full two-btn"><button type="button" class="btn secondary" data-cmp="filters" id="c-filters">Filters</button><button type="button" class="btn secondary" data-cmp="dealers">Dealers (${state.sites.filter((x) => x.enabled).length})</button></div>
      </div>
      <div id="cmp-recent"></div>
      <div id="cmp-snap" aria-live="polite"></div>
      <div id="cmp-results" class="screen" aria-live="polite"></div>
      <h2 class="section-h">More</h2>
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
      <p class="hint">Casing and brand are read from each product’s title. If a dealer doesn’t say, the listing counts as “not stated”: “Brass only” hides it, “No steel” keeps it. Check the dealer’s page before you buy.</p>
      <p class="hint">Listings are ranked by price per round (box price ÷ rounds in the box) unless you choose another order in “Sort by”. The “delivered” figure is one box plus that dealer’s shipping rule and your tax rate. Real checkout totals can differ (promos, state tax rules, hazmat fees) — confirm at checkout. Dealers often run discount codes (a 🏷 notice appears on a result when we spot one on the dealer’s home page, refreshed with each price update). Codes are never subtracted from the prices shown, so a working code only makes your real total lower.</p>
      `;
    tryHtml(renderRecent); tryHtml(renderSnapLine); safeResults(); ensureSnap();
  }

  const FILTER_KEYS = ['casing', 'brand', 'maxCpr', 'ship', 'maxShip', 'freeAt', 'ffl'];
  const activeFilters = () => FILTER_KEYS.filter((k) => String(state.cmp[k] ?? '').trim()).length + (state.cmp.noCa ? 0 : 0) + (state.cmp.showAll ? 1 : 0);
  function updateFilterBtn() { const b = $('#c-filters'); if (b) { const n = activeFilters(); b.textContent = n ? `Filters (${n})` : 'Filters'; } }
  function openFilters() {
    const f = state.cmp; const brands = allBrands();
    const sel = (id, key, opts) => `<select id="${id}" name="${key}">${opts.map(([v, t]) => `<option value="${v}" ${String(f[key] ?? '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    openSheet({ title: 'Filters', body: `<details class="bdg-key"><summary>What do the badges mean?</summary>${BADGE_LEGEND_HTML}</details><div class="filters sheetf">
      <label class="check full"><input type="checkbox" name="noCa" ${f.noCa ? 'checked' : ''}> Hide dealers reported not to ship ammo to California <span class="bdg no">CA ✕</span></label>
      <div class="field"><label for="c-casing">Casing</label>${sel('c-casing', 'casing', [['', 'Any'], ['brass', 'Brass only'], ['steel', 'Steel only'], ['aluminum', 'Aluminum only'], ['nosteel', 'No steel'], ['nobrass', 'No brass'], ['noalum', 'No aluminum']])}</div>
      <div class="field"><label for="c-brand">Brand</label>${sel('c-brand', 'brand', [['', 'Any brand'], ...brands.map((b) => [esc(b), esc(b)])])}</div>
      <div class="field" data-field="cmpcap"><label for="c-cpr">Max $ / round</label><input id="c-cpr" type="text" inputmode="decimal" name="maxCpr" value="${esc(f.maxCpr)}" placeholder="e.g. 0.30"><p class="err" id="c-cpr-err" hidden>Enter a number like 0.30</p></div>
      <div class="field"><label for="c-ship">Shipping <span class="bdg ok">Free ship</span></label>${sel('c-ship', 'ship', [['', 'Any'], ['free', 'Free only'], ['paid', 'Paid only'], ['unknown', 'Unknown']])}</div>
      <div class="field"><label for="c-maxship">Max shipping $</label><input id="c-maxship" type="text" inputmode="decimal" name="maxShip" value="${esc(f.maxShip)}" placeholder="e.g. 10"></div>
      <div class="field"><label for="c-freeat">Free shipping at or under $</label><input id="c-freeat" type="text" inputmode="decimal" name="freeAt" value="${esc(f.freeAt)}" placeholder="e.g. 199"></div>
      <div class="field full"><label for="c-ffl">FFL03 + COE <span class="bdg mid">03+COE</span> <span class="bdg ok">No FFL</span></label>${sel('c-ffl', 'ffl', [['', 'Any'], ['yes', 'Required'], ['no', 'Not required'], ['unknown', 'Unknown']])}</div>
      <div class="field full"><label for="c-view">Show results as</label>${sel('c-view', 'view', [['list', 'Summary cards (tap for details)'], ['cards', 'Full cards']])}</div>
      <label class="check full"><input type="checkbox" name="showAll" ${f.showAll ? 'checked' : ''}> Show every listing, not just the best per dealer</label>
      <button type="button" class="btn secondary full" data-cmp="clear-filters">Clear filters</button>
      <p class="hint full">Nothing changes until you tap <b>Update filters</b>.</p></div>`, saveLabel: 'Update filters', onSubmit: applyFilters });
  }
  /** "Update filters": copy the panel's choices into the search and refresh the listings once. */
  function applyFilters(raw) {
    const cap = parseCap(raw.maxCpr ?? '');
    if (cap.ok === false) { const e = $('#c-cpr-err'); if (e) { e.hidden = false; e.closest('.field')?.classList.add('invalid'); } return false; }
    for (const k of ['casing', 'brand', 'maxCpr', 'ship', 'maxShip', 'freeAt', 'ffl']) state.cmp[k] = String(raw[k] ?? '');
    state.cmp.view = raw.view || 'list'; state.cmp.noCa = raw.noCa === 'on'; state.cmp.showAll = raw.showAll === 'on';
    moreShown.clear(); safeResults(); rememberSearch();
    return true;
  }
  function safeResults() {
    try { renderResults(); } catch (e) {
      console.error(e);
      const el = $('#cmp-results'); if (el) el.innerHTML = '<div class="card empty"><strong>Couldn’t show results</strong>Something in the saved prices looks off. Pick the caliber again, or check back after the next price update (about every 2½ hours).</div>';
    }
  }

  const roundsTag = (l, r) => `${(l.estRounds || l.matchedRounds || l.oddCount) && !l.override?.rounds ? '~' : ''}${int(r.rounds)} rds`;
  const warnLine = (l, r) => (looksTooCheap(l.priceCents * 10 / r.rounds) || r.cheap ? '⚠ Unusually low price' : '');
  /** Summary card (default view): everything needed to choose, ~4–6 per screen. Tap it to open the full card underneath. */
  function offerRow(r, rank) {
    const { l, site, est } = r; const lk = linkFor(l, site);
    const b = L.brandOf(l), g = L.grainOf(l), c = L.casingOf(l);
    const tags = [b, g ? `${g} gr` : null, c ? L.CASING_LABEL[c] : null, roundsTag(l, r), `${money(l.priceCents)}/box`].filter(Boolean).map(esc).join(' · ');
    const best = r === r.bestRow; const w = warnLine(l, r);
    return `<details class="scard ${best ? 'best' : ''}"><summary>
      <span class="s-top">${logo(site)}<b class="s-site">${best ? 'Cheapest · ' : ''}${esc(site.name)}</b>${l.inStock === true ? '' : '<small class="muted"> · stock not stated</small>'}${l.old ? '<small class="muted"> · older price</small>' : ''}</span>
      <span class="s-mid">${thumbImg(l, 'row')}<span class="l-main"><b class="l-name">${esc(l.name)}</b><small class="l-tags">${tags}</small></span>
        <span class="l-price"><b class="${best ? 'good' : ''}">${L.formatCpr(est.mills)}</b><small>/rd</small><small>${r.shipKnown ? `≈ ${money(est.totalCents)} delivered` : `${money(l.priceCents)} + shipping`}</small></span></span>
      ${badges(site, r)}${w ? `<small class="s-warn">${esc(w)}</small>` : ''}${promoLine(site)}
    </summary>${offerCard(r, rank, r.bestRow, r.bench, true)}</details>`;
  }
  /** Small dealer logo (saved once on our own site); a letter badge shows if there isn't one. */
  const badImg = new Set();
  const logo = (site) => { const id = site?.catalogId; const ch = esc(String(site?.name || '?').trim().charAt(0).toUpperCase() || '?');
    return `<span class="logo" aria-hidden="true">${ch}${id && /^[a-z0-9-]+$/.test(id) && !badImg.has(`logos/${id}.webp`) ? `<img src="logos/${esc(id)}.webp" width="22" height="22" loading="lazy" decoding="async" alt="">` : ''}</span>`; };
  // A product photo when the robot has one; otherwise a clean drawing of the right kind of round, so every card has a picture.
  const SIL = {
    pistol: '<path d="M20 22c0-9 8-14 8-14s8 5 8 14z" fill="#c87f4c"/><rect x="20" y="22" width="16" height="22" fill="#d8b24f"/><rect x="19" y="44" width="18" height="4" rx="1" fill="#b38d2e"/>',
    rifle: '<path d="M24 16c0-8 4-12 4-12s4 4 4 12z" fill="#c87f4c"/><path d="M24 16h8l1 5 3 3v22H20V24l3-3z" fill="#d8b24f"/><rect x="19" y="46" width="18" height="4" rx="1" fill="#b38d2e"/>',
    rimfire: '<path d="M23 20c0-8 5-12 5-12s5 4 5 12z" fill="#9a9a9a"/><rect x="23" y="20" width="10" height="24" fill="#d8b24f"/><rect x="21" y="44" width="14" height="4" rx="1" fill="#b38d2e"/>',
    shotgun: '<rect x="19" y="8" width="18" height="30" rx="2" fill="#c0262c"/><rect x="18" y="38" width="20" height="10" fill="#d8b24f"/><rect x="17" y="48" width="22" height="3" rx="1" fill="#b38d2e"/>',
  };
  const silFor = (cal) => SIL[L.packGroup(cal || '')] || SIL.pistol;
  const thumbImg = (l, cls) => (l.thumb && !badImg.has(DATA_BASE.replace(/\/?$/, '/') + l.thumb)
    ? `<img class="thumb ${cls}" src="${esc(DATA_BASE.replace(/\/?$/, '/') + l.thumb)}" width="56" height="56" loading="lazy" decoding="async" alt="" data-cal="${esc(l.caliber || '')}">`
    : `<svg class="thumb ph ${cls}" viewBox="0 0 56 56" aria-hidden="true">${silFor(l.caliber)}</svg>`);
  document.addEventListener('error', (e) => { if (e.target?.classList?.contains('thumb') || (e.target?.tagName === 'IMG' && e.target.parentElement?.classList?.contains('logo'))) { badImg.add(e.target.getAttribute('src')); if (e.target.classList.contains('thumb')) { const ph = document.createElement('span'); ph.innerHTML = `<svg class="${e.target.className} ph" viewBox="0 0 56 56" aria-hidden="true">${silFor(e.target.dataset.cal)}</svg>`; e.target.replaceWith(ph.firstChild); } else e.target.remove(); } }, true); // a missing picture just disappears, and isn't asked for again this session
  const guess = (r) => (r.l.override?.rounds ? 0 : r.l.estRounds || r.l.oddCount ? 1 : 0);
  const bait = (r) => (looksTooCheap(r.l.priceCents * 10 / r.rounds) || r.cheap ? 2 : 0) + guess(r);
  function offerCard(r, rank, best, bench, inner = false) {
    const { l, site, est } = r;
    const lk = linkFor(l, site);
    const isBest = r === best;
    const vs = isBest
      ? (bench ? `<span class="${est.mills <= bench.mills ? 'good' : 'bad-text'}">${deltaMills(est.mills - bench.mills)}/rd vs your average ${L.formatCpr(bench.mills)}</span>` : '')
      : (best ? `<span class="muted">${deltaMills(est.mills - best.est.mills)}/rd vs cheapest</span>` : '');
    const countNote = '';
    const body = `
      ${inner ? '' : `<div class="card-top"><span class="chip ${isBest ? 'best' : ''}">${logo(site)}${isBest ? 'Cheapest · ' : ''}${esc(site.name)}</span>${l.inStock === true ? '<span class="chip">In stock</span>' : '<span class="chip paid">Stock not stated</span>'}${l.old ? ' <span class="chip warn">Older price</span>' : ''}</div>
      <div class="nameline">${thumbImg(l, 'card')}<h3>${esc(l.name)}</h3></div>`}
      ${inner ? (vs ? `<div>${vs}</div>` : '') : `<div><span class="cpr">${L.formatCpr(est.mills)}<small> /round</small></span><div>${vs}</div></div>`}
      <div class="stats"><div class="stat"><span class="label">One box${r.shipKnown ? ', delivered (est.)' : ' (shipping not included)'}</span><strong>${money(est.totalCents)}</strong></div><div class="stat"><span class="label">You get</span><strong>${int(est.totalRounds)} rds</strong></div></div>
      ${inner ? '' : badges(site, r)}
      ${countNote}
      ${looksTooCheap(l.priceCents * 10 / r.rounds) || r.cheap ? '<p class="banner warn" style="margin:0">⚠ Unusually low price for ammo. Check the dealer’s reputation and what the page says before you pay.</p>' : ''}
      <div class="actions two">${openBtn(lk)}${copyBtn(lk)}</div>
      <details class="more"><summary>Details</summary>
        <p class="breakdown">${est.units} × ${rounds(r.rounds)} @ ${money(l.priceCents)} = ${money(est.subtotalCents)} + shipping ${r.shipKnown ? `${money(est.shippingCents)}${site.autoShip && site.shipSet === false ? ' (rule read from the dealer’s site)' : ''}` : 'unknown (not included)'} + tax ${money(est.taxCents)} (est.)</p>
        <p class="muted">Price as of ${esc(fmtDate(isoOf(l.scrapedAt)))}. ${esc([L.brandOf(l), L.grainOf(l) ? `${L.grainOf(l)} gr` : '', L.casingOf(l) ? L.CASING_LABEL[L.casingOf(l)] : 'Casing not stated'].filter(Boolean).join(' · '))}</p>
        <div>${infoChips(site)} ${updateLink(site)}</div>
        ${promoNote(site)}
      </details>`;
    return inner ? `<div class="s-full">${body}</div>` : `<article class="card ${isBest ? 'winner' : ''}">${body}</article>`;
  }

  function renderResults() {
    const el = $('#cmp-results'); if (!el) return;
    const { rows, review, cap, want } = compute(); promoShown.clear(); const f0 = state.cmp;
    const ce = $('#c-cpr-err'); if (ce) { ce.hidden = cap.ok; ce.closest('.field')?.classList.toggle('invalid', !cap.ok); }
    tryHtml(updateFilterBtn);
    if (!state.sites.some((s) => s.enabled)) { el.innerHTML = '<div class="card empty"><strong>Pick your dealers</strong>Turn on the dealers you want to compare, then pick a caliber. The latest saved prices appear automatically.<button class="btn primary" data-cmp="dealers" style="margin-top:10px">Choose dealers</button></div>'; return; }
    if (!allListings().length) {
      const loading = state.cmp.caliber && state.snaps[state.cmp.caliber]?.loading;
      el.innerHTML = loading ? '<div class="card empty"><strong>Loading saved prices…</strong>One moment.</div>'
        : !state.cmp.caliber ? '<div class="card empty"><strong>Pick a caliber</strong>Choose one above and the latest in-stock prices from your dealers appear right away.</div>'
        : '<div class="card empty"><strong>No prices yet</strong>There are no saved in-stock prices for this caliber from your dealers. Try another caliber, turn on more dealers, or check back after the next price update (about every 2½ hours).</div>'; return;
    }

    const byCal = new Map();
    for (const r of rows) { if (!byCal.has(r.cal)) byCal.set(r.cal, []); byCal.get(r.cal).push(r); }
    let html = '';
    const sites = new Set(rows.map((r) => r.site.id));
    if (rows.length) html += badgeKey();
    html += `<p class="muted">${int(rows.length)} offer${rows.length === 1 ? '' : 's'} from ${sites.size} site${sites.size === 1 ? '' : 's'} · ${f0.pack ? `${esc(packLabel(f0.pack))} only · ` : ''}${esc(sortLabel(f0.sort))} first (box price, before shipping and tax)</p>`;
    for (const cal of [...byCal.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      // too-good-to-be-true prices never win the "Cheapest" spot: they sort after every normal-looking offer
      { // ...and "too good" is judged against this caliber's own going rate (22 LR at 6¢ is normal; 9mm at 6¢ is not)
        const m = byCal.get(cal).filter((r) => !guess(r)).map((r) => r.l.priceCents * 10 / r.rounds).sort((a, b) => a - b);
        const med = m.length >= 5 ? m[m.length >> 1] : 0;
        for (const r of byCal.get(cal)) r.cheap = !!med && r.l.priceCents * 10 / r.rounds < med * 0.4;
      }
      let list = byCal.get(cal).sort(sorter('cpr'));     // cheapest per round first: picks each dealer's best offer and the "Cheapest" one
      if (!state.cmp.showAll) { const seen = new Set(); list = list.filter((r) => (seen.has(r.site.id) ? false : (seen.add(r.site.id), true))); }
      const cheapest = list.find((r) => !bait(r)) || null;
      list = [...list].sort(sorter(state.cmp.sort || 'cpr'));
      const bench = ownAvg(cal);
      const total = list.length; const LIMIT = 40; if (total > LIMIT && !moreShown.has(cal)) list = list.slice(0, LIMIT);
      html += `<div class="cmp-h"><h2>${esc(cal)}</h2><span class="muted">${bench ? `you’ve paid ${L.formatCpr(bench.mills)}/rd avg · ` : ''}${new Set(list.map((r) => r.site.id)).size} site${new Set(list.map((r) => r.site.id)).size === 1 ? '' : 's'}</span></div>`;
      for (const r of list) { r.bestRow = cheapest; r.bench = bench; }
      html += state.cmp.view === 'list' ? `<div class="scards">${list.map((r, i) => tryHtml(() => offerRow(r, i))).join('')}</div>` : list.map((r, i) => tryHtml(() => offerCard(r, i, cheapest, bench))).join('');
      if (list.length < total) html += `<button class="btn secondary" data-cmp="more" data-cal="${esc(cal)}">Show all ${int(total)} ${esc(cal)} offers</button>`;
    }
    if (!rows.length) html += '<div class="card empty"><strong>Nothing matches</strong>Try another caliber, or loosen a filter.</div>';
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
  const FKEYS = ['q', 'caliber', 'pack', 'sort', 'maxCpr', 'ship', 'showAll', 'maxShip', 'freeAt', 'ffl', 'casing', 'brand', 'noCa'];
  const isBlank = (f) => !String(f.q || '').trim() && !f.caliber && !String(f.maxCpr).trim() && !f.ship && !String(f.maxShip).trim() && !String(f.freeAt).trim() && !f.ffl && !f.casing && !f.brand;
  const CASING_WORD = { brass: 'brass', steel: 'steel', aluminum: 'aluminum', nosteel: 'no steel', nobrass: 'no brass', noalum: 'no aluminum' };
  const recentLabel = (f) => [f.caliber, f.brand, CASING_WORD[f.casing], String(f.maxCpr).trim() && `≤ $${String(f.maxCpr).trim().replace(/^\$/, '')}`, f.ship === 'free' ? 'free ship' : f.ship === 'paid' ? 'paid ship' : f.ship === 'unknown' ? 'ship unknown' : '', String(f.maxShip).trim() && `ship ≤ $${String(f.maxShip).trim().replace(/^\$/, '')}`, String(f.freeAt).trim() && `free ≤ $${String(f.freeAt).trim().replace(/^\$/, '')}`, f.ffl === 'yes' ? 'FFL req.' : f.ffl === 'no' ? 'no FFL' : f.ffl === 'unknown' ? 'FFL unknown' : '', f.pack ? packLabel(f.pack) : 'any size', f.sort && f.sort !== 'cpr' ? sortLabel(f.sort).toLowerCase() : ''].filter(Boolean).join(' · ');
  let recentTimer = 0; let editingTop = false;   // true while you keep refining the search you just ran
  const DEFAULTS = { q: '', caliber: '', pack: '', sort: 'cpr', maxCpr: '', ship: '', showAll: false, maxShip: '', freeAt: '', ffl: '', casing: '', brand: '', noCa: true };
  function rememberSearch() {
    clearTimeout(recentTimer);
    recentTimer = setTimeout(async () => {
      const f = Object.fromEntries(FKEYS.map((k) => [k, state.cmp[k] ?? DEFAULTS[k]]));
      if (isBlank(f) || parseCap(f.maxCpr).ok === false) return;
      const key = JSON.stringify(f);
      let list = state.recent.filter((r) => JSON.stringify(r) !== key);
      // Refining the same caliber you just searched (adding a brand, a word, a filter) updates that entry instead of adding another.
      if (editingTop && list[0] && list[0].caliber === f.caliber) list = list.slice(1);
      state.recent = [f, ...list].slice(0, 5); editingTop = true;
      await DB.setMeta('recent', state.recent).catch(() => {});
      renderRecent();
    }, 1200);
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
      <div class="row"><button type="button" class="btn secondary" data-cmp="dealers-on">Turn all on</button><button type="button" class="btn secondary" data-cmp="dealers-off">Hide all</button><button type="button" class="btn secondary" data-cmp="suggest">Suggest a dealer</button></div>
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
        if (l.fromSnapshot) {
          const all = { ...(state.overrides || {}) }; if (l.override) all[okey(l)] = l.override; else delete all[okey(l)];
          state.overrides = Object.fromEntries(Object.entries(all).slice(-800)); dropDerived();
          await DB.setMeta('overrides', state.overrides);
        } else await DB.put('listings', l); toast('Saved — remembered for future scrapes'); refresh(); return true;
      },
    });
  }

  // ---------- events ----------
  document.addEventListener('click', async (e) => {
    const bd = e.target.closest?.('.scard .bdg[aria-label], .card .bdg[aria-label]');
    if (bd) { e.preventDefault(); toast(bd.getAttribute('aria-label')); return; }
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
        case 'recent': { const r = state.recent[+b.dataset.i]; if (r) { clearTimeout(recentTimer); Object.assign(state.cmp, DEFAULTS, r, { q: '' }); state.recent = [r, ...state.recent.filter((x) => x !== r)]; editingTop = true; DB.setMeta('recent', state.recent).catch(() => {}); render(root); } break; }
        case 'recent-del': { state.recent.splice(+b.dataset.i, 1); await DB.setMeta('recent', state.recent); renderRecent(); break; }
        case 'dealers': openDealers(); break;
        case 'suggest': openSuggest(); break;
        case 'update-dealer': if (site) openUpdateDealer(site); break;
        case 'dealers-on': for (const d of DEALERS) await setDealer(`cat:${d.id}`, true); repaintDealers(); refresh(); break;
        case 'dealers-off': for (const s of state.sites) if (s.enabled) { s.enabled = false; await DB.put('sites', s); } repaintDealers(); refresh(); break;
        case 'copy': await copyText(b.dataset.url); break;
        case 'proxy': openProxy(); break;
        case 'test': testProxy(); break;
        case 'more': moreShown.add(b.dataset.cal); safeResults(); break;
        case 'filters': openFilters(); break;
        case 'clear-filters': { const form = $('#sheet-form'); if (form) { for (const el of form.querySelectorAll('select, input')) { if (el.type === 'checkbox') el.checked = el.name === 'noCa'; else if (el.tagName === 'SELECT') el.value = el.name === 'view' ? (state.cmp.view || 'list') : ''; else el.value = ''; } } toast('Cleared. Tap Update filters to apply'); break; }
      }
    } catch (err) { console.error(err); toast(`Something went wrong: ${err.message || err}`); }
  });
  let typeTimer = 0; const moreShown = new Set();
  const onFilter = (e) => {
    const k = e.target.dataset?.cmpf; if (!k) return;
    state.cmp[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'caliber') { // a new caliber starts a new recent-search entry; the other filters stay as they are
      editingTop = false; moreShown.clear();
      fillBrands();
    }
    if (k === 'caliber') { tryHtml(renderSnapLine); ensureSnap(); }
    if (e.type === 'input' && e.target.type !== 'checkbox' && e.target.tagName === 'INPUT') { clearTimeout(typeTimer); typeTimer = setTimeout(safeResults, 160); } else safeResults();
    rememberSearch();
  };
  document.addEventListener('input', (e) => { if (e.target.id === 'dl-q') repaintDealers(); });
  document.addEventListener('change', async (e) => { const k = e.target.dataset?.dealer; if (!k) return; await setDealer(k, e.target.checked); repaintDealers(); refresh(); });
  document.addEventListener('input', onFilter);
  document.addEventListener('change', onFilter);

  return { render, pruneOld, autoRefresh, refresh, openUpdateDealer, openSuggest, async load() { state.proxy = await DB.getMeta('proxy').catch(() => null); { const raw = (await DB.getMeta('recent').catch(() => null)) || []; const seen = new Set(); state.recent = raw.map((r) => { const { docs, want, ...rest } = r || {}; return { pack: '', ...rest, q: '' }; }).filter((r) => r.caliber && !seen.has(JSON.stringify(r)) && seen.add(JSON.stringify(r))).slice(0, 5); } state.overrides = (await DB.getMeta('overrides').catch(() => null)) || {}; state.sites.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    // Every dealer on the list starts switched ON (once per device). Dealers you already turned on or off keep your choice.
    if (!(await DB.getMeta('dealersSeeded').catch(() => null))) {
      for (const d of DEALERS) if (!siteForCat(d.id)) await setDealer(`cat:${d.id}`, true);
      await DB.setMeta('dealersSeeded', 1).catch(() => {});
    }
  } };
}
