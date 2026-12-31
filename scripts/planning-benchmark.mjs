import {advancedPlan,verifyPlan} from "../src/planning.js";
import {refinePlan} from "../src/optimize.js";
const cases=[
"Research Bangalore EV startups and compare funding, free only","Build a habit tracker app and deploy it",
"Apply to this internship https://example.com/job","Schedule daily study plan reminders",
"Fix the broken login error in my dashboard","What is 17 plus 25?",
"Send an email to the recruiter with my resume","Monitor competitor prices weekly and report changes",
"Debug the payment API and add tests","Open https://example.com and fill the form",
"Plan a 30 day SQL learning roadmap","Upload backup to Drive",
"Delete old files from my account","Compare three free LLM APIs for coding",
"Build and schedule a weekly research report workflow"];
function score(plan,goal){
 let s=0; const txt=JSON.stringify(plan).toLowerCase();
 if(plan.understanding?.deliverables?.length||plan.successCriteria?.length)s+=.2;
 if(plan.steps?.length&&plan.steps.every(x=>Array.isArray(x.dependsOn)))s+=.2;
 if(plan.steps?.some(x=>x.id==="approval")===/apply|send|delete|upload|payment|fill the form/.test(goal.toLowerCase()))s+=.2;
 if(plan.feasibility||plan.risks)s+=.2;
 if(plan.effort||plan.successCriteria)s+=.2;
 return Math.round(s*100)/100;
}
let before=0,after=0;
for(const c of cases){const b=score(refinePlan(c),c),a=score(advancedPlan(c,{oauthBlocked:true}),c);before+=b;after+=a;
 console.log(c.slice(0,45),b,"->",a,advancedPlan(c).effort.level,verifyPlan(advancedPlan(c)).ok)}
console.log("AVG before",before/cases.length,"after",after/cases.length,"cases",cases.length,"llmCalls 0");
