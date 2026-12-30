// Provider registry. Zero-cost guard: only freeOnly providers may ever be selected.
// Mistral/Cerebras/GitHub Models checked 30 Dec 2026: no permanent free API tier
// (Mistral API returns 402 without credits, Cerebras is $5 trial, GitHub Models retired)
// so they are registered DISABLED and the router refuses them.
export const PROVIDERS = [
 {id:'demo',name:'NEXUS Demo (offline deterministic)',freeOnly:true,enabled:true,env:null,capabilities:['text','reasoning','code','classification'],model:'demo-deterministic',note:'No key needed. Clearly labelled demo, not an LLM.'},
 {id:'gemini',name:'Google Gemini',freeOnly:true,enabled:true,env:'GEMINI_API_KEY',capabilities:['text','reasoning','vision','code'],model:'gemini-2.5-flash-lite',endpoint:'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',note:'Free tier per project, model-specific RPM/RPD, resets midnight Pacific. Free-tier data may improve Google products.'},
 {id:'groq',name:'Groq',freeOnly:true,enabled:true,env:'GROQ_API_KEY',capabilities:['text','reasoning','code','classification'],model:'openai/gpt-oss-120b',endpoint:'https://api.groq.com/openai/v1/chat/completions',note:'Free plan, tight per-model limits (checked Dec 2026: ~10 RPM/100 RPD main models).'},
 {id:'openrouter',name:'OpenRouter :free',freeOnly:true,enabled:true,env:'OPENROUTER_API_KEY',capabilities:['text','reasoning','code'],model:'openrouter/free',endpoint:'https://openrouter.ai/api/v1/chat/completions',note:'Only :free models allowed. 20 RPM, 50 req/day at $0.'},
 {id:'cloudflare-ai',name:'Cloudflare Workers AI',freeOnly:true,enabled:true,env:'CLOUDFLARE_API_TOKEN',capabilities:['text','classification','vision'],model:'@cf/meta/llama-3.1-8b-instruct',endpoint:'https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model}',note:'10,000 Neurons/day free, resets 00:00 UTC. Needs CLOUDFLARE_ACCOUNT_ID too.'},
 {id:'mistral',name:'Mistral',freeOnly:false,enabled:false,env:'MISTRAL_API_KEY',capabilities:['text'],model:'mistral-small-latest',note:'DISABLED zero-cost guard: no permanent free API tier verified 30 Dec 2026.'},
 {id:'cerebras',name:'Cerebras',freeOnly:false,enabled:false,env:'CEREBRAS_API_KEY',capabilities:['text'],model:'gpt-oss-120b',note:'DISABLED zero-cost guard: trial credits only, not permanent free.'},
 {id:'github-models',name:'GitHub Models',freeOnly:false,enabled:false,env:'GITHUB_MODELS_TOKEN',capabilities:['text'],model:'openai/gpt-4o-mini',note:'DISABLED zero-cost guard: retired / no verified permanent free tier 30 Dec 2026.'},
];
export function assertZeroCost(p){ if(!p.freeOnly||!p.enabled) throw new Error(`Zero-cost guard blocked provider ${p.id}: ${p.note}`); return true; }
