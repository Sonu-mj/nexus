# Free Tier Limits - checked 30 Dec 2026
Verify before relying; limits change quarterly. Official links given.
| Service | Free allowance | Official |
|---|---|---|
| Cloudflare Workers | 100,000 req/day, 10ms CPU/req, resets 00:00 UTC, hard stop | https://developers.cloudflare.com/workers/platform/pricing/ |
| Cloudflare D1 | 5M rows read/day, 100k written/day, 5GB total, 500MB/db | https://developers.cloudflare.com/d1/platform/pricing/ |
| Cloudflare Workers AI | 10,000 Neurons/day | https://developers.cloudflare.com/workers-ai/platform/pricing/ |
| Cloudflare Browser Run | 10 browser min/day, 3 concurrent | https://developers.cloudflare.com/browser-run/pricing/ |
| Cloudflare Pages | Static hosting free (Functions share Workers quota) | https://developers.cloudflare.com/pages/platform/pricing/ |
| Supabase | 2 active projects, 500MB DB, 1GB storage, 5GB egress, pauses after ~1 week inactivity | https://supabase.com/pricing |
| Gemini API | Free tier selected models, per-project model-specific RPM/RPD, resets midnight Pacific, free data may improve products | https://ai.google.dev/gemini-api/docs/pricing |
| Groq | Free plan, tight per-model limits (~10 RPM/100 RPD main models Dec 2026) | https://console.groq.com/docs/rate-limits |
| OpenRouter :free | 20 RPM, 50 req/day at $0 (1000/day only after $10 purchase - NOT used, zero budget) | https://openrouter.ai/docs/api-reference/limits |
| Browserbase | Free: 1 browser hour, 3 concurrent, 15-min sessions | https://www.browserbase.com/pricing |
| Browserless | Free: 1,000 units/mo, 2 concurrent, 2-min sessions | https://www.browserless.io/pricing |
| Steel | $30 one-time credits, then $0.10/browser-hour - trial, not permanent | https://steel.dev |
| Mistral API | NO permanent free API tier (402 without credits) - DISABLED in NEXUS | https://docs.mistral.ai |
| Cerebras | $5 trial credits expiring 30 days - DISABLED | https://www.cerebras.ai |
| GitHub Models | Retired / no verified permanent free - DISABLED | https://github.com/marketplace/models |
Unverified/marked: exact Gemini chat-model RPD (AI Studio console only), NVIDIA NIM/Cohere/Z.AI/HF (not integrated until verified free).

## Cloud browser compute - checked 30 Dec 2026
| Route | Free capacity | Official |
|---|---|---|
| Azure for Students | $100 credit/12 months, no card, renewable yearly while student; credits exhausted or 12mo end = subscription disabled unless PAYG upgrade (do NOT). Free monthly VMs 750h each B1s, B2pts v2 (Arm), B2ats v2 for 12 months (new-customer free amounts) | https://azure.microsoft.com/en-in/free/students and https://azure.microsoft.com/offers/ms-azr-0170p/ |
| Azure B2s Linux (2vCPU/4GB) | ~$0.0416/h East US retail; 240h = ~$9.98 compute + disk/IP/egress extra. $100 credit alone ~8 months at 240h/mo before extras. B1s $0.0104/h but 1GB RAM too small for Chromium | https://azure.microsoft.com/en-us/pricing/details/virtual-machines/linux/ |
| Oracle Always Free (not upgraded) | Ampere A1 1,500 OCPU-h + 9,000 GB-h/mo = 2 OCPU/12GB 24/7 (744h), 200GB storage, home region only, card for verification, idle reclaim risk, capacity often unavailable. PAYG upgrade doubles allowance but breaks zero-risk rule, NOT recommended | https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm |
| GitHub Student Pack | Azure $100 (same student offer), Heroku $13/mo x24 (card), DigitalOcean $200 ENDED 31 Jul 2026 | https://education.github.com/pack |
| GCP student | 200 Skills credits = labs only, not hosting. $300/90d trial needs payment method | https://cloud.google.com/free |
| AWS Educate | Labs/badges only, no spendable credit. Student Rewards small credits | https://aws.amazon.com/education/awseducate/ |

Capacity conclusion: 240 browser-hours/month needs a 2vCPU/4GB VM on 240h (not 24/7). Azure student free VM hours (750h/mo) cover runtime but free sizes have only 1GB RAM, Chromium will swap/OOM on heavy sites; use $100 credit for B2s 4GB at 240h/mo (~$10-14/mo with disk) = roughly 7-8 months, or Oracle Always Free 2OCPU/12GB = full 744h/mo indefinitely if capacity + card verification succeed. Oracle is the only permanent 240h+ route; Azure student is the no-card route he already has.

