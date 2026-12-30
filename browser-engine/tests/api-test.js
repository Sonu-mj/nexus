// API-level test: boots server, local test site (public site if TEST_URL set), exercises all endpoints.
import http from 'node:http';
import { spawn } from 'node:child_process';

const site = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(req.url === '/next'
    ? '<title>Next</title><h1>Next Page</h1><p style="height:2000px">tall</p><a href="/">Back</a>'
    : '<title>Example Domain</title><h1>Example Domain</h1><p>Demo page for NEXUS</p><a href="/next">More information</a><form><label>Name <input id="n" name="n"></label><button type="button" onclick="document.title=\'Submitted Demo\'">Submit demo</button></form>');
});
await new Promise(r => site.listen(0, '127.0.0.1', r));
const base = process.env.TEST_URL || `http://127.0.0.1:${site.address().port}/`;
const TOKEN = 'test-token-0123456789abcdef';
const env = { ...process.env, BROWSER_API_TOKEN: TOKEN, PORT: '18787', BROWSER_IDLE_TIMEOUT_MS: '3000' };
const srv = spawn('node', ['src/server.js'], { env, cwd: new URL('..', import.meta.url).pathname, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stderr.on('data', d => process.stderr.write(d));
const api = async (method, path, body, auth = true) => {
  const r = await fetch(`http://127.0.0.1:18787${path}`, { method, headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${TOKEN}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const t0 = Date.now(); const results = [];
const check = (name, cond, extra = '') => { results.push({ name, pass: !!cond, extra }); console.log(cond ? 'PASS' : 'FAIL', name, extra); if (!cond) process.exitCode = 1; };
try {
  for (let i = 0; i < 50; i++) { try { const h = await api('GET', '/health'); if (h.status === 200) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
  check('unauthorized rejected', (await api('GET', '/health', null, false)).status === 401);
  const s = await api('POST', '/session', {}); const sid = s.json.sessionId;
  check('session create', !!sid);
  const nav = await api('POST', '/navigate', { sessionId: sid, url: base });
  check('navigate', nav.json.status === 200, `${nav.json.title} ${nav.json.url}`);
  const obs = await api('POST', '/observe', { sessionId: sid });
  check('observe accessibility tree', obs.json.accessibilityTree?.includes('Example Domain'));
  const ext = await api('POST', '/extract', { sessionId: sid });
  check('extract text', ext.json.text?.includes('Example Domain'));
  if (!process.env.TEST_URL) {
    const ty = await api('POST', '/type', { sessionId: sid, selector: '#n', value: 'Jadhav Srinivas Maruti' });
    check('type form fill', ty.json.filled === '#n');
    const sub = await api('POST', '/click', { sessionId: sid, text: 'Submit demo' });
    check('click submit demo', sub.json.title === 'Submitted Demo', sub.json.title);
  }
  const click = await api('POST', '/click', { sessionId: sid, text: 'More information' });
  check('click link', /next|iana|example/.test(click.json.url), click.json.url);
  const scr = await api('POST', '/scroll', { sessionId: sid, amount: 500 });
  check('scroll', scr.json.scrolled === 500);
  const shot = await api('POST', '/screenshot', { sessionId: sid, includeBase64: true });
  check('screenshot', shot.json.bytes > 1000 && !!shot.json.base64, `${shot.json.bytes} bytes`);
  const m1 = await api('GET', '/metrics');
  console.log('metrics before idle:', JSON.stringify(m1.json));
  check('metrics browser running', m1.json.browserRunning === true && m1.json.nodeRssMB > 0);
  console.log('waiting idle timeout 3s for auto shutdown...');
  await new Promise(r => setTimeout(r, 4500));
  const m2 = await api('GET', '/metrics');
  console.log('metrics after idle:', JSON.stringify(m2.json));
  check('idle auto shutdown', m2.json.browserRunning === false && m2.json.idleShutdowns >= 1);
  const nav2 = await api('POST', '/navigate', { url: base });
  check('restart recovery after shutdown', nav2.json.status === 200, nav2.json.title);
  const close = await api('POST', '/session/close', { sessionId: nav2.json.sessionId });
  check('close session', close.json.closed === true);
  const m3 = await api('GET', '/metrics');
  console.log('final metrics:', JSON.stringify(m3.json));
  console.log(JSON.stringify({ base, wallSeconds: +((Date.now() - t0) / 1000).toFixed(1), passed: results.filter(r => r.pass).length, total: results.length }));
} finally { srv.kill('SIGKILL'); site.close(); setTimeout(()=>process.exit(process.exitCode||0),300); }
