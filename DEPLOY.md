# Brass Tacks: go-live guide

Everything runs free on GitHub: it hosts the app, checks prices about every 2½ hours (10 times a day) for all 50 calibers, finds dealer pages weekly, and
reports which dealers work. Allow about 30 minutes of clicking plus 1–3 hours of waiting on the first dealer check.

## Part 1: Put it on GitHub
1. Make a free account at github.com (use an email you don't mind appearing in commit history).
2. Click **+ → New repository**. Name: `brass-tacks`. Choose **Public** (needed for free Pages and free workflow minutes). Leave every checkbox empty. Create.
3. Upload the unzipped folder. The folder has a hidden `.github` folder that **must** come along, and dragging into the web page often skips it, so use one of these:
   - **GitHub Desktop (easiest):** File → Add Local Repository → pick the unzipped `ammo-cost-log` folder → "create a repository" if asked → Publish repository (untick "Keep this code private").
   - **Terminal:** `cd ammo-cost-log && git init && git add -A && git commit -m "Brass Tacks" && git branch -M main && git remote add origin https://github.com/YOURNAME/brass-tacks.git && git push -u origin main`
4. Check that the repo shows a `.github/workflows` folder containing 3 files (prices, discover, prune). If it is missing, step 3 skipped it.

## Part 2: Settings (3 switches and 1 variable)
5. Repo → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
6. **Settings → Actions → General → Workflow permissions → Read and write permissions → Save.**
7. **Settings → Secrets and variables → Actions → Variables tab → New repository variable.** Name `SITE_URL`, value `https://YOURNAME.github.io/brass-tacks` (all lowercase, no trailing slash).

## Part 3: Load everything up
8. **Actions tab → Find dealer pages → Run workflow.** It visits each of the 187 dealers, finds the right page for each of the 50 calibers, saves dealer logos, and writes `crawler/HEALTH.md`. It runs as 4 groups at the same time ("Dealers group 0–3") plus a short "merge" step: expect about 1–1½ hours. Each group stops starting new dealers at about 3 hours and keeps what it found; any dealer not reached goes first next week. A green tick at the end means done.
   - If the Actions tab asks you to "enable workflows", click the green button first.
9. It then starts the first price publish by itself (about 10–25 minutes). When **Refresh prices and publish** also shows a green tick, your app is live at `https://YOURNAME.github.io/brass-tacks/`.
   - Want the link right away? Run **Refresh prices and publish** from the Actions tab at any time after step 7. It publishes the app without prices until step 8 finishes.
10. Open `https://YOURNAME.github.io/brass-tacks/data/index.json` in a browser. You should see a list of calibers with item counts. That is the proof prices are flowing.

## Part 4: Check the dealers and remove the ones that don't work
11. In the repo open **crawler/HEALTH.md**. It has three tables:
    - **Working:** dealers with saved prices, and how many calibers each has.
    - **Not working this week:** the reason is in the Status column. *blocked* = the dealer rejects automated visitors. *robots* = the dealer asks bots to stay out (we respect that, so it can never work). *unreachable* = the site didn't answer. *ok but 0 calibers* = the site loads but no ammo pages were recognised.
      - **How each dealer is read (v3), best first:** the store's own product feed (Shopify/WooCommerce); else its whole "all ammo" section, page by page, which covers many calibers at once; else one page per caliber found through the dealer's menu, sitemap, own search box, or common addresses. The Note column says which one was used ("Reads the full product list", "Reads 2 ammo listing pages", "Found a page for each of N calibers").
      - *ok* with 0 calibers: the site loads but our crawler didn't recognise its ammo pages. That is the crawler's miss, not a bad dealer, so these are never removed automatically.
      - *slow*: the site asked us to slow down (HTTP 429). That is not a refusal; the crawler waits and retries.
    - **Paused:** dealers that have failed 3 weekly checks in a row (re-tried every 4th week).
12. Spot-check 3 working dealers: open the dealer's own page for 9mm and compare one price with what the app shows.
13. Remove the dead ones. **Actions → Remove dead dealers → Run workflow.** It only ever removes dealers whose *site* failed (unreachable, blocked or asking bots to stay out), never ones the crawler just missed.
    - First time, set **weeks = 1**, leave "Really remove them" **off**, run it, and open the run to see the list of who would go.
    - Happy with the list? Run it again with "Really remove them" **on**. It edits the dealer list and republishes. After that, anything still failing for 3 weeks in a row can be removed the same way with weeks = 3.
    - Dealers that fail only occasionally are never removed automatically. Delete a dealer by hand only if you know it's bad.
14. Repeat steps 11–13 after the second weekly check (the following Monday). Most dealers settle by then.

## Part 5: Test on your iPhone
15. Open the link in **Safari**, follow the Add to Home Screen steps, open the icon from your Home Screen, set up your name and PIN there.
16. Pick 9mm under Search → Compare. You should see offers, dealer logos (letter badges until the first weekly check saves logos), and an "updated … minutes ago" line.
17. Data & Help → Download template, fill in one row, import it, and confirm it appears. Then Export CSV once as a backup test.

## After that, nothing to do
| What | When | Where to look |
|---|---|---|
| Prices + pictures for all 50 calibers, app republished | about every 2½ hours (00:17, 02:47, 05:17 … UTC) | Actions → Refresh prices and publish |
| Dealer pages re-found, logos added, health report rewritten | every Monday | Actions → Find dealer pages, `crawler/HEALTH.md` |
| Dealers failing 3 weeks in a row paused, re-tried every 4th week | weekly | HEALTH.md "Paused" |

- **60-day rule:** GitHub pauses schedules in a public repo with no activity for 60 days. The weekly check commits a small file, which should count, but I couldn't verify that. If GitHub emails that a workflow was disabled, open it in the Actions tab and click **Enable workflow**.
- **Sharing:** send people the link. On iPhone they must open it in Safari, then Share → Add to Home Screen. The app walks them through it.
- **If a run goes red:** open it and read the last red step. Send me that text and I'll fix it.

## Limits and notes
GitHub Pages: sites up to 1 GB, about 100 GB/month soft bandwidth; deployments through Actions aren't held to the 10-builds-per-hour limit. Pages is for personal projects, not running a business.
The code and admin email are visible in a public repo, but the app is marked noindex. Prefer Cloudflare Pages? It also works (unlimited bandwidth on the free plan) but needs an API token and an extra publish step. Ask and I'll set it up.


### Extra ways a dealer is searched (v3.2)
If a store has no product feed, discovery now (1) opens its homepage sections (Rifle / Pistol / Rimfire / Shotgun / Bulk), reads each as an ammo listing and follows the caliber menus inside them, and (2) runs the store's own search separately for every caliber (e.g. "9mm", "9mm luger", "9mm ammo"). When a title doesn't state the rounds per box, the crawler reads the product description, or works it out from a per-round price; if it still can't tell, the listing goes to "Needs a quick look" instead of guessing. Product photos are not read.


### Discount notices (v3.3)
Each run also reads the home page of every dealer that has prices (one request each) and saves any "use code …" / "% off" / "free shipping over …" banner to `data/promos.json`. The app shows it as a 🏷 notice on that dealer's results and never subtracts it from a price. Turn it off with `--no-promos` on the crawl command. Notices older than 12 hours are ignored by the app.


### Guessed pack sizes (v3.4)
Order of trust for rounds per pack: title, then description, then a per-round price on the card, and only then a guess from the price (typical cents per round for that caliber, about double for defense and premium hunting loads, matched to ONE standard pack size). A guess is marked `e:1` in the data, shown in the app as "~50 rds/pack (guess)" with a warning, and is never crowned "Cheapest". If two pack sizes fit about equally, nothing is guessed and the item goes to "Needs a quick look".

### Learning round counts (v3.6)
After all dealers are read, `crawler/rounds.mjs` learns this run's going price per round for each caliber (target, defense and premium separately, from listings that state their count). It then:
- fills a missing count from the **same product** at another dealer (same brand/line words and grain, prices within 30%); marked `e:2`, shown as "(matched)" and allowed to rank as Cheapest;
- otherwise guesses from price against that learned rate (built-in table when fewer than 6 samples); marked `e:1`, shown as "(guess)", never ranked Cheapest;
- flags stated counts whose price per round is under 35% or over 4× the going rate (`q:1`, shown as "(check)", sorted last).
A variant suffix ("… - Case of 1000 Rounds") now beats an earlier count in the title. In the app, "unusually low" is judged against each caliber's own median, and your "Correct it" fixes are kept on the phone.

### Deeper discovery (v3.7)
Discovery now walks a store's own menus up to 3 clicks from the home page (max 30 pages per dealer), following only shop/ammo/ammo-type sections, so caliber pages like Shop → Ammunition → Handgun → 9mm Luger are found. It also reads the store's real search box from its HTML (any address and field name, GET forms on the same site only) and searches it for every caliber before falling back to platform-standard search addresses. Expect the weekly "Find dealer pages" run to take somewhat longer.

### 50 search calibers (v3.8)
The picker and the hourly crawl now cover 50 calibers (`CALIBER_GROUPS` in `lib.js`): 12 handgun, 30 rifle, 3 rimfire, 5 shotgun. Rifle follows AmmoSeek's published search share; the rest follows a 2025 US top-50 popularity ranking. Calibers dropped from the list simply stop being crawled; their old files disappear on the next publish. To add one later, add its name to a group (and a pattern in `CAL_PATTERNS` if it's new), then run "Find dealer pages".


