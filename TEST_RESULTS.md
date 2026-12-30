# Test Results - 30 Dec 2026
Real: public website read https://example.com completed+verified; server smoke /api/health, /api/tasks, / dashboard; memory persistence across Store restart (file); checkpoint/pause/resume/cancel/workflow; approval gate browser task.
Mocked: provider 429 fallback (simulated fetch), demo model replies.
Not tested (needs his accounts/keys): live Gemini/Groq/OpenRouter calls, Cloudflare deploy, D1, cloud browser click/screenshot/vision, form submit (approval gate tested, submission intentionally not done).
Result: 10/10 node tests pass.

## Browser engine endurance - 30 Dec 2026 (this VM, real Chromium)
10 rounds goto+ariaSnapshot+click+goto on local test site (VM egress proxy blocks direct Chromium tunnel to public sites; TEST_URL=https://example.com on cloud VM): 41/41 actions success, 0 crashes, 7.6s wall, screenshot 12,675 bytes, node RSS 146MB, load avg 1.66. Public-site browser test pending cloud VM deploy. This proves engine mechanics, NOT 240h capacity.

## Browser engine v2 Northflank-ready (30 Dec 2026)
- API test `browser-engine/tests/api-test.js`: 14/14 pass locally (real Chromium, local test site). Unauthorized 401, session create, navigate 200, observe accessibility tree, extract, type form fill, click submit demo, click link, scroll, screenshot 4,714 bytes, metrics, idle auto-shutdown after 3s test timeout, restart recovery, close session. Wall 7.7s, Node RSS 124 MB, CPU user 816ms/system 136ms.
- Endurance: 10 rounds, 41/41 actions, 0 crashes, 4.0s, screenshot 12,195 bytes, Node RSS 146 MB. Chromium summed RSS ~941 MB (shared pages double-counted).
- Public site https://example.com from this VM: FAIL, VM egress proxy blocks direct Chromium tunnels (known local limitation, not engine code). Public-site test must run on Northflank after deploy, steps in browser-engine/NORTHFLANK.md.

## Provider pass 30 Dec 2026
13/13 tests pass. Simulated: NVIDIA 429 -> Z.AI fallback, Cohere response shape, Z.AI paid-model guard, quota-exhausted checkpoint error, honest not-connected status. Real: example.com read. NOT tested live: any provider API (no keys configured yet) - no fabricated connections.
