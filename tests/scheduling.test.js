import test from "node:test"; import assert from "node:assert/strict";
import {validateSchedule,nextRunAt,isDue,staleRecovery,OAUTH_BLOCKED_NOTE} from "../src/scheduling.js";
import {readFileSync} from "node:fs";
test("schedule validation + next run daily/interval/once",()=>{
  const s=validateSchedule({goal:"daily report",kind:"daily",hourUtc:3,minuteUtc:30});
  assert.equal(nextRunAt(s,new Date("2026-12-31T01:00:00Z")),"2026-12-31T03:30:00.000Z");
  assert.equal(nextRunAt(s,new Date("2026-12-31T04:00:00Z")),"2027-01-01T03:30:00.000Z");
  assert.equal(isDue({...s,nextRunAt:"2026-12-31T03:30:00Z"},new Date("2026-12-31T04:00:00Z")),true);
  assert.throws(()=>validateSchedule({goal:"x",kind:"once"}),/runAt/);});
test("stale running task recovers to checkpoint, fresh/completed untouched",()=>{
  const now=new Date("2026-12-31T01:00:00Z");
  assert.equal(staleRecovery({status:"running",updatedAt:"2026-12-31T00:30:00Z"},now).status,"checkpoint");
  assert.equal(staleRecovery({status:"running",updatedAt:"2026-12-31T00:55:00Z"},now),null);
  assert.equal(staleRecovery({status:"completed",updatedAt:"2026-12-30T00:00:00Z"},now),null);});
test("OAuth blocked note records 401 without claiming sub-code",()=>{
  assert.match(OAUTH_BLOCKED_NOTE,/HTTP 401/); assert.match(OAUTH_BLOCKED_NOTE,/not visible/);});
test("Android PWA companion manifest + service worker, no API caching",()=>{
  const m=JSON.parse(readFileSync(new URL("../manifest.webmanifest",import.meta.url)));
  assert.equal(m.display,"standalone"); assert.ok(m.icons.length);
  const sw=readFileSync(new URL("../sw.js",import.meta.url),"utf8");
  // Anywhere grill: stricter than before - shell allowlist only,
  // /api/* and /chat explicitly network-only, legacy never cached.
  assert.match(sw,/request\.method !== "GET"/);
  assert.match(sw,/u\.origin !== self\.location\.origin/);
  assert.match(sw,/SHELL_PATHS\.has/);
  assert.ok(!sw.includes('"./legacy.html"'));});
