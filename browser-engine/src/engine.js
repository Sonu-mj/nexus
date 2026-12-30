// NEXUS browser engine v2: isolated sessions, accessibility-first, idle auto-shutdown.
// Chromium/CDP ports are never exposed: Playwright drives Chromium over pipe/internal
// transport only. The only public surface is the token-authenticated HTTP API.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const IDLE_MS = Number(process.env.BROWSER_IDLE_TIMEOUT_MS || 10 * 60 * 1000);
const MAX_SESSIONS = Number(process.env.BROWSER_MAX_SESSIONS || 2);

export class BrowserEngine {
  constructor({ executablePath = process.env.CHROMIUM_PATH || undefined, profileBase = process.env.PROFILE_DIR || path.join(os.tmpdir(), 'nexus-profiles'), blockResources = process.env.ALLOW_MEDIA !== '1' } = {}) {
    this.executablePath = executablePath;
    this.profileBase = profileBase;
    this.blockResources = blockResources;
    this.browser = null;
    this.sessions = new Map();
    this.stats = { startedAt: null, actions: 0, successes: 0, failures: 0, crashes: 0, browserSeconds: 0, idleShutdowns: 0, restarts: 0 };
    this._tick = null; this._idleTimer = null;
  }
  async launch() {
    if (this.browser) return;
    this.browser = await chromium.launch({
      executablePath: this.executablePath, headless: process.env.HEADLESS !== '0',
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--disable-extensions'],
      ...(process.env.HTTPS_PROXY || process.env.https_proxy ? { proxy: { server: process.env.HTTPS_PROXY || process.env.https_proxy, bypass: 'localhost,127.0.0.1,::1' } } : {})
    });
    this.browser.on('disconnected', () => { this.browser = null; this.sessions.clear(); clearInterval(this._tick); });
    this.stats.startedAt = Date.now();
    this._tick = setInterval(() => { this.stats.browserSeconds++; }, 1000);
    this._armIdle();
  }
  _armIdle() {
    clearTimeout(this._idleTimer);
    if (!IDLE_MS) return;
    this._idleTimer = setTimeout(async () => {
      const now = Date.now();
      const anyActive = [...this.sessions.values()].some(s => now - s.lastUsed < IDLE_MS);
      if (!anyActive && this.browser) { this.stats.idleShutdowns++; await this.shutdown(); }
      else this._armIdle();
    }, IDLE_MS);
    this._idleTimer.unref?.();
  }
  async shutdown() {
    clearInterval(this._tick); clearTimeout(this._idleTimer);
    for (const s of this.sessions.values()) { try { await s.context.close(); } catch {} }
    this.sessions.clear();
    const was = !!this.browser;
    try { await this.browser?.close(); } catch {}
    if (was) this.stats.restarts++;
    this.browser = null;
  }
  async recover() { this.stats.crashes++; await this.shutdown(); await this.launch(); }
  async createSession({ persistent = false } = {}) {
    await this.launch();
    if (this.sessions.size >= MAX_SESSIONS) throw new Error(`max sessions ${MAX_SESSIONS} reached, close one first`);
    const id = crypto.randomUUID();
    let context;
    if (persistent) {
      const dir = path.join(this.profileBase, id); fs.mkdirSync(dir, { recursive: true });
      context = await chromium.launchPersistentContext(dir, {
        executablePath: this.executablePath, headless: process.env.HEADLESS !== '0',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run'],
        viewport: { width: 1280, height: 800 }
      });
    } else {
      context = await this.browser.newContext({ viewport: { width: 1280, height: 800 } });
    }
    const page = context.pages()[0] || await context.newPage();
    if (this.blockResources) await page.route('**/*', r => {
      const t = r.request().resourceType();
      if (['image', 'media', 'font'].includes(t)) return r.abort();
      return r.continue();
    });
    page.on('crash', () => { this.stats.crashes++; });
    this.sessions.set(id, { context, page, createdAt: Date.now(), lastUsed: Date.now(), persistent });
    return { sessionId: id };
  }
  async closeSession(id) {
    const s = this.sessions.get(id); if (!s) return { closed: false };
    try { await s.context.close(); } catch {}
    this.sessions.delete(id);
    if (this.sessions.size === 0) await this.shutdown();
    return { closed: true };
  }
  async _session(id) {
    if (!id) {
      if (!this.sessions.size) { const { sessionId } = await this.createSession(); return [sessionId, this.sessions.get(sessionId)]; }
      const [k, v] = [...this.sessions.entries()][0]; return [k, v];
    }
    const s = this.sessions.get(id); if (!s) throw new Error('unknown session, create a new one');
    return [id, s];
  }
  async act(id, fn) {
    const [sid, s] = await this._session(id);
    s.lastUsed = Date.now(); this._armIdle(); this.stats.actions++;
    try { const r = await fn(s.page); this.stats.successes++; return { sessionId: sid, ...r }; }
    catch (e) { this.stats.failures++; throw e; }
  }
  navigate(id, url) {
    if (!/^https?:\/\//.test(url || '')) throw new Error('url must start http:// or https://');
    return this.act(id, async p => { const r = await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }); return { status: r?.status(), url: p.url(), title: await p.title() }; });
  }
  goto(url) { return this.navigate(null, url); }
  observe(id) {
    return this.act(id, async p => {
      let tree;
      if (p.ariaSnapshot) tree = await p.locator('body').ariaSnapshot();
      else tree = JSON.stringify(await p.accessibility.snapshot({ interestingOnly: true }));
      return { url: p.url(), title: await p.title(), accessibilityTree: tree.slice(0, 8000) };
    });
  }
  async snapshot() { const r = await this.observe(null); return { ...r, tree: r.accessibilityTree }; }
  click(id, { text, selector } = {}) {
    return this.act(id, async p => {
      if (selector) await p.locator(selector).first().click({ timeout: 10000 });
      else if (text) await p.getByText(text, { exact: false }).first().click({ timeout: 10000 });
      else throw new Error('click needs text or selector');
      await p.waitForLoadState('domcontentloaded').catch(() => {});
      return { url: p.url(), title: await p.title() };
    });
  }
  clickText(text) { return this.click(null, { text }); }
  type(id, { selector, value, submit = false } = {}) {
    return this.act(id, async p => { await p.fill(selector, String(value ?? '')); if (submit) await p.press(selector, 'Enter'); return { filled: selector }; });
  }
  fill(selector, value) { return this.type(null, { selector, value }); }
  scroll(id, { direction = 'down', amount = 600 } = {}) {
    return this.act(id, async p => { await p.mouse.wheel(0, direction === 'up' ? -amount : amount); return { scrolled: amount, url: p.url() }; });
  }
  extract(id) {
    return this.act(id, async p => ({ url: p.url(), title: await p.title(), text: await p.evaluate(() => document.body.innerText.slice(0, 12000)) }));
  }
  text() { return this.extract(null).then(r => r.text); }
  screenshot(id, file) {
    if (typeof id === 'string' && (id.includes('/') || id.endsWith('.png')) && !file) { file = id; id = null; }
    return this.act(id, async p => {
      if (file) { await p.screenshot({ path: file }); return { file, bytes: fs.statSync(file).size }; }
      const buf = await p.screenshot({ type: 'png' });
      return { bytes: buf.length, base64: buf.toString('base64') };
    });
  }
  async close() { await this.shutdown(); }
  metrics() {
    const mem = process.memoryUsage(); const cpu = process.cpuUsage();
    return { ...this.stats, browserRunning: !!this.browser, activeSessions: this.sessions.size, idleTimeoutMs: IDLE_MS,
      uptimeSeconds: this.stats.startedAt && this.browser ? Math.round((Date.now() - this.stats.startedAt) / 1000) : 0,
      nodeRssMB: Math.round(mem.rss / 1048576), cpuUserMs: Math.round(cpu.user / 1000), cpuSystemMs: Math.round(cpu.system / 1000),
      loadAvg: os.loadavg().map(x => +x.toFixed(2)), totalMemGB: +(os.totalmem() / 1073741824).toFixed(1), freeMemGB: +(os.freemem() / 1073741824).toFixed(1) };
  }
}

export const FALLBACKS = [
  { id: 'self-hosted-northflank', quota: 'Northflank Sandbox $20/mo resources', primary: true },
  { id: 'cloudflare-browser-run', quota: '10 min/day free', env: 'CF_BROWSER_RUN_TOKEN' },
  { id: 'browserless', quota: '1000 units/mo free', env: 'BROWSERLESS_TOKEN' },
  { id: 'browserbase', quota: '1 browser hour free plan', env: 'BROWSERBASE_API_KEY' }
];
export function selectBrowserProvider(env = process.env) {
  if (env.BROWSER_ENGINE_URL) return { id: 'self-hosted', url: env.BROWSER_ENGINE_URL };
  for (const f of FALLBACKS.slice(1)) if (env[f.env]) return f;
  return { id: 'none', note: 'Deploy browser-engine (Northflank Sandbox), set BROWSER_ENGINE_URL + BROWSER_API_TOKEN' };
}
