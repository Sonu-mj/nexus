import test from "node:test";import assert from "node:assert/strict";
import {validateActionContract,adapterDescriptor,decideExecution,claimAction,recoverAction} from "../src/execution/action-contract.js";
test("v3 contract decision claim recovery",()=>{
 const a={taskId:"t",actionId:"a",capability:"navigate",workerId:"w",params:{},permission:"read",timeoutMs:5000,idempotencyKey:"k",expectedResult:"loaded",verification:"title"};
 assert.equal(validateActionContract(a).ok,true);
 assert.equal(validateActionContract({...a,permission:"consequential"}).ok,false);
 const d=decideExecution([adapterDescriptor("chrome",{capabilities:["navigate"],availability:"online",reliability:.9})],{capability:"navigate"});
 assert.equal(d.adapter.kind,"chrome");
 const c=claimAction({...a,state:"queued"},"w",1000);assert.equal(c.ok,true);
 assert.equal(recoverAction({...c.action,permission:"consequential"}, {now:999999}).state,"uncertain");
});
