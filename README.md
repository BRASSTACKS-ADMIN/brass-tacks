# Ammo Cost Log

> New here? Start with **DEPLOY.md** (setup in plain steps).

A private, offline-first progressive web app (PWA) for logging ammo purchases, tracking true delivered cost per round, and keeping an inventory. Plain HTML/CSS/JavaScript, no build step and no dependencies. All records are stored in IndexedDB on your device; nothing is sent anywhere.

## Screens

| Screen | What it does |
|---|---|
| **Purchases** | Log, edit, duplicate and delete purchases. A $0 shipping entry shows as “Free shipping”. |
| **Cost History** | Filter by caliber, date range and shipping; sort by newest, lowest total paid or lowest cost per round. Every card shows total paid and delivered cost per round; the top card shows the weighted average for the filtered set. |
| **Inventory** | Rounds on hand per caliber. Purchases add automatically; use **Adjust rounds** (add or remove) to keep the count current. |
| **Search** | Search your logged products by text, caliber, max $/round and free shipping. Shows best / latest / weighted-average cost per round per product, and the **grand total of in-stock rounds** (plus an estimated value). |
| **Data & Help** (top right) | CSV export/import, iPhone install steps, delete-all. |

### How the math works
- Total paid = subtotal − discount + shipping + tax + other fees (all stored as **integer cents**).
- Delivered cost per round = total paid ÷ rounds, shown to 3 decimals (rounded half-up).
- Weighted average = combined total paid ÷ combined rounds (not an average of per-purchase averages).
- Check: 500 rounds, $120 subtotal, $10 discount, $15 shipping, $9.50 tax → **$134.50** and **$0.269**/round.
- **Inventory is derived, never stored:** on hand = Σ purchase rounds + Σ usage/adjustments per caliber, recomputed every time. Editing or deleting a purchase therefore can’t double-count or leave stale inventory.
- “Estimated value” of stock = rounds on hand × that caliber’s weighted-average delivered cost.

### Search screen: two modes
- **Your purchases** — search what you’ve logged; shows the grand total of in-stock rounds.
- **Compare sites** — save retailer pages, scrape their prices through your proxy, and compare estimated delivered cost per round by caliber (see below).

## Compare sites (price scraping)

A web page can’t read other websites directly (browser security), so scraping goes through a tiny **proxy you deploy once** (`proxy/`). The app stays private and offline-capable: saved sites and the last scraped prices are stored on your phone and viewable without a connection; only *scraping* needs the proxy.

**In the app:** Search → *Compare sites* → *Proxy settings* (proxy address + token) → *＋ Add site*. For each site enter one or more page addresses (a category or search-results page, e.g. the retailer’s 9mm page — one per line), then that site’s **shipping** (0 = always free), optional **free-shipping threshold**, and **tax %**. *Scrape all sites* (or *Scrape* on one site) fetches prices. Add as many sites and pages as you want; pause, edit or delete any of them at any time. Everything is saved locally.

**What you get:** per caliber, the cheapest offer from each site ranked by **estimated delivered cost per round**, with free-shipping flags, in-stock status, “vs your average” and “vs cheapest”, and a link out to the product page. Set *Order size* to see how a site’s free-shipping threshold changes the result. Titles are parsed for rounds-per-pack and caliber; anything it can’t read goes to “Needs a quick look” where you set it once (remembered across re-scrapes).

**Be aware (honest limits):**
- **Checkout totals are estimates**, not real carts: scraped item price × packs needed + the shipping/tax rules *you* saved for that site. Promos, state tax rules and hazmat fees can differ, so confirm at checkout. (Automating real carts needs a headless browser per site, breaks often, and isn’t included.)
- It reads **machine-readable product data** (schema.org JSON-LD, Open Graph, Shopify `products.json`). Sites that load prices only with JavaScript, or that publish nothing structured, will report “no machine-readable product prices”.
- If a site **blocks automated access** (403 / CAPTCHA / bot wall) you’ll see that message. The proxy does not try to get around bot protection, logins or rate limits. Check each retailer’s terms; scrape politely (it runs 3 pages at a time, only when you tap the button).
- Only USD prices are used. Saved *sites* are not part of the CSV backup (re-add them on a new phone); purchases and usage are.

