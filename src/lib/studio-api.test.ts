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
  const state={actor:"admin",enabled:true,bridgeCalls:0,sourceAvailable:true,syncFails:false,bridgeInputs:[] as Record<string,unknown>[]};
  const cache=new Map<string,{exports:Record<string,unknown>}>();
  const overrides:Record<string,unknown>={"@/db/sqlite":{getSqliteDb:()=>db},"@/lib/auth":{getSessionUser:async()=>state.actor==="missing"?null:({id:state.actor,username:state.actor,role:state.actor==="mod"?"MODERATOR":state.actor==="client"?"CUSTOMER":"ADMIN",customerIds:state.actor==="mod"?["a"]:[],hasPin:true})},
    "@/lib/studio-flags":{studioEnabledFor:()=>state.enabled},"@/lib/approval-bridge":{runStudioBridge:async(input:Record<string,unknown>)=>{state.bridgeCalls++;state.bridgeInputs.push(input);return state.syncFails&&input.action==="sync"?{ok:false,message:"Source changed before synchronization"}:{ok:true,id:"job"};}},
    "@/lib/studio-files":{studioMediaRoot:()=>"unavailable-in-tests",studioMediaForJob:()=>[],readStudioSource:()=>({hash:state.sourceAvailable?"a".repeat(64):null,content:state.sourceAvailable?"Existing detailed guidance":"",available:state.sourceAvailable})}};
  function load(filename:string):Record<string,unknown>{filename=path.resolve(filename);if(cache.has(filename))return cache.get(filename)!.exports;
    const mod={exports:{}};cache.set(filename,mod);const code=ts.transpileModule(readFileSync(filename,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
    vm.runInNewContext("(function(require,module,exports){"+code+"\n})",{crypto,URL,Buffer,console,process,Response,Request,fetch,AbortSignal})((name:string)=>{
      if(name in overrides)return overrides[name];if(name.startsWith("@/"))return load("src/"+name.slice(2)+".ts");if(name.startsWith("."))return load(path.resolve(path.dirname(filename),name));return nativeRequire(name);
    },mod,mod.exports);return mod.exports;
  }
  async function call(method="GET",body?:unknown,query="",origin?:string,kind:"brand"|"content"="brand",host="example.com"){const endpoint=kind==="brand"?"/api/admin/studio":"/api/review/studio",route=load("src/app"+endpoint+"/route.ts");return (route[method] as (r:Request)=>Promise<Response>)(new Request("https://"+host+endpoint+query,{method,headers:{"Content-Type":"application/json",...(origin?{Origin:origin}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}));}
  return {db,state,call};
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
