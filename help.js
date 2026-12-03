// Menu drawer content: Help & FAQ, Privacy, Terms. Plain HTML strings (static text only).
import { ADMIN_EMAIL, APP_VERSION, TERMS_VERSION } from './config.js';
import * as DB from './db.js';
import { BADGE_LEGEND_HTML } from './badges.js';

const faq = (q, a) => `<details class="help"><summary>${q}</summary><div class="faqa">${a}</div></details>`;
const mail = `<a href="mailto:${ADMIN_EMAIL}">${ADMIN_EMAIL}</a>`;

export const FAQ_HTML = `
<p class="muted">Quick answers. Tap a question.</p>
<p class="sect">The basics</p>
${faq('What is Brass Tacks?', '<p>A private notebook for ammo. You log what you paid, and it shows your real cost per round (shipping, tax and fees included), keeps a running count of rounds on hand, and can compare dealers’ prices so you can decide where to buy.</p><p>It is not a store. It does not sell, ship or arrange ammo, and it can’t place orders for you.</p>')}
${faq('How do I install it on my iPhone?', '<ol><li>Open the app’s web address in <b>Safari</b>.</li><li>Tap the <b>Share</b> button.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol><p>Open it from the new icon from then on. It works offline after the first load.</p>')}
${faq('How do I log a purchase?', '<p>Purchases → <b>Log purchase</b>. Enter the date, caliber, rounds and the item subtotal. Add discount, shipping, tax and other fees if you paid them. Enter <b>0</b> shipping for free shipping.</p>')}
${faq('How is cost per round figured?', '<p><b>Total paid</b> = item subtotal − discount + shipping + tax + other fees.<br><b>Cost per round</b> = total paid ÷ rounds.</p><p>Example: 500 rounds, $120 subtotal, $10 discount, $15 shipping, $9.50 tax → total $134.50 → $0.269 per round. The average shown on Cost History is the combined total paid divided by the combined rounds of the purchases you’ve filtered.</p>')}
${faq('How does inventory work?', '<p>Each purchase adds its rounds automatically. To change your count (you shot some, gave some away, found a box), use <b>Adjust rounds</b> on the Inventory screen. Editing a purchase later never double-counts.</p><p>Inventory is only a tally you keep. The app doesn’t verify it, and it isn’t a legal record of what you own.</p>')}
${faq('Can I edit or delete an entry?', '<p>Yes. Open Cost History and use Edit, Duplicate or Delete on any purchase. Deleting can’t be undone, so export a backup first if you aren’t sure.</p>')}

<p class="sect">Your data &amp; backups</p>
${faq('Is my inventory tracked or shared?', '<p><b>No.</b> Your purchases, inventory and settings live only on your phone, inside this app. There are no accounts and no sign-up. Nothing about your inventory is uploaded, and nobody running this app can see it.</p>')}
${faq('What if I lose my phone, delete the app or clear Safari data?', '<p>Your records are gone, because they exist only on your device. That’s the trade-off for keeping them private.</p><p><b>Make a backup:</b> Menu → Backup &amp; import → <b>Export CSV</b> (or Share). Do it after you add purchases, and save the file somewhere safe (Files, iCloud Drive, email it to yourself).</p>')}
${faq('How do I move to a new phone?', '<p>On the old phone export a CSV. On the new phone install the app, then Menu → Backup &amp; import → <b>Import</b>. Importing the same file twice won’t create duplicates.</p>')}
${faq('Why can’t you restore my data for me?', '<p>We never have it. That’s what keeps it private. Only your own backup can bring it back.</p>')}
${faq('How does the PIN lock work?', '<p>Menu → Settings → <b>Set a PIN</b> (4–6 digits). It’s asked when you open the app fresh, not when you switch back to it from another app. After several wrong tries there is a timed wait.</p><p>It keeps casual snoopers out of the app. It is <b>not encryption</b>: it doesn’t protect your phone’s storage if someone has the unlocked phone or is skilled at getting in. Your iPhone passcode is your real protection.</p><p><b>Forgot your PIN?</b> Tap “Forgot PIN?” on the lock screen. That erases everything in the app on this phone (we can’t recover it), so restore from your CSV backup.</p>')}
${faq('How do I change my username or turn the PIN off?', '<p>Menu → Settings. Edit the <b>Username</b> box, or use <b>Change PIN</b> / <b>Remove PIN</b>. With no PIN, the app shows the logo and “Welcome” for a moment on open, then takes you to the Home Screen.</p>')}
${faq('Does it need internet?', '<p>Logging, history and inventory work fully offline. Only <b>Compare</b> (searching dealers) and sending dealer messages need a connection.</p>')}

<p class="sect">Comparing dealers</p>
${faq('How do I compare prices?', '<p>Search → <b>Compare sites</b> → <b>Dealers</b>. Turn on the dealers you want, then pick a caliber: the latest saved in-stock prices appear right away, lined up with an estimated cost per round. You can filter by brand, casing, shipping, FFL03 + COE and more.</p>')}
${faq('Where do the prices come from? How fresh are they?', '<p>A scheduled helper visits every dealer for all 50 calibers about <b>every 2½ hours</b> (about 10 times a day), reads their in-stock ammo, learns that run’s going prices and box sizes, and saves one small price list per caliber. When you pick a caliber the app just loads that list, so results appear instantly and you are not waiting on dealer websites. The line above the results says how old the prices are. Only <b>in-stock</b> items are listed. Prices can change in between, so the dealer’s page is always the final word.</p>')}
${faq('What is a “dealer page”?', '<p>It is a dealer’s own page for one caliber, for example its “9mm ammo” category. A dealer’s home page doesn’t list prices, so the app (and the helper) needs the page that does. With one page per dealer per caliber, picking 9mm checks only the 9mm pages, not everything the dealer sells.</p>')}
${faq('Does the app keep a log of what people search for?', '<p><b>No.</b> The saved price lists are the same files for everyone and nothing in them depends on who is looking. Your filters (caliber, brand, casing, price limits) are applied on your own phone and are never sent anywhere. Your recent searches stay on your device. The only things that leave your phone are the request for the price list you picked (a normal website request, like opening any page) and, if you use them, live checks and feedback messages.</p>')}
${faq('Are the totals exact?', '<p><b>No, they’re estimates.</b> The app takes the listed price, works out how many packs you’d need, then adds the shipping and tax rules you or the dealer list provide. Real checkouts can differ (promos, state tax rules, hazmat or handling fees, price changes, stock). Always confirm at checkout.</p>')}
${faq('What do the badges on each result mean (CA, 03+COE, Tax, Ship)?', BADGE_LEGEND_HTML)}
${faq('What does “Shipping unknown” mean?', '<p>We don’t know that dealer’s shipping cost yet, so the estimate leaves it out and it is never shown as free. If you know it, use <b>Edit</b> to set it for yourself, and tap <b>Update dealer</b> to tell us so the list improves for everyone.</p>')}
${faq('What do I see for each product? Is there a compact list?', '<p>Each result shows the dealer, the product name, brand, bullet weight in grains (when the title says it), casing, pack size, an estimated cost per round and total. Results show as <b>summary cards</b> (about 4–6 per screen) with the price per round, total, rounds per pack and badges for California shipping, FFL03 + COE, tax and shipping. Tap a card for the full breakdown and the <b>Open on site</b> button. Under <b>Filters → Show results as</b> you can switch to full cards. Brand, grain and casing are read from the product title, so a dealer that leaves them out simply shows nothing for it. A small picture of the box appears when the app has one for that brand and product line; the pictures are saved once and served with the app, so your phone never contacts the dealer for them.</p>')}
${faq('How do the Casing and Brand filters work?', '<p>Both are read from the product title the dealer shows. <b>Casing</b>: Brass only, Steel only, Aluminum only, or hide one (No steel, No brass, No aluminum). If a title doesn’t say, the listing is “casing not stated”: <i>Brass only</i> hides it, <i>No steel</i> keeps it. <b>Brand</b> lists the brands found in your current results and follows the caliber you pick. Titles can be wrong or vague, so confirm on the dealer’s page before you buy.</p>')}
${faq('Are these dealers safe? Can you promise there are no scam sites?', '<p><b>No one can promise that, and this app doesn’t.</b> The standard list comes from a community-kept sheet and is not independently verified. <b>No dealer pays to be listed or ranked</b>: results are sorted by estimated cost per round only. What the app does do: every result link goes only to that dealer’s own website (a page can’t send you somewhere else), each button shows the website it opens, and a very low price gets a warning. Dealers with known problems carry a ⚠ note, and the owner can remove a dealer or block a website in an update.</p><p>Before you pay anywhere new: use a credit card, not wire, Zelle, crypto or gift cards; make sure the site shows a phone number and business address; search the name with “reviews” or “scam”; and be wary of prices far below everyone else’s. If you hit a problem, tap <b>Update dealer</b> on that dealer and describe it.</p>')}
${faq('How do result links open? What if one doesn’t work?', '<p>Tap <b>Open on site ↗</b>. It opens the dealer’s page in your phone’s browser. On an iPhone Home Screen app, iOS may show it in a small in-app browser first; tap its compass icon to move it to Safari or your default browser. <b>Copy link</b> lets you paste it anywhere. Prices and stock can change after the last search, so the dealer’s page is the final word.</p>')}
${faq('I’m in California. Can I use this?', '<p>Yes, it was built with California buyers in mind and for the rest of the US too. California law has required ammo ordered from out of state to ship to a licensed California ammunition vendor or FFL, with a background check, and court cases keep changing the details. Check the dealer’s checkout and the California DOJ site before ordering, and remember a local dealer may charge a transfer fee that isn’t in these estimates. This is general information, not legal advice.</p>')}
${faq('What are FFL03 + COE and “No tax at checkout”?', '<p>The standard dealer list comes from a community-maintained list of dealers that ship ammo to California customers who send an FFL03 and COE. The paperwork method and tax note are what that list reports. They can be out of date and are <b>not legal advice</b>. Confirm with the dealer, and know the rules where you live. “No tax at checkout” doesn’t mean no tax is owed. You may owe use tax.</p>')}
${faq('A dealer says “blocked automated access” or shows no prices', '<p>Some stores refuse automated readers. The app reports that and doesn’t try to get around it. Try a different page from that dealer, or check the price by hand with <b>Open on site</b>.</p>')}
${faq('Why are some products missing?', '<p>Only in-stock <b>ammunition</b> is listed, and only when the robot can tell the caliber and rounds per box (from the title, the description, the same product at other dealers, or the price). It learns again on every update (about every 2½ hours). Listings can’t be edited by hand, so everyone sees the same, consistent data.</p>')}
${faq('How often are prices refreshed? What is saved?', '<p>Opening Compare refreshes prices that are over 5 minutes old (you can turn this off in Settings). Only the latest snapshot is kept; each refresh replaces the old one, and prices older than 14 days are dropped. This keeps the app quick and small.</p>')}
${faq('What is the proxy for?', '<p>It is optional. The app uses it only to send your dealer corrections and suggestions to the admin, and falls back to your email app without it. The app never reads dealer websites itself: prices come from the saved price files, updated about every 2½ hours.</p>')}
${faq('How do I add or fix a dealer?', '<p>The dealer list is curated so it stays consistent for everyone. Use <b>Suggest a dealer</b> (Search → Compare, or the menu) to recommend a new one, or <b>Update dealer</b> on a card to correct shipping or FFL03 info. Messages are sent from the app and reviewed before the next update.</p>')}

<p class="sect">Troubleshooting</p>
${faq('My CSV import was rejected', '<p>Imports are all-or-nothing so a bad file can’t leave you half-imported. The message names the row and what to fix. Fix that row and try again.</p>')}
${faq('The app says storage isn’t available', '<p>Private Browsing blocks local storage. Open the app in normal Safari, or from the Home Screen icon.</p>')}
${faq('I don’t see the newest version', '<p>The app updates itself in the background when you’re online. Close it fully and reopen it. The new version appears on the next fresh open.</p>')}
${faq('How do I change the look?', '<p>Menu → Settings → Theme: Blackout, Light, Topographic, Night, Woodland, Transitional, Arid, Digital, Tiger Stripe, Fleck or Alpine. The camo patterns are original designs made for this app.</p>')}
${faq('How do I contact you?', `<p>Email ${mail}. Please don’t include personal information you’d rather keep private.</p>`)}
<p class="hint">Brass Tacks ${APP_VERSION}. Information in this app is general and may be wrong or out of date. See Terms.</p>`;

