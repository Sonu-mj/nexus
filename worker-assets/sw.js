// NEXUS PWA service worker. Strict shell-only cache (grill fix): ONLY the
// versioned static allowlist below is ever cached. /api/*, /chat, /health,
// /models and every other path are network-only, so private authenticated
// responses can never land in Cache Storage - including on single-origin
// Pages. /legacy.html (rollback surface) is deliberately NOT cached.
const CACHE = "nexus-shell-v24-android-companion";
// Precache only the boot-critical shell. Lazy/heavy assets
// (workspaces.js, browser-agent.js, file-parser.js, studio/*) are NOT
// precached: they dynamic-import on first use and runtime-cache then
// (SWR below), so first install does not pay for unused chunks.
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg",
  "./styles.css", "./app.js", "./api.js", "./registry.js",
  "./companion-core.js", "./chat-storage-client.js", "./icons.js"];
const RUNTIME_SHELL = ["./workspaces.js", "./browser-agent.js",
  "./file-parser.js", "./qr.js", "./icon-192.png",
  "./icon-512.png", "./icon-maskable-512.png", "./apple-touch-icon.png",
  "./privacy.html", "./terms.html", "./studio/common.js", "./studio/zip.js",
  "./studio/pdf-engine.js", "./studio/word-engine.js",
  "./studio/ppt-engine.js", "./studio/image-editor.js",
  "./studio/studio-ui.js", "./studio/studio.css"];
const SHELL_PATHS = new Set([...SHELL, ...RUNTIME_SHELL].map(p => new URL(p, self.location.href).pathname));
function isShellRequest(request) {
  if (request.method !== "GET") return false;
  // An Auth-bearing request is private by definition, whatever
  // the path: network only, never served from or written to cache.
  if (request.headers.get("authorization")) return false;
  const u = new URL(request.url);
  if (u.origin !== self.location.origin) return false;
  if (u.pathname.includes("/api/") || u.pathname.endsWith("/chat")
    || u.pathname.endsWith("/health") || u.pathname.endsWith("/models"))
    return false; // private/authenticated: network only, never cached
  return SHELL_PATHS.has(u.pathname);
}
self.addEventListener("install", e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys()
    .then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x))))
    .then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  if (!isShellRequest(e.request)) return; // network only
  // Stale-while-revalidate: warm/PWA startup serves the shell from
  // cache immediately (no network wait per asset) and refreshes it in
  // the background; the next load picks up the new version. Canonical
  // path-only cache key: a ?pair=CODE query must never be persisted.
  const key = new URL(new URL(e.request.url).pathname, self.location.origin).href;
  const revalidate = fetch(e.request).then(r => {
    // Only a same-origin 200 shell asset may enter the cache: an error
    // page, redirect-to-login HTML, or opaque cross-origin response
    // must never poison the shell.
    if (r.ok && r.type === "basic") { const c = r.clone();
      caches.open(CACHE).then(x => x.put(key, c)); }
    return r;
  });
  e.waitUntil(revalidate.catch(() => {}));
  e.respondWith(caches.match(key).then(hit => hit || revalidate));
});
// Web Push (RFC 8291 payload decrypted by the browser). Payload carries
// generic title/body + id + same-app path only - no private content.
self.addEventListener("push", e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = {}; }
  const title = String(data.title || "NEXUS").slice(0, 80);
  e.waitUntil(self.registration.showNotification(title, {
    body: String(data.body || "You have a NEXUS update.").slice(0, 180),
    tag: String(data.tag || "nexus").slice(0, 60),
    icon: "./icon-192.png", badge: "./icon-192.png",
    data: { url: typeof data.url === "string" && (data.url.startsWith("./") || data.url.startsWith("#"))
      ? data.url : "./" },
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || "./", "https://nexus-api.crazzyjadu.workers.dev/").href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then(list => {
      for (const c of list) if ("focus" in c) { c.navigate?.(target); return c.focus(); }
      return self.clients.openWindow(target);
    }));
});
