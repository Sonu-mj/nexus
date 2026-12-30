# Test Results - 30 Dec 2026
Real: public website read https://example.com completed+verified; server smoke /api/health, /api/tasks, / dashboard; memory persistence across Store restart (file); checkpoint/pause/resume/cancel/workflow; approval gate browser task.
Mocked: provider 429 fallback (simulated fetch), demo model replies.
Not tested (needs his accounts/keys): live Gemini/Groq/OpenRouter calls, Cloudflare deploy, D1, cloud browser click/screenshot/vision, form submit (approval gate tested, submission intentionally not done).
Result: 10/10 node tests pass.

## Browser engine endurance - 30 Dec 2026 (this VM, real Chromium)
10 rounds goto+ariaSnapshot+click+goto on local test site (VM egress proxy blocks direct Chromium tunnel to public sites; TEST_URL=https://example.com on cloud VM): 41/41 actions success, 0 crashes, 7.6s wall, screenshot 12,675 bytes, node RSS 146MB, load avg 1.66. Public-site browser test pending cloud VM deploy. This proves engine mechanics, NOT 240h capacity.