### Deploy the proxy (Cloudflare Workers, free tier is plenty)
```bash
cd proxy
npx wrangler login
# 1) edit wrangler.toml: set ALLOWED_ORIGIN to your app's exact address, e.g. https://ammo-log.pages.dev
# 2) set a long random secret token:
npx wrangler secret put TOKEN          # paste something like the output of: openssl rand -hex 24
npx wrangler deploy                    # prints https://ammo-cost-log-proxy.<you>.workers.dev
```
Enter that address and the token in the app’s *Proxy settings* and tap *Test connection*. (Prefer your own server? `TOKEN=… ALLOWED_ORIGIN=https://your-app node proxy/server.mjs` runs the same proxy on Node 18+.)

**Proxy safety:** every request needs your token; only your app’s origin is allowed by CORS; it refuses localhost / private-network / metadata addresses (including via redirects), only fetches http(s), caps page size at 3 MB and 15 s, and is read-only. Never set `ALLOWED_ORIGIN` to `*`.

## Run locally

```bash
cd ammo-cost-log
npm test                         # calculation, inventory, CSV, parsing and proxy tests
python3 -m http.server 8080      # or: npx serve .
```
Open <http://localhost:8080>. (`localhost` counts as a secure context, so the service worker and offline mode work.)

To try it on your iPhone from your computer, your phone must reach it at an **https** address — iOS only enables offline/service workers on HTTPS (plain `http://192.168.x.x` will load the app and let you add the icon, but not cache it offline). Easiest is to deploy (below) or use a tunnel such as `cloudflared tunnel --url http://localhost:8080`.

## Host it (deployment is up to you)

It is a static site — upload the folder contents (everything except `tests/` and `node_modules` is needed; `tests/`, `package.json` and `README.md` are harmless to include). Any HTTPS static host works:

- **Cloudflare Pages / Netlify:** create a project, drag-and-drop the folder (no build command, publish directory = the folder root).
- **GitHub Pages:** push the folder to a repo, Settings → Pages → deploy from the branch root.
- **Your own server:** serve the files over HTTPS; serve `manifest.webmanifest` as `application/manifest+json` (most hosts do) and don’t set long-lived cache headers on `sw.js`.

The app uses only relative paths, so it also works from a sub-folder (e.g. `https://you.github.io/ammo-log/`).

**Privacy notes.** The page contains no data — your records never leave your phone — but a public URL is reachable by anyone who has it. The page has `noindex`, but if you want the URL itself gated, put it behind Cloudflare Access / Netlify password protection / HTTP basic auth. Service workers need to load the page once without an auth redirect loop, so test after enabling.

**Shipping an update:** edit the files, bump `CACHE_VERSION` in `sw.js` (e.g. `'v2'`), redeploy. Phones pick it up the next time the app is opened online (you may need to open it twice).

## Install on iPhone
1. Open the https address in **Safari**.
2. Tap **Share** → **Add to Home Screen** → **Add**.
3. Launch from the icon (open it once online first so it caches; afterwards it works offline).

**Heads-up:** on iPhone the Home Screen app and the Safari tab keep *separate* storage. Pick one (the icon) and use CSV export/import to copy data between them or to a new phone. Clearing Safari website data or deleting the icon erases records, so export a CSV backup now and then (Data & Help → Export CSV).

## CSV format
One file holds everything. Columns:

`record_type, id, date, caliber, brand, product, quantity_rounds, item_subtotal, discount, shipping_paid, sales_tax, other_fees, notes, adjustment_type, rounds_change`

- `record_type` is `purchase` or `adjustment`. Dollar amounts are plain `12.34`. Dates are `YYYY-MM-DD`.
- Leave `id` blank to import as new records; keep it and re-importing updates in place (no duplicates).
- Import is all-or-nothing: if any row is invalid, nothing is imported and you get a list like *“Row 3: Rounds must be at least 1 round…”*.
- Common header aliases (`qty`, `rounds`, `subtotal`, `shipping`, `tax`…) are accepted, so a hand-built spreadsheet works. Shipping is required — enter `0` for free.
- Text cells starting with `= + - @` are prefixed with `'` on export (spreadsheet formula-injection protection) and un-prefixed on import.

## Files
`index.html` · `styles.css` · `app.js` (UI) · `compare.js` (Compare sites) · `lib.js` (all math/parsing/validation/CSV, unit-tested) · `db.js` (IndexedDB) · `sw.js` (offline cache) · `manifest.webmanifest` · `icons/` · `proxy/` (scraper: `extract.js`, `scrape.js`, `handler.js`, `worker.js`, `server.mjs`, `wrangler.toml`) · `tests/`

