// NEXUS PWA service worker. Strict shell-only cache (grill fix): ONLY the
// versioned static allowlist below is ever cached. /api/*, /chat, /health,
// /models and every other path are network-only, so private authenticated
// responses can never land in Cache Storage - including on single-origin
// Pages. /legacy.html (rollback surface) is deliberately NOT cached.
const CACHE = "nexus-shell-v9-phone-ram-auth";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg",
  "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png",
  "./apple-touch-icon.png", "./privacy.html", "./terms.html",
  "./styles.css", "./app.js", "./api.js", "./registry.js",
  "./workspaces.js", "./companion-core.js", "./chat-storage-client.js",
  "./icons.js", "./qr.js"];
const SHELL_PATHS = new Set(SHELL.map(p => new URL(p, self.location.href).pathname));
function isShellRequest(request) {
  if (request.method !== "GET") return false;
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
  e.respondWith(fetch(e.request).then(r => {
    // Canonical path-only cache key: a ?pair=CODE query must never be
    // persisted in Cache Storage keys.
    if (r.ok) { const c = r.clone();
      const key = new URL(new URL(e.request.url).pathname, self.location.origin).href;
      caches.open(CACHE).then(x => x.put(key, c)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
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
  const target = new URL(e.notification.data?.url || "./", self.location.href).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true })
    .then(list => {
      for (const c of list) if ("focus" in c) { c.navigate?.(target); return c.focus(); }
      return self.clients.openWindow(target);
    }));
});
