import test from "node:test"; import assert from "node:assert/strict";
import worker from "../worker-single.js";
import { adminAuth, backoffMs, cooldownFor, driveConfig, driveUpload, driveVerify, mimeFor,
  encryptBackup, restoreTest, quotaGovernor, unb64, b64, driveErrorDetail } from "../src/limitations.js";
const T = "test-admin-token-123456";
const call = async (path, method="GET", body, env={NEXUS_ADMIN_TOKEN:T}, auth=true) => {
  const r = await worker.fetch(new Request("https://x"+path,{method,
    headers:{"content-type":"application/json",...(auth?{Authorization:"Bearer "+T}:{})},
    body:body?JSON.stringify(body):undefined}), env);
  return { s:r.status, j:await r.json() };
};
test("admin fail-closed: unset 503, wrong 401, correct ok, health public", async () => {
  assert.equal(adminAuth(new Request("https://x/api/memory"), {}).status, 503);
  assert.equal((await call("/api/memory","GET",null,{})).s, 503);
  assert.equal((await call("/api/memory","GET",null,{NEXUS_ADMIN_TOKEN:T},false)).s, 401);
  assert.equal((await call("/chat","POST",{prompt:"hi"},{},false)).s, 503);
  assert.equal((await call("/health","GET",null,{},false)).s, 200);
  assert.equal((await call("/api/quota/status")).j.ok, true);
});
test("backoff exponential, retry-after floor, 4xx no cooldown", () => {
  assert.ok(backoffMs(3,0,"a") > backoffMs(1,0,"a"));
  assert.ok(backoffMs(1,120,"a") >= 120000);
  assert.ok(cooldownFor({status:429,retryAfter:30},2,"x") >= 30000);
  assert.ok(cooldownFor({status:503},1,"x") > 0);
  assert.equal(cooldownFor({status:400},1,"x"), 0);
});
test("drive oauth refresh, upload dedupe, verify integrity, mime types", async () => {
  const env = { GOOGLE_DRIVE_CLIENT_ID:"id", GOOGLE_DRIVE_CLIENT_SECRET:"sec",
    GOOGLE_DRIVE_REFRESH_TOKEN:"ref", GOOGLE_DRIVE_FOLDER_ID:"folder1" };
  assert.equal(driveConfig(env).configured, true);
  assert.equal(driveConfig({}).configured, false);
  assert.equal(mimeFor("a.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(mimeFor("a.zip"), "application/zip"); assert.equal(mimeFor("a.png"), "image/png");
  let stored = null, searches = 0;
  const fake = async (url, opt={}) => {
    url = String(url);
    if (url.includes("oauth2.googleapis.com")) return Response.json({access_token:"at",expires_in:3600});
    if (url.includes("files?q=")) { searches++; return Response.json({files: stored?[stored]:[]}); }
    if (url.includes("upload/drive")) { stored = {id:"f1",name:"r.pdf",size:"3"}; return Response.json(stored); }
    if (url.includes("alt=media")) return new Response(new Uint8Array([1,2,3]));
    throw new Error("unexpected "+url);
  };
  const up = await driveUpload(env,{name:"r.pdf",bytes:new Uint8Array([1,2,3])},fake);
  assert.equal(up.deduped,false); assert.equal(up.file.id,"f1");
  const again = await driveUpload(env,{name:"r.pdf",bytes:new Uint8Array([1,2,3])},fake);
  assert.equal(again.deduped,true);
  const v = await driveVerify(env,"f1",up.sha256,fake);
  assert.equal(v.ok,true); assert.equal(v.sizeBytes,3);
  // Google subcode surfaced, not bare HTTP status (secret-mismatch diagnosis)
  assert.match(driveErrorDetail({error:"invalid_grant",error_description:"Bad Request"}),/invalid_grant/);
  const denied = async (url) => String(url).includes("files?q=")
    ? Response.json({files:[]})
    : Response.json({error:{status:"UNAUTHENTICATED",message:"bad credentials",errors:[{reason:"authError"}]}},{status:401});
  await assert.rejects(() => driveUpload(env,{name:"x.txt",bytes:new Uint8Array([9])},denied), /401.*authError/);
});
test("encrypted backup + isolated restore test, wrong key fails", async () => {
  const payload = { createdAt:"2026-12-30T00:00:00Z", schema:["memory","tasks"],
    tables:{ memory:[{id:"m1",text:"pref"}], tasks:[{id:"t1",goal:"g"}], approvals:[] } };
  const bundle = await encryptBackup(payload, "backup-secret-123456");
  assert.ok(!JSON.stringify(bundle).includes("pref"));
  const out = await restoreTest(bundle, "backup-secret-123456");
  assert.equal(out.ok,true); assert.equal(out.productionTouched,false);
  assert.equal(out.tables.memory,1);
  await assert.rejects(() => restoreTest(bundle, "wrong-secret-1234567"));
  const r = await call("/api/backup/restore-test","POST",{bundle},{NEXUS_ADMIN_TOKEN:T,NEXUS_BACKUP_KEY:"backup-secret-123456"});
  assert.equal(r.j.ok,true);
  // Regression: real D1-sized backup must not blow the stack in b64()
  const big = await encryptBackup({tables:{memory:[{id:"big",text:"x".repeat(400000)}]}}, "backup-secret-123456");
  assert.equal((await restoreTest(big, "backup-secret-123456")).tables.memory,1);
  assert.equal(unb64(b64(new Uint8Array(300000).fill(7))).length,300000);
  const st = await call("/api/backup/status");
  assert.equal(st.j.ok,true); assert.match(st.j.restore,/approval/);
});
test("quota governor 30% target adaptive pause", () => {
  const low = quotaGovernor({workerRequestsPerDay:1000});
  assert.equal(low.pauseNonessential,false); assert.equal(low.targetPct,30);
  const high = quotaGovernor({workerRequestsPerDay:90000});
  assert.equal(high.pauseNonessential,true); assert.ok(high.adaptivePollMs>low.adaptivePollMs);
  assert.ok(high.rows.every(r=>r.target30===Math.floor(r.freeLimit*0.3)));
});
test("drive status honest when oauth missing", async () => {
  const r = await call("/api/drive/status");
  assert.equal(r.j.configured,false); assert.ok(r.j.missing.length>=3);
  const up = await call("/api/drive/upload","POST",{name:"x.txt",contentBase64:btoa("hi")});
  assert.equal(up.s,202); // OAuth deferred: upload queues safely instead of dropping
  assert.equal(up.j.queued,true); assert.equal(up.j.deferred,true);
});
