// Real short endurance test. Serves a local test site (this VM's egress proxy blocks
// direct Chromium tunnels); on a cloud VM set TEST_URL=https://example.com for public test.
import http from 'node:http';
import { BrowserEngine } from '../src/engine.js';
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(req.url === '/next'
    ? '<title>Next</title><h1>Next Page</h1><a href="/">Back</a>'
    : '<title>Example Domain</title><h1>Example Domain</h1><p>Test page</p><a href="/next">More information</a><form><label>Name <input name="n"></label></form>');
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = process.env.TEST_URL || `http://127.0.0.1:${server.address().port}/`;
const engine = new BrowserEngine({ executablePath: process.env.CHROMIUM_PATH });
const t0 = Date.now(); let rounds = 0;
try {
  for (let i = 0; i < 10; i++) {
    const g = await engine.goto(base);
    const s = await engine.snapshot();
    if (!s.tree.includes('Example Domain')) throw new Error('snapshot missing heading: ' + s.tree);
    const c = await engine.clickText('More information');
    const back = await engine.goto(base);
    rounds++;
    console.log(`round ${i + 1}: goto ${g.status} click->${c.url} back ${back.status}`);
  }
  const shot = await engine.screenshot('/tmp/nexus-endurance.png');
  console.log('screenshot bytes', shot.bytes);
} finally {
  const m = engine.metrics();
  console.log(JSON.stringify({ base, rounds, wallSeconds: +((Date.now() - t0) / 1000).toFixed(1), ...m }, null, 1));
  await engine.close(); server.close();
}
