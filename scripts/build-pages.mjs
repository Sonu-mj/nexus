// Build the Cloudflare Pages output dir from an explicit allowlist so repo
// internals (tests, src, worker, docs) are never published. legacy.html is
// the rollback surface and ships unchanged.
import { cpSync, mkdirSync, rmSync, existsSync } from "node:fs";
const OUT = "dist-pages";
const FILES = ["index.html", "legacy.html", "privacy.html", "terms.html",
  "styles.css", "app.js", "api.js", "workspaces.js", "companion-core.js",
  "icons.js", "registry.js", "qr.js", "chat-storage-client.js", "sw.js", "manifest.webmanifest", "icon.svg",
  "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png",
  "extension-version.json"];
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const f of FILES) {
  if (!existsSync(f)) throw new Error("missing Pages file: " + f);
  cpSync(f, OUT + "/" + f);
}
if (existsSync("chrome-extension/nexus-companion.zip")) {
  mkdirSync(OUT + "/chrome-extension", { recursive: true });
  cpSync("chrome-extension/nexus-companion.zip",
    OUT + "/chrome-extension/nexus-companion.zip");
}
console.log("Pages output ready:", OUT, FILES.length, "files");
