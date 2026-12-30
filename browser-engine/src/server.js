// Remote control API. Auth: Bearer BROWSER_ENGINE_TOKEN (required, fail closed).
import http from 'node:http';
import { BrowserEngine } from './engine.js';
const token = process.env.BROWSER_ENGINE_TOKEN;
if (!token) { console.error('BROWSER_ENGINE_TOKEN required'); process.exit(1); }
const engine = new BrowserEngine();
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
http.createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { error: 'unauthorized' });
  let body = ''; for await (const c of req) body += c;
  const data = body ? JSON.parse(body) : {};
  try {
    if (req.url === '/health') return send(res, 200, { ok: true, metrics: engine.metrics() });
    if (req.url === '/goto') return send(res, 200, await engine.goto(data.url));
    if (req.url === '/snapshot') return send(res, 200, await engine.snapshot());
    if (req.url === '/click') return send(res, 200, await engine.clickText(data.text));
    if (req.url === '/fill') return send(res, 200, await engine.fill(data.selector, data.value)); // submit needs orchestrator approval
    if (req.url === '/text') return send(res, 200, { text: await engine.text() });
    if (req.url === '/screenshot') return send(res, 200, await engine.screenshot(data.file || '/tmp/nexus-shot.png'));
    if (req.url === '/metrics') return send(res, 200, engine.metrics());
    if (req.url === '/close') { await engine.close(); return send(res, 200, { closed: true }); }
    return send(res, 404, { error: 'not found' });
  } catch (e) { return send(res, 500, { error: e.message }); }
}).listen(process.env.PORT || 8787, () => console.log('browser-engine on', process.env.PORT || 8787));
