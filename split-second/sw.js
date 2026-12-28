// Offline support. Loads the newest version when there is signal, the saved copy when there is not.
const CACHE='split-second-v15', FILES=['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png','apple-touch-icon.png'];
const THEMES=['alpine','arid','digital','fleck','night','tiger','topo','transitional','woodland'].map(t=>'themes/'+t+'.webp');
const VOICES=['man','woman','ro','hotw','deep','softw','brit','robot'].map(v=>'voices/'+v+'.mp3');
const OK=new Set([...FILES,...THEMES,...VOICES].map(f=>new URL(f,self.registration.scope).href));
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES).then(()=>Promise.allSettled([...THEMES,...VOICES].map(t=>c.add(t))))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('split-second-')&&n!==CACHE).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url), key=u.origin+u.pathname;
  if(e.request.method!=='GET'||!OK.has(key))return;
  e.respondWith((async()=>{
    const c=await caches.open(CACHE), hit=await c.match(key);
    const net=fetch(e.request).then(r=>{if(r.ok)c.put(key,r.clone());return r});
    if(!hit)return net;
    // Weak signal at the range: do not wait more than 2.5 seconds
    return Promise.race([net.then(r=>r.ok?r:hit).catch(()=>hit),new Promise(r=>setTimeout(()=>r(hit),2500))]);
  })());
});
