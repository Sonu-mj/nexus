# Test Results - 30 Dec 2026
Real: public website read https://example.com completed+verified; server smoke /api/health, /api/tasks, / dashboard; memory persistence across Store restart (file); checkpoint/pause/resume/cancel/workflow; approval gate browser task.
Mocked: provider 429 fallback (simulated fetch), demo model replies.
Not tested (needs his accounts/keys): live Gemini/Groq/OpenRouter calls, Cloudflare deploy, D1, cloud browser click/screenshot/vision, form submit (approval gate tested, submission intentionally not done).
Result: 10/10 node tests pass.
