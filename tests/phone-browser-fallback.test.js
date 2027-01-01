import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { goalOpenUrl, phoneFallbackPlan, chooseDeviceRoute }
  from "../src/device/android.js";

test("Hinglish open goals resolve to site URLs", () => {
  assert.equal(goalOpenUrl("YouTube kholo"), "https://www.youtube.com/");
  assert.equal(goalOpenUrl("youtube open karo"), "https://www.youtube.com/");
  assert.equal(goalOpenUrl("kholo wikipedia"), "https://en.wikipedia.org/");
  assert.equal(goalOpenUrl("youtube par lofi search karo"),
    "https://www.youtube.com/results?search_query=lofi");
});

test("offline open goal becomes tappable phone link, never queue", () => {
  const plan = phoneFallbackPlan("YouTube kholo");
  assert.equal(plan.kind, "open_link");
  assert.equal(plan.url, "https://www.youtube.com/");
  assert.match(plan.label, /Open Youtube on phone/);
  assert.equal(plan.laptopOffline, true);
  assert.match(plan.note, /Laptop offline/);
});

test("offline read/search goal goes to cloud read", () => {
  const plan = phoneFallbackPlan("wikipedia par India ke baare me batao");
  assert.equal(plan.kind, "cloud_read");
  assert.match(plan.url, /^https:\/\//);
  const plan2 = phoneFallbackPlan("https://example.com/page padho");
  assert.equal(plan2.kind, "cloud_read");
});

test("online routing unchanged", () => {
  assert.equal(chooseDeviceRoute({ origin: "mobile", chromeOnline: true }).route,
    "chrome");
  assert.equal(chooseDeviceRoute({ origin: "mobile", androidOnline: true }).route,
    "android");
  assert.equal(chooseDeviceRoute({ origin: "mobile" }).route, "direct");
});

test("worker offline browser task returns fallback, workspace shows state", () => {
  const worker = readFileSync(new URL("../worker-single.js", import.meta.url), "utf8");
  assert.match(worker, /if \(!extOnline\) \{\s+const direct = await directDeviceFallback/);
  assert.match(worker, /laptopOnline, androidOnline/);
  assert.match(worker, /tappable phone open-link, never a silent queue/);
  const ws = readFileSync(new URL("../workspaces.js", import.meta.url), "utf8");
  assert.match(ws, /id="deviceState"/);
  assert.match(ws, /Laptop offline hai\. Browser task cloud se chalega/);
  const api = readFileSync(new URL("../api.js", import.meta.url), "utf8");
  assert.match(api, /browserStatus: \(\) => api\("\/api\/browser\/status"\)/);
});
