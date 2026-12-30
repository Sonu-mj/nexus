import test from "node:test"; import assert from "node:assert";
import { nextJobForDevice, reconcileExpiredJobs, jobResultGate } from "../src/optimize.js";

test("lost ack: consequential claimed expired lease never re-offered, pauses uncertain", () => {
  const now = Date.now();
  const job = { id: "j1", capability: "click", consequential: true, status: "claimed",
    leaseUntil: new Date(now - 1000).toISOString(), attempts: 0, priority: 3, createdAt: new Date(now).toISOString() };
  assert.equal(nextJobForDevice([job], { capabilities: ["click"] }, now), null);
  const rec = reconcileExpiredJobs([job], now)[0];
  assert.equal(rec.status, "uncertain"); assert.match(rec.note, /reconciliation/);
  assert.equal(jobResultGate(rec, "d1", now).status, 409);
});
test("non-consequential expired lease still re-offered", () => {
  const now = Date.now();
  const job = { id: "j2", capability: "extract", consequential: false, status: "claimed",
    leaseUntil: new Date(now - 1000).toISOString(), attempts: 0, priority: 3, createdAt: new Date(now).toISOString() };
  assert.equal(nextJobForDevice([job], { capabilities: ["extract"] }, now).id, "j2");
  assert.equal(reconcileExpiredJobs([job], now)[0].status, "claimed");
});