export const PRIVACY_HTML = `
<p class="muted">Last updated ${TERMS_VERSION}</p>
<p><b>In short:</b> your ammo records stay on your phone. There are no accounts, no ads, no analytics and no tracking. We don’t sell data. The only things that leave your phone are the dealer web addresses you ask the app to search, and the messages you choose to send.</p>

<p class="sect">What stays on your device</p>
<ul>
<li>Purchases, adjustments and inventory counts.</li>
<li>Your dealer on/off choices, shipping and tax settings, saved price snapshots and recent searches.</li>
<li>Your username, theme, other settings and (if you set one) a scrambled (hashed) version of your PIN. Your username is only used to greet you in the app and is never sent anywhere.</li>
</ul>
<p>This lives in your browser’s local storage for this app. We can’t see it, don’t have a copy, and can’t recover it for you. Deleting the app or clearing Safari website data erases it.</p>

<p class="sect">What leaves your device</p>
<ul>
<li><b>Saved prices.</b> The app downloads a public price file for the caliber you pick. Choosing a caliber requests that file from the host, like any web page. Filters are applied on your device, and the app keeps no record of who looked at what.</li>
<li><b>Dealer corrections.</b> If you send an “Update dealer” or “Suggest a dealer” message, its text goes to the admin through the app’s small message service (the “proxy”) or your own email app.</li>
<li><b>Dealer messages.</b> If you use <b>Suggest a dealer</b> or <b>Update dealer</b>, what you type in that form (dealer name, website, tax and FFL answers, shipping details, ticked experiences and your note) is sent to us so we can review it. It doesn’t include your name, email or any inventory. If direct sending isn’t available, the app opens your email app instead, and then your email address will be visible to us when you press Send.</li>
<li><b>Loading the app.</b> To open the app your device downloads its files from the host. Like any website, the host and its network provider (and the proxy’s provider) may log technical details such as your IP address and time of the request. We don’t use those logs to identify or profile you.</li>
</ul>

<p class="sect">Who else is involved</p>
<ul>
<li><b>Dealers’ websites</b> are not loaded by the app. Their own privacy policies apply if you visit them (for example via “Open on site”).</li>
<li><b>Hosting and delivery providers</b> (for the app, the proxy and message delivery) process data as needed to run those services.</li>
<li><b>Email.</b> Messages sent to ${mail} are read by us and kept only as long as needed to improve the dealer list. You can ask us to delete a message you sent.</li>
</ul>

<p class="sect">What we don’t do</p>
<ul>
<li>No accounts, logins or profiles.</li>
<li>No advertising, analytics, tracking pixels or third-party scripts in the app.</li>
<li>No sale or sharing of your data, because we don’t have your inventory data in the first place.</li>
</ul>

<p class="sect">Security</p>
<p>The PIN is a screen lock, not encryption. Your data is as safe as your phone is. Use a strong iPhone passcode. The optional message service requires a secret token.</p>

<p class="sect">Your choices</p>
<p>You can export or delete all your data at any time (Menu → Backup &amp; import → Delete all, or delete the app). To delete a message you sent us, email ${mail}.</p>

<p class="sect">Children</p>
<p>Brass Tacks is for adults who may lawfully buy and own ammunition where they live. It is not directed to children, and we don’t knowingly collect data from them.</p>

<p class="sect">Changes</p>
<p>If this policy changes in a meaningful way you’ll be asked to review it again. Questions: ${mail}.</p>
<p class="hint">This policy describes how the app is built today. It is a general document and not legal advice.</p>`;

