// NEXUS self-hosted browser engine: one active browser default, accessibility-first.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class BrowserEngine {
  constructor({ executablePath = process.env.CHROMIUM_PATH || undefined, profileDir = process.env.PROFILE_DIR || path.join(os.tmpdir(), 'nexus-profile'), blockResources = true } = {}) {
    this.executablePath = executablePath;
    this.profileDir = profileDir;
    this.blockResources = blockResources;
    this.context = null; this.page = null;
    this.stats = { startedAt: null, actions: 0, successes: 0, failures: 0, crashes: 0, browserSeconds: 0 };
    this._tick = null;
  }
  async launch() {
    if (this.context) return;
    fs.mkdirSync(this.profileDir, { recursive: true });
    this.context = await chromium.launchPersistentContext(this.profileDir, {
      executablePath: this.executablePath, headless: process.env.HEADLESS !== '0',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run'],
      viewport: { width: 1280, height: 800 },
      ...(process.env.HTTPS_PROXY || process.env.https_proxy ? { proxy: { server: process.env.HTTPS_PROXY || process.env.https_proxy } } : {})
    });
    this.page = this.context.pages()[0] || await this.context.newPage();
    if (this.blockResources) await this.page.route('**/*', r => {
      const t = r.request().resourceType();
      if (['image', 'media', 'font'].includes(t) && process.env.ALLOW_MEDIA !== '1') return r.abort();
      return r.continue();
    });
    this.stats.startedAt = Date.now();
    this._tick = setInterval(() => { this.stats.browserSeconds++; }, 1000);
    this.page.on('crash', async () => { this.stats.crashes++; await this.recover(); });
  }
  async recover() { // crash recovery: relaunch, checkpoint is caller's task state
    try { await this.context?.close(); } catch {}
    this.context = null; clearInterval(this._tick);
    await this.launch();
  }
  async close() { clearInterval(this._tick); try { await this.context?.close(); } catch {} this.context = null; }
  async act(name, fn) {
    await this.launch(); this.stats.actions++;
    try { const r = await fn(this.page); this.stats.successes++; return r; }
    catch (e) { this.stats.failures++; throw e; }
  }
  goto(url) { return this.act('goto', p => p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).then(r => ({ status: r?.status(), url: p.url(), title: '' })).then(async o => ({ ...o, title: await this.page.title() }))); }
  async snapshot() { // accessibility tree first, compact
    return this.act('snapshot', async p => {
      let tree;
      if (p.ariaSnapshot) tree = await p.locator('body').ariaSnapshot();
      else { const snap = await p.accessibility.snapshot({ interestingOnly: true }); tree = JSON.stringify(snap).slice(0, 6000); }
      return { url: p.url(), title: await p.title(), tree: tree.slice(0, 6000) };
    });
  }
  clickText(text) { return this.act('click', async p => { await p.getByText(text, { exact: false }).first().click({ timeout: 10000 }); await p.waitForLoadState('domcontentloaded'); return { url: p.url(), title: await p.title() }; }); }
  fill(selector, value) { return this.act('fill', async p => { await p.fill(selector, value); return { filled: selector }; }); }
  screenshot(file) { return this.act('screenshot', async p => { await p.screenshot({ path: file }); return { file, bytes: fs.statSync(file).size }; }); }
  text() { return this.act('text', p => p.evaluate(() => document.body.innerText.slice(0, 8000))); }
  metrics() {
    const mem = process.memoryUsage();
    return { ...this.stats, uptimeSeconds: this.stats.startedAt ? Math.round((Date.now() - this.stats.startedAt) / 1000) : 0,
      nodeRssMB: Math.round(mem.rss / 1048576), loadAvg: os.loadavg().map(x => +x.toFixed(2)), totalMemGB: +(os.totalmem() / 1073741824).toFixed(1), freeMemGB: +(os.freemem() / 1073741824).toFixed(1) };
  }
}

// Fallback adapters: managed providers, free quotas only, self-hosted first.
export const FALLBACKS = [
  { id: 'self-hosted', quota: 'VM hours you own (Azure student / Oracle Always Free)', primary: true },
  { id: 'cloudflare-browser-run', quota: '10 min/day free', env: 'CF_BROWSER_RUN_TOKEN' },
  { id: 'browserless', quota: '1000 units/mo free', env: 'BROWSERLESS_TOKEN' },
  { id: 'browserbase', quota: '1 browser hour free plan', env: 'BROWSERBASE_API_KEY' }
];
export function selectBrowserProvider(env = process.env) {
  if (env.BROWSER_ENGINE_URL) return { id: 'self-hosted', url: env.BROWSER_ENGINE_URL };
  for (const f of FALLBACKS.slice(1)) if (env[f.env]) return f;
  return { id: 'none', note: 'Deploy browser-engine on Azure student VM or Oracle Always Free, set BROWSER_ENGINE_URL' };
}
