// Regenerate prototype screenshots with the local Playwright Chromium.
// Rs 0, local only. Usage: node scripts/screenshot-prototype.mjs
import { chromium } from "../browser-engine/node_modules/playwright-core/index.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../prototype/adaptive-companion/", import.meta.url));
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  const file = join(root, path === "/" ? "index.html" : path);
  try {
    res.setHeader("content-type", types[extname(file)] || "application/octet-stream");
    res.end(await readFile(file));
  } catch { res.statusCode = 404; res.end("not found"); }
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const shots = [
  ["desktop-inline-home.png", "?view=home&mode=inline", { width: 1440, height: 950 }],
  ["desktop-split-browser.png", "?view=browser&mode=split", { width: 1440, height: 950 }],
  ["desktop-full-dev.png", "?view=dev&mode=full", { width: 1440, height: 950 }],
  ["desktop-split-research.png", "?view=research&mode=split", { width: 1440, height: 950 }],
  ["desktop-split-activity.png", "?view=activity&mode=split", { width: 1440, height: 950 }],
  ["desktop-split-memory.png", "?view=memory&mode=split", { width: 1440, height: 950 }],
  ["desktop-engine-gate.png", "?view=engine&mode=full", { width: 1440, height: 950 }],
  ["mobile-split-research.png", "?view=research&mode=split", { width: 390, height: 844 }],
  ["mobile-split-activity.png", "?view=activity&mode=split", { width: 390, height: 844 }],
  ["mobile-split-browser.png", "?view=browser&mode=split", { width: 390, height: 844 }],
  ["desktop-history-drawer.png", "?view=home&mode=inline&history=open", { width: 1440, height: 950 }],
  ["mobile-history.png", "?view=home&mode=inline&history=open", { width: 390, height: 844 }],
  ["mobile-split-memory.png", "?view=memory&mode=split", { width: 390, height: 844 }],
  ["desktop-voice.png", "?view=home&mode=inline&voice=open", { width: 1100, height: 850 }],
  ["mobile-voice.png", "?view=home&mode=inline&voice=open", { width: 390, height: 844 }],
  ["mobile-inline-home.png", "?view=home&mode=inline", { width: 390, height: 844 }]
];
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ||
    `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`,
  args: ["--no-sandbox"]
});
for (const [name, query, viewport] of shots) {
  const page = await browser.newPage({ viewport });
  await page.goto(`${base}/${query}`, { waitUntil: "networkidle" });
  if (name === "desktop-engine-gate.png") {
    await page.screenshot({ path: join(root, "screenshots", name) });
    await page.click("#unlockEngine");
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(root, "screenshots", "desktop-engine-room.png") });
    await page.click("#engineTheme");
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(root, "screenshots", "desktop-engine-room-dark.png") });
    console.log("wrote desktop-engine-room-dark.png");
    console.log("wrote desktop-engine-room.png");
    await page.close();
    console.log("wrote", name);
    continue;
  }
  await page.screenshot({ path: join(root, "screenshots", name) });
  if (name === "desktop-split-activity.png") {
    await page.click('[data-action="approve"]');
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(root, "screenshots", "desktop-approval-sheet.png") });
    console.log("wrote desktop-approval-sheet.png");
  }
  await page.close();
  console.log("wrote", name);
}
await browser.close();
server.close();
