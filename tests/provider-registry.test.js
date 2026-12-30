import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const d=JSON.parse(fs.readFileSync(new URL("../PROVIDER_REGISTRY.json",import.meta.url)));
test("87 unique providers with statuses",()=>{assert.equal(d.total,87);assert.equal(d.providers.length,87);assert.equal(new Set(d.providers.map(p=>p.id)).size,87);
 for(const p of d.providers){assert.ok(p.discovered);assert.ok(["eligible","connected","tested","rejected"].includes(p.status));assert.ok(p.official.startsWith("http"));assert.equal(p.checked,"2026-12-30");assert.ok(p.quota&&p.quotaShared&&p.india&&p.reason)}});
test("counts honest, no live tested claim",()=>{assert.deepEqual(d.counts,{eligible:4,connected:5,tested:0,rejected:78});assert.ok(d.providers.every(p=>p.tested===false))});
test("eligible set is only verified recurring/optin",()=>{assert.deepEqual(d.providers.filter(p=>p.eligible).map(p=>p.id),["gemini","groq","openrouter","cohere","zai","cloudflare-workers-ai","pollinations","aihorde","nvidia-nim"])});
test("dashboard registry view present",()=>{const h=fs.readFileSync(new URL("../index.html",import.meta.url),"utf8");assert.match(h,/Provider Registry \(87\)/);assert.match(h,/PROVIDER_REGISTRY\.json/)});
