// Profile (username) + first-run setup screen + the welcome splash shown on open when no PIN is set.
import * as DB from './db.js';
import { SPLASH_MS } from './config.js';

const NAME_RE = /^[\p{L}\p{N} ._'-]{1,20}$/u;
export const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const validName = (s) => NAME_RE.test(cleanName(s)) && /[\p{L}\p{N}]/u.test(cleanName(s));
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* storage may be unavailable */ } };
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

export function initProfile({ $, state, settings, toast }) {
  state.profile = null;
  const hasCrypto = () => !!globalThis.crypto?.subtle;

  async function load() {
    let p = await DB.getMeta('profile').catch(() => null);
    if (!p) { const n = lsGet('abt-name'); if (n && validName(n)) { p = { name: cleanName(n), createdAt: Date.now() }; await DB.setMeta('profile', p).catch(() => {}); } }
    state.profile = p || null;
    lsSet('abt-name', p ? p.name : null);
  }
  async function saveName(name) {
    if (!validName(name)) { toast('Username: 1–20 letters, numbers, spaces or . _ - \''); return false; }
    state.profile = { ...(state.profile || { createdAt: Date.now() }), name: cleanName(name) };
    await DB.setMeta('profile', state.profile); lsSet('abt-name', state.profile.name); return true;
  }

  /** Shows the setup screen until a username (and PIN, where the browser supports it) is created. Resolves true if it ran. */
  function requireProfile() {
    if (state.profile) return Promise.resolve(false);
    const el = $('#setup'); const pinOk = hasCrypto();
    el.innerHTML = `
      <p class="brand" aria-hidden="true"><span>Brass</span><span class="slab"><span>Tacks</span></span></p>
      <h2 class="welcome-h">Set up your profile</h2>
      <p class="muted">Stays on this phone. No account, no email.</p>
      <form id="su-form" novalidate>
        <div class="field" data-field="name"><label for="su-name">Username</label><input id="su-name" maxlength="20" autocomplete="off" autocapitalize="words" spellcheck="false" placeholder="What should we call you?"><p class="err" hidden></p></div>
        ${pinOk ? `<div class="field" data-field="pin"><label for="su-pin">PIN (4–6 digits)</label><input id="su-pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off"><p class="err" hidden></p></div>
        <div class="field" data-field="pin2"><label for="su-pin2">Confirm PIN</label><input id="su-pin2" type="password" inputmode="numeric" maxlength="6" autocomplete="off"><p class="err" hidden></p></div>` : '<p class="hint">A PIN needs the secure (https) address, so it’s skipped here.</p>'}
        <button type="submit" class="btn primary" id="su-go">Create profile</button>
      </form>
      <p class="hint">The PIN is asked when you open the app. You can change your username or turn the PIN off anytime in Settings.</p>`;
    el.hidden = false; document.body.classList.add('welcoming');
    const fail = (name, msg) => { const f = el.querySelector(`[data-field="${name}"]`); f.classList.add('invalid'); const e = f.querySelector('.err'); e.hidden = false; e.textContent = msg; };
    return new Promise((resolve) => {
      el.querySelector('#su-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        el.querySelectorAll('.field').forEach((f) => { f.classList.remove('invalid'); f.querySelector('.err').hidden = true; });
        const name = el.querySelector('#su-name').value; const pin = el.querySelector('#su-pin')?.value ?? ''; const pin2 = el.querySelector('#su-pin2')?.value ?? '';
        let bad = false;
        if (!validName(name)) { fail('name', 'Enter 1–20 letters or numbers'); bad = true; }
        if (pinOk) {
          if (!/^\d{4,6}$/.test(pin)) { fail('pin', 'PIN must be 4 to 6 digits'); bad = true; }
          else if (pin !== pin2) { fail('pin2', 'The two PINs don’t match'); bad = true; }
        }
        if (bad) return;
        el.querySelector('#su-go').disabled = true;
        await saveName(name);
        if (pinOk) await settings.setPin(pin);
        el.hidden = true; document.body.classList.remove('welcoming'); el.innerHTML = '';
        resolve(true);
      });
      el.querySelector('#su-name').focus();
    });
  }

  // ----- splash: logo + "Welcome, Name" for a moment while the app finishes loading (only when no PIN is set) -----
  const ms = () => { const o = Number(lsGet('abt-splash-ms')); return Number.isFinite(o) && lsGet('abt-splash-ms') !== null ? o : SPLASH_MS; }; // abt-splash-ms: dev/test override
  async function endSplash() {
    const el = $('#splash'); if (el.hidden) return;
    const wait = Math.max(0, ms() - performance.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    el.classList.add('out'); await new Promise((r) => setTimeout(r, 380)); el.hidden = true; el.classList.remove('out');
  }
  function showSplash() { const el = $('#splash'); if (!state.profile) { el.hidden = true; return; } $('#splash-name').textContent = state.profile.name; el.hidden = false; }
  return { load, saveName, requireProfile, showSplash, endSplash };
}
