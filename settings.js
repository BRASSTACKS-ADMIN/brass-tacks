// Settings (cog), themes, PIN lock, and price-data / cache controls.
import * as DB from './db.js';
import * as L from './lib.js';
import { APP_VERSION } from './config.js';

export const THEMES = [
  { id: 'blackout', name: 'Blackout', bar: '#000000', flat: 'linear-gradient(135deg,#0a0a0a 60%,#e10600 60%)' },
  { id: 'light', name: 'Light', bar: '#ffffff', flat: 'linear-gradient(135deg,#f1f1f1 60%,#d40000 60%)' },
  { id: 'topo', name: 'Topographic', bar: '#000000', img: 'topo' },
  { id: 'night', name: 'Night', bar: '#000000', img: 'night' },
  { id: 'woodland', name: 'Woodland', bar: '#12150d', img: 'woodland' },
  { id: 'transitional', name: 'Transitional', bar: '#1b1d14', img: 'transitional' },
  { id: 'arid', name: 'Arid', bar: '#221c13', img: 'arid' },
  { id: 'digital', name: 'Digital', bar: '#10170e', img: 'digital' },
  { id: 'tiger', name: 'Tiger Stripe', bar: '#14140c', img: 'tiger' },
  { id: 'fleck', name: 'Fleck', bar: '#11150d', img: 'fleck' },
  { id: 'alpine', name: 'Alpine', bar: '#f6f8f9', img: 'alpine' },
];
/** Old theme names → their replacements (so nobody's choice is lost after the update). */
export const OLD_THEMES = { multicam: 'transitional', blackcam: 'night', snow: 'alpine' };
const DEFAULTS = { theme: 'blackout', startTab: 'purchases', wantRounds: '1000', autoRefresh: true, taxPct: '', taxBps: 0, exciseCA: false };
const TABS = { purchases: 'Purchases', history: 'Cost History', inventory: 'Inventory', search: 'Search' };
const PIN_ITER = 150000;

