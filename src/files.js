// NEXUS Intelligent File Organization + Lifecycle (pure logic, zero quota).
// Project-first workspaces, classification, naming, virtual FS, search,
// versioning, archive suggestions. Security gates live in the Worker.
export const FILE_CLASSES = ["Permanent","Active","Temporary","Archive","Backup"];
export const CATEGORIES = ["source","document","report","data","image","screenshot","log","archive","backup","shared","temporary","other"];
export const slugify = (s="") => String(s).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,60) || "untitled";
const extOf = (name="") => { const m=String(name).toLowerCase().match(/\.([a-z0-9]{1,8})$/); return m?m[1]:""; };
const baseOf = (name="") => String(name).split(/[\\/]/).pop().replace(/\.[^.]*$/,"");

export function suggestName({name="file",project="",purpose="",date,version=1}={}){
  const ext=extOf(name); const d=(date?new Date(date):new Date()).toISOString().slice(0,10);
  const stem=slugify(purpose||baseOf(name));
  const proj=project?slugify(project)+"__":"";
  return `${proj}${stem}_${d}_v${Math.max(1,version|0)}${ext?"."+ext:""}`;
}
const EXT_CAT={js:"source",ts:"source",py:"source",html:"source",css:"source",json:"data",csv:"data",xlsx:"data",sql:"source",md:"document",txt:"document",pdf:"document",docx:"document",png:"image",jpg:"image",jpeg:"image",webp:"image",gif:"image",zip:"archive",tar:"archive",gz:"archive",log:"log"};
export function classifyArtifact({name="",type="",content="",purpose="",taskId="",importance="",shared=false}={}){
  const ext=extOf(name); const hay=(name+" "+type+" "+purpose+" "+String(content).slice(0,500)).toLowerCase();
  let category=EXT_CAT[ext]||"other";
  if(/screenshot|screen[-_ ]?shot/.test(hay)) category="screenshot";
  else if(/backup|snapshot|dump/.test(hay)) category="backup";
  else if(/report|analysis|summary|findings/.test(hay)&&["document","other","data"].includes(category)) category="report";
  else if(/\.tmp$|temp|cache|scratch/.test(hay)) category="temporary";
  if(shared) category="shared";
  const purposeOut=purpose||({source:"source code",report:"report / analysis",data:"dataset",image:"image asset",screenshot:"screenshot evidence",log:"execution log",archive:"archive bundle",backup:"backup snapshot",shared:"shared reusable resource",temporary:"temporary artifact",document:"document"}[category]||"artifact");
  const imp=importance||(["source","report","backup"].includes(category)?"high":category==="temporary"||category==="screenshot"?"low":"normal");
  const storageClass=category==="backup"?"Backup":category==="temporary"||category==="screenshot"||category==="log"?"Temporary":category==="archive"?"Archive":imp==="high"?"Permanent":"Active";
  const retention=storageClass==="Temporary"?(category==="screenshot"?"task-duration":"30d"):storageClass==="Archive"?"archive-review-180d":"permanent";
  const tags=[...new Set([category,ext,slugify(purposeOut)].filter(Boolean))];
  return {category,purpose:purposeOut,importance:imp,storageClass,retention,tags,taskId:taskId||null,
    reason:`ext .${ext||"?"} + purpose keywords -> ${category}; importance ${imp} -> ${storageClass}`};
}
export function logicalPath({project="",category="other",name="file",shared=false}={}){
  if(shared||category==="shared") return `shared/resources/${name}`;
  return `projects/${slugify(project||"inbox")}/${category}/${name}`;
}
export const isSecretName=(name="",type="")=>/(^|[._/\s-])\.?env($|[._/\s-])|\.pem($|\s)|\.key($|\s)|credential|secret|password|api[-_]?key|otp/i.test(name+" "+type);

