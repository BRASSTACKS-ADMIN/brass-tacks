# Brass Tacks: go-live guide

Everything runs free on GitHub: it hosts the app, checks prices every hour for all 64 calibers, finds dealer pages weekly, and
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
8. **Actions tab → Find dealer pages → Run workflow.** It visits each of the 107 dealers, finds the right page for each of the 64 calibers, saves dealer logos, and writes `crawler/HEALTH.md`. Expect 1–3 hours. A green tick at the end means done.
   - If the Actions tab asks you to "enable workflows", click the green button first.
9. It then starts the first price publish by itself (about 10–25 minutes). When **Refresh prices and publish** also shows a green tick, your app is live at `https://YOURNAME.github.io/brass-tacks/`.
   - Want the link right away? Run **Refresh prices and publish** from the Actions tab at any time after step 7. It publishes the app without prices until step 8 finishes.
10. Open `https://YOURNAME.github.io/brass-tacks/data/index.json` in a browser. You should see a list of calibers with item counts. That is the proof prices are flowing.

## Part 4: Check the dealers and remove the ones that don't work
11. In the repo open **crawler/HEALTH.md**. It has three tables:
    - **Working:** dealers with saved prices, and how many calibers each has.
    - **Not working this week:** the reason is in the Status column. *blocked* = the dealer rejects automated visitors. *robots* = the dealer asks bots to stay out (we respect that, so it can never work). *unreachable* = the site didn't answer. *ok but 0 calibers* = the site loads but no ammo pages were recognised.
    - **Paused:** dealers that have failed 3 weekly checks in a row (re-tried every 4th week).
12. Spot-check 3 working dealers: open the dealer's own page for 9mm and compare one price with what the app shows.
13. Remove the dead ones. **Actions → Remove dead dealers → Run workflow.**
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
| Prices + pictures for all 64 calibers, app republished | every hour | Actions → Refresh prices and publish |
| Dealer pages re-found, logos added, health report rewritten | every Monday | Actions → Find dealer pages, `crawler/HEALTH.md` |
| Dealers failing 3 weeks in a row paused, re-tried every 4th week | weekly | HEALTH.md "Paused" |

- **60-day rule:** GitHub pauses schedules in a public repo with no activity for 60 days. The weekly check commits a small file, which should count, but I couldn't verify that. If GitHub emails that a workflow was disabled, open it in the Actions tab and click **Enable workflow**.
- **Sharing:** send people the link. On iPhone they must open it in Safari, then Share → Add to Home Screen. The app walks them through it.
- **If a run goes red:** open it and read the last red step. Send me that text and I'll fix it.

## Limits and notes
GitHub Pages: sites up to 1 GB, about 100 GB/month soft bandwidth; deployments through Actions aren't held to the 10-builds-per-hour limit. Pages is for personal projects, not running a business.
The code and admin email are visible in a public repo, but the app is marked noindex. Prefer Cloudflare Pages? It also works (unlimited bandwidth on the free plan) but needs an API token and an extra publish step. Ask and I'll set it up.
