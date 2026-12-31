import test from "node:test"; import assert from "node:assert";
import {validateExtensionPackage,domFirstDecision,gradeVision,VISION_CASES,extractCodeBlock} from "../src/critical.js";
test("extension package least privilege",()=>{const r=validateExtensionPackage({manifest_version:3,permissions:["storage","alarms","activeTab","scripting"],host_permissions:["https://nexus-api.crazzyjadu.workers.dev/*"]},["manifest.json","background.js","popup.html","popup.js","README.md"]);assert.equal(r.ok,true)});
test("extension broad host rejected",()=>{assert.equal(validateExtensionPackage({manifest_version:3,permissions:[],host_permissions:["*://*/*"]},[]).ok,false)});
test("DOM first avoids vision quota",()=>{const d=domFirstDecision({text:"Payment failed: card declined",elements:[{label:"Retry Payment",visible:true}]},"retry");assert.equal(d.visionNeeded,false);assert.equal(d.target,"Retry Payment")});
test("vision fallback when DOM empty",()=>{assert.equal(domFirstDecision({},"x").visionNeeded,true)});
test("vision grading exact",()=>{assert.equal(gradeVision("button","Click Retry Payment").score,1);assert.equal(VISION_CASES.length,5)});
test("code block extract",()=>{assert.equal(extractCodeBlock("```js\nlet a=1\n```"),"let a=1")});
