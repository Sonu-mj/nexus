// Physical-device validation report sanitizer. Metrics/enums only:
// no chat text, page content, URLs, tokens or identifiers ever stored.
const num=(v,max)=>{const n=Number(v);return Number.isFinite(n)?Math.max(0,Math.min(max,Math.round(n))):null};
const bool=v=>v===true?true:v===false?false:null;
const oneOf=(v,list)=>list.includes(v)?v:null;
export function sanitizeValidationReport(body={}){
  const r={
    platform:oneOf(body.platform,["android","ios","desktop","unknown"])||"unknown",
    browser:oneOf(body.browser,["firefox","chrome","safari","other"])||"other",
    coldStartMs:num(body.coldStartMs,120000),
    shellInteractiveMs:num(body.shellInteractiveMs,120000),
    continuity:oneOf(body.continuity,["pass","fail","untested"])||"untested",
    laptopOff:bool(body.laptopOff),
    driverKind:oneOf(body.driverKind,["firefox-android","chrome-desktop","android-companion","none"])||"none",
    driverOnline:bool(body.driverOnline),
    browserExec:oneOf(body.browserExec,["pass","fail","blocked","untested"])||"untested",
    browserExecMs:num(body.browserExecMs,300000),
    network:oneOf(body.network,["wifi","mobile","offline","unknown"])||"unknown",
  };
  r.verdict = r.browserExec==="pass"&&r.laptopOff===true&&r.continuity==="pass"
    ? "physical-pass"
    : r.browserExec==="blocked"||r.driverOnline===false ? "blocked-driver-offline"
    : "partial";
  return r;
}
export function validationSummary(rows=[]){
  const reports=rows.map(x=>{try{return JSON.parse(x.detail||x)}catch{return null}}).filter(Boolean);
  const cold=reports.map(r=>r.coldStartMs).filter(v=>v!=null).sort((a,b)=>a-b);
  return {count:reports.length,latest:reports[0]||null,
    coldStartMedianMs:cold.length?cold[Math.floor(cold.length/2)]:null,
    physicalPass:reports.some(r=>r.verdict==="physical-pass")};
}
