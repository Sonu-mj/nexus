// Provider registry. Zero-cost guard: only freeOnly+enabled providers may be selected.
// Verified 30 Dec 2026 from official docs (see FREE_TIER_LIMITS.md).
// Disabled: Mistral (402 no credits), Cerebras ($5 trial), GitHub Models (retired),
// Hugging Face Inference (free users: no monthly credits, purchase required).
// Restricted-free enabled: NVIDIA NIM (prototyping/research only, not production),
// Cohere trial (non-commercial, 1000 calls/mo), Z.AI (only $0 Flash models allowlisted).
export const PROVIDERS=[
 {id:'demo',name:'NEXUS Demo (offline deterministic)',kind:'model',freeOnly:true,enabled:true,env:null,capabilities:['text','reasoning','code','classification'],models:['demo-deterministic'],model:'demo-deterministic',quota:'unlimited local demo',reset:'n/a',note:'No key needed. Clearly labelled demo, not an LLM.'},
 {id:'gemini',name:'Google Gemini',kind:'model',freeOnly:true,enabled:true,env:'GEMINI_API_KEY',capabilities:['text','reasoning','vision','code'],models:['gemini-2.5-flash-lite'],model:'gemini-2.5-flash-lite',quota:'Free tier per-project model-specific RPM/RPD (AI Studio console)',reset:'midnight Pacific',endpoint:'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',note:'Free-tier data may improve Google products.'},
 {id:'groq',name:'Groq',kind:'model',freeOnly:true,enabled:true,env:'GROQ_API_KEY',capabilities:['text','reasoning','code','classification'],models:['openai/gpt-oss-120b'],model:'openai/gpt-oss-120b',quota:'Free plan tight per-model (~10 RPM/100 RPD main models Dec 2026)',reset:'per minute/day per model',endpoint:'https://api.groq.com/openai/v1/chat/completions',note:'OpenAI-compatible.'},
 {id:'openrouter',name:'OpenRouter :free',kind:'model',freeOnly:true,enabled:true,env:'OPENROUTER_API_KEY',capabilities:['text','reasoning','code'],models:['openrouter/free'],model:'openrouter/free',quota:'20 RPM, 50 req/day at $0',reset:'daily',endpoint:'https://openrouter.ai/api/v1/chat/completions',note:'Only :free models allowed by guard.'},
 {id:'cloudflare-ai',name:'Cloudflare Workers AI',kind:'model',freeOnly:true,enabled:true,env:'CLOUDFLARE_API_TOKEN',capabilities:['text','classification','vision'],models:['@cf/meta/llama-3.1-8b-instruct'],model:'@cf/meta/llama-3.1-8b-instruct',quota:'10,000 Neurons/day',reset:'00:00 UTC',endpoint:'https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model}',note:'Needs CLOUDFLARE_ACCOUNT_ID too.'},
 {id:'nvidia-nim',name:'NVIDIA NIM (build.nvidia.com)',kind:'model',freeOnly:true,enabled:true,env:'NVIDIA_API_KEY',capabilities:['text','reasoning','code','vision'],models:['nvidia/llama-3.3-nemotron-super-49b-v1'],model:'nvidia/llama-3.3-nemotron-super-49b-v1',quota:'Free prototyping, up to ~40 RPM most models, no per-token billing',reset:'per minute',endpoint:'https://integrate.api.nvidia.com/v1/chat/completions',note:'RESTRICTED: prototyping/development/research/testing only, NOT production per NVIDIA trial terms. Personal research use only.'},
 {id:'zai',name:'Z.AI GLM Flash (free models only)',kind:'model',freeOnly:true,enabled:true,env:'ZAI_API_KEY',capabilities:['text','reasoning','code'],models:['glm-4.5-flash','glm-4.7-flash'],model:'glm-4.5-flash',allowModels:['glm-4.5-flash','glm-4.7-flash','glm-4.6v-flash'],quota:'GLM-4.5/4.7-Flash listed $0; rate limits only in logged-in console',reset:'console-defined',endpoint:'https://api.z.ai/api/paas/v4/chat/completions',note:'Guard allowlists only $0 Flash models; all other GLM models bill balance and are blocked.'},
 {id:'cohere',name:'Cohere Trial',kind:'model',freeOnly:true,enabled:true,env:'COHERE_API_KEY',capabilities:['text','reasoning','classification'],models:['command-r7b-12-2024'],model:'command-r7b-12-2024',quota:'Trial key free: 20 chat req/min per model, 1,000 API calls/month',reset:'monthly (day unpublished)',endpoint:'https://api.cohere.com/v2/chat',note:'RESTRICTED: trial keys non-commercial/non-production only.'},
 {id:'mistral',name:'Mistral',kind:'model',freeOnly:false,enabled:false,env:'MISTRAL_API_KEY',capabilities:['text'],models:['mistral-small-latest'],model:'mistral-small-latest',quota:'none verified',reset:'n/a',note:'DISABLED: no permanent free API tier (402 without credits).'},
 {id:'cerebras',name:'Cerebras',kind:'model',freeOnly:false,enabled:false,env:'CEREBRAS_API_KEY',capabilities:['text'],models:['gpt-oss-120b'],model:'gpt-oss-120b',quota:'$5 trial expiring',reset:'n/a',note:'DISABLED: trial credits only.'},
 {id:'github-models',name:'GitHub Models',kind:'model',freeOnly:false,enabled:false,env:'GITHUB_MODELS_TOKEN',capabilities:['text'],models:['openai/gpt-4o-mini'],model:'openai/gpt-4o-mini',quota:'none verified',reset:'n/a',note:'DISABLED: retired / no verified permanent free.'},
 {id:'huggingface',name:'Hugging Face Inference Providers',kind:'model',freeOnly:false,enabled:false,env:'HF_TOKEN',capabilities:['text'],models:[],model:'none',quota:'Free users: no monthly credits, purchase required',reset:'n/a',note:'DISABLED: official pricing lists free monthly credits as None.'},
];
// Browser providers: self-hosted first, managed free quotas as fallback only.
export const BROWSER_PROVIDERS=[
 {id:'self-hosted',name:'Self-hosted browser-engine (Azure/Oracle VM)',freeOnly:true,enabled:true,env:'BROWSER_ENGINE_URL',quota:'VM-bound (Azure credit ~240h/mo B2s, Oracle Always Free 744h/mo)',reset:'monthly',note:'Primary route. Token BROWSER_API_TOKEN server-side.'},
 {id:'cloudflare-browser-run',name:'Cloudflare Browser Run',freeOnly:true,enabled:true,env:'CLOUDFLARE_API_TOKEN',quota:'10 browser min/day, 3 concurrent',reset:'00:00 UTC',note:'Fallback only, tiny quota.'},
 {id:'browserless',name:'Browserless',freeOnly:true,enabled:true,env:'BROWSERLESS_TOKEN',quota:'1,000 units/mo, 2 concurrent, 2-min sessions',reset:'monthly',note:'Fallback only.'},
 {id:'browserbase',name:'Browserbase',freeOnly:true,enabled:true,env:'BROWSERBASE_API_KEY',quota:'1 browser hour free plan, 3 concurrent, 15-min sessions',reset:'plan',note:'Fallback only.'},
 {id:'steel',name:'Steel',freeOnly:false,enabled:false,env:'STEEL_API_KEY',quota:'$30 one-time credits then paid',reset:'one-time',note:'DISABLED: trial credits, not recurring free.'},
 {id:'northflank',name:'Northflank Sandbox',freeOnly:false,enabled:false,env:null,quota:'0.2 vCPU / 512 MiB max verified in his account; card required to create service',reset:'monthly',note:'DISABLED for browser engine: RAM too small for Chromium (~941MB measured) + card gate.'},
];
export function assertZeroCost(p){
 if(!p.freeOnly||!p.enabled) throw new Error(`Zero-cost guard blocked provider ${p.id}: ${p.note}`);
 if(p.allowModels&&!p.allowModels.includes(p.model)) throw new Error(`Zero-cost guard: ${p.id} model ${p.model} not in free allowlist`);
 if(p.id==='openrouter'&&!p.model.endsWith(':free')&&p.model!=='openrouter/free') throw new Error('Zero-cost guard: OpenRouter model must be :free');
 return true;
}
