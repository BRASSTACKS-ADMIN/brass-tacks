// Which calibers are refreshed how often, and the words dealers use for each caliber in menus and URLs.
import { ALL_CALIBERS, aliasesFor, norm, mentions } from '../lib.js';

// HOT: every hourly run. WARM: every 3 hours (00, 03, 06 … UTC). COLD: once a day (10:00 UTC).
export const HOT = ['9mm', '5.56 NATO', '.223 Rem', '.22 LR', '12ga', '.308 Win', '7.62x39', '.45 ACP', '.380 ACP', '.300 BLK'];
export const WARM = ['6.5 Creedmoor', '10mm', '.357 Mag', '.40 S&W', '.38 Special', '.30-06', '5.7x28', '20ga', '.44 Mag', '7.62x54R', '.22 WMR', '.17 HMR', '.243 Win', '.45 Colt'];
export const COLD = ALL_CALIBERS.filter((c) => !HOT.includes(c) && !WARM.includes(c));

export const tierOf = (cal) => (HOT.includes(cal) ? 'hot' : WARM.includes(cal) ? 'warm' : 'cold');
/** Which calibers are due at this time (a Date), unless overridden. Stateless on purpose: no database needed. */
/** true = every caliber is refreshed every hour (same freshness for everyone). false = hot hourly, warm every 3 h, cold daily (lighter on dealer sites). */
export const EVERY_CALIBER_HOURLY = true;
export function dueCalibers(now = new Date(), { all = false, only = null, tiered = !EVERY_CALIBER_HOURLY } = {}) {
  if (only?.length) return ALL_CALIBERS.filter((c) => only.includes(c));
  if (all || !tiered) return [...ALL_CALIBERS];
  const h = now.getUTCHours();
  return [...HOT, ...(h % 3 === 0 ? WARM : []), ...(h === 10 ? COLD : [])];
}

export const slug = (cal) => String(cal).toLowerCase().replace(/&/g, 'and').replace(/\./g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export { aliasesFor, norm, mentions };
