import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { migrateDashboardStudio } from "./dashboard-studio.ts";
import { migrateFanpageAccess,replaceUserCustomers } from "./fanpage-access.ts";
import { emptyBrandForm } from "./studio-schema.ts";
const nativeRequire=createRequire(import.meta.url);
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys=ON;CREATE TABLE customers(id TEXT PRIMARY KEY,business_name TEXT,phone TEXT,full_name TEXT,fanpage_url TEXT,javis_client_slug TEXT,plan TEXT);
    CREATE TABLE users(id TEXT PRIMARY KEY,role TEXT,customer_id TEXT);
    CREATE TABLE brand_assets(id TEXT PRIMARY KEY,customer_id TEXT,metadata TEXT,updated_at TEXT);
    INSERT INTO customers VALUES('a','Brand A','','','','brand-a','standard'),('b','Brand B','','','','brand-b','standard');
    INSERT INTO users VALUES('admin','ADMIN',NULL),('mod','MODERATOR',NULL);`);
  migrateFanpageAccess(db);replaceUserCustomers(db,"mod",["a"]);migrateDashboardStudio(db);
  const state={actor:"admin",pinVerifiedUntil:"2099-01-01T00:00:00.000Z" as string|null,enabled:true,bridgeCalls:0,serviceActors:[] as (string|undefined)[],sourceAvailable:true,syncFails:false,bridgeInputs:[] as Record<string,unknown>[],statusResult:null as Record<string,unknown>|null};
  const cache=new Map<string,{exports:Record<string,unknown>}>();
  const overrides:Record<string,unknown>={"@/db/sqlite":{getSqliteDb:()=>db},"@/lib/auth":{getSessionUser:async()=>state.actor==="missing"?null:({id:state.actor,username:state.actor,role:state.actor==="mod"?"MODERATOR":state.actor==="client"?"CUSTOMER":"ADMIN",customerIds:state.actor==="mod"?["a"]:[],hasPin:true,pinVerifiedUntil:state.pinVerifiedUntil})},
    "@/lib/studio-flags":{studioEnabledFor:()=>state.enabled},"@/lib/approval-bridge":{runStudioBridge:async(input:Record<string,unknown>,serviceActor?:string)=>{state.serviceActors.push(serviceActor);state.bridgeCalls++;state.bridgeInputs.push(input);if(input.action==="status"&&state.statusResult)return state.statusResult;return state.syncFails&&input.action==="sync"?{ok:false,message:"Source changed before synchronization"}:{ok:true,id:"job"};}},
    "@/lib/studio-files":{studioMediaRoot:()=>"unavailable-in-tests",studioMediaForJob:()=>[],importStudioImage:async()=>{const ErrorClass=load("src/lib/dashboard-studio.ts").StudioError as new(message:string,status:number)=>Error;throw new ErrorClass("Không tìm thấy ảnh của bài.",404);},readStudioSource:()=>({hash:state.sourceAvailable?"a".repeat(64):null,content:state.sourceAvailable?"Existing detailed guidance":"",available:state.sourceAvailable})}};
  function load(filename:string):Record<string,unknown>{filename=path.resolve(filename);if(cache.has(filename))return cache.get(filename)!.exports;
    const mod={exports:{}};cache.set(filename,mod);const code=ts.transpileModule(readFileSync(filename,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
    vm.runInNewContext("(function(require,module,exports){"+code+"\n})",{crypto,URL,Buffer,console,process,Response,Request,fetch,AbortSignal})((name:string)=>{
      if(name in overrides)return overrides[name];if(name.startsWith("@/"))return load("src/"+name.slice(2)+".ts");if(name.startsWith("."))return load(path.resolve(path.dirname(filename),name));return nativeRequire(name);
    },mod,mod.exports);return mod.exports;
  }
  async function call(method="GET",body?:unknown,query="",origin?:string,kind:"brand"|"content"="brand",host="example.com"){const endpoint=kind==="brand"?"/api/admin/studio":"/api/review/studio",route=load("src/app"+endpoint+"/route.ts");return (route[method] as (r:Request)=>Promise<Response>)(new Request("https://"+host+endpoint+query,{method,headers:{"Content-Type":"application/json",...(origin?{Origin:origin}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}));}
  return {db,state,call,sweep:()=> (load("src/lib/studio-handler.ts").sweepStudioJobs as ()=>Promise<void>)()};
}
test("studio API is off by default, authenticates and protects private Brand data via direct IDs",async()=>{
  const {db,state,call}=fixture();try{
    state.enabled=false;assert.equal((await call()).status,404);state.enabled=true;
    state.actor="missing";assert.equal((await call()).status,401);state.actor="client";assert.equal((await call()).status,403);
    state.actor="mod";assert.equal((await (await call()).json()).brands.length,1);
    assert.equal((await call("GET",undefined,"?view=profile&customerId=b")).status,404);
    const data={...emptyBrandForm(),brandName:"A",internalNotes:"Nội bộ"};
    assert.equal((await call("POST",{action:"save_profile",customerId:"a",revision:0,data})).status,200);
    assert.equal((await call("POST",{action:"save_profile",customerId:"b",revision:0,data})).status,404);
    state.actor="client";assert.equal((await call("GET",undefined,"?view=profile&customerId=a")).status,403);
  }finally{db.close();}
});
test("studio API rejects stale revisions, invalid fields, forged QA and cross-site writes without calling a worker",async()=>{
  const {db,state,call}=fixture();try{
    const body={action:"save_profile",customerId:"a",revision:0,data:emptyBrandForm()};
    assert.equal((await call("POST",body,"","https://evil.example")).status,403);
    assert.equal((await call("POST",{...body,data:{...body.data,internalNotes:Array(10001).fill("từ").join(" ")}})).status,400);
    assert.equal((await call("POST",body)).status,200);assert.equal((await call("POST",body)).status,409);
    assert.equal((await call("POST",{action:"save_qa",passed:true})).status,404);
    assert.equal((await call("POST",{action:"create_batch",requestId:crypto.randomUUID(),customerId:"a",mode:"ai",count:31,prompt:"Test"},"",undefined,"content")).status,400);
    assert.equal(state.bridgeCalls,0);
  }finally{db.close();}
});

test("review Studio cannot read or write Brand profiles and Dashboard cannot create content",async()=>{
  const {db,state,call}=fixture();try{
    assert.equal((await call("GET",undefined,"?view=profile&customerId=a",undefined,"content")).status,404);
    assert.equal((await call("POST",{action:"save_profile",customerId:"a",revision:0,data:emptyBrandForm()},"",undefined,"content")).status,404);
    assert.equal((await call("POST",{action:"create_batch"})).status,404);
    assert.equal((await call("GET",undefined,"",undefined,"content","dashboard.phuckhanh.digital")).status,404);
    assert.equal((await call("GET",undefined,"",undefined,"brand","duyet.phuckhanh.digital")).status,404);
    const data={...emptyBrandForm(),brandName:"Brand A",products:"Cà phê",pronouns:"Brand A - Anh/Chị",minImages:"1",logoRules:"never"};
    assert.equal((await call("POST",{action:"save_brand_kit",customerId:"a",revision:0,data},"",undefined,"content")).status,404);
    state.actor="client";assert.equal((await call("GET",undefined,"",undefined,"content")).status,403);
    state.actor="mod";assert.equal((await call("GET",undefined,"?view=batches&customerId=b",undefined,"content")).status,404);
    assert.equal(state.bridgeCalls,0);
  }finally{db.close();}
});

test("basic Brand save activates entered fields without verification and provisions only a new Brand",async()=>{
  const {db,state,call}=fixture(),previous=process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY;process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY="dashboard";
  try{
    const data={...emptyBrandForm(),brandName:"New Brand",products:"Cà phê",pronouns:"Quán - Anh/Chị",minImages:"1",logoRules:"never",internalNotes:"Không gửi Discord",confirmations:{}};
    state.sourceAvailable=false;
    const response=await call("POST",{action:"save_brand_kit",customerId:"a",revision:0,data});assert.equal(response.status,200);
    const saved=await response.json();assert.equal(saved.profile.activeRevision,1);assert.equal(state.bridgeCalls,2);
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_discord").get()!.n,1);
    db.prepare("UPDATE studio_discord SET status='ready'").run();
    assert.equal((await call("POST",{action:"save_brand_kit",customerId:"a",revision:1,data:{...data,tone:"Gần gũi"}})).status,200);
    assert.equal(state.bridgeCalls,3);
    state.sourceAvailable=true;
    assert.equal((await call("POST",{action:"save_brand_kit",customerId:"b",revision:0,data:{...data,brandName:"Existing Brand"}})).status,200);
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_discord").get()!.n,1);
    assert.equal(state.bridgeCalls,4);
    assert.equal((await call("POST",{action:"save_brand_kit",customerId:"a",revision:2,data:{...data,products:""}})).status,409);
    assert.equal(db.prepare("SELECT active_revision FROM studio_profiles WHERE customer_id='a'").get()!.active_revision,2);
  }finally{if(previous===undefined)delete process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY;else process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY=previous;db.close();}
});

test("saving a shared profile rejects stale source and preserves a saved revision on sync failure for safe retry",async()=>{
  const {db,state,call}=fixture(),previous=process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY;process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY="dashboard";
  try{
    const data={...emptyBrandForm(),brandName:"A",products:"Tea",pronouns:"A - Anh/Chị",minImages:"1",logoRules:"never",internalNotes:"private-note-not-for-Javis",importedGuideline:"Detailed original that must not be recursively embedded"};
    assert.equal((await call("POST",{action:"save_brand_kit",customerId:"a",revision:0,sourceHash:"b".repeat(64),data})).status,409);
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_profiles").get()!.n,0);assert.equal(state.bridgeCalls,0);
    state.syncFails=true;
    const response=await call("POST",{action:"save_brand_kit",customerId:"a",revision:0,sourceHash:"a".repeat(64),data});assert.equal(response.status,200);
    const saved=await response.json();assert.equal(saved.profile.revision,1);assert.equal(saved.sync.status,"pending");assert.equal(saved.source.content,"Existing detailed guidance");
    assert.equal(state.bridgeInputs[0].mergeSource,true);assert.equal(state.bridgeInputs[0].expectedHash,"a".repeat(64));
    assert.ok(!String(state.bridgeInputs[0].markdown).includes(data.internalNotes));assert.ok(!String(state.bridgeInputs[0].markdown).includes(data.importedGuideline));
    state.syncFails=false;
    assert.equal((await call("POST",{action:"sync_profile",customerId:"a",revision:1,expectedHash:"a".repeat(64)})).status,200);
    assert.equal(db.prepare("SELECT revision FROM studio_profiles WHERE customer_id='a'").get()!.revision,1);
    assert.equal(state.bridgeInputs.at(-1)!.mergeSource,true);assert.equal(db.prepare("SELECT count(*) AS n FROM studio_discord").get()!.n,0);
    state.actor="mod";assert.equal((await call("POST",{action:"sync_profile",customerId:"b",revision:1,expectedHash:null})).status,404);
  }finally{if(previous===undefined)delete process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY;else process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY=previous;db.close();}
});


test("simultaneous refreshes complete a content result once and queue one QA",async()=>{
  const {db,state,call}=fixture();try{
    const requestId=crypto.randomUUID();
    const batch=await (await call("POST",{action:"create_batch",requestId,customerId:"a",mode:"ai",count:1,prompt:"Original brief",referenceIds:[]},"",undefined,"content")).json();
    assert.equal((await call("POST",{action:"create_job",requestId,customerId:"a",kind:"content",batchId:requestId},"",undefined,"content")).status,202);
    state.statusResult={ok:true,status:"completed",result:{items:[{id:batch.batch.items[0].id,title:"Title",caption:"Caption",images:[]}]}};
    const refresh=()=>call("POST",{action:"refresh_job",id:requestId},"",undefined,"content");
    const responses=await Promise.all([refresh(),refresh()]);
    assert.deepEqual(responses.map((r)=>r.status),[200,200]);
    assert.equal(state.bridgeInputs.filter((i)=>i.action==="status").length,1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_jobs WHERE kind='qa'").get()!.n,1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_events WHERE target=? AND action='job_completed'").get(requestId)!.n,1);
  }finally{db.close();}
});

test("invalid AI result becomes a retryable failure with a format diagnostic",async()=>{
  const {db,state,call}=fixture();try{
    const requestId=crypto.randomUUID();
    await call("POST",{action:"create_batch",requestId,customerId:"a",mode:"ai",count:1,prompt:"Original brief",referenceIds:[]},"",undefined,"content");
    await call("POST",{action:"create_job",requestId,customerId:"a",kind:"content",batchId:requestId},"",undefined,"content");
    state.statusResult={ok:true,status:"completed",result:{items:[{title:"Missing item ID"}]}};
    assert.equal((await call("POST",{action:"refresh_job",id:requestId},"",undefined,"content")).status,400);
    const job=db.prepare("SELECT status,error FROM studio_jobs WHERE id=?").get(requestId)!;
    assert.equal(job.status,"failed");assert.match(String(job.error),/định dạng/);
    assert.equal(db.prepare("SELECT status FROM studio_drafts WHERE batch_id=?").get(requestId)!.status,"failed");
  }finally{db.close();}
});


test("one missing generated image does not discard the other posts in a batch",async()=>{
  const {db,state,call}=fixture();try{
    const requestId=crypto.randomUUID();
    const batch=await (await call("POST",{action:"create_batch",requestId,customerId:"a",mode:"ai",count:2,prompt:"Original brief",referenceIds:[]},"",undefined,"content")).json();
    await call("POST",{action:"create_job",requestId,customerId:"a",kind:"content",batchId:requestId},"",undefined,"content");
    state.statusResult={ok:true,status:"completed",result:{items:[
      {id:batch.batch.items[0].id,title:"Missing photo",caption:"Caption",images:["brand-a/missing.jpg"]},
      {id:batch.batch.items[1].id,title:"Retained draft",caption:"Retained caption",images:[]}
    ]}};
    assert.equal((await call("POST",{action:"refresh_job",id:requestId},"",undefined,"content")).status,200);
    const failed=db.prepare("SELECT status,error FROM studio_drafts WHERE id=?").get(batch.batch.items[0].id)!;
    assert.equal(failed.status,"failed");assert.match(String(failed.error),/ảnh/);
    const kept=db.prepare("SELECT status,caption FROM studio_drafts WHERE id=?").get(batch.batch.items[1].id)!;
    assert.equal(kept.status,"draft");assert.equal(kept.caption,"Retained caption");
    assert.equal(db.prepare("SELECT status FROM studio_jobs WHERE id=?").get(requestId)!.status,"completed");
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_jobs WHERE kind='qa'").get()!.n,1);
  }finally{db.close();}
});


test("Studio rejects missing and expired PIN on reads and writes",async()=>{
  const {db,state,call}=fixture();try{
    for(const deadline of [null,"2000-01-01T00:00:00.000Z","invalid"]){
      state.pinVerifiedUntil=deadline;
      assert.equal((await call()).status,403);
      assert.equal((await call("POST",{action:"save_profile",customerId:"a",revision:0,data:emptyBrandForm()})).status,403);
    }
    assert.equal(state.bridgeCalls,0);
    state.pinVerifiedUntil="2099-01-01T00:00:00.000Z";
    assert.equal((await call()).status,200);
  }finally{db.close();}
});

test("retrying a rejected request cannot report a successful handoff",async()=>{
  const {db,state,call}=fixture();try{
    const id=crypto.randomUUID();
    await call("POST",{action:"create_batch",requestId:id,customerId:"a",mode:"ai",count:1,prompt:"Brief"},"",undefined,"content");
    const input={action:"create_job",requestId:id,customerId:"a",kind:"content",batchId:id,prompt:""};
    await call("POST",input,"",undefined,"content");
    state.statusResult={ok:true,status:"failed",message:"Rejected"};
    await call("POST",{action:"refresh_job",id},"",undefined,"content");
    const calls=state.bridgeCalls;
    assert.equal((await call("POST",input,"",undefined,"content")).status,409);
    assert.equal(state.bridgeCalls,calls);
    assert.equal(db.prepare("SELECT status FROM studio_jobs WHERE id=?").get(id)!.status,"failed");
  }finally{db.close();}
});

test("sweeper reconciles old created/submitting jobs without a browser or new submission",async()=>{
  const {db,state,call,sweep}=fixture();try{
    db.exec("ALTER TABLE users ADD COLUMN username TEXT; ALTER TABLE users ADD COLUMN is_active INTEGER DEFAULT 1; ALTER TABLE users ADD COLUMN created_at TEXT; UPDATE users SET username=id;");
    const id=crypto.randomUUID();
    const batch=await (await call("POST",{action:"create_batch",requestId:id,customerId:"a",mode:"ai",count:1,prompt:"Brief"},"",undefined,"content")).json();
    await call("POST",{action:"create_job",requestId:id,customerId:"a",kind:"content",batchId:id,prompt:""},"",undefined,"content");
    db.prepare("UPDATE studio_jobs SET status='submitting',created_at='2026-01-01',updated_at='2026-01-01' WHERE id=?").run(id);
    state.statusResult={ok:true,status:"completed",result:{items:[{id:batch.batch.items[0].id,title:"Recovered",caption:"Retained",images:[]}]}};
    await sweep();
    assert.equal(db.prepare("SELECT status FROM studio_jobs WHERE id=?").get(id)!.status,"completed");
    assert.equal(db.prepare("SELECT caption FROM studio_drafts WHERE batch_id=?").get(id)!.caption,"Retained");
    assert.equal(state.bridgeInputs.filter((i)=>i.action==="queue"&&(i.job as {id:string}).id===id).length,1);
    assert.equal(state.serviceActors.at(-1),"admin");
  }finally{db.close();}
});
