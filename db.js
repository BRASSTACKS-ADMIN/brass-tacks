// Tiny IndexedDB wrapper. Records live only on this device.
const DB_NAME = 'ammo-cost-log';
const DB_VERSION = 2; // v2 adds saved sites + scraped listings
const STORES = ['purchases', 'adjustments', 'meta', 'sites', 'listings'];

let dbPromise;
function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB is not available in this browser.'));
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: s === 'meta' ? 'key' : 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Could not open local storage.'));
      req.onblocked = () => reject(new Error('Storage is blocked by another open tab. Close other copies of the app and retry.'));
    });
  }
  return dbPromise;
}

const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('Transaction aborted')); });

export async function loadAll() {
  const db = await open();
  const tx = db.transaction(['purchases', 'adjustments', 'sites', 'listings'], 'readonly');
  const [purchases, adjustments, sites, listings] = await Promise.all([
    wrap(tx.objectStore('purchases').getAll()),
    wrap(tx.objectStore('adjustments').getAll()),
    wrap(tx.objectStore('sites').getAll()),
    wrap(tx.objectStore('listings').getAll()),
  ]);
  return { purchases, adjustments, sites, listings };
}

export async function put(store, record) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(record);
  await done(tx);
}

export async function remove(store, id) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(id);
  await done(tx);
}

/** One atomic transaction: either everything is imported or nothing is. */
export async function bulkImport(purchases, adjustments, replace) {
  const db = await open();
  const tx = db.transaction(['purchases', 'adjustments'], 'readwrite');
  const p = tx.objectStore('purchases'), a = tx.objectStore('adjustments');
  if (replace) { p.clear(); a.clear(); }
  purchases.forEach((r) => p.put(r));
  adjustments.forEach((r) => a.put(r));
  await done(tx);
}

export async function clearAll() {
  const db = await open();
  const tx = db.transaction(['purchases', 'adjustments'], 'readwrite');
  tx.objectStore('purchases').clear();
  tx.objectStore('adjustments').clear();
  await done(tx);
}

export async function getMeta(key) {
  const db = await open();
  const r = await wrap(db.transaction('meta').objectStore('meta').get(key));
  return r ? r.value : null;
}
export async function setMeta(key, value) {
  const db = await open();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put({ key, value });
  await done(tx);
}

/** Delete a saved site and every listing scraped from it, atomically. */
export async function removeSite(siteId) {
  const db = await open();
  const tx = db.transaction(['sites', 'listings'], 'readwrite');
  tx.objectStore('sites').delete(siteId);
  const ls = tx.objectStore('listings');
  const all = await wrap(ls.getAll());
  all.filter((l) => l.siteId === siteId).forEach((l) => ls.delete(l.id));
  await done(tx);
}

/** Replace the listings that came from one page of one site (and update the site's status) atomically. */
export async function replacePageListings(site, pageUrl, listings) {
  const db = await open();
  const tx = db.transaction(['sites', 'listings'], 'readwrite');
  const ls = tx.objectStore('listings');
  const all = await wrap(ls.getAll());
  all.filter((l) => l.siteId === site.id && l.pageUrl === pageUrl).forEach((l) => ls.delete(l.id));
  listings.forEach((l) => ls.put(l));
  tx.objectStore('sites').put(site);
  await done(tx);
}

export async function clearListings() {
  const db = await open();
  const tx = db.transaction('listings', 'readwrite');
  tx.objectStore('listings').clear();
  await done(tx);
}

export async function removeListings(ids) {
  const db = await open();
  const tx = db.transaction('listings', 'readwrite');
  ids.forEach((id) => tx.objectStore('listings').delete(id));
  await done(tx);
}

/** Erase every store, including settings and PIN (used by "Forgot PIN → reset"). */
export async function wipeEverything() {
  const db = await open();
  const tx = db.transaction(STORES, 'readwrite');
  STORES.forEach((s) => tx.objectStore(s).clear());
  await done(tx);
}
