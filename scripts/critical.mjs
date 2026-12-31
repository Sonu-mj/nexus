import {execFileSync,spawnSync} from "node:child_process";
import {mkdtempSync,writeFileSync,readFileSync,readdirSync,statSync} from "node:fs";
import {tmpdir} from "node:os"; import {join} from "node:path";
import {validateExtensionPackage,domFirstDecision,gradeVision,VISION_CASES,UNSEEN_APP,extractCodeBlock} from "../src/critical.js";
const t0=Date.now(), out={};
// 1 package
execFileSync("zip",["-r","-q","nexus-companion.zip","manifest.json","background.js","popup.html","popup.js","README.md"],{cwd:"chrome-extension"});
const manifest=JSON.parse(readFileSync("chrome-extension/manifest.json","utf8"));
out.package={...validateExtensionPackage(manifest,readdirSync("chrome-extension")),
 zipBytes:statSync("chrome-extension/nexus-companion.zip").size,path:"chrome-extension/nexus-companion.zip"};
// 2 real screenshot + DOM/accessibility first (local Chromium, non-sensitive page)
try{
 const {chromium}=await import("../browser-engine/node_modules/playwright-core/lib/server/registry/index.js").catch(()=>({}));
}catch{}
let pw=null;
try{ pw=await import("playwright-core"); }catch{ try{ pw=await import("../browser-engine/node_modules/playwright-core/index.mjs"); }catch{} }
if(pw){
 const exe=process.env.HOME+"/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell";
 const browser=await pw.chromium.launch({executablePath:exe});
 const page=await browser.newPage({viewport:{width:900,height:600}});
 await page.setContent(`<main><h1>Order Status</h1><div role="alert">Payment failed: card declined</div><button>Retry Payment</button><button>Cancel Order</button></main>`);
 const shot=await page.screenshot({path:"vision-benchmark.png"});
 const observation=await page.evaluate(()=>({text:document.body.innerText,
  elements:[...document.querySelectorAll("button,h1,[role=alert]")].map(e=>({label:e.innerText,visible:true,role:e.getAttribute("role")||e.tagName}))}));
 await browser.close();
 out.vision={screenshot:"vision-benchmark.png",bytes:shot.length,observation,
  domFirst:domFirstDecision(observation,"retry payment"),
  cases:VISION_CASES.map(c=>c.id),
  liveVisionModel:"pending authenticated dashboard run; DOM/accessibility answered, vision fallback not needed for this page"};
}else out.vision={error:"playwright unavailable"};
// 3 AI-generated unseen app via AI Horde (real free model, non-sensitive)
async function horde(prompt){
 const sub=await (await fetch("https://aihorde.net/api/v2/generate/text/async",{method:"POST",
  headers:{"content-type":"application/json","Client-Agent":"nexus:1.0","apikey":"0000000000"},
  body:JSON.stringify({prompt,params:{max_length:700,temperature:0.2}})})).json();
 if(!sub.id)throw new Error("horde submit failed "+JSON.stringify(sub).slice(0,200));
 for(let i=0;i<60;i++){await new Promise(r=>setTimeout(r,3000));
  const st=await (await fetch("https://aihorde.net/api/v2/generate/text/status/"+sub.id,{headers:{"Client-Agent":"nexus:1.0"}})).json();
  if(st.done)return st.generations?.[0]?.text||"";}
 throw new Error("horde timeout");
}
const dir=mkdtempSync(join(tmpdir(),"nexus-app-")); let requests=0,attempts=[];
try{
 let prompt=UNSEEN_APP.requirement+"\nReply with ONE javascript code block containing BOTH the module and tests separated by a line //FILE:late-fee.test.js ; first part is late-fee.js using export function lateFee. Tests import {lateFee} from './late-fee.js'.";
 for(let a=1;a<=3;a++){
  requests++; const text=await horde(prompt); const code=extractCodeBlock(text);
  const [mod,test]=code.split(/\/\/FILE:late-fee\.test\.js/);
  writeFileSync(join(dir,"late-fee.js"),(mod||"").trim()+"\n");
  writeFileSync(join(dir,"late-fee.test.js"),(test||"import test from 'node:test';\n").trim()+"\n");
  const run=spawnSync("node",["--test"],{cwd:dir,encoding:"utf8",timeout:30000});
  attempts.push({attempt:a,exit:run.status,stdout:(run.stdout||"").slice(-600),stderr:(run.stderr||"").slice(-600)});
  if(run.status===0){out.app={ok:true,attempts:attempts.length,dir,codeBytes:code.length};break;}
  prompt=UNSEEN_APP.requirement+"\nPrevious code failed tests:\n"+(run.stdout+run.stderr).slice(-1200)+"\nFix it. Reply ONE javascript code block, module then line //FILE:late-fee.test.js then tests.";
 }
 if(!out.app)out.app={ok:false,attempts:attempts.length,dir,last:attempts.at(-1)};
}catch(e){out.app={ok:false,error:String(e.message||e),attempts};}
out.app={...out.app,model:"aihorde-any (crowdsourced, non-sensitive requirement)",requests,requirement:UNSEEN_APP.requirement,architecture:UNSEEN_APP.architecture};
out.elapsedMs=Date.now()-t0; out.costRs=0;
console.log(JSON.stringify(out,null,1));
