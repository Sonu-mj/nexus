// Build + sign the extension release (maintainer only, Rs 0).
// Private signing key stays OUTSIDE the repo (~/.nexus/...pem, chmod 600);
// only the public key is pinned in Update-Nexus.ps1 / repo. Never commit
// the private key. Usage: node scripts/build-extension-release.mjs
import fs from "node:fs"; import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { EXPECTED_RELEASE_FILES, releaseCanonical } from "../src/extension-protocol.js";
const keyPath = process.env.NEXUS_RELEASE_KEY ||
  process.env.HOME + "/.nexus/extension-release-signing-key.pem";
const manifest = JSON.parse(fs.readFileSync("chrome-extension/manifest.json", "utf8"));
execFileSync("zip", ["-X", "-q", "-r", "nexus-companion.zip",
  ...EXPECTED_RELEASE_FILES], { cwd: "chrome-extension" });
const zip = fs.readFileSync("chrome-extension/nexus-companion.zip");
const sha256 = crypto.createHash("sha256").update(zip).digest("hex");
const release = { name: "NEXUS Companion", version: manifest.version,
  downloadUrl: "https://nexus-api.crazzyjadu.workers.dev/chrome-extension/nexus-companion.zip",
  notes: "v" + manifest.version + ": Gemini-style side-panel auto-browse, NEXUS tab group, gradient overlay, active-tab context bar, self-target ban. Update with the one-click updater (fixed folder %USERPROFILE%\\nexus-companion), then reload in chrome://extensions; pairing stays.",
  releasedAt: new Date().toISOString().slice(0, 10), costRs: 0, channel: "workers-dev",
  protocolVersion: 2, actionLibraryVersion: manifest.version,
  files: EXPECTED_RELEASE_FILES, permissions: manifest.permissions || [],
  optionalPermissions: manifest.optional_permissions || [],
  hostPermissions: manifest.host_permissions || [], sha256 };
const signer = crypto.createSign("SHA256");
signer.update(releaseCanonical(release));
release.signature = signer.sign({ key: fs.readFileSync(keyPath, "utf8"),
  dsaEncoding: "ieee-p1363" }).toString("base64");
fs.writeFileSync("extension-version.json", JSON.stringify(release, null, 2) + "\n");
console.log("signed release v" + release.version, "sha256", sha256);
