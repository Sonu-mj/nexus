// NEXUS browser API. Only public surface. Chromium CDP/debug ports never exposed.
// Auth: Authorization: Bearer $BROWSER_API_TOKEN (legacy BROWSER_ENGINE_TOKEN also accepted). Fail closed.
import http from 'node:http';
import crypto from 'node:crypto';
import { BrowserEngine } from './engine.js';

const token = process.env.BROWSER_API_TOKEN || process.env.BROWSER_ENGINE_TOKEN;
if (!token || token.length < 16) { console.error('BROWSER_API_TOKEN required (min 16 chars, set as Northflank secret env var)'); process.exit(1); }
const engine = new BrowserEngine();
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const authed = req => {
  const h = req.headers.authorization || '';
  const given = h.startsWith('Bearer ') ? h.slice(7) : '';
  return given.length === token.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token));
};

const routes = {
  'GET /health': async () => ({ ok: true, service: 'nexus-browser-engine', metrics: engine.metrics() }),
  'GET /metrics': async () => engine.metrics(),
  'POST /session': async d => engine.createSession(d),
  'POST /session/close': async d => engine.closeSession(d.sessionId),
  'POST /close': async d => d.sessionId ? engine.closeSession(d.sessionId) : (await engine.shutdown(), { closed: true, browserStopped: true }),
  'POST /navigate': async d => engine.navigate(d.sessionId, d.url),
  'POST /goto': async d => engine.navigate(d.sessionId, d.url),
  'POST /observe': async d => engine.observe(d.sessionId),
  'POST /snapshot': async d => engine.observe(d.sessionId),
  'POST /click': async d => engine.click(d.sessionId, d),
  'POST /type': async d => engine.type(d.sessionId, d),
  'POST /fill': async d => engine.type(d.sessionId, d),
  'POST /scroll': async d => engine.scroll(d.sessionId, d),
  'POST /extract': async d => engine.extract(d.sessionId),
  'POST /text': async d => engine.extract(d.sessionId),
  'POST /screenshot': async d => { const r = await engine.screenshot(d.sessionId); return d.includeBase64 ? r : { sessionId: r.sessionId, bytes: r.bytes }; },
  'POST /shutdown': async () => { await engine.shutdown(); return { browserStopped: true, note: 'next action auto-restarts browser' }; }
};

http.createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/health' && req.method === 'GET' && process.env.HEALTH_PUBLIC === '1') return send(res, 200, { ok: true });
  if (!authed(req)) return send(res, 401, { error: 'unauthorized' });
  let body = ''; for await (const c of req) { body += c; if (body.length > 1e6) return send(res, 413, { error: 'body too large' }); }
  let data = {};
  try { data = body ? JSON.parse(body) : {}; } catch { return send(res, 400, { error: 'invalid json' }); }
  const handler = routes[`${req.method} ${path}`];
  if (!handler) return send(res, 404, { error: 'not found', endpoints: Object.keys(routes) });
  try { return send(res, 200, await handler(data)); }
  catch (e) { return send(res, 500, { error: e.message }); }
}).listen(process.env.PORT || 8787, '0.0.0.0', () => console.log('nexus-browser-engine on port', process.env.PORT || 8787));
