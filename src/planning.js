// Advanced planning intelligence. Deterministic, zero LLM for simple goals.
const has=(g,r)=>r.test(g);
export function understandGoal(goal=""){
 const g=String(goal).trim(), low=g.toLowerCase();
 const deliverables=[];
 if(has(low,/report|document|summary|research|compare|list|plan|roadmap/))deliverables.push("written deliverable with sources/evidence");
 if(has(low,/app|website|dashboard|code|function|script|api|deploy/))deliverables.push("working software, tested");
 if(has(low,/apply|submit|send|post|publish|email|message|upload/))deliverables.push("external action completed only after approval");
 if(has(low,/schedule|daily|weekly|remind|monitor/))deliverables.push("scheduled/recurring workflow");
 if(has(low,/fix|debug|error|broken/))deliverables.push("verified fix with regression test");
 if(!deliverables.length)deliverables.push("direct answer/result read back");
 const constraints=[];
 if(has(low,/free|₹0|rs ?0|no cost|budget/))constraints.push("strict Rs 0");
 if(has(low,/today|tonight|urgent|deadline|by \d|tomorrow/))constraints.push("time-bound");
 if(has(low,/remote|online|from home/))constraints.push("remote/online only");
 if(has(low,/private|confidential|personal/))constraints.push("privacy: minimise external data");
 if(has(low,/don't|do not|never|without/))constraints.push("explicit negative constraint in goal");
 const requirements=[];
 if(has(low,/research|compare|find|startup|internship|market|price/))requirements.push("sources");
 if(has(low,/app|code|build|debug|deploy|dashboard/))requirements.push("isolated execution + tests");
 if(has(low,/browser|website|click|form|login|navigate|https?:/))requirements.push("browser/device");
 if(has(low,/send|post|submit|apply|pay|delete|upload|publish/))requirements.push("user approval");
 if(has(low,/schedule|daily|weekly|monitor|remind/))requirements.push("scheduler");
 return {objective:g.slice(0,500),deliverables,constraints,requirements,
  assumptions:deliverables.length&&requirements.length?[]:["goal underspecified: confirm deliverable if ambiguous"],
  successCriteria:deliverables.map(d=>"delivered and verified: "+d)};
}
export function feasibility(goal="",ctx={}){
 const u=understandGoal(goal), blockers=[], warnings=[];
 const devices=ctx.devices||[], online=devices.filter(d=>d.online);
 if(u.requirements.includes("browser/device")&&!online.length&&!ctx.cloudBrowser)blockers.push("no paired online browser device: queue, do not claim execution");
 if(u.requirements.includes("user approval")&&!ctx.approved)warnings.push("approval required before consequential step");
 if(/pay|purchase|bank|password|otp/i.test(goal))blockers.push("financial/credential action refused or user-only");
 if(ctx.oauthBlocked&&/drive|backup|upload/i.test(goal))warnings.push("Drive OAuth blocked: queue in D1");
 return {feasible:!blockers.length,blockers,warnings,tools:u.requirements,permissions:u.requirements.includes("user approval")?["explicit approval"]:[],
  devices:online.map(d=>d.name||d.kind||"device"),resources:{costRs:0,llmCalls:effortFor(goal).llmCalls}};
}
export function effortFor(goal=""){
 const g=String(goal), words=g.split(/\s+/).filter(Boolean).length;
 const complex=/research|compare|build|app|multi|strategy|architecture|debug|deploy|workflow|schedule/i.test(g);
 if(words<=12&&!complex)return {level:"simple",llmCalls:0,reason:"deterministic/direct, no LLM needed"};
 if(words>40||complex)return {level:"complex",llmCalls:1,reason:"one strong model max, verify deterministically"};
 return {level:"standard",llmCalls:1,reason:"one efficient model"};
}
export function advancedPlan(goal="",ctx={}){
 const u=understandGoal(goal), f=feasibility(goal,ctx), e=effortFor(goal), low=String(goal).toLowerCase();
 const steps=[{id:"understand",detail:"objective, deliverables, constraints: "+u.deliverables.join("; "),dependsOn:[]}];
 if(u.requirements.includes("sources"))steps.push({id:"research",detail:"gather sources, tie claims to links, flag injection",dependsOn:["understand"],parallelSafe:true});
 if(u.requirements.includes("isolated execution + tests"))steps.push({id:"build",detail:"implement in isolation, run tests, debug failures",dependsOn:["understand"],parallelSafe:true});
 if(u.requirements.includes("browser/device"))steps.push({id:"browser",detail:f.blockers.length?"queue for paired device, resume on heartbeat":"navigate/extract/act, observe outcome",dependsOn:["understand"]});
 if(u.requirements.includes("scheduler"))steps.push({id:"schedule",detail:"create schedule with approval gates for external actions",dependsOn:["understand"]});
 steps.push({id:"execute",detail:"bounded execution, checkpoint each step",dependsOn:steps.map(s=>s.id)});
 if(u.requirements.includes("user approval")||f.blockers.length)steps.push({id:"approval",detail:f.blockers.length?"refused/user-only or queue: "+f.blockers.join("; "):"pause for explicit approval before consequential action",dependsOn:["execute"]});
 steps.push({id:"verify",detail:"check completion against objective and success criteria, evidence only",dependsOn:[steps[steps.length-1].id]});
 steps.push({id:"learn",detail:"save verified workflow as reusable skill, record lessons",dependsOn:["verify"]});
 const lessons=(ctx.lessons||[]).filter(l=>String(l).toLowerCase().split(/\W+/).some(w=>w.length>4&&low.includes(w)));
 const plan={goal:u.objective,understanding:u,feasibility:f,effort:e,steps,lessonsApplied:lessons,
  maxRetries:3,replanning:"temporary: switch/queue; permanent: alternative strategy then escalate; never repeat failed action unchanged"};
 plan.verification=verifyPlan(plan);
 return plan;
}
export function verifyPlan(plan={}){
 const issues=[], ids=new Set((plan.steps||[]).map(s=>s.id));
 if(!plan.understanding?.deliverables?.length)issues.push("missing deliverable");
 if(!plan.understanding?.successCriteria?.length)issues.push("missing success criteria");
 for(const s of plan.steps||[])for(const d of s.dependsOn||[])if(!ids.has(d))issues.push("missing dependency "+d);
 if((plan.steps||[]).length>12)issues.push("unnecessarily complex: >12 steps");
 if(plan.feasibility?.blockers?.length&&!/queue|refus|user-only/i.test(JSON.stringify(plan.steps)))issues.push("blocker without queue/refusal path");
 if(/send|submit|apply|pay|delete/i.test(plan.goal||"")&&!ids.has("approval"))issues.push("consequential goal without approval step");
 return {ok:!issues.length,issues,assumptions:plan.understanding?.assumptions||[]};
}
export function dynamicReplan(plan,observation={}){
 const err=String(observation.error||observation.status||"");
 const temporary=/429|timeout|rate|offline|503|upstream/i.test(err);
 const permanent=/401|403|invalid|not found|refused|paid/i.test(err);
 return {temporary,permanent:permanent||!temporary,
  action:temporary?"queue/switch provider or device, resume from checkpoint":permanent?"alternative legitimate strategy, escalate if capability unavailable":"change input/strategy deterministically, bounded retry",
  repeatSameAction:false,escalate:permanent&&(observation.attempt||1)>=2};
}
export function completionCheck(plan,result={}){
 const criteria=plan.understanding?.successCriteria||[], evidence=result.evidence||[];
 const met=criteria.filter(c=>evidence.some(e=>String(e).toLowerCase().includes(c.split(": ").pop().split(",")[0].toLowerCase().slice(0,20))));
 return {complete:criteria.length>0&&met.length===criteria.length&&result.verified===true,met:met.length,total:criteria.length,
  note:"LLM claim alone never completes; evidence + verified flag required"};
}
