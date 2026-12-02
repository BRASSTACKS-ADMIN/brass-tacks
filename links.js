// Link safety for anything that leaves the app. Pure functions (no DOM), unit-tested.
// Rule: a result may only link to the dealer's OWN website. Scraped pages can contain any URL, so a
// hostile or hacked page must not be able to send you to a look-alike site from inside this app.

/** Domains that must never be linked, scraped or shown (add one per entry, e.g. 'bad-ammo-deals.example'). */
export const BLOCKED_HOSTS = [];

const bare = (h) => String(h ?? '').toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
export const hostOf = (u) => { try { return bare(new URL(String(u).trim()).hostname); } catch { return ''; } };
// Only when the app itself is served from this computer (developer testing) may local fixtures be linked.
const DEV = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const isLocalDev = (h) => DEV && (h === 'localhost' || h === '127.0.0.1');
const isIpish = (h) => /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':') || /^\d+$/.test(h);

/** True when `host` is `base` or a subdomain of it (shop.example.com is the same site as example.com). */
export function sameSite(host, base) {
  host = bare(host); base = bare(base);
  return !!host && !!base && (host === base || host.endsWith(`.${base}`));
}

/**
 * Returns { href, host } if `raw` is a safe web link to one of the dealer's own sites, else null.
 * `homes` = the dealer's known addresses (home page, pages you added). Rejects: non-http(s) schemes
 * (javascript:, data:, mailto:…), embedded user:pass@, bare IPs, hosts without a dot, blocked domains,
 * and any host that is not the dealer's own. Upgrades http→https when the dealer itself uses https.
 */
export function safeLink(raw, homes = [], blocked = BLOCKED_HOSTS) {
  let u;
  try { u = new URL(String(raw ?? '').trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  const host = bare(u.hostname);
  if (!host || (!isLocalDev(host) && (!host.includes('.') || isIpish(host)))) return null;
  if (blocked.some((b) => sameSite(host, b))) return null;
  const list = (Array.isArray(homes) ? homes : [homes]).filter(Boolean).map(String);
  if (!list.some((h) => sameSite(host, hostOf(h)))) return null;
  if (u.protocol === 'http:' && list.some((h) => /^https:/i.test(h) && sameSite(host, hostOf(h)))) u.protocol = 'https:';
  return { href: u.href, host };
}

/** A page address the user adds for a dealer must be on that dealer's own site (and not blocked). */
export function pageAllowed(pageUrl, dealerHome, blocked = BLOCKED_HOSTS) {
  if (isLocalDev(hostOf(pageUrl))) return true; // developer testing against a local fixture only
  if (!dealerHome) { const h = hostOf(pageUrl); return !!h && !blocked.some((b) => sameSite(h, b)); }
  return !!safeLink(pageUrl, [dealerHome], blocked);
}

/** Makes a scraped record safe to store, or returns null to drop it. */
export function cleanProduct(p, homes, fallbackUrl, blocked = BLOCKED_HOSTS) {
  if (!p || typeof p !== 'object') return null;
  const name = String(p.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const cents = Number(p.priceCents);
  if (!name || !Number.isInteger(cents) || cents < 1 || cents > 100000000) return null;
  const link = safeLink(p.url, homes, blocked) || safeLink(fallbackUrl, homes, blocked);
  if (!link) return null; // nothing trustworthy to link to → don't show it at all
  return { name, priceCents: cents, url: link.href, inStock: typeof p.inStock === 'boolean' ? p.inStock : null, currency: typeof p.currency === 'string' ? p.currency.toUpperCase() : 'USD', linkFixed: link.href !== String(p.url ?? '').trim() && link.href !== String(p.url ?? '').trim().replace(/^http:/i, 'https:') };
}

/** Prices far below what ammo normally costs are a classic bait-and-switch sign. */
export const SUSPECT_MILLS = 40; // $0.040/round
export const looksTooCheap = (mills) => Number.isFinite(mills) && mills > 0 && mills < SUSPECT_MILLS;
