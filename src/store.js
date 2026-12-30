// Persistent store. Node: JSON file. Cloud: swap with D1/Supabase using schema.sql (same shapes).
import fs from 'node:fs';
export class Store{
 constructor(path){this.path=path;this.data={tasks:[],memory:[],workflows:[],approvals:[],logs:[],schedules:[]};this.load();}
 load(){try{this.data={...this.data,...JSON.parse(fs.readFileSync(this.path,'utf8'))};}catch{}}
 save(){if(this.path){fs.mkdirSync(new URL('.',`file://${this.path}`).pathname,{recursive:true});fs.writeFileSync(this.path,JSON.stringify(this.data,null,2));}}
 log(event,detail=''){this.data.logs.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),event,detail:String(detail).slice(0,500)});this.data.logs=this.data.logs.slice(0,500);this.save();}
 addMemory(text,tags=[]){const m={id:crypto.randomUUID(),text,tags,at:new Date().toISOString()};this.data.memory.unshift(m);this.save();return m;}
 searchMemory(q=''){const s=q.toLowerCase();return this.data.memory.filter(m=>!s||m.text.toLowerCase().includes(s)||m.tags.join(' ').includes(s));}
 deleteMemory(id){this.data.memory=this.data.memory.filter(m=>m.id!==id);this.save();}
}
export const uid=()=>crypto.randomUUID();
