// First-run helper for iPhone/iPad: a website can't add itself to the Home Screen (Safari has no install prompt),
// so when the app is opened in a Safari tab this screen explains how, before anything else. Nothing is stored or sent.
export const isIOS = (ua = navigator.userAgent, platform = navigator.platform, touch = navigator.maxTouchPoints) =>
  /iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && touch > 1); // iPadOS can look like a Mac
export const isStandalone = () => { try { return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; } catch { return false; } };
/** Apps like Facebook, Instagram or Messenger open links in their own mini-browser, which can't add to the Home Screen. */
export const inAppBrowser = (ua = navigator.userAgent) => /FBAN|FBAV|FB_IAB|Instagram|Messenger|Snapchat|Line\/|MicroMessenger|Twitter|GSA\//i.test(ua);
export const needsHelp = () => isIOS() && !isStandalone();

const SKIP = 'abt-install-skip';

/** Resolves right away when not needed; otherwise shows the guide until the person continues in the browser anyway. */
export function requireHomeScreen({ force = false } = {}) {
  let skipped = false; try { skipped = sessionStorage.getItem(SKIP) === '1'; } catch { /* storage may be blocked */ }
  if (!force && (!needsHelp() || skipped)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const el = document.createElement('div'); el.id = 'install-gate'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Add to Home Screen');
    const iab = inAppBrowser();
    el.innerHTML = `<div class="ig-card">
      <img src="icons/icon-192.png" width="72" height="72" alt="" class="ig-logo">
      <h1>Add Brass Tacks to your Home Screen</h1>
      ${iab ? '<p class="ig-warn"><b>You’re inside another app’s browser.</b> Open this link in <b>Safari</b> first (tap the compass or “Open in Safari” in that app’s menu, or copy the link and paste it into Safari). Only Safari can add it to your Home Screen.</p>' : ''}
      <p>It works like an app: full screen, works offline, and your records stay on your phone.</p>
      <ol class="ig-steps">
        <li>Tap the <b>Share</b> button in Safari (the square with an arrow, at the bottom or top of the screen).</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
        <li>Tap <b>Add</b>. Then open <b>Brass Tacks</b> from your Home Screen and set it up there.</li>
      </ol>
      <p class="ig-note">Important: the Home Screen app and this Safari tab keep <b>separate</b> data. Do your setup in the Home Screen app so nothing has to be moved.</p>
      <button type="button" class="btn secondary" id="ig-skip">Continue in the browser anyway</button>
    </div>`;
    document.body.appendChild(el);
    el.querySelector('#ig-skip').addEventListener('click', () => { try { sessionStorage.setItem(SKIP, '1'); } catch { /* fine */ } el.remove(); resolve(true); });
    el.querySelector('#ig-skip').focus();
  });
}