## Settings (cog, top-right)
- **Themes:** Blackout (default), Light, Topographic, Night, Woodland, Transitional, Arid, Digital, Tiger Stripe, Fleck, Alpine (original, seamless patterns in `themes/*.webp`; old Multicam/Snow/Black Multicam choices move to Transitional/Alpine/Night). Saved on the device and applied before first paint (no flash).
- **PIN lock (4–6 digits):** set, change or remove inside the app. It is asked only when the app is opened fresh — not when you switch back from another app or tab. Stored as a salted PBKDF2 hash; 5 wrong tries → timeout that survives reloads. It is a screen lock, **not encryption**. Needs https (or localhost). "Forgot PIN?" erases all data on the device (restore from your CSV backup).
- **Open on screen** and **default order size** for site comparison.
- **Prices:** your purchases, sites, settings and recent searches are kept permanently. Scraped prices are only the latest snapshot: each refresh replaces that page's old results (max 300 per page), anything older than 14 days is dropped automatically, and the service worker caches only the app's own files. Opening Compare auto-refreshes prices older than 5 minutes (toggle in Settings). The proxy stores nothing.
- **Recent searches:** the last 5 filter sets (search text, caliber, order size, max $/round, shipping) appear as chips on Compare; tap to re-apply, × to remove.

Tests: `npm test` (55 checks) plus the browser suites in your verify folder.

## Standard dealers (Compare → Dealers)
`catalog.js` holds 187 dealers (31 removed on 2026-12-03 after two weekly checks found them gone or blocking robots): the 107 from the "CA FFL03 + COE friendly ammo dealers" sheet plus about 110 more online retailers added later, keeping only the columns that matter for pricing: **name, website, how they want your FFL03+COE (upload / email / account first / contact / phone), whether tax is charged at checkout, and warnings** (contact details and forum links are left out). Nothing is on by default: each person switches on the dealers to compare. Switching one off hides it (never scraped, never shown) and switching it back on restores its saved pages and rules. Your own sites appear in the same list.
- **Ammo page needed:** the sheet lists store home pages, so after turning a dealer on, paste the link to its 9mm/ammo category page. That page is what gets scraped.
- **Shipping** isn't in the sheet: set it once per dealer with Edit (the card says "Shipping not set" until you do).
- **Tax:** "No" → 0%. "Yes" → the rate you enter in Settings. Unlisted → 0%. Editing a dealer's tax yourself overrides this.
- **Paperwork filter** on Compare: upload on site / email / account-phone-contact first.

## Dealer list is curated by you (no user-added sites)
Users can't add websites. The list lives in `catalog.js` and changes only when you ship an app update. People can switch dealers on/off, add the ammo-page link for a dealer, set shipping/tax/FFL for their own estimates, and keep their own purchases/inventory — nothing they do changes the list for anyone else.
- **Check dealers live** refreshes prices for the dealers a person has on.
- **Compare filters** (live): shipping (any / free / paid / unknown), max shipping $, free shipping at or under $, FFL03 + COE (required / not required / unknown), paperwork method, tax-aware totals. Dealers whose shipping or FFL is unknown say so, and unknown shipping is never shown as "free".
- **Update dealer** (shown only when shipping or FFL is unknown) and **Suggest a dealer** send a short structured message from inside the app to the proxy's `/feedback` endpoint, which delivers it to you. Suggest requires only name, website, tax and FFL03 handling ("Not sure" is allowed); everything else (shipping, experience tick-boxes, a 250-character note) is optional. Update needs at least one of shipping / FFL / a note. No personal details are sent. If the proxy isn't set up or can't be reached, the app opens the person's email app with the same text instead (addresses in `config.js`, currently admin.brasstacks@gmail.com for everything).
- **Receiving the messages (free):** set one or more on the proxy: `RESEND_API_KEY` + `FEEDBACK_TO` (an email to your inbox via a free Resend account; the free plan is limited to 100 emails a day / 3,000 a month), a `FEEDBACK_KV` Workers KV binding (saved copies you can read in the Cloudflare dashboard), or for local/Node use `FEEDBACK_LOG=/path/file.jsonl`. See `proxy/wrangler.toml`. The shared rules live in `feedback-spec.js`.
- **Adding a dealer:** add a row to `DEALERS` in `catalog.js`; optionally add `pages: ['https://…/9mm-ammo']` so users don't need to paste an ammo page.

