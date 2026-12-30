// Local dev / test server. Production: deploy src/worker.js to Cloudflare Workers (free).
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import {Store} from './store.js'; import {ModelRouter} from './router.js'; import {Agent} from './agent.js';
const root=path.resolve(import.meta.dirname,'..');
const store=new Store(process.env.NEXUS_DATA||path.join(root,'data.json'));
const router=new ModelRouter(process.env); const agent=new Agent({store,router});
const json=(res,obj,code=200)=>{res.writeHead(code,{'content-type':'application/json','access-control-allow-origin':'*','access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'GET,POST,DELETE,OPTIONS'});res.end(JSON.stringify(obj));};
const body=req=>new Promise(r=>{let d='';req.on('data',c=>d+=c);req.on('end',()=>r(d?JSON.parse(d):{}));});
function auth(req){const t=process.env.NEXUS_ADMIN_TOKEN; if(!t) return true; return req.headers.authorization===`Bearer ${t}`;}
const server=http.createServer(async(req,res)=>{
  if(req.method==='OPTIONS') return json(res,{});
  const u=new URL(req.url,'http://x');
  try{
    if(u.pathname==='/'||u.pathname==='/index.html'){res.writeHead(200,{'content-type':'text/html'});return res.end(fs.readFileSync(path.join(root,'public/index.html')));}
    if(u.pathname.startsWith('/api/')&&!auth(req)) return json(res,{error:'unauthorized: set NEXUS_ADMIN_TOKEN and send Bearer token'},401);
    if(u.pathname==='/api/health') return json(res,{ok:true,mode:Object.keys(process.env).some(k=>k.endsWith('_API_KEY'))?'live-keys':'demo',providers:router.status()});
    if(u.pathname==='/api/providers') return json(res,router.status());
    if(u.pathname==='/api/tasks'&&req.method==='GET') return json(res,store.data.tasks);
    if(u.pathname==='/api/tasks'&&req.method==='POST'){const b=await body(req);const t=agent.createTask(b.goal);const done=await agent.run(t.id);return json(res,done);}
    const m=u.pathname.match(/^\/api\/tasks\/([^/]+)\/(pause|resume|cancel|run)$/);
    if(m&&req.method==='POST'){const[,id,act]=m; if(act==='run') return json(res,await agent.run(id)); return json(res,agent[act](id));}
    if(u.pathname==='/api/memory'&&req.method==='GET') return json(res,store.searchMemory(u.searchParams.get('q')||''));
    if(u.pathname==='/api/memory'&&req.method==='POST'){const b=await body(req);return json(res,store.addMemory(b.text,b.tags||[]));}
    if(u.pathname.startsWith('/api/memory/')&&req.method==='DELETE'){store.deleteMemory(u.pathname.split('/').pop());return json(res,{ok:true});}
    if(u.pathname==='/api/workflows'&&req.method==='GET') return json(res,store.data.workflows);
    if(u.pathname==='/api/workflows'&&req.method==='POST'){const b=await body(req);return json(res,agent.saveWorkflow(b.name,b.taskId));}
    if(u.pathname==='/api/approvals') return json(res,store.data.approvals);
    if(u.pathname==='/api/logs') return json(res,store.data.logs);
    if(u.pathname==='/api/stop'&&req.method==='POST'){agent.emergencyStop();return json(res,{stopped:true});}
    if(u.pathname==='/api/chat'&&req.method==='POST'){const b=await body(req);return json(res,await router.complete(b.message,{capability:b.capability||'text'}));}
    return json(res,{error:'not found'},404);
  }catch(e){return json(res,{error:e.message},500);}
});
const port=process.env.PORT||8787;
if(import.meta.url===`file://${process.argv[1]}`) server.listen(port,()=>console.log(`NEXUS http://localhost:${port}`));
export {server,store,router,agent};
