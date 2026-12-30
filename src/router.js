import {PROVIDERS,BROWSER_PROVIDERS,assertZeroCost} from './providers.js';
export class QuotaExhaustedError extends Error{constructor(m,retryAt){super(m);this.code='QUOTA_EXHAUSTED_CHECKPOINT';this.retryAt=retryAt;}}
export class ModelRouter{
 constructor(env={},fetchImpl=globalThis.fetch){this.env=env;this.fetch=fetchImpl;this.state=new Map(PROVIDERS.map(p=>[p.id,{cooldownUntil:0,requests:0,errors:0,success:0,lastLatencyMs:null}]));}
 available(capability='text'){
   const now=Date.now();
   return PROVIDERS.filter(p=>p.enabled&&p.freeOnly&&p.capabilities.includes(capability))
     .filter(p=>!p.env||this.env[p.env]||p.id==='demo')
     .filter(p=>this.state.get(p.id).cooldownUntil<=now)
     .sort((a,b)=>(a.id==='demo'?1:0)-(b.id==='demo'?1:0)); // real providers first, demo last
 }
 status(){const now=Date.now();const map=(p,st)=>({id:p.id,name:p.name,kind:p.kind||'browser',model:p.model||null,models:p.models||[],freeOnly:p.freeOnly,enabled:p.enabled,connection:!p.enabled?'disabled':(p.env?(this.env[p.env]?'key configured (not yet tested)':'not connected - no key'):'ready'),keyConfigured:p.env?!!this.env[p.env]:true,capabilities:p.capabilities||['browser'],quota:p.quota,estimatedRemainingQuota:st&&st.success?'unknown - provider console only; usage tracked locally':'unknown - no usage yet',reset:p.reset,cooldownUntil:st?st.cooldownUntil:0,cooldownActive:st?st.cooldownUntil>now:false,health:!p.enabled?'disabled':(st&&st.cooldownUntil>now?'cooldown':(st&&st.errors&&!st.success?'failing':'unknown/ok')),usage:st?{requests:st.requests,success:st.success,errors:st.errors,lastLatencyMs:st.lastLatencyMs}:null,note:p.note});
  return [...PROVIDERS.map(p=>map(p,this.state.get(p.id))),...BROWSER_PROVIDERS.map(p=>map(p,null))];}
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
   } else if(p.id==='cohere'){
     res=await this.fetch(p.endpoint,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${key}`},body:JSON.stringify({model:p.model,messages:[{role:'user',content:prompt}]})});
   } else { // OpenAI-compatible: groq, openrouter, nvidia-nim, zai
     assertZeroCost(p);
     res=await this.fetch(p.endpoint,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${key}`},body:JSON.stringify({model:p.model,messages:[{role:'user',content:prompt}]})});
   }
   this.state.get(p.id).lastLatencyMs=Date.now()-t0;
   if(!res.ok){const e=new Error(`${p.id} HTTP ${res.status}`);e.status=res.status;e.retryAfter=res.headers?.get?.('retry-after');throw e;}
   const j=await res.json();
   const text=j.candidates?.[0]?.content?.parts?.map(x=>x.text).join('')||j.choices?.[0]?.message?.content||j.message?.content?.map?.(x=>x.text||'').join('')||j.result?.response||JSON.stringify(j).slice(0,2000);
   return {provider:p.id,model:p.model,text};
 }
 async complete(prompt,{capability='text',requireReal=false}={}){
   let candidates=this.available(capability); if(requireReal) candidates=candidates.filter(p=>p.id!=='demo');
   if(!candidates.length){const next=Math.min(...[...this.state.values()].map(s=>s.cooldownUntil).filter(x=>x>Date.now()),Infinity);throw new QuotaExhaustedError('All free providers unavailable or in cooldown. Checkpoint task and wait for next quota reset.',isFinite(next)?new Date(next).toISOString():null);}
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
   if(requireReal) throw new QuotaExhaustedError('All configured free providers failed/exhausted: '+(lastErr?.message||''),null); throw lastErr||new Error('No provider succeeded');
 }
}
export function demoReply(prompt){
  const p=String(prompt).slice(0,500);
  return `[DEMO MODE - no API key configured, deterministic offline reply]\nTask understood: ${p}\nPlan: 1) clarify goal 2) choose cheapest tool layer (API > HTTP read > accessibility > vision > browser) 3) execute with checkpoints 4) verify result before claiming success.\nAdd a free Gemini/Groq/OpenRouter key server-side (see .env.example) for real LLM reasoning.`;
}
