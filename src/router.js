import {PROVIDERS,assertZeroCost} from './providers.js';
export class ModelRouter{
 constructor(env={},fetchImpl=globalThis.fetch){this.env=env;this.fetch=fetchImpl;this.state=new Map(PROVIDERS.map(p=>[p.id,{cooldownUntil:0,requests:0,errors:0,success:0,lastLatencyMs:null}]));}
 available(capability='text'){
   const now=Date.now();
   return PROVIDERS.filter(p=>p.enabled&&p.freeOnly&&p.capabilities.includes(capability))
     .filter(p=>!p.env||this.env[p.env]||p.id==='demo')
     .filter(p=>this.state.get(p.id).cooldownUntil<=now)
     .sort((a,b)=>(a.id==='demo'?1:0)-(b.id==='demo'?1:0)); // real providers first, demo last
 }
 status(){return PROVIDERS.map(p=>({id:p.id,name:p.name,model:p.model,freeOnly:p.freeOnly,enabled:p.enabled,keyConfigured:p.env?!!this.env[p.env]:true,capabilities:p.capabilities,note:p.note,...this.state.get(p.id)}));}
 async callProvider(p,prompt){
   assertZeroCost(p);
   if(p.id==='demo') return {provider:p.id,model:p.model,text:demoReply(prompt),demo:true};
   const key=this.env[p.env]; if(!key) throw Object.assign(new Error(`${p.id} key not configured`),{status:401});
   const t0=Date.now(); let res;
   if(p.id==='gemini'){
     res=await this.fetch(p.endpoint.replace('{model}',p.model),{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key},body:JSON.stringify({contents:[{parts:[{text:prompt}]}]})});
   } else if(p.id==='cloudflare-ai'){
     const acct=this.env.CLOUDFLARE_ACCOUNT_ID; if(!acct) throw new Error('CLOUDFLARE_ACCOUNT_ID not configured');
     res=await this.fetch(p.endpoint.replace('{account}',acct).replace('{model}',p.model),{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${key}`},body:JSON.stringify({messages:[{role:'user',content:prompt}]})});
   } else { // OpenAI-compatible: groq, openrouter
     if(p.id==='openrouter'&&!p.model.endsWith(':free')&&p.model!=='openrouter/free') throw new Error('Zero-cost guard: OpenRouter model must be :free');
     res=await this.fetch(p.endpoint,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${key}`},body:JSON.stringify({model:p.model,messages:[{role:'user',content:prompt}]})});
   }
   this.state.get(p.id).lastLatencyMs=Date.now()-t0;
   if(!res.ok){const e=new Error(`${p.id} HTTP ${res.status}`);e.status=res.status;e.retryAfter=res.headers?.get?.('retry-after');throw e;}
   const j=await res.json();
   const text=j.candidates?.[0]?.content?.parts?.map(x=>x.text).join('')||j.choices?.[0]?.message?.content||j.result?.response||JSON.stringify(j).slice(0,2000);
   return {provider:p.id,model:p.model,text};
 }
 async complete(prompt,{capability='text'}={}){
   const candidates=this.available(capability);
   if(!candidates.length) throw new Error('All free providers unavailable or in cooldown. Task checkpointed, resume after reset.');
   let lastErr;
   for(const p of candidates){
     const st=this.state.get(p.id); st.requests++;
     try{const r=await this.callProvider(p,prompt);st.success++;return {...r,attempts:candidates.indexOf(p)+1};}
     catch(e){st.errors++;lastErr=e;
       if(e.status===429){const secs=Number(e.retryAfter)||60;st.cooldownUntil=Date.now()+secs*1000;continue;}
       if(e.status===401||e.status===403){st.cooldownUntil=Date.now()+3600e3;continue;}
       continue;
     }
   }
   throw lastErr||new Error('No provider succeeded');
 }
}
export function demoReply(prompt){
  const p=String(prompt).slice(0,500);
  return `[DEMO MODE - no API key configured, deterministic offline reply]\nTask understood: ${p}\nPlan: 1) clarify goal 2) choose cheapest tool layer (API > HTTP read > accessibility > vision > browser) 3) execute with checkpoints 4) verify result before claiming success.\nAdd a free Gemini/Groq/OpenRouter key server-side (see .env.example) for real LLM reasoning.`;
}
