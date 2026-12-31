// NEXUS Android/PWA companion service worker. Caches only the public shell;
// API/chat responses are never cached (private, authenticated).
const CACHE="nexus-shell-v6-v2-selfcheck", SHELL=["./","./index.html","./manifest.webmanifest","./icon.svg","./privacy.html","./terms.html","./styles.css","./app.js","./api.js","./registry.js","./workspaces.js","./companion-core.js","./icons.js","./legacy.html"];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{const u=new URL(e.request.url);
  if(e.request.method!=="GET"||u.origin!==location.origin) return; // network only for API
  e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r;}).catch(()=>caches.match(e.request)))});
