import test from "node:test"; import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../worker-single.js";
import { CaptureThrottle, normalizeTelemetry, sensitiveScreenGate,
  uploadGate, isSecretFilename, validatePreviewFrame, previewSubscribeGate,
  borderStateFor, FRAME_MAX_BYTES } from "../src/browser/visual-cinema.js";
import { classifyBrowserAction } from "../src/browser/auto-browse.js";
const read = p => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const T = "test-admin-token-123456";
const call = async (path, method = "GET", body, auth = true) => {
  const r = await worker.fetch(new Request("https://x" + path, { method,
    headers: { "content-type": "application/json",
      ...(auth ? { Authorization: "Bearer " + T } : {}) },
    body: body && method !== "GET" ? JSON.stringify(body) : undefined }),
    { NEXUS_ADMIN_TOKEN: T });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};

test("overlay lifecycle: shadow DOM, border states, shield, HUD, Escape unlock", () => {
  const ov = read("chrome-extension/content/visual-overlay.js");
  assert.match(ov, /attachShadow\(\{ mode: "closed" \}\)/);
  assert.match(ov, /z-index:2147483647/);
  assert.match(ov, /\.border\.amber/); assert.match(ov, /\.border\.red/);
  assert.match(ov, /pointer-events:auto/); // input-lock shield
  assert.match(ov, /classList\.add\("pulse"\)/); // shield click pulses HUD
  for (const b of ["Pause", "Take Over", "Stop"]) assert.ok(ov.includes(b), b);
  assert.match(ov, /e\.key === "Escape"/);
  assert.match(ov, /function unlock\(\)/);
  assert.match(ov, /function unmount\(\)/);
  assert.match(ov, /transition:transform \.45s/); // eased AI cursor
  assert.match(ov, /ripple/); assert.match(ov, /Typing\.\.\./);
  assert.match(ov, /Uploading /); assert.match(ov, /Scrolling /);
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(ov));
  assert.equal(borderStateFor("working"), "blue");
  assert.equal(borderStateFor("approval"), "amber");
  assert.equal(borderStateFor("paused"), "amber");
  assert.equal(borderStateFor("takeover"), "red");
  const bg = read("chrome-extension/background.js");
  assert.match(bg, /content\/visual-overlay\.js/);
  assert.match(bg, /visualState\(t, "paused"/);
  assert.match(bg, /visualState\(tab\.id, "approval"/);
});

test("telemetry normalized for click/type/scroll/upload, label never secret text", () => {
  for (const type of ["click", "type", "scroll", "upload"]) {
    const t = normalizeTelemetry({ type, xNorm: 1.4, yNorm: -0.2,
      boxNorm: [0.1, 0.2, 0.3, 0.1], label: "Submit", stepIndex: 2 });
    assert.equal(t.type, type); assert.equal(t.xNorm, 1); assert.equal(t.yNorm, 0);
    assert.deepEqual(t.boxNorm, [0.1, 0.2, 0.3, 0.1]);
  }
  const bank = normalizeTelemetry({ type: "click", url: "https://bank.example.com/x" });
  assert.equal(bank.url, "[blocked]");
  const bg = read("chrome-extension/background.js");
  assert.match(bg, /visualBeforeAction\(tab, mode, p\.ref\)/);
  assert.match(bg, /visualBeforeAction\(tab, "upload"/);
  assert.match(bg, /visualBeforeAction\(tab, "scroll"/);
  assert.match(bg, /behavior: "smooth"/);
  assert.match(bg, /new DataTransfer\(\)/);
});

test("upload_ref approval-gated and secret filenames blocked", () => {
  for (const f of [".env", ".env.local", "id_rsa", "cert.pem", "api-secret.txt",
    "credentials.json", "auth-token.txt"])
    assert.equal(isSecretFilename(f), true, f);
  assert.equal(isSecretFilename("report.pdf"), false);
  assert.equal(uploadGate({ fileName: ".env", approved: "1" }).decision, "block");
  assert.equal(uploadGate({ fileName: "report.pdf" }).decision, "approval");
  assert.equal(uploadGate({ fileName: "report.pdf", approved: "1" }).ok, true);
  assert.equal(classifyBrowserAction({ action: "upload_ref", label: "Upload" }).decision,
    "approval");
  assert.equal(classifyBrowserAction({ action: "scroll_ref" }).decision, "allow");
});

test("streamer throttle respects capture cap, RAM-only, auto-blur halts", () => {
  let now = 0;
  const th = new CaptureThrottle(1000, () => now);
  assert.equal(th.request().capture, true);
  now = 100; assert.equal(th.request().scheduled, true);
  now = 200; assert.equal(th.request().coalesced, true); // no extra captures
  now = 1100; assert.equal(th.trailing().capture, true);
  assert.equal(th.captures, 2); // 1fps, under Chrome 2/sec cap
  for (const input of [{ url: "https://bank.example.com/" },
      { sensitivePresent: true }, { captchaPresent: true },
      { paymentPresent: true }]) {
    const g = sensitiveScreenGate(input);
    assert.equal(g.capture, false); assert.equal(g.redacted, true);
    assert.equal(g.takeover, true);
  }
  assert.equal(sensitiveScreenGate({ url: "https://example.com/" }).capture, true);
  const bg = read("chrome-extension/background.js");
  assert.match(bg, /OffscreenCanvas/);
  assert.match(bg, /720 \/ bmp\.width/);
  assert.match(bg, /quality: 0\.5/);
  assert.match(bg, /redacted: true, image: null/);
  assert.match(bg, /viewerCount\(\)/); // only while a viewer subscribes
  assert.ok(!/localStorage/.test(bg));
  const captureFn = bg.split("async function capturePreview")[1]
    .split("function updateStreamer")[0];
  assert.ok(!/storage\.(session|local)\.set/.test(captureFn),
    "frames never written to extension storage");
  // Frame relay validation: JPEG only, size capped, redacted has no pixels.
  const ok = validatePreviewFrame({ type: "preview-frame",
    image: "data:image/jpeg;base64," + Buffer.from("x".repeat(300)).toString("base64"),
    telemetry: { type: "click" } });
  assert.equal(ok.ok, true);
  assert.equal(validatePreviewFrame({ type: "preview-frame",
    image: "data:image/png;base64,AAAA" }).ok, false);
  const big = validatePreviewFrame({ type: "preview-frame",
    image: "data:image/jpeg;base64," +
      Buffer.alloc(FRAME_MAX_BYTES + 100).toString("base64") });
  assert.equal(big.ok, false);
  const red = validatePreviewFrame({ type: "preview-frame", redacted: true,
    image: "data:image/jpeg;base64,AAAA", telemetry: {} });
  assert.equal(red.frame.image, null);
});

test("preview subscription fail-closed 401, authed subscribes RAM-only", async () => {
  assert.equal(previewSubscribeGate({ authed: false }).status, 401);
  assert.equal((await call("/api/browser/preview/subscribe", "POST", {}, false)).s, 401);
  const ok = await call("/api/browser/preview/subscribe", "POST", {});
  assert.equal(ok.s, 200); assert.match(ok.j.transport, /RAM-only/);
  const st = await call("/api/browser/status");
  assert.ok(st.j.primitives.includes("upload_ref"));
  assert.ok(st.j.primitives.includes("scroll_ref"));
  // Secret upload refused at queue time even with approval flag.
  const bad = await call("/api/browser/action", "POST",
    { action: "upload_ref", approved: true,
      payload: { ref: "e1", fileName: ".env", fileDataUrl: "data:text/plain;base64,QQ==",
        approved: "1" } });
  assert.equal(bad.s, 403);
});

test("phone 390 stage + side panel stage, zero overflow, version 2.2.0", () => {
  const ws = read("workspaces.js"), css = read("styles.css");
  assert.match(ws, /Live Browser Stage/);
  assert.match(ws, /stageApprove/); assert.match(ws, /Approve Write/);
  assert.match(ws, /nexus-preview-frame/);
  assert.match(ws, /Step timeline/);
  assert.match(css, /\.live-stage\{max-width:100%;overflow:hidden/);
  assert.match(css, /@media \(max-width:430px\)\{\.live-stage-controls/);
  assert.match(css, /\.live-stage-cursor\{[^}]*transition:left \.45s/);
  const sp = read("chrome-extension/sidepanel.html");
  const spjs = read("chrome-extension/sidepanel.js");
  assert.match(sp, /Live Browser Stage/); assert.match(sp, /id="stageimg"/);
  assert.match(spjs, /nexus-preview-subscribe/);
  assert.match(spjs, /renderStageFrame/);
  assert.ok(!/localStorage/.test(spjs));
  const manifest = JSON.parse(read("chrome-extension/manifest.json"));
  assert.equal(manifest.version, "2.2.0");
  assert.match(read("src/extension-protocol.js"), /content\/visual-overlay\.js/);
});