## Menu, Help and legal text
The top-right hamburger opens a side menu: **Settings, Help & FAQ, Backup & import, Suggest a dealer, Privacy, Terms & disclaimer, About**. The text lives in `help.js` (FAQ, privacy, terms, first-run summary); the contact address and version are in `config.js`.
- **First open:** a short summary + "I'm of legal age and agree" screen. It's asked once, and again only if you change `TERMS_VERSION` in `config.js` (do that whenever you materially change Terms or Privacy).
- **Not legal advice:** the Terms and Privacy text is a general-purpose draft written to match how the app actually works. It cannot guarantee you have no liability, and it hasn't been reviewed by a lawyer. Have a lawyer review it (and add your name/jurisdiction) before any public rollout. If the app's behaviour changes (analytics, accounts, new services), update the Privacy text to match.

## Profile, PIN page and welcome splash
- **First open:** welcome/terms screen → **Set up your profile** (username + PIN; the app stays hidden until it's done). An existing install without a profile is asked on its next open.
- **PIN on:** opening the app fresh shows the PIN page with the logo, **Welcome, <username>**, then the keypad. Switching back from another app doesn't ask again.
- **PIN off (Settings → Remove PIN):** opening the app shows the centred logo and **Welcome, <username>** for about two seconds (`SPLASH_MS` in `config.js`) while it loads, then the Home Screen.
- The username can be changed in Settings. It stays on the device. "Forgot PIN?" erases everything including the profile and returns to setup.


## Search safety, links and California (added)
- **Links only go to the dealer's own site.** `links.js` checks every link before it is saved or shown: http(s) only, no `user:pass@`, no raw IPs, no look-alike hosts, and the host must be the dealer's own (or a subdomain). A scraped page that points elsewhere is replaced by the page it was scraped from. The proxy applies the same rule. Pages you add for a dealer must be on that dealer's site.
- **Each Open button shows the website it opens**, plus **Copy link**. iOS decides which browser opens a link from a Home Screen app (it may show an in-app sheet first, with a button to move to Safari or your default browser).
- **Block-list:** put bad domains in `BLOCKED_HOSTS` (top of `links.js`). They are never linked or scraped. Dealers with problems can also get a `warn` note in `catalog.js`.
- **Too-cheap warning:** below $0.040/round shows a warning and never takes the "Cheapest" badge (`SUSPECT_MILLS` in `links.js`).
- **California notice** on the Compare screen and in the FAQ: general information only, states the law has been in flux in court. Re-check it before you roll the app out widely and have it reviewed.
- Dealers are still **not independently verified**; the FAQ says so. No dealer pays for placement.
- Tests: `npm test` now includes `tests/links.test.mjs` (link rules, fuzzing of the price extractor, scraper off-site links).

## Caliber, casing and brand filters (added)
- The caliber picker lists ~64 calibers (handgun, rifle, rimfire, shotgun; based on AmmoSeek's caliber lists) even before any results. Add or fix patterns in `CAL_PATTERNS` in `lib.js`.
- Casing (brass / steel / aluminum / nickel) and brand are detected from the product title on the fly (`detectCasing`, `detectBrand`), so improving a pattern improves already-saved results with no re-search. Add brands in `BRAND_PATTERNS`.
- Searches take roughly (pages ÷ 4) × 1–3 s; the Compare screen shows a page count and rough wait. A search only checks pages you (or `catalog.js` `pages`) have set for each dealer.

## Search speed (added)
- The app fetches **12 pages at once** (never more than 2 at the same dealer) and shows results **as each page arrives**.
- Pages fetched successfully in the **last 2 minutes are skipped** on "Check dealers live" (the per-dealer **Search** button always re-fetches).
- The proxy keeps each scraped page for **3 minutes** (Cloudflare edge cache, or memory in `server.mjs`), so repeat searches by you or anyone sharing your proxy are near-instant. `&fresh=1` skips it. Constants: `CONCURRENCY`, `PER_SITE`, `FRESH_PAGE_MS` in `compare.js`; `CACHE_SECONDS` in `proxy/handler.js`.
- A dealer that doesn't answer in 9 s is skipped (the proxy's limit), so one slow site can't hold up the rest. **Redeploy the proxy** to get the cache and the shorter limit.

## Hourly saved prices (added)
Instead of every phone searching dealer sites, a scheduled helper (`crawler/`) does it once for everybody and publishes small files; the app reads the one for the caliber you pick and filters it on the device.

- **Dealer pages:** `crawler/pages.json` says which page holds each caliber at each dealer (for example `able-ammo → 9mm → /collections/9mm-ammo`). `node crawler/discover.mjs` finds them from each dealer's menu (then guesses common shop URL patterns) and only keeps a page if most products on it really are that caliber. It writes `crawler/coverage.json`: dealers that block robots, refuse us or can't be reached. A weekly workflow (`.github/workflows/discover.yml`) repeats this.
- **Schedule** (UTC, `crawler/calibers.js`): hot calibers every hour, warm every 3 hours (00, 03, 06 …), cold once a day at 10:00. `--all` refreshes everything, `--calibers "9mm,.22 LR"` just those.
- **Output:** `data/index.json` and `data/<caliber>.json` (e.g. `9mm.json`, `22-lr.json`), in-stock items only. A dealer whose page fails keeps its last prices for up to 24 h (shown as "Older price"); if nearly everything vanishes in one run, the previous file is kept instead of publishing an empty list.
- **Good manners:** honest user-agent `BrassTacksPriceBot/1.0` with the admin contact, obeys each site's robots.txt (a site that disallows us or whose robots.txt errors is skipped, never worked around), at most 2 requests at a time and 400 ms apart per dealer. Dealers that block data-centre addresses are reported, not evaded.
- **Publishing:** `.github/workflows/prices.yml` runs every hour, restores the previous files (`crawler/fetch-prev.mjs`), crawls, and publishes app + `data/` together on GitHub Pages. Set the repository variable `SITE_URL` (your Pages address) and run the **Find dealer pages** workflow once (Actions tab) first, since the hourly run needs `crawler/pages.json`. Nothing is active until you push the repo and turn Pages on (Settings → Pages → Source: GitHub Actions). Free-tier limits as of this writing: Actions minutes are free for public repositories (private Free plan: 2,000 min/month), Pages sites up to 1 GB with a soft 100 GB/month bandwidth, and a custom Actions workflow isn't subject to the 10-builds/hour soft limit of the default Pages build. Cloudflare's free Workers (10 ms CPU, 50 subrequests) are too small to crawl with. A paid Worker or a small always-on home computer also works: run `node crawler/crawl.mjs` from cron every hour.
- **App side:** `snapshot.js` loads `DATA_BASE` (`config.js`, default `./data/`), re-checks every item (name, price, link must stay on the dealer's own site), shows "Saved prices from N dealers · updated X ago", and only for dealers the person switched on. In-stock only is permanent; items without a stock flag show "Stock not stated". Live "Check dealers live" now fetches only pages for the picked caliber.
- **Known limits:** Shopify category pages return only the first ~250 products (no pagination yet); dealers behind bot protection may be unreachable from GitHub's servers; real dealer coverage can only be measured by running `discover.mjs` on the real internet.
- **Tests:** `node --test tests/crawler.test.mjs` (fake dealer sites: robots, discovery, in-stock only, wrong caliber, hostile links, concurrency, carry-over, held files).

## Live checks removed (added)
There is no live search. The app never reads dealer sites: prices come only from the hourly files. The proxy is now optional and used only to deliver dealer feedback. On the device nothing accumulates: at most one offline copy (the last caliber viewed, replaced each time), the caliber being viewed in memory, and your own purchases, settings and 5 recent searches. Prices saved by older versions are deleted on first open. The published files do not accumulate either: each run overwrites each caliber's file, a dealer that fails keeps its prices for at most 24 h, and the app hides anything older than 36 h.

## Product thumbnails (added)
- The crawler reads each product's picture address from the dealer page (JSON-LD `image`, Shopify `images`, or `og:image`), and for each **caliber + brand + product line** (for example `9mm/federal-american-eagle`, see `thumbKey` in `lib.js`) downloads **one** picture, shrinks it to a ~96 px WebP (about 3–6 KB) with `sharp` and saves it as `data/thumbs/<caliber>/<brand-line>.webp`. A picture that already exists is never downloaded again; each hourly run restores the earlier ones first (`crawler/fetch-prev.mjs`) and fetches at most 250 new ones.
- Each caliber's price file gets a `th` list of the pictures that exist. The app shows a thumbnail only when its key is in that list, so it never shows a wrong box. Phones load thumbnails from the app's own host (lazy, only for rows on screen) and never contact dealers. A missing picture just disappears.
- Safety: https only, no private addresses (redirects checked too), robots.txt obeyed, 1.5 MB download cap, picture type checked from the file's first bytes (SVG/HTML refused), 30 KB cap per thumbnail.
- To remove a picture for good (wrong image, or a rights request) add its key to `crawler/thumbs-block.json`, e.g. `["9mm/federal-american-eagle"]`; it is deleted on the next run and never fetched again. `--no-thumbs` skips pictures for a run.
- Rights: dealer and manufacturer pictures belong to their owners. Small thumbnails identify the product, but you are responsible for deciding whether to publish them; keep the block list handy.