export const TERMS_HTML = `
<p class="muted">Last updated ${TERMS_VERSION}</p>
<p><b>Please read.</b> By using Brass Tacks (“the app”) you agree to these terms. If you don’t agree, don’t use it.</p>

<p class="sect">1. What the app is</p>
<p>A personal record-keeping and price-comparison tool. It is provided for convenience and information only. It is not a retailer, broker, dealer, licensed firearms business, tax preparer, accountant, lawyer or financial adviser, and it does not sell, transfer, ship or arrange the sale of ammunition or firearms.</p>

<p class="sect">2. Not advice</p>
<p>Nothing in the app is legal, tax, financial or professional advice. That includes anything about FFL03, COE, licenses, shipping rules, taxes (including use tax), price estimates, cost per round or inventory. Laws about buying, owning, shipping and storing ammunition differ by place and change often. <b>You alone are responsible</b> for knowing and following all laws that apply to you, and for confirming requirements and prices directly with the seller before you buy.</p>

<p class="sect">3. Information may be wrong</p>
<p>Prices, stock, shipping costs, tax, paperwork methods, “friendly dealer” lists and other details come from public web pages, from community-maintained sources and from user suggestions. They may be inaccurate, incomplete, outdated or misread by the app. Estimated totals are estimates only and can differ from what a seller charges. Dealer names and inclusion on any list are <b>not</b> an endorsement, recommendation, rating or guarantee of any dealer’s service, legality, reliability or products.</p>

<p class="sect">4. Third parties</p>
<p>Dealers and other websites are independent and not affiliated with the app. Their names and marks belong to their owners. Any purchase or dealing is solely between you and that seller, and the seller’s terms apply. We are not responsible for their sites, products, prices, service, delivery, or any dispute with them. Don’t use the app in a way that breaks a website’s terms or the law.</p>

<p class="sect">5. Your data and backups</p>
<p>Your records are stored only on your device and are your responsibility. We cannot see, recover or restore them. Data can be lost if you delete the app, clear browser data, reset or lose your phone, forget your PIN, or because of a bug or a storage failure. <b>Keep your own backups</b> (CSV export). The inventory count is a personal tally and isn’t an official or legal record.</p>

<p class="sect">6. Acceptable use</p>
<p>You must be legally allowed to purchase and possess ammunition where you live. Don’t use the app for anything unlawful, to harm others, to overload or attack any service, or to bypass a website’s protections. Don’t send us unlawful, harmful or private information about other people.</p>

<p class="sect">7. Suggestions you send</p>
<p>If you send a dealer suggestion or update, you confirm it’s your honest experience or belief, you allow us to use it (in whole or part, without credit or payment) to improve the app, and we may ignore or change it for any reason.</p>

<p class="sect">8. No warranty</p>
<p>The app is provided <b>“as is” and “as available,”</b> without warranties of any kind, express or implied, including accuracy, reliability, availability, merchantability, fitness for a particular purpose and non-infringement. We don’t promise it will be uninterrupted, error-free, secure or that data will never be lost. Features, dealers and the proxy service may change or stop at any time.</p>

<p class="sect">9. Limit of liability</p>
<p>To the fullest extent the law allows, the app’s creator, operator and any contributors (“we”) are not liable for any indirect, incidental, special, consequential, exemplary or punitive damages, or for any loss of data, money, profits, savings, opportunity or goodwill, arising from or related to your use of (or inability to use) the app, your reliance on its information, any purchase or decision you make, or any dealing with a third party, even if we were told it could happen. Because the app is free, to the extent liability can’t be excluded, our total liability for all claims is limited to <b>$50</b>. Some places don’t allow certain exclusions or limits, so parts of this section may not apply to you, and nothing here limits rights you have by law that can’t be waived.</p>

<p class="sect">10. Your responsibility to us</p>
<p>To the extent the law allows, you agree to be responsible for claims or losses that result from your own unlawful use of the app or your breach of these terms.</p>

<p class="sect">11. Changes, ending, law</p>
<p>We may update these terms, the app or the dealer list at any time. If terms change in a meaningful way you’ll be asked to agree again. You can stop using the app at any time, and we may stop providing it. These terms are governed by the laws of the place where the app’s operator is based, without regard to conflict rules, and courts there handle disputes, unless local law gives you other rights.</p>

<p class="sect">12. Contact</p>
<p>${mail}</p>
<p class="hint">Last reviewed ${TERMS_VERSION}. These are general-purpose terms and not individual legal advice.</p>`;

