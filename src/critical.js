// Critical capabilities: extension package validation, vision benchmark
// grading (DOM/accessibility first, vision fallback), unseen app requirement.
export const VISION_CASES=[
 {id:"text",prompt:"Extract the main heading and the error message text exactly.",expect:["Order Status","Payment failed: card declined"]},
 {id:"button",prompt:"Which button should be clicked to retry? Give its exact label.",expect:["Retry Payment"]},
 {id:"layout",prompt:"Describe layout: where is the error banner relative to the heading?",expect:["below"]},
 {id:"error",prompt:"What went wrong on this page?",expect:["declined"]},
 {id:"action",prompt:"Goal: retry the payment. State the next action and target.",expect:["Retry Payment"]},
];
export function gradeVision(caseId,answer=""){
 const c=VISION_CASES.find(x=>x.id===caseId); if(!c)return{ok:false,score:0,error:"unknown case"};
 const a=String(answer).toLowerCase(), hits=c.expect.filter(e=>a.includes(e.toLowerCase()));
 return{case:caseId,score:hits.length/c.expect.length,hits,missed:c.expect.filter(e=>!hits.includes(e))};
}
// DOM/accessibility observation answers first; vision only if DOM insufficient.
export function domFirstDecision(observation={},goal=""){
 const els=observation.elements||[], text=String(observation.text||"");
 const target=els.find(e=>e.visible!==false&&/retry|submit|continue|search/i.test(e.label||e.text||""));
 if(target&&text) return{source:"dom-accessibility",visionNeeded:false,action:"click-candidate",
  target:target.label||target.text,evidence:text.slice(0,200),uncertainty:0.15,
  note:"DOM/accessibility sufficient; vision fallback not invoked, zero vision quota"};
 return{source:"vision-fallback",visionNeeded:true,action:"request-vision",uncertainty:0.7,
  note:"DOM/accessibility insufficient; authenticated vision model required, pending if unavailable"};
}
export function validateExtensionPackage(manifest={},files=[]){
 const errors=[];
 if(manifest.manifest_version!==3)errors.push("not MV3");
 for(const f of["manifest.json","background.js","popup.html","popup.js","README.md"])
  if(!files.includes(f))errors.push("missing "+f);
 const perms=manifest.permissions||[];
 for(const p of perms)if(!["storage","alarms","activeTab","scripting"].includes(p))errors.push("excess permission "+p);
 if((manifest.host_permissions||[]).some(h=>h.includes("*://*")))errors.push("broad host permission");
 return{ok:!errors.length,errors,permissions:perms,hostPermissions:manifest.host_permissions||[]};
}
export const UNSEEN_APP={
 requirement:"Build a Node.js module for a library late-fee calculator: export lateFee(daysLate, memberType) where students pay Rs 2/day capped Rs 50, staff pay Rs 1/day capped Rs 20, guests pay Rs 5/day capped Rs 100; negative or non-integer days throw RangeError; unknown member type throws TypeError. Include node:test tests covering caps and errors.",
 architecture:"Single pure module late-fee.js (no deps), rate table by member type, validation first, cap via Math.min; tests late-fee.test.js with node:test; run isolated temp dir, debug loop feeds test output back to model.",
};
export function extractCodeBlock(text=""){
 const m=String(text).match(/```(?:js|javascript)?\n([\s\S]*?)```/);
 return m?m[1].trim():String(text).trim();
}
