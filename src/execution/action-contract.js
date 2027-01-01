// Execution Architecture v3: action contract, adapters, decision, recovery.
export const ACTION_STATES=["queued","running","awaiting_approval","blocked","uncertain","completed","failed","cancelled"];
export const ADAPTER_KINDS=["cloud-api","http","chrome","local-bridge","android","isolated-code","files","external-tool"];
export function validateActionContract(a={}){
 const errors=[];
 for(const k of ["taskId","actionId","capability","workerId"]) if(!a[k])errors.push(k+" required");
 if(!a.params||typeof a.params!=="object"||Array.isArray(a.params))errors.push("params object required");
 if(a.permission&&!["read","write","consequential"].includes(a.permission))errors.push("permission invalid");
 if(!(a.timeoutMs>0&&a.timeoutMs<=120000))errors.push("timeoutMs 1..120000");
 if(!a.idempotencyKey)errors.push("idempotencyKey required");
 if(!a.expectedResult)errors.push("expectedResult required");
 if(!a.verification)errors.push("verification required");
 if(a.permission==="consequential"&&!a.approvalId)errors.push("approvalId required for consequential");
 return {ok:!errors.length,errors,state:errors.length?"blocked":"queued",retry:a.retry||{maxAttempts:3,backoffMs:1000}};
}
export function adapterDescriptor(kind,over={}){return {kind,capabilities:[],constraints:{},permissions:["read"],availability:"offline",reliability:0,costRs:0,...over,valid:ADAPTER_KINDS.includes(kind)}}
export function decideExecution(adapters=[],req={}){
 const eligible=adapters.filter(a=>a.valid!==false&&a.availability==="online"&&a.capabilities?.includes(req.capability)&&a.permissions?.includes(req.permission||"read")&&a.costRs===0);
 eligible.sort((x,y)=>(y.reliability-x.reliability)||((x.latencyMs||9999)-(y.latencyMs||9999)));
 return eligible.length?{adapter:eligible[0],state:"queued",reason:"least expensive reliable authorized"}:{adapter:null,state:"blocked",reason:"no authorized available worker; queue browser work, continue cloud"};
}
export function claimAction(action,workerId,now=Date.now(),leaseMs=30000){
 if(action.state!=="queued")return {ok:false,reason:"not queued",action};
 return {ok:true,action:{...action,state:"running",workerId,leaseUntil:now+leaseMs,claimedAt:now}};
}
export function recoverAction(action,{now=Date.now()}={}){
 if(action.state==="running"&&action.leaseUntil<now)
  return action.permission==="consequential"?{...action,state:"uncertain",recovery:"reconcile-or-confirm, never blind repeat"}:{...action,state:"queued",recovery:"resume from checkpoint"};
 return action;
}
export function adaptivePollMs({active=false,failures=0}={}){return active?250:Math.min(30000,1000*2**failures)}
