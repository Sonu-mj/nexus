// Build allowlisted static outputs so repo internals (tests, src, worker,
// docs) are never published. dist-pages/ serves optional Pages;
// worker-assets/ is tracked because Workers Builds runs only
// `npx wrangler deploy` and must upload the same allowlist as Static Assets.
// legacy.html is the rollback surface and ships unchanged.
import { cpSync, mkdirSync, rmSync, existsSync } from "node:fs";
const OUTS = ["dist-pages", "worker-assets"];
const FILES = ["index.html", "legacy.html", "validate.html", "privacy.html", "terms.html",
  "styles.css", "app.js", "api.js", "workspaces.js", "companion-core.js",
  "icons.js", "registry.js", "browser-agent.js", "file-parser.js", "qr.js", "chat-storage-client.js", "sw.js", "manifest.webmanifest", "icon.svg",
  "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png",
  "extension-version.json", "_headers",
  "studio/common.js", "studio/zip.js", "studio/pdf-engine.js",
  "studio/word-engine.js", "studio/ppt-engine.js",
  "studio/image-editor.js", "studio/studio-ui.js", "studio/studio.css"];
for (const OUT of OUTS) {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  for (const f of FILES) {
    if (!existsSync(f)) throw new Error("missing static file: " + f);
    mkdirSync(OUT + "/" + f.split("/").slice(0, -1).join("/"), { recursive: true });
    cpSync(f, OUT + "/" + f);
  }
  if (existsSync("demo-app/index.html")) {
    mkdirSync(OUT + "/demo-app", { recursive: true });
    cpSync("demo-app/index.html", OUT + "/demo-app/index.html");
  }
  if (existsSync("chrome-extension/nexus-companion.zip")) {
    mkdirSync(OUT + "/chrome-extension", { recursive: true });
    cpSync("chrome-extension/nexus-companion.zip",
      OUT + "/chrome-extension/nexus-companion.zip");
    // One-click updater (no secrets; installs into the fixed folder
    // %USERPROFILE%\nexus-companion so pairing survives updates).
    for (const f of ["update-nexus-companion.bat", "update-nexus-companion.ps1"]) {
      if (!existsSync("chrome-extension/" + f))
        throw new Error("missing updater script: " + f);
      cpSync("chrome-extension/" + f, OUT + "/chrome-extension/" + f);
    }
  }
  console.log("Static output ready:", OUT, FILES.length, "files");
}
