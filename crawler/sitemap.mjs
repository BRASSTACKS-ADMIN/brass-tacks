// Finds a dealer's category pages from its public sitemap (the list of pages a site publishes for search engines).
// Used when the menu doesn't link what we're looking for. Same polite web layer as everything else.
import { mentions } from './calibers.js';

const LOC_RE = /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s][^<\]]*?)\s*(?:\]\]>)?\s*<\/loc>/gi;
const decode = (s) => s.replace(/&amp;/g, '&');

/** { index, locs } from a sitemap's XML. */
export function parseSitemap(xml) {
  const s = String(xml ?? ''); const locs = []; let m; LOC_RE.lastIndex = 0;
  while ((m = LOC_RE.exec(s)) && locs.length < 30000) locs.push(decode(m[1]));
  return { index: /<sitemapindex\b/i.test(s), locs };
}

const isCat = (u) => /categor|collection|taxonom|product[-_]?cat|ammo|brand|catalog/i.test(u);
const isProd = (u) => /product/i.test(u) && !/product[-_]?cat/i.test(u);

/** Page addresses from the site's sitemap(s). At most 5 requests. Returns [] when there is none. */
export async function sitemapLocs(web, origin) {
  for (const path of ['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml']) {
    const r = await web.page(`${origin}${path}`);
    if (!r.ok || !/<(urlset|sitemapindex)\b/i.test(r.body || '')) continue;
    const top = parseSitemap(r.body);
    if (!top.index) return top.locs.filter((u) => u.startsWith(origin));
    const kids = top.locs.filter((u) => u.startsWith(origin) && !/\.gz($|\?)/i.test(u));
    const pick = [...kids.filter((u) => isCat(u) && !isProd(u)), ...kids.filter((u) => !isCat(u) && !isProd(u))].slice(0, 4);
    const out = [];
    for (const k of pick) { const c = await web.page(k); if (c.ok) out.push(...parseSitemap(c.body).locs.filter((u) => u.startsWith(origin))); if (out.length > 30000) break; }
    return out;
  }
  return [];
}

/** Which sitemap addresses look like a CATEGORY about this caliber (not one product): shortest, tidiest first. */
export function categoryCandidates(locs, aliases, limit = 4) {
  const hit = [];
  for (const u of locs) {
    let p; try { p = new URL(u).pathname; } catch { continue; }
    if (!aliases.some((a) => mentions(p, a))) continue;
    const slug = p.split('/').filter(Boolean).pop() || '';
    if (/\d+\s*-?(gr|grain|rd|rds|round|rounds|ct)\b/i.test(slug) || slug.split('-').length > 6) continue; // a single product's long name
    hit.push({ u, score: slug.length + p.split('/').length * 3 - (/ammo|ammunition/.test(p) ? 6 : 0) });
  }
  return hit.sort((a, b) => a.score - b.score).slice(0, limit).map((h) => h.u);
}

/** Addresses that look like an "all ammo" section: /ammo, /ammunition, /handgun-ammo, /rifle-ammo, /shotgun-ammo, /rimfire … */
export function sweepCandidates(locs, limit = 8) {
  const hit = [];
  for (const u of locs) {
    let p; try { p = new URL(u).pathname.toLowerCase(); } catch { continue; }
    const segs = p.split('/').filter(Boolean); if (!segs.length || segs.length > 3) continue;
    const last = segs[segs.length - 1].replace(/\.html?$/, '');
    if (/^(ammo|ammunition|bulk-ammo|bulk-ammunition|handgun-ammo|handgun-ammunition|pistol-ammo|rifle-ammo|rifle-ammunition|shotgun-ammo|shotgun-ammunition|shotshells|rimfire-ammo|rimfire-ammunition|ammo-ammunition|all-ammo|ammo-and-reloading)$/.test(last)) hit.push({ u, score: segs.length });
  }
  return [...new Map(hit.sort((a, b) => a.score - b.score).map((h) => [h.u, h])).keys()].slice(0, limit);
}