export const WELCOME_HTML = `
<p class="brand" aria-hidden="true"><span>Brass</span><span class="slab"><span>Tacks</span></span></p>
<h2 class="welcome-h">Before you start</h2>
<ul class="welcome-list">
  <li><b>Your records stay on this phone.</b> No account, no tracking. Back up with Export CSV. We can’t restore lost data.</li>
  <li><b>Prices and dealer info are estimates</b> from public pages and community lists and can be wrong. Confirm with the dealer.</li>
  <li><b>Not legal, tax or financial advice.</b> You’re responsible for following the laws that apply to you.</li>
  <li><b>Provided “as is”</b>, with limits on our liability.</li>
</ul>
<div class="row"><button type="button" class="btn secondary" data-welcome="privacy">Read Privacy</button><button type="button" class="btn secondary" data-welcome="terms">Read Terms</button></div>
<button type="button" class="btn primary" data-welcome="agree">I’m of legal age and agree</button>`;


export function initMenu({ $, openSheet, settings, openData, compare }) {
  const drawer = $('#drawer'); const scrim = $('#drawer-scrim'); const btn = $('#menu-btn'); let lastFocus = null;
  const isOpen = () => drawer.classList.contains('open');
  function open() { lastFocus = document.activeElement; drawer.hidden = false; scrim.hidden = false; btn.setAttribute('aria-expanded', 'true'); requestAnimationFrame(() => drawer.classList.add('open')); drawer.querySelector('button')?.focus(); }
  function close(restore = true) { drawer.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); scrim.hidden = true; setTimeout(() => { if (!drawer.classList.contains('open')) drawer.hidden = true; }, 200); if (restore) lastFocus?.focus?.(); }
  const page = (title, body) => openSheet({ title, body });
  const go = {
    settings: () => settings.open(), faq: () => page('Help & FAQ', FAQ_HTML), privacy: () => page('Privacy', PRIVACY_HTML), terms: () => page('Terms & disclaimer', TERMS_HTML),
    data: () => openData(), suggest: () => compare.openSuggest(),
    about: () => page('About', `<p><b>Brass Tacks ${APP_VERSION}</b></p><p class="muted">A private ammo cost log and price comparison. Your records stay on your device.</p><p>Questions or ideas: ${mail}</p><p class="hint">Not legal, tax or financial advice. Information may be wrong or out of date. See Terms.</p>`),
  };
  btn.addEventListener('click', () => (isOpen() ? close() : open()));
  scrim.addEventListener('click', () => close());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) close(); });
  drawer.addEventListener('click', (e) => {
    const b = e.target.closest('[data-menu]'); if (!b) return;
    close(false); setTimeout(() => go[b.dataset.menu]?.(), 0);
  });

  /** First open (and whenever the terms version changes): short summary + agree. Blocks the app until accepted. */
  async function requireTerms() {
    let ok = false;
    try { ok = localStorage.getItem('abt-terms') === TERMS_VERSION; } catch { /* ignore */ }
    if (!ok) { const m = await DB.getMeta('terms').catch(() => null); ok = m === TERMS_VERSION; }
    if (ok) return;
    const el = $('#welcome'); el.innerHTML = WELCOME_HTML; el.hidden = false; document.body.classList.add('welcoming');
    await new Promise((resolve) => {
      el.onclick = async (e) => {
        const k = e.target.closest('[data-welcome]')?.dataset.welcome; if (!k) return;
        if (k === 'privacy') page('Privacy', PRIVACY_HTML);
        else if (k === 'terms') page('Terms & disclaimer', TERMS_HTML);
        else { try { localStorage.setItem('abt-terms', TERMS_VERSION); } catch { /* ignore */ } await DB.setMeta('terms', TERMS_VERSION).catch(() => {}); el.hidden = true; document.body.classList.remove('welcoming'); resolve(); }
      };
    });
  }
  return { open, close, requireTerms };
}

export { APP_VERSION, TERMS_VERSION };
