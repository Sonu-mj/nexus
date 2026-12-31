import test from "node:test"; import assert from "node:assert";
import { providerDisabled, backupKeyReport, classifyExecution, storageIntegrity, RELEASE_GATE, EXECUTION_AVAILABILITY } from "../src/stabilization.js";
import worker, { rankModels, assertFree, isVerifiedFree } from "../worker-single.js";

const env = { NEXUS_ADMIN_TOKEN: "test-admin-token-123456", NEXUS_BACKUP_KEY: "test-backup-key-1234567890", BLAZE_API_KEY: "x", GROQ_API_KEY: "x" };
const req = (path, method="GET", body) => new Request("https://nexus.test"+path, { method,
  headers: { authorization: "Bearer test-admin-token-123456", "content-type":"application/json", "x-nexus-request":"1" },
  body: body ? JSON.stringify(body) : undefined });

test("blaze disabled in router, gate preserved, secret retained", () => {
  assert.ok(providerDisabled("blaze").reason.includes("full-access"));
  assert.equal(providerDisabled("blaze").secretRetained, true);
  assert.equal(isVerifiedFree("blaze","free/qwen3.8-27b"), true); // free gate intact for re-enable
  assert.ok(!rankModels("general", env).some(m => m.provider === "blaze"));
  assert.throws(() => assertFree("blaze","free/qwen3.8-27b"), /provider disabled/);
});
test("backup key report: purpose, rotation safe only before first backup, no value", () => {
  const a = backupKeyReport({ configured:true, backupRecords:0, canaryOk:true });
  assert.equal(a.rotationSafeNow, true); assert.equal(a.valueExposed, false);
  assert.ok(a.purpose.includes("AES-GCM"));
  assert.equal(backupKeyReport({ configured:true, backupRecords:3 }).rotationSafeNow, false);
});
test("execution classification separates cloud vs device, no 240h claim", () => {
  assert.equal(classifyExecution("summarize and draft a reply").lane, "cloud-api");
  assert.equal(classifyExecution("open gmail and search inbox").deviceRequired, true);
  assert.equal(classifyExecution("open gmail and summarize results").lane, "hybrid");
  assert.equal(EXECUTION_AVAILABILITY.cloudBrowserHoursClaim, null);
});
test("storage integrity: missing hash, duplicates, authorized allocation only", () => {
  const r = storageIntegrity(
    [{id:"a",contentHash:"h1",status:"active"},{id:"b",contentHash:"h1",status:"active"},{id:"c",status:"active"}],
    [{id:"acc1",authorized:true,verifiedAvailableBytes:1000,usedBytes:100},
     {id:"acc2",authorized:false,verifiedAvailableBytes:9999,usedBytes:0}]);
  assert.deepEqual(r.missingHash, ["c"]); assert.equal(r.duplicates[0].copies, 2);
  assert.equal(r.allocation.length, 1); assert.equal(r.recommendedAccount, "acc1");
  assert.equal(r.allocation[0].headroomTo30PctBytes, 200);
});
test("release gate honest: CI not live, contents read, rollback defined", () => {
  assert.equal(RELEASE_GATE.ciLive, false);
  assert.ok(RELEASE_GATE.ciPermissions.includes("contents: read"));
  assert.ok(RELEASE_GATE.rollback.includes("git revert"));
});
test("key-check canary + stabilization status auth-only, no secret in body", async () => {
  const r = await worker.fetch(req("/api/backup/key-check","POST",{}), env);
  const j = await r.json(); assert.equal(j.ok, true); assert.equal(j.key.canaryOk, true);
  assert.ok(!JSON.stringify(j).includes(env.NEXUS_BACKUP_KEY));
  const s = await (await worker.fetch(req("/api/stabilization/status?goal=open+gmail"), env)).json();
  assert.ok(s.disabledProviders.blaze); assert.equal(s.classifyExample.deviceRequired, true);
  const unauth = await worker.fetch(new Request("https://nexus.test/api/backup/key-check",{method:"POST",body:"{}"}), env);
  assert.ok([401,403,503].includes(unauth.status));
});
test("health shows blaze disabled, models exclude blaze", async () => {
  const h = await (await worker.fetch(new Request("https://nexus.test/health?compact=1"), env)).json();
  const blaze = h.providers.find(p=>p.id==="blaze");
  assert.equal(blaze.keyConfigured, false);
  const m = await (await worker.fetch(new Request("https://nexus.test/models?compact=1"), env)).json();
  assert.ok(!m.ranked.some(x=>x.provider==="blaze"));
});