## Provider configuration pass - 30 Dec 2026
| Provider | Verdict | Free allowance / restriction | Official |
|---|---|---|---|
| NVIDIA NIM | ENABLED restricted | Free prototyping, up to ~40 RPM most models, no per-token billing; trial terms: development/research/testing only, NOT production | https://build.nvidia.com |
| Z.AI | ENABLED restricted | GLM-4.5-Flash, GLM-4.7-Flash, GLM-4.6V-Flash listed $0; other models bill balance (guard allowlist); limits console-only | https://docs.z.ai/guides/overview/pricing |
| Cohere | ENABLED restricted | Trial key free, 20 chat req/min/model, 1,000 calls/month, non-commercial/non-production | https://docs.cohere.com/docs/rate-limits |
| Hugging Face Inference | DISABLED | Free users monthly credits: None, purchase required | https://huggingface.co/docs/inference-providers/en/pricing |
| Northflank Sandbox | DISABLED for browser | Verified in his account 30 Dec: max 0.2 vCPU/512 MiB, card required to create service; Chromium measured ~941 MB RSS | https://northflank.com/pricing |
| Steel | DISABLED | $30 one-time credits then paid, not recurring | https://steel.dev |
Enabled model adapters: Gemini, Groq, OpenRouter :free, Cloudflare Workers AI, NVIDIA NIM, Z.AI free Flash, Cohere trial. Browser: self-hosted primary, Cloudflare Browser Run/Browserless/Browserbase fallback quotas. All keys server-side env only; no key = dashboard shows not connected, never fake-connected.

## FreeLLMAPI adaptation - 30 Dec 2026
Inspected tashfeenahmed/freellmapi (MIT, Tashfeen Ahmed). Concepts adapted in original Worker code, no source copied, premium catalog not purchased. Integrated: existing Gemini/Groq/OpenRouter/Cohere/Z.AI secrets unchanged, Cloudflare Workers AI, Pollinations Classic (free no signup, 1 text/45s/IP, ~30/day, best-effort, official APIDOCS), AI Horde anonymous (free crowdsourced, opt-in only, prompts visible to volunteers), NVIDIA NIM opt-in prototyping only (free to prototype ~40 RPM, production excluded). All other listed providers/gateways rejected in FREELLMAPI_REGISTRY in worker-single.js: no official recurring free tier + India eligibility verified, trial credits, search/voice/non-LLM, or unverified gateway.

## Dynamic model registry - 30 Dec 2026
Seed catalog 42 verified-free models across Gemini (2.5/3.5-lite/3.6/3.8 Flash), Groq (gpt-oss-120b/20b only; llama/kimi now enterprise, excluded), OpenRouter :free (DeepSeek R1, Llama 3.3, Qwen3 Coder, Gemma 3, Nemotron, Gemma 4), Cohere trial (Command A/A+/R/R7B, A-Reasoning, A-Vision, North Mini Code), Z.AI $0 Flash x3, Cloudflare Workers AI @cf open-weight (Llama 3.3/4 Scout/3.1/3.2 vision, Qwen Coder/QwQ/Qwen3, DeepSeek R1 distill, Mistral Small 3.1, Gemma 3, gpt-oss 120b/20b) via env.AI binding, 10,000 Neurons/day free.
Discovery: GET /models?refresh=1 pulls provider model-list endpoints (OpenRouter pricing=0/:free, Groq free-plan table, Gemini free Flash allowlist, Cohere command/north trial) and merges only models passing isVerifiedFree(); cached 1h. Z.AI/Cloudflare seed-only (no scoped list endpoint). Unverified/disabled listed in /models registry.disabledUnverified. Never paid fallback.

## 87-provider registry - 30 Dec 2026
Full table PROVIDER_REGISTRY.md/json: 87 discovered, 5 connected (Gemini/Groq/OpenRouter/Cohere/Z.AI secrets), 4 eligible (Cloudflare Workers AI binding, Pollinations keyless, AI Horde opt-in, NVIDIA NIM prototyping opt-in), 0 live-tested (deploy pending), 78 rejected. New checks: SambaNova payment required now, SiliconFlow $1 trial, Sarvam Rs100 trial, LLM7 free plan gone, OpenCode free models client-only/limited-time, Together $15 entry. No new recurring-free provider beyond NVIDIA opt-in found.

## Audit correction 30 Dec 2026
Pollinations gen.pollinations.ai text generation requires sk_ key + Quest/paid balance; Classic anonymous text 1/45s/IP ~30/day documented. POLLINATIONS_API_KEY optional secret, blank=Classic only. AI Horde non-sensitive opt-in ranked last. Registry audit: 5 connected, 33 eligible pending account/live test, 10 unverified, 39 rejected. See PROVIDER_REGISTRY.md.

## ACLIDE - 30 Dec 2026
Free EUR 0, no credit card, 1 API key, 20 RPM, API quota limited per
five-hour session/week/month, max answer 8,192 tokens, 3 images/request.
At limit requests are refused until refill and nothing is billed.
API: Responses POST https://aclide.com/v1/responses or Anthropic Messages
POST https://aclide.com/v1/messages; Chat Completions not available.
Model name must stay exactly "aclide" (403/404 otherwise); 402 = quota
used up, 429 = too many requests/minute. NEXUS uses Responses only,
gate allows model aclide only, secret ACLIDE_API_KEY.
Official: https://aclide.com/en/pricing and https://aclide.com/en/documentation
