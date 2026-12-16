import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {parseStyleMarkdown,styleMarkdown,styleSchema,facebookPage} from "./fanpage-style.ts";
import {getStudioJob,listStyleJobs} from "./dashboard-studio.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { migrateFanpageAccess, replaceUserCustomers } from "./fanpage-access.ts";
import { basicBrandSections, brandFormSchema, brandSectionsFor, countWords, emptyBrandForm, brandFormDiff } from "./studio-schema.ts";
import { migrateDashboardStudio, getStudioProfile, saveStudioProfile, listStudioBrands,
  createStudioBatch, getStudioBatch, updateStudioDraft, createStudioJob, completeStudioJob,
  saveQaResult, listStudioJobs, submitQaDraft, StudioError, draftDigest, activateStudioProfile, missingBrandFields, brandProfileMarkdown, profileVersion, failStudioJob } from "./dashboard-studio.ts";

const admin = { id: "admin", username: "admin", role: "ADMIN" as const, customerIds: [] as string[] };
const mod = { ...admin, id: "mod", username: "mod", role: "MODERATOR" as const, customerIds: ["a"] };
const director = { ...mod, role: "DIRECTOR" as const };
const client = { ...mod, role: "CUSTOMER" as const };
test("Video riêng từng Brand, nơi đăng thuộc dấu QA",()=>{
  const db=fixture();
  try{
    const id=crypto.randomUUID();
    db.prepare("INSERT INTO studio_media VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(id,"a","final","a.mp4","video/mp4",100,"hash",id+".mp4",null,null,"admin","now");
    const create=(mediaIds:string[],videoTargets?:string[],customerId="a")=>createStudioBatch(db,admin,{requestId:crypto.randomUUID(),customerId,mode:"manual",prompt:"",referenceIds:[],posts:[{...post(),mediaIds,videoTargets}]});
    assert.throws(()=>create([id]));assert.throws(()=>create([id],["reels"],"b"));
    assert.throws(()=>create([id,id],["reels"]));assert.throws(()=>create([], ["reels"]));
    assert.throws(()=>create([id],["story"]));assert.throws(()=>create([id],["reels","reels"]));assert.throws(()=>create([id],["invalid"]));
    const item=create([id],["reels"]).items[0];
    assert.deepEqual(item.videoTargets,["reels"]);
    const before=draftDigest(db,item.id);
    const updated=updateStudioDraft(db,admin,item.id,{title:item.title,caption:item.caption,mediaIds:[id],version:item.version,videoTargets:["reels","page"]});
    assert.deepEqual(updated.videoTargets,["reels","page"]);
    assert.notEqual(before,draftDigest(db,item.id));
  }finally{db.close();}
});
function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE customers(id TEXT PRIMARY KEY, business_name TEXT, phone TEXT, full_name TEXT, fanpage_url TEXT, javis_client_slug TEXT, plan TEXT);
    CREATE TABLE users(id TEXT PRIMARY KEY, role TEXT, is_active INTEGER, customer_id TEXT);
    CREATE TABLE brand_assets(id TEXT PRIMARY KEY,customer_id TEXT,title TEXT,asset_type TEXT,file_url TEXT,metadata TEXT,updated_at TEXT);
    CREATE TABLE content_items(id TEXT PRIMARY KEY,caption TEXT);
    INSERT INTO customers VALUES('a','Brand A','0900000000','Khách A','https://facebook.com/brand-a','brand-a','standard'),
      ('b','Brand B','','','','brand-b','standard');
    INSERT INTO users VALUES('admin','ADMIN',1,NULL),('mod','MODERATOR',1,NULL);
    INSERT INTO brand_assets VALUES('legacy','a','Guideline','guideline',NULL,'{"content":"Bản đang dùng","pronouns":"Hoa Sữa - Anh/Chị","avoidWords":["cam kết 100%"]}','2026-12-04');`);
  migrateFanpageAccess(db); replaceUserCustomers(db,"mod",["a"]); migrateDashboardStudio(db);
  return db;
}
const denied = (status: number) => (error: unknown) => error instanceof StudioError && error.status === status;
const post = () => ({ key: crypto.randomUUID(), title: "Một buổi sáng", caption: "Câu chuyện riêng của quán hôm nay.", mediaIds: [] as string[] });
function confirmedInternalProfile(db:DatabaseSync){
  const data=getStudioProfile(db,admin,"a").data;
  Object.assign(data,{brandType:"internal",postingPlan:"2 bài/ngày, một bài sáng và một bài chiều",address:"Cà Mau",openingHours:"Theo hotline",products:"Dịch vụ nội bộ",pricing:"Không đưa giá ví dụ vào bài",pronouns:"Brand A - Anh/Chị",forbiddenWords:"Từ cấm đã chốt",sensitiveInfo:"Không tiết lộ thông tin cá nhân",claimLimits:"Không hứa chắc ra đơn",planName:"",postsPerMonth:"",contractMonths:"",contractStart:"",minImages:"1",logoRules:"never"});
  for(const key of missingBrandFields(data))data.confirmations[key]={status:"confirmed",source:"Chủ thương hiệu xác nhận cho QA"};
  return data;
}

test("internal Brand activates with a sourced plan and no contract, preserving legacy records and scoped access",()=>{
  const db=fixture();try{
    const data=confirmedInternalProfile(db),customer=db.prepare("SELECT * FROM customers WHERE id='a'").get();
    assert.deepEqual(missingBrandFields(data),[]);
    const saved=saveStudioProfile(db,mod,"a",{revision:0,data});
    assert.equal(saved.activeRevision,null);
    assert.equal(activateStudioProfile(db,mod,"a",saved.revision).activeRevision,1);
    assert.equal(getStudioProfile(db,admin,"a").data.postingPlan,data.postingPlan);
    assert.deepEqual(db.prepare("SELECT * FROM customers WHERE id='a'").get(),customer);
    assert.equal(db.prepare("SELECT count(*) AS n FROM content_items").get()!.n,0);
    assert.throws(()=>saveStudioProfile(db,mod,"b",{revision:0,data}),denied(404));
    assert.throws(()=>saveStudioProfile(db,client,"a",{revision:1,data}),denied(403));
    const markdown=brandProfileMarkdown({...data,planName:"Private old contract",internalNotes:"Private note"},1);
    assert.ok(markdown.includes("Brand nội bộ"));assert.ok(markdown.includes(data.postingPlan));
    assert.equal(markdown.includes("Private old contract"),false);assert.equal(markdown.includes("Private note"),false);
    const fields=brandSectionsFor(data).flatMap((s)=>s.fields.map((f)=>f.key));
    assert.ok(fields.includes("postingPlan"));assert.ok(fields.includes("minImages"));assert.equal(fields.includes("contractMonths"),false);
  }finally{db.close();}
});

test("basic Brand Kit needs only content essentials, with no contract or confirmation gate",()=>{
  const db=fixture();try{
    const data=confirmedInternalProfile(db);data.confirmations={};
    assert.deepEqual(missingBrandFields(data),[]);
    saveStudioProfile(db,admin,"a",{revision:0,data},{useForContent:true});
    assert.equal(getStudioProfile(db,admin,"a").activeRevision,1);
    for(const key of ["brandName","products","pronouns"] as const){
      assert.ok(missingBrandFields({...data,[key]:""}).includes(key),key);
    }
    const customer={...data,brandType:"customer" as const,postingPlan:"",contractStart:"",contractMonths:"",postsPerMonth:"",planName:""};
    assert.deepEqual(missingBrandFields(customer),[]);
    assert.equal(brandFormSchema.safeParse({...data,brandType:"anything"}).success,false);
    assert.equal(brandFormSchema.safeParse({...data,postingPlan:"a".repeat(4001)}).success,false);
    const privateData={...customer,internalNotes:"Private",positioning:"Keep old advanced field",confirmations:{phone:{status:"confirmed" as const,source:"Old source"}}};
    saveStudioProfile(db,admin,"a",{revision:1,data:privateData},{useForContent:true});
    assert.equal(getStudioProfile(db,admin,"a").data.positioning,"Keep old advanced field");
    assert.equal(profileVersion(db,admin,"a",2).internalNotes,"Private");
    assert.equal(brandProfileMarkdown(privateData,2).includes("Private"),false);
    assert.equal(brandProfileMarkdown(privateData,2).includes("Old source"),false);
    assert.deepEqual(getStudioProfile(db,admin,"a").data.confirmations,privateData.confirmations);
  }finally{db.close();}
});

test("legacy profile versions default to customer without writing over existing history",()=>{
  const db=fixture();try{
    const data=emptyBrandForm();const {brandType,postingPlan,...legacy}=data;
    assert.equal(brandType,"customer");assert.equal(postingPlan,"");
    const raw=JSON.stringify(legacy);
    db.prepare("INSERT INTO studio_profiles(customer_id,revision,data,updated_by,updated_at) VALUES('a',1,?,'admin','2026-12-05')").run(raw);
    db.prepare("INSERT INTO studio_profile_versions VALUES('a',1,?,'admin','2026-12-05')").run(raw);
    const current=getStudioProfile(db,admin,"a"),history=profileVersion(db,admin,"a",1);
    assert.equal(current.data.brandType,"customer");assert.equal(history.brandType,"customer");
    assert.ok(missingBrandFields(current.data).includes("brandName"));
    assert.equal(db.prepare("SELECT data FROM studio_profiles WHERE customer_id='a'").get()!.data,raw);
    assert.equal(db.prepare("SELECT data FROM studio_profile_versions WHERE customer_id='a'").get()!.data,raw);
    assert.deepEqual(brandFormDiff(history,current.data),[]);
    const fields=brandSectionsFor(current.data).flatMap((s)=>s.fields.map((f)=>f.key));
    assert.ok(fields.includes("contractMonths"));assert.equal(fields.includes("postingPlan"),false);
    const basicFields=basicBrandSections(current.data).flatMap((s)=>s.fields.map((f)=>f.key));
    assert.equal(basicFields.includes("contractMonths"),false);assert.equal(basicFields.includes("postsPerMonth"),false);
  }finally{db.close();}
});

test("word limit is shared, preserves raw notes, and rejects 10001 words or invalid colors", () => {
  assert.equal(countWords("  một\n hai\tba  "),3);
  const notes=Array(10000).fill("tiếngViệt").join(" ");
  assert.equal(brandFormSchema.parse({...emptyBrandForm(),internalNotes:notes}).internalNotes,notes);
  assert.equal(brandFormSchema.safeParse({...emptyBrandForm(),internalNotes:notes+" dư"}).success,false);
  assert.equal(brandFormSchema.safeParse({...emptyBrandForm(),primaryColor:"red"}).success,false);
  assert.equal(brandFormSchema.safeParse({...emptyBrandForm(),website:"javascript:alert(1)"}).success,false);
  assert.equal(brandFormSchema.safeParse({...emptyBrandForm(),fanpageUrl:"https://www.facebook.com/a\nhttps://www.facebook.com/b"}).success,true);
  assert.equal(brandFormSchema.safeParse({...emptyBrandForm(),fanpageUrl:"https://www.facebook.com/a\njavascript:alert(1)"}).success,false);
});

test("migration is additive/idempotent, prefill preserves legacy records and scoped privacy", () => {
  const db=fixture(); try {
    migrateDashboardStudio(db);
    const profile=getStudioProfile(db,mod,"a");
    assert.equal(profile.revision,0); assert.equal(profile.data.pronouns,"Hoa Sữa - Anh/Chị");
    assert.equal(profile.data.importedGuideline,"Bản đang dùng");
    assert.equal(listStudioBrands(db,mod).length,1);
    assert.equal(listStudioBrands(db,admin).length,2);
    assert.throws(()=>getStudioProfile(db,mod,"b"),denied(404));
    assert.throws(()=>getStudioProfile(db,director,"b"),denied(404));
    assert.throws(()=>getStudioProfile(db,client,"a"),denied(403));
    assert.equal(db.prepare("SELECT count(*) AS n FROM brand_assets").get()!.n,1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_profiles").get()!.n,0);
  } finally {db.close();}
});

test("profile save uses optimistic locking, immutable history and does not change active assets/contracts", () => {
  const db=fixture();try {
    const data=getStudioProfile(db,mod,"a").data; data.internalNotes="Chỉ nội bộ";
    const saved=saveStudioProfile(db,mod,"a",{revision:0,data});
    assert.equal(saved.revision,1); assert.equal(saved.activeRevision,null);
    assert.throws(()=>saveStudioProfile(db,admin,"a",{revision:0,data}),denied(409));
    saveStudioProfile(db,admin,"a",{revision:1,data:{...data,brandName:"Đổi tên"}});
    assert.equal(getStudioProfile(db,admin,"a").versions.length,2);
    assert.equal(db.prepare("SELECT business_name FROM customers WHERE id='a'").get()!.business_name,"Brand A");
    assert.equal(db.prepare("SELECT metadata FROM brand_assets WHERE id='legacy'").get()!.metadata!.toString().includes("Bản đang dùng"),true);
    assert.throws(()=>saveStudioProfile(db,mod,"b",{revision:0,data}),denied(404));
  }finally {db.close();}
});

test("manual batches are atomic/idempotent and keep drafts outside the existing review queue",()=>{
  const db=fixture();try {
    const key=crypto.randomUUID(), posts=[post(),post()]; posts[1].caption="Nội dung khác cho một buổi chiều.";
    const input={requestId:key,customerId:"a",mode:"manual",prompt:"",posts,referenceIds:[]};
    const batch=createStudioBatch(db,mod,input);
    assert.equal(batch.items.length,2); assert.equal(batch.items[0].status,"draft");
    assert.equal(createStudioBatch(db,mod,input).id,batch.id);
    assert.throws(()=>createStudioBatch(db,mod,{...input,prompt:"Đổi payload"}),denied(409));
    assert.throws(()=>getStudioBatch(db,{...mod,customerIds:[]},batch.id),denied(404));
    assert.equal(db.prepare("SELECT count(*) AS n FROM content_items").get()!.n,0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_drafts").get()!.n,2);
    assert.throws(()=>createStudioBatch(db,mod,{...input,requestId:crypto.randomUUID(),posts:[post(),{...post(),mediaIds:["foreign"]}]}));
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_batches").get()!.n,1);
  }finally {db.close();}
});

test("AI batch rejects missing brief/invalid counts and resolves only exact item IDs",()=>{
  const db=fixture();try {
    const input={requestId:crypto.randomUUID(),customerId:"a",mode:"ai",prompt:"Viết chuyện cà phê buổi sáng",count:2,referenceIds:[]};
    const batch=createStudioBatch(db,mod,input);
    assert.equal(batch.items.length,2);
    const job=createStudioJob(db,mod,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id,prompt:input.prompt});
    assert.throws(()=>completeStudioJob(db,mod,job.id,{items:[{id:"foreign",title:"Sai",caption:"Sai",mediaIds:[]}]}));
    completeStudioJob(db,mod,job.id,{items:[{id:batch.items[0].id,title:"Bài 1",caption:"Cà phê sáng nay.",mediaIds:[]},
      {id:batch.items[1].id,error:"Không tạo được ảnh"}]});
    const updated=getStudioBatch(db,mod,batch.id);
    assert.equal(updated.items[0].status,"draft");assert.equal(updated.items[1].status,"failed");
    assert.equal(createStudioBatch(db,mod,input).items.length,2);
    assert.throws(()=>createStudioBatch(db,mod,{...input,requestId:crypto.randomUUID(),prompt:""}));
    assert.throws(()=>createStudioBatch(db,mod,{...input,requestId:crypto.randomUUID(),count:31}));
  }finally {db.close();}
});

test("QA is bound to content digest and brand revision; edits clear QA; clients cannot forge release",()=>{
  const db=fixture();try {
    const batch=createStudioBatch(db,admin,{requestId:crypto.randomUUID(),customerId:"a",mode:"manual",prompt:"",posts:[post()],referenceIds:[]});
    const item=batch.items[0];
    assert.throws(()=>submitQaDraft(db,admin,item.id,{version:1}),denied(409));
    assert.throws(()=>updateStudioDraft(db,mod,item.id,{version:1,caption:"Mới",status:"qa_passed"}));
    assert.throws(()=>saveQaResult(db,admin,item.id,{digest:"forged",checks:[]}),denied(409));
    const digest=draftDigest(db,item.id);
    assert.equal(digest.length,64);
    updateStudioDraft(db,admin,item.id,{version:1,title:item.title,caption:"Một câu chuyện được sửa lại.",mediaIds:[]});
    assert.notEqual(draftDigest(db,item.id),digest);
    assert.throws(()=>saveQaResult(db,admin,item.id,{digest,checks:[]}),denied(409));
    assert.equal(getStudioBatch(db,admin,batch.id).items[0].qa,null);
  }finally {db.close();}
});

test("activation requires basic information; markdown preserves legacy guidance but excludes private notes",()=>{
  const db=fixture();try{
    const data=getStudioProfile(db,admin,"a").data;
    saveStudioProfile(db,admin,"a",{revision:0,data});
    assert.throws(()=>activateStudioProfile(db,admin,"a",1),denied(409));
    assert.ok(missingBrandFields(data).includes("products"));
    Object.assign(data,{brandName:"Brand A",fanpageUrl:"https://facebook.com/brand-a",phone:"0900000000",address:"Cà Mau",openingHours:"07:00 - 20:00",products:"Cà phê",pricing:"Theo menu đã duyệt",pronouns:"Quán - Anh/Chị",forbiddenWords:"Từ riêng",sensitiveInfo:"Không nhắc thông tin cá nhân",claimLimits:"Không cam kết tuyệt đối",planName:"Gói tháng",postsPerMonth:"30",contractMonths:"12",contractStart:"2026-12-01",minImages:"3",logoRules:"never",internalNotes:"private must not reach agents"});
    for(const key of missingBrandFields(data))data.confirmations[key]={status:"confirmed",source:"Khách xác nhận trực tiếp"};
    assert.equal(missingBrandFields(data).length,0);
    saveStudioProfile(db,admin,"a",{revision:1,data});activateStudioProfile(db,admin,"a",2);
    assert.equal(getStudioProfile(db,admin,"a").activeRevision,2);
    const markdown=brandProfileMarkdown(data,2);assert.ok(markdown.includes("Bản đang dùng"));assert.equal(markdown.includes(data.internalNotes),false);
    saveStudioProfile(db,admin,"a",{revision:2,data:{...data,products:"Bản đang sửa"}});
    assert.equal(getStudioProfile(db,admin,"a").activeRevision,2);
    assert.throws(()=>activateStudioProfile(db,mod,"b",1),denied(404));
  }finally{db.close();}
});

test("late QA never reopens submitted drafts; duplicate in-flight QA and analysis are refused",()=>{
  const db=fixture();try{
    const batch=createStudioBatch(db,admin,{requestId:crypto.randomUUID(),customerId:"a",mode:"manual",prompt:"",posts:[post()],referenceIds:[]});
    const input={requestId:crypto.randomUUID(),customerId:"a",kind:"qa",itemId:batch.items[0].id,prompt:""};
    activateStudioProfile(db,admin,"a",saveStudioProfile(db,admin,"a",{revision:0,data:confirmedInternalProfile(db)}).revision);
    createStudioJob(db,admin,input);
    assert.throws(()=>createStudioJob(db,mod,{...input,requestId:crypto.randomUUID()}),denied(409));
    const listed=listStudioJobs(db,admin,"a")[0] as {kind:string;itemId:string;batchId:string};
    assert.equal(listed.kind,"qa");assert.equal(listed.itemId,batch.items[0].id);assert.equal(listed.batchId,batch.id);
    db.prepare("UPDATE studio_drafts SET status='in_review' WHERE id=?").run(batch.items[0].id);
    const result={digest:draftDigest(db,batch.items[0].id),checks:["accuracy","language","visuals","brand","originality","rights"].map((key)=>({key,passed:true,evidence:"Source checked"}))};
    assert.throws(()=>saveQaResult(db,admin,batch.items[0].id,result),denied(409));
    assert.equal(getStudioBatch(db,admin,batch.id).items[0].status,"in_review");
  }finally{db.close();}
});

test("a confirmed worker failure makes only pending batch items retryable without recreating completed posts",()=>{
  const db=fixture();try{
    const batch=createStudioBatch(db,admin,{requestId:crypto.randomUUID(),customerId:"a",mode:"ai",count:2,prompt:"Brief hai bài",referenceIds:[]});
    const job=createStudioJob(db,admin,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id,prompt:""});
    failStudioJob(db,admin,job.id,"Kết nối bị từ chối.");
    assert.equal(getStudioBatch(db,admin,batch.id).items.filter((item)=>item.status==="failed").length,2);
    const retry=createStudioJob(db,mod,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id,itemId:batch.items[0].id,prompt:""});
    assert.equal((retry.payload.items as Array<{id:string}>).length,1);
    assert.equal(getStudioBatch(db,admin,batch.id).items.length,2);
  }finally{db.close();}
});

test("AI retry locks its target and an earlier failed callback cannot overwrite newer work",()=>{
  const db=fixture();try{
    const batch=createStudioBatch(db,admin,{requestId:crypto.randomUUID(),customerId:"a",mode:"ai",count:1,prompt:"Nội dung lần đầu",referenceIds:[]});
    const original=createStudioJob(db,admin,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id,prompt:""});
    failStudioJob(db,admin,original.id,"Lỗi đã xác nhận");
    const retry=createStudioJob(db,admin,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id,itemId:batch.items[0].id,prompt:""});
    const target=getStudioBatch(db,admin,batch.id).items[0];assert.equal(target.status,"waiting_ai");
    assert.throws(()=>updateStudioDraft(db,admin,target.id,{version:target.version,title:"Sửa trong lúc AI chạy",caption:"Không được ghi đè",mediaIds:[]}),denied(409));
    const result={items:[{id:target.id,title:"Kết quả",caption:"Caption mới",mediaIds:[]}]};
    assert.throws(()=>completeStudioJob(db,admin,original.id,result),denied(409));
    completeStudioJob(db,admin,retry.id,result);
    assert.equal(getStudioBatch(db,admin,batch.id).items[0].caption,"Caption mới");
  }finally{db.close();}
});

test("profile comparison includes notes, logos, imported proposals and field confirmations",()=>{
  const before=emptyBrandForm(),after={...before,internalNotes:"Nội bộ đổi",notesForAi:"Brief đổi",importedGuideline:"Guideline đổi",logoRules:"never" as const,
    assets:[{id:"logo-new",role:"logo_light" as const}],confirmations:{phone:{status:"confirmed" as const,source:"Khách xác nhận"}}};
  assert.deepEqual(brandFormDiff(before,after).map((field)=>field.key).sort(),["assets","confirmations","importedGuideline","internalNotes","logoRules","notesForAi"].sort());
});

test("a QA-failed AI draft can be reworked automatically with its failed reasons, and only when it failed QA",()=>{
  const db=fixture();try{
    const batch=createStudioBatch(db,mod,{requestId:crypto.randomUUID(),customerId:"a",mode:"ai",prompt:"Viết bài mở cửa",count:1,referenceIds:[]});
    const id=batch.items[0].id;
    assert.throws(()=>createStudioJob(db,mod,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id,rework:true,prompt:""}),denied(409));
    const first=createStudioJob(db,mod,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id,prompt:""});
    completeStudioJob(db,mod,first.id,{items:[{id,title:"Bài",caption:"Chỉ còn 4 ngày.",mediaIds:[]}]});
    db.prepare("UPDATE studio_drafts SET status='qa_failed',qa=? WHERE id=?").run(JSON.stringify({digest:draftDigest(db,id),checks:[{key:"accuracy",passed:false,evidence:"Ngày không có nguồn"},{key:"language",passed:true,evidence:"ok"}]}),id);
    const redo=createStudioJob(db,mod,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id,rework:true,prompt:""});
    const target=(redo.payload.items as Array<{qaFeedback:string[];currentCaption:string}>)[0];
    assert.deepEqual(target.qaFeedback,["accuracy: Ngày không có nguồn"]);assert.equal(target.currentCaption,"Chỉ còn 4 ngày.");
    assert.equal(getStudioBatch(db,mod,batch.id).items[0].status,"waiting_ai");
  }finally{db.close();}
});


test("content uses the active Brand Kit rather than a newer unsaved-for-content revision",()=>{
  const db=fixture();try{
    const active=confirmedInternalProfile(db);
    saveStudioProfile(db,admin,"a",{revision:0,data:active},{useForContent:true});
    saveStudioProfile(db,admin,"a",{revision:1,data:{...active,products:"Unapproved product",internalNotes:"Private"}});
    const batch=createStudioBatch(db,admin,{requestId:crypto.randomUUID(),customerId:"a",mode:"ai",count:1,prompt:"A sourced brief",referenceIds:[]});
    const job=createStudioJob(db,admin,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id});
    assert.equal((job.payload.profile as {products:string}).products,active.products);
    assert.equal("internalNotes" in (job.payload.profile as object),false);
    assert.equal(job.payload.activeRevision,1);
    const analysis=createStudioJob(db,admin,{requestId:crypto.randomUUID(),customerId:"a",kind:"brand_analysis"});
    assert.equal((analysis.payload.profile as {products:string}).products,"Unapproved product");
  }finally{db.close();}
});

test("QA receives the original batch prompt and scoped references",()=>{
  const db=fixture();try{
    const batch=createStudioBatch(db,admin,{requestId:crypto.randomUUID(),customerId:"a",mode:"ai",count:1,prompt:"Opening date confirmed in this brief",referenceIds:[]});
    const job=createStudioJob(db,admin,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id});
    completeStudioJob(db,admin,job.id,{items:[{id:batch.items[0].id,title:"Opening",caption:"Opening soon",mediaIds:[]}]});
    const qa=createStudioJob(db,admin,{requestId:crypto.randomUUID(),customerId:"a",kind:"qa",itemId:batch.items[0].id,prompt:""});
    assert.equal(qa.payload.prompt,batch.prompt);
    assert.deepEqual(qa.payload.references,[]);
    assert.equal(qa.payload.digest,draftDigest(db,batch.items[0].id));
  }finally{db.close();}
});

test("a later failure callback preserves the original diagnostic and emits no duplicate failure",()=>{
  const db=fixture();try{
    const batch=createStudioBatch(db,admin,{requestId:crypto.randomUUID(),customerId:"a",mode:"ai",count:1,prompt:"A sourced brief",referenceIds:[]});
    const job=createStudioJob(db,admin,{requestId:crypto.randomUUID(),customerId:"a",kind:"content",batchId:batch.id});
    failStudioJob(db,admin,job.id,"Original failure");
    failStudioJob(db,admin,job.id,"Later stale callback");
    assert.equal(listStudioJobs(db,admin,"a")[0].error,"Original failure");
    assert.equal(db.prepare("SELECT count(*) AS n FROM studio_events WHERE target=? AND action='job_failed'").get(job.id)!.n,1);
    assert.equal(getStudioBatch(db,admin,batch.id).items[0].error,"Original failure");
  }finally{db.close();}
});

const sample=parseStyleMarkdown(readFileSync(new URL("../../docs/superpowers/plans/2026-12-15-mau-phong-cach-phuc-khanh-digital.md",import.meta.url),"utf8"));
test("Fanpage profile round trip, real sample, input limits and missing evidence",()=>{
  assert.equal(sample.report.sources.length,12);
  assert.deepEqual(parseStyleMarkdown("\uFEFF"+styleMarkdown(sample).replaceAll("\n","\r\n")),sample);
  assert.equal(facebookPage("https://m.facebook.com/profile.php?id=123456&tracking=0"),"https://www.facebook.com/123456");
  for(const url of ["http://facebook.com/example","https://facebook.com/group/posts/123","https://facebook.com/groups","https://example.org/page","https://facebook.com/profile.php"])assert.equal(facebookPage(url),"");
  assert.equal(styleSchema.safeParse({...sample,report:{...sample.report,summary:"Trình bày 5 đến 11 đoạn ngắn và 7 điểm nhấn."}}).success,true);
  for(const change of [{images:0},{posts:31},{posts:0},{sources:["12345_67890"]},{voice:"liên hệ 0900000000"},{voice:"giá 50.000đ"},{voice:"văn bản\n# tiêu đề"},{posts:1,confidence:"Cao",sources:["12345_67890"]}])assert.equal(styleSchema.safeParse({...sample,report:{...sample.report,...change}}).success,false);
  assert.throws(()=>parseStyleMarkdown(styleMarkdown(sample)+"- Không rõ nguồn"));
});
test("Only commissioned CRM can scan, import or restore style. Reference carries no private brief",()=>{
  const db=fixture(),old=process.env.JAVIS_FANPAGES_DIR,root=mkdtempSync(path.join(tmpdir(),"pkd-style-"));
  try{
    process.env.JAVIS_FANPAGES_DIR=path.join(root,"workspace","fanpages");
    const agents=path.join(root,"agents"),file=path.join(agents,"crm-brand-a.md");mkdirSync(agents);
    const scan={mode:"own",url:"https://facebook.com/brand-a"},input={kind:"brand_analysis",customerId:"a",requestId:crypto.randomUUID(),scan};
    assert.throws(()=>createStudioJob(db,mod,input),denied(409));
    writeFileSync(file,"---\ntype: agent\nslug: crm-brand-a\n---\n");
    assert.throws(()=>createStudioJob(db,client,input),denied(403));
    assert.throws(()=>createStudioJob(db,mod,{...input,customerId:"b"}),denied(404));
    assert.throws(()=>createStudioJob(db,mod,{...input,scan:{...scan,url:sample.source}}),denied(409));
    const job=createStudioJob(db,mod,input);assert.equal(job.payload.requesterId,"mod");assert.equal(job.payload.profile,undefined);
    assert.equal(createStudioJob(db,mod,input).id,job.id);
    assert.throws(()=>createStudioJob(db,mod,{...input,requestId:crypto.randomUUID()}),denied(409));
    assert.throws(()=>getStudioJob(db,{...mod,customerIds:[]},job.id),denied(404));
    assert.throws(()=>listStyleJobs(db,mod,"b"),denied(404));
    assert.throws(()=>completeStudioJob(db,mod,job.id,{...sample.report,scope:"brand-b"}));
    const own={...sample,scope:"brand-a",source:facebookPage(scan.url)};
    assert.deepEqual(completeStudioJob(db,admin,job.id,sample.report).result,own);
    assert.equal(listStyleJobs(db,mod,"a").length,1);assert.equal(getStudioProfile(db,mod,"a").revision,0);
    const data=confirmedInternalProfile(db);data.fanpageStyle=sample;
    assert.throws(()=>saveStudioProfile(db,mod,"a",{revision:0,data}),denied(409));
    data.fanpageStyle=own;saveStudioProfile(db,mod,"a",{revision:0,data},{useForContent:true});
    const legacy=JSON.parse(JSON.stringify(data));delete legacy.fanpageStyle;
    assert.throws(()=>saveStudioProfile(db,mod,"a",{revision:1,data:legacy}),denied(409));
    assert.throws(()=>saveStudioProfile(db,mod,"a",{revision:0,data}),denied(409));
    const ref=createStudioJob(db,mod,{...input,requestId:crypto.randomUUID(),scan:{url:sample.source,mode:"reference"}});
    const result=completeStudioJob(db,mod,ref.id,sample.report).result;
    assert.deepEqual(result,{...sample,scope:"reference"});
    data.fanpageStyle=styleSchema.parse(result);saveStudioProfile(db,mod,"a",{revision:1,data},{useForContent:true});
    const markdown=brandProfileMarkdown(data,2);assert.ok(markdown.includes(sample.report.voice));assert.ok(!markdown.includes(sample.report.sources[0]));assert.ok(!markdown.includes(sample.report.summary));
    const restored=saveStudioProfile(db,mod,"a",{revision:2,data:profileVersion(db,mod,"a",1)},{useForContent:true});
    assert.deepEqual(restored.data.fanpageStyle,own);assert.equal(restored.activeRevision,3);
    db.exec("UPDATE customers SET javis_client_slug='brand-a' WHERE id='b'");
    assert.throws(()=>saveStudioProfile(db,mod,"a",{revision:3,data}),denied(409));
  }finally{db.close();if(old===undefined)delete process.env.JAVIS_FANPAGES_DIR;else process.env.JAVIS_FANPAGES_DIR=old;rmSync(root,{recursive:true,force:true});}
});
