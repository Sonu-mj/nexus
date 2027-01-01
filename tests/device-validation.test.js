import test from "node:test";import assert from "node:assert/strict";
import {sanitizeValidationReport,validationSummary} from "../src/validation/device-validation.js";
import {readFileSync} from "node:fs";
test("report keeps metrics only, drops private content",()=>{
 const r=sanitizeValidationReport({platform:"android",browser:"firefox",coldStartMs:900,
  continuity:"pass",laptopOff:true,driverKind:"firefox-android",driverOnline:true,
  browserExec:"pass",chat:"secret text",url:"https://example.com/private",token:"x"});
 assert.equal(r.verdict,"physical-pass");assert.equal("chat" in r,false);
 assert.equal("url" in r,false);assert.equal("token" in r,false);});
test("offline driver is blocked, never pass",()=>{
 const r=sanitizeValidationReport({driverOnline:false,browserExec:"blocked",laptopOff:true});
 assert.equal(r.verdict,"blocked-driver-offline");});
test("summary median + physical pass",()=>{
 const s=validationSummary([{detail:JSON.stringify({coldStartMs:100,verdict:"partial"})},
  {detail:JSON.stringify({coldStartMs:300,verdict:"physical-pass"})}]); 
 assert.equal(s.count,2);assert.equal(s.physicalPass,true);});
test("firefox manifest android-ready, validate page no localStorage",()=>{
 const m=JSON.parse(readFileSync(new URL("../firefox-extension/manifest.json",import.meta.url)));
 assert.ok(m.browser_specific_settings.gecko_android);
 assert.ok(m.browser_specific_settings.gecko.id);
 const page=readFileSync(new URL("../validate.html",import.meta.url),"utf8");
 assert.equal(page.includes("localStorage"),false);
 assert.match(page,/\/api\/validation\/report/);});