### Parallel dealer check (v3.10)
`discover.yml` runs 4 groups at once (`--shard N --of 4`, each dealer always in the same group), uploads each group's results, then a `merge` job runs `crawler/merge-shards.mjs` to update pages.json / coverage.json / catalogs.json / HEALTH.md, saves logos, commits, and starts a full price refresh. If one group fails, the others are still merged.


### Every 2½ hours, deeper reads (v3.16)
Prices refresh about every 2½ hours (two alternating cron lines in `prices.yml`, 10 runs/day) instead of hourly: half the visits to each dealer, so fewer blocks. The time saved goes into deeper reads per run: 50 pages of a dealer's all-ammo listing (was 30), 8 pages per caliber page (was 5), 1,000 new thumbnails (was 600). Run limit raised to 100 minutes.

### The robot's memory (v3.17)
`crawler/memory.mjs` keeps `data/memory.json` between runs (restored by `fetch-prev.mjs`, rewritten by every price run). It holds:
- **products**: box sizes stated for each product (brand/line/bullet/weight key) with their usual price per round, so the same product listed elsewhere WITHOUT a count is recognised (marked `e:2`).
- **rates**: each caliber's going price per round per type (target/defense/premium), one figure per day for the last week, then one per week for 8 weeks. The learning step blends this run's rate with the remembered one, so one odd run can't swing it.
- **habits**: how each caliber's ammo is usually boxed, slowly fading so it follows the market.
- **bad**: counts that didn't add up for a product, flagged straight away next time.
Clean-up: products unseen for 90 days are forgotten; once a week the file is compacted (old days → weekly figures, one-off sizes older than 30 days dropped, counts capped, numbers rounded) and held under 3 MB. Only the robot writes it.