export function initSettings(ctx) {
  const { state, $, esc, int, toast, openSheet, closeSheet, showErrors, field, openData, compare, profile } = ctx;
  state.settings = { ...DEFAULTS };

  // ---------- theme ----------
  function applyTheme(id) {
    id = OLD_THEMES[id] || id;
    const t = THEMES.find((x) => x.id === id) ?? THEMES[0];
    if (t.id === 'blackout') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t.id;
    try { localStorage.setItem('abt-theme', t.id === 'blackout' ? '' : t.id); } catch { /* storage may be unavailable */ }
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.bar);
  }

  async function load() {
    const saved = await DB.getMeta('settings').catch(() => null);
    state.settings = { ...DEFAULTS, ...(saved || {}) };
    state.settings.theme = OLD_THEMES[state.settings.theme] || state.settings.theme;
    if (!THEMES.some((t) => t.id === state.settings.theme)) state.settings.theme = 'blackout';
    applyTheme(state.settings.theme);
    state.cmp.want = String(state.settings.wantRounds);
  }
  const save = () => DB.setMeta('settings', state.settings).catch(() => {});

  // ---------- PIN (PBKDF2-hashed; asked once per fresh open, never when switching back) ----------
  const hasCrypto = () => !!globalThis.crypto?.subtle;
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function derive(pin, salt, iter) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
  }
  const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; };
  const validPin = (p) => /^\d{4,6}$/.test(String(p ?? ''));

  async function setPin(pin) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    await DB.setMeta('pin', { salt: b64(salt), hash: await derive(pin, salt, PIN_ITER), iter: PIN_ITER, len: pin.length });
    await DB.setMeta('pinState', { fails: 0, until: 0 });
    try { localStorage.setItem('abt-pin', '1'); } catch { /* ignore */ }
  }
  /** → {ok} | {ok:false, wait:seconds} ; wrong tries are counted and back off (5 misses → 30 s, doubling, max 15 min). */
  async function checkPin(pin) {
    const rec = await DB.getMeta('pin'); if (!rec) return { ok: true };
    const st = (await DB.getMeta('pinState')) || { fails: 0, until: 0 };
    if (Date.now() < st.until) return { ok: false, wait: Math.ceil((st.until - Date.now()) / 1000) };
    const ok = same(await derive(pin, unb64(rec.salt), rec.iter), rec.hash);
    if (ok) { await DB.setMeta('pinState', { fails: 0, until: 0 }); return { ok: true }; }
    const fails = st.fails + 1;
    const until = fails >= 5 ? Date.now() + Math.min(900, 30 * 2 ** (fails - 5)) * 1000 : 0;
    await DB.setMeta('pinState', { fails, until });
    return { ok: false, wait: until ? Math.ceil((until - Date.now()) / 1000) : 0, left: Math.max(0, 5 - fails) };
  }

  // ----- lock screen (shown only by requireUnlock() at app start) -----
  function showLock(rec) {
    return new Promise((resolve) => {
      const el = $('#lock'); let entry = ''; let busy = false;
      const msg = $('#lock-msg'); const dots = $('#lock-dots');
      const say = (t, bad = false) => { msg.textContent = t; msg.classList.toggle('bad', bad); };
      const paint = () => { dots.innerHTML = Array.from({ length: rec.len }, (_, i) => `<i class="${i < entry.length ? 'on' : ''}"></i>`).join(''); };
      $('#lock-pad').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" class="key" data-k="${n}" aria-label="${n}">${n}</button>`).join('') + `<span></span><button type="button" class="key" data-k="0" aria-label="0">0</button><button type="button" class="key" data-k="del" aria-label="Delete">⌫</button>`;
      const finish = () => { el.hidden = true; document.body.classList.remove('locked'); document.removeEventListener('keydown', onKey); el.removeEventListener('click', onClick); resolve(); };
      async function submit() {
        busy = true;
        const r = await checkPin(entry).catch(() => ({ ok: false }));
        busy = false;
        if (r.ok) return finish();
        entry = ''; paint(); dots.classList.remove('shake'); void dots.offsetWidth; dots.classList.add('shake');
        say(r.wait ? `Too many tries. Wait ${r.wait} s.` : `Wrong PIN${r.left != null ? ` — ${r.left} tr${r.left === 1 ? 'y' : 'ies'} before a timeout` : ''}`, true);
      }
      function press(k) {
        if (busy) return;
        if (k === 'del') entry = entry.slice(0, -1);
        else if (entry.length < rec.len) entry += k;
        paint();
        if (entry.length === rec.len) submit();
      }
      const onClick = (e) => { const k = e.target.closest('[data-k]')?.dataset.k; if (k) press(k); };
      const onKey = (e) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('del'); };
      el.addEventListener('click', onClick); document.addEventListener('keydown', onKey);
      $('#lock-forgot').onclick = async () => {
        if (!confirm('Reset the app?\n\nThere is no way to recover a forgotten PIN. Resetting erases ALL purchases, inventory, saved sites and settings on this device. (You can restore purchases from a CSV backup afterwards.)') ||
            !confirm('Really erase everything on this device and remove the PIN?')) return;
        await DB.wipeEverything(); try { ['abt-theme', 'abt-name', 'abt-pin'].forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
        location.reload();
      };
      $('#lock-welcome').textContent = state.profile ? `Welcome, ${state.profile.name}` : '';
      paint(); say('Enter PIN'); document.body.classList.add('locked'); el.hidden = false;
      DB.getMeta('pinState').then((st) => { if (st && Date.now() < st.until) say(`Too many tries. Wait ${Math.ceil((st.until - Date.now()) / 1000)} s.`, true); }).catch(() => {});
    });
  }
  /** Called once at startup. Resolves immediately when no PIN is set. A page reload = "fresh open" = ask again. */
  async function requireUnlock() {
    const rec = await DB.getMeta('pin').catch(() => null);
    try { localStorage.setItem('abt-pin', rec ? '1' : '0'); } catch { /* ignore */ }
    if (!rec) return;
    if (!hasCrypto()) { $('#lock').hidden = false; document.body.classList.add('locked'); $('#lock-msg').textContent = 'Open the app from its https address to unlock.'; return new Promise(() => {}); }
    await showLock(rec);
  }

  // ---------- settings sheet ----------
  function swatch(t, sel) {
    const style = t.img ? `background-image:url(themes/${t.img}.webp);background-size:cover` : `background:${t.flat}`;
    return `<button type="button" class="swatch" data-set="theme" data-val="${t.id}" aria-pressed="${sel}"><span class="sw" style="${style}"></span><span>${esc(t.name)}</span></button>`;
  }
  async function open() {
    const s = state.settings; const pin = await DB.getMeta('pin').catch(() => null);
    openSheet({
      title: 'Settings',
      body: `
        <p class="sect">Theme</p>
        <div class="themes">${THEMES.map((t) => swatch(t, s.theme === t.id)).join('')}</div>

        <p class="sect">Profile</p>
        <div class="setrow"><label class="label" for="set-name">Username</label>
          <input id="set-name" type="text" maxlength="20" autocomplete="off" data-set="username" value="${esc(state.profile?.name ?? '')}"></div>

        <p class="sect">Security</p>
        <p class="muted">PIN lock: <b>${pin ? 'On' : 'Off'}</b>. It’s asked once each time the app is opened fresh — not when you switch back to it from another app or tab.</p>
        ${hasCrypto() ? '' : '<div class="banner warn" style="margin:0">PIN lock needs a secure (https) address. It will work from your deployed app.</div>'}
        ${pin
          ? '<div class="row"><button type="button" class="btn secondary" data-set="pin-change">Change PIN</button><button type="button" class="btn secondary" data-set="pin-remove">Remove PIN</button></div><button type="button" class="btn secondary" data-set="lock-now">Lock now</button>'
          : `<button type="button" class="btn primary" data-set="pin-new" ${hasCrypto() ? '' : 'disabled'}>Set a PIN</button>`}

        <p class="sect">App</p>
        <div class="setrow"><label class="label" for="set-start">Open on screen</label>
          <select id="set-start" data-set="startTab">${Object.entries(TABS).map(([k, v]) => `<option value="${k}" ${s.startTab === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>

        <p class="sect">Prices</p>
        <div class="setrow"><label class="label" for="set-tax">My sales-tax rate % (for standard dealers that charge tax)</label>
          <input id="set-tax" type="text" inputmode="decimal" data-set="taxPct" value="${esc(s.taxPct ?? '')}" placeholder="e.g. 7.25"></div>
        <label class="check"><input type="checkbox" data-set="exciseCA" ${s.exciseCA ? 'checked' : ''}> Add California’s 11% ammo excise tax</label>
        <p class="hint" style="margin-top:-4px">Note: this may throw off pricing and not show accurate costs. Whether and how it’s charged depends on the dealer and the California vendor your order ships to.</p>
        <p class="hint">Your purchases, sites, settings and recent searches are kept permanently. Scraped prices are only the latest snapshot — each refresh replaces the old one, so nothing piles up. The app updates its own files in the background.</p>

        <p class="sect">Backup &amp; help</p>
        <button type="button" class="btn secondary" data-set="open-data">Backup, import &amp; Home Screen help</button>
        <p class="hint">A PIN keeps people out of the app screen; it doesn’t encrypt the data stored on the phone. Keep a CSV backup.</p>
        <p class="app-version">Brass Tacks ${esc(APP_VERSION)}</p>`,
    });
  }

  // PIN sheets
  const pinField = (name, label, hint = '') => field(name, label, { type: 'password', inputmode: 'numeric', hint });
  function openPinForm({ title, fields, onOk }) {
    openSheet({
      title, saveLabel: 'Save', body: fields,
      async onSubmit(raw) {
        const errors = await onOk(raw);
        if (errors) { showErrors(errors); return false; }
        setTimeout(open, 0); return true;
      },
    });
  }
  const needCurrent = async (raw, errors) => {
    const r = await checkPin(String(raw.current ?? ''));
    if (!r.ok) errors.current = r.wait ? `Too many tries. Wait ${r.wait} s.` : 'That isn’t your current PIN';
  };
  const checkNew = (raw, errors) => {
    if (!validPin(raw.pin1)) errors.pin1 = 'PIN must be 4 to 6 digits';
    else if (raw.pin1 !== raw.pin2) errors.pin2 = 'The two PINs don’t match';
  };

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-set]'); if (!b || b.tagName === 'SELECT' || b.tagName === 'INPUT') return;
    const k = b.dataset.set;
    try {
      if (k === 'theme') {
        state.settings.theme = b.dataset.val; applyTheme(b.dataset.val); await save();
        document.querySelectorAll('.swatch').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.val === b.dataset.val)));
      } else if (k === 'pin-new') {
        openPinForm({ title: 'Set PIN', fields: pinField('pin1', 'New PIN (4–6 digits)') + pinField('pin2', 'Confirm PIN'),
          async onOk(raw) { const er = {}; checkNew(raw, er); if (Object.keys(er).length) return er; await setPin(raw.pin1); toast('PIN set'); } });
      } else if (k === 'pin-change') {
        openPinForm({ title: 'Change PIN', fields: pinField('current', 'Current PIN') + pinField('pin1', 'New PIN (4–6 digits)') + pinField('pin2', 'Confirm new PIN'),
          async onOk(raw) { const er = {}; await needCurrent(raw, er); if (!er.current) checkNew(raw, er); if (Object.keys(er).length) return er; await setPin(raw.pin1); toast('PIN changed'); } });
      } else if (k === 'pin-remove') {
        openPinForm({ title: 'Remove PIN', fields: pinField('current', 'Enter your PIN to remove it'),
          async onOk(raw) { const er = {}; await needCurrent(raw, er); if (er.current) return er; await DB.remove('meta', 'pin'); await DB.remove('meta', 'pinState'); try { localStorage.setItem('abt-pin', '0'); } catch { /* ignore */ } toast('PIN removed'); } });
      } else if (k === 'lock-now') location.reload();
      else if (k === 'open-data') openData();
    } catch (err) { console.error(err); toast(`Something went wrong: ${err.message || err}`); }
  });

  const onChange = async (e) => {
    const t = e.target; const k = t.dataset?.set; if (!k || !['SELECT', 'INPUT'].includes(t.tagName)) return;
    if (k === 'username') { await profile.saveName(t.value); return; }
    if (k === 'startTab') state.settings.startTab = t.value;
    else if (k === 'wantRounds') { const n = parseInt(String(t.value).replace(/\D/g, ''), 10); if (!(n >= 1)) return; state.settings.wantRounds = String(n); state.cmp.want = String(n); }
    else if (k === 'taxPct') { const p = L.parsePercent(t.value); if (!p.ok) return; state.settings.taxPct = t.value; state.settings.taxBps = p.bps || 0; compare.refresh(); }
    else if (k === 'autoRefresh') state.settings.autoRefresh = t.checked;
    else if (k === 'exciseCA') { state.settings.exciseCA = t.checked; compare.refresh(); }
    await save();
  };
  document.addEventListener('change', onChange);
  document.addEventListener('input', (e) => { if (e.target.dataset?.set === 'wantRounds') onChange(e); });

  return { load, open, requireUnlock, applyTheme, setPin };
}