const SYN={report:["analysis","summary","findings","dashboard"],code:["source","script","function","program"],data:["dataset","csv","table","records"],image:["photo","picture","screenshot","visual"],backup:["snapshot","copy","restore"],plan:["roadmap","strategy","design"],log:["trace","execution","run"]};
export const tokenize=(s="")=>[...new Set(String(s).toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>2))];
export function semanticScore(query,entry){
  const q=tokenize(query); if(!q.length) return 0;
  const hay=tokenize([entry.name,entry.logicalPath,entry.project,entry.category,entry.purpose,(entry.tags||[]).join(" "),entry.preview||"",entry.contentText||""].join(" "));
  let score=0; for(const w of q){ if(hay.includes(w)) score+=2;
    for(const [k,syns] of Object.entries(SYN)) if((w===k&&syns.some(s=>hay.includes(s)))||(syns.includes(w)&&hay.includes(k))) score+=1; }
  return score;
}
export function searchFiles(entries,{q="",project="",type="",category="",tag="",from="",to=""}={}){
  return entries.filter(e=>e.status!=="deleted")
    .filter(e=>!project||slugify(e.project)===slugify(project))
    .filter(e=>!type||String(e.type||"").includes(type)||extOf(e.name)===type.replace(".",""))
    .filter(e=>!category||e.category===category)
    .filter(e=>!tag||(e.tags||[]).includes(tag))
    .filter(e=>!from||String(e.createdAt)>=from).filter(e=>!to||String(e.createdAt)<=to)
    .map(e=>({...e,score:q?semanticScore(q,e):0}))
    .filter(e=>!q||e.score>0||e.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a,b)=>b.score-a.score||String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
export function buildTree(entries){
  const root={name:"nexus",type:"folder",children:{},files:0,sizeBytes:0};
  for(const e of entries.filter(x=>x.status!=="deleted")){
    const parts=String(e.logicalPath||e.name).split("/"); let node=root;
    for(const p of parts.slice(0,-1)){ node.children[p]=node.children[p]||{name:p,type:"folder",children:{},files:0,sizeBytes:0}; node=node.children[p]; }
    node.children[parts.at(-1)]={name:parts.at(-1),type:"file",id:e.id,sizeBytes:e.sizeBytes||0,category:e.category,version:e.version||1,location:e.location};
  }
  const roll=n=>{ if(n.type==="file")return{files:1,size:n.sizeBytes||0};
    let f=0,s=0; for(const c of Object.values(n.children)){const r=roll(c);f+=r.files;s+=r.size;}
    n.files=f;n.sizeBytes=s; n.children=Object.values(n.children).sort((a,b)=>(a.type===b.type?a.name.localeCompare(b.name):a.type==="folder"?-1:1)); return{files:f,size:s}; };
  roll(root); return root;
}
export function duplicateGroups(entries){
  const by={}; for(const e of entries) if(e.contentHash&&e.status!=="deleted") (by[e.contentHash]=by[e.contentHash]||[]).push(e);
  return Object.entries(by).filter(([,g])=>g.length>1).map(([hash,g])=>({hash,count:g.length,wastedBytes:g.slice(1).reduce((s,e)=>s+(e.sizeBytes||0),0),files:g.map(e=>({id:e.id,name:e.name,logicalPath:e.logicalPath}))}));
}
export function versionPlan(existing,newHash){
  if(!existing) return {action:"create",version:1,note:"new file"};
  if(existing.contentHash&&existing.contentHash===newHash) return {action:"no-copy",version:existing.version||1,note:"identical hash: meaningful versions only, no unnecessary copy"};
  return {action:"new-version",version:(existing.version||1)+1,note:"content changed: preserve previous version, GitHub for source code"};
}
export function archiveSuggestions(entries,projects=[]){
  const done=new Set(projects.filter(p=>["done","completed","finished","archived"].includes(String(p.status).toLowerCase())).map(p=>slugify(p.name)));
  return entries.filter(e=>e.status!=="deleted"&&e.storageClass!=="Archive"&&done.has(slugify(e.project)))
    .map(e=>({id:e.id,name:e.name,project:e.project,suggest:"archive",why:"project finished; suggest archival, never auto-delete"}));
}
export function projectOverview(project,entries){
  const files=entries.filter(e=>slugify(e.project)===slugify(project.name)&&e.status!=="deleted");
  return {name:project.name,objective:project.objective||"not set",status:project.status||"active",
    progress:project.progress||`${files.length} files organized`,nextSteps:project.nextSteps||"not set",
    files:files.length,sizeBytes:files.reduce((s,e)=>s+(e.sizeBytes||0),0),
    byCategory:Object.fromEntries([...new Set(files.map(f=>f.category))].map(c=>[c,files.filter(f=>f.category===c).length])),
    importantFiles:files.filter(f=>f.importance==="high").slice(0,10).map(f=>({id:f.id,name:f.name,logicalPath:f.logicalPath,version:f.version||1})),
    recent:files.slice().sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0,5).map(f=>f.name)};
}
export function previewOf(entry){
  if(entry.contentText) return {kind:"text",preview:String(entry.contentText).slice(0,2000),truncated:String(entry.contentText).length>2000};
  return {kind:entry.category||"metadata",preview:null,note:"metadata-only entry (large/binary/Drive-held): preview after authorized Drive connect or re-upload small text"};
}
export function organizePlan(entries){
  return entries.filter(e=>e.status!=="deleted").map(e=>{
    const want=logicalPath({project:e.project,category:e.category||classifyArtifact(e).category,name:e.name,shared:e.category==="shared"});
    return {id:e.id,from:e.logicalPath||"(none)",to:want,move:want!==(e.logicalPath||"")};
  }).filter(x=>x.move);
}
export function fileAnalytics(entries,capacityBytes=0){
  const live=entries.filter(e=>e.status!=="deleted");
  const sum=f=>live.filter(f).reduce((s,e)=>s+(e.sizeBytes||0),0);
  const total=sum(()=>true);
  const by=k=>Object.fromEntries([...new Set(live.map(e=>e[k]||"unknown"))].map(v=>[v,{files:live.filter(e=>(e[k]||"unknown")===v).length,sizeBytes:sum(e=>(e[k]||"unknown")===v)}]));
  return {files:live.length,totalBytes:total,byProject:by("project"),byCategory:by("category"),byClass:by("storageClass"),byLocation:by("location"),
    duplicates:duplicateGroups(live),utilizationPct:capacityBytes?+(100*total/capacityBytes).toFixed(3):null,
    policy:"normal <=30% of verified authorized capacity; >30 justify, >50 approval; 70% reserved"};
}
