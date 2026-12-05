/** Local-only browser acceptance tests. Supply an already installed Playwright module path. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash,randomBytes } from "node:crypto";
import { mkdirSync,writeFileSync,readFileSync,copyFileSync,readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "../src/lib/password.ts";
import sharp from "sharp";

const root=path.resolve("data/qa-browser-"+Date.now()),dbPath=path.join(root,"qa.sqlite"),runtime=path.join(root,"runtime/workspace");
mkdirSync(root,{recursive:true});mkdirSync(path.join(runtime,"fanpages/qa-brand/bai-nhap"),{recursive:true});mkdirSync(path.join(runtime,"tools/approval-ui"),{recursive:true});
writeFileSync(path.join(runtime,"tools/approval-ui/server.py"),"# QA runtime paths only; do not execute\n");
writeFileSync(path.join(runtime,"fanpages/qa-brand/brand-kit.md"),"# Brand QA\n\nGuideline đang dùng trong dữ liệu kiểm thử.\n");
const common={...process.env,LOCAL_DB_PATH:dbPath,JAVIS_FANPAGES_DIR:path.join(runtime,"fanpages"),JAVIS_APPROVAL_SERVER:path.join(runtime,"tools/approval-ui/server.py"),
  SEED_ADMIN_USERNAME:"qa-admin",SEED_ADMIN_PASSWORD:"QA-only-password-2026",DASHBOARD_STUDIO_ENABLED:"1",DASHBOARD_STUDIO_ROLES:"ADMIN,MODERATOR,DIRECTOR",DASHBOARD_STUDIO_BRAND_AUTHORITY:"dashboard",
  DISCORD_CONTENT_REQUESTS_WEBHOOK_URL:"",DISCORD_WORK_REPORT_WEBHOOK_URL:"",TELEGRAM_BOT_TOKEN:"",TELEGRAM_CHAT_ID:"",JAVIS_SYNC_API_KEY:""};
const processes=[],logs=[],checks=[];
const delay=(ms)=>new Promise((r)=>setTimeout(r,ms));
async function start(port,surface,enabled="1"){
  const p=spawn(process.execPath,["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",String(port)],{cwd:process.cwd(),env:{...common,APP_SURFACE:surface,DASHBOARD_STUDIO_ENABLED:enabled},windowsHide:true,stdio:["ignore","pipe","pipe"]});
  processes.push(p);p.stdout.on("data",(chunk)=>logs.push(chunk.toString()));p.stderr.on("data",(chunk)=>logs.push(chunk.toString()));
  const origin="http://127.0.0.1:"+port;
  for(let i=0;i<50;i++){if(p.exitCode!==null)throw new Error("QA server exited: "+logs.slice(-3).join(""));try{if((await fetch(origin+"/login")).ok)return origin;}catch{}await delay(200);}
  throw new Error("QA server did not start.");
}
let browser;
try{
  const origin=await start(3307,"dashboard"),approval=await start(3308,"approval"),disabled=await start(3309,"dashboard","0");
  const login=await fetch(origin+"/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username:"qa-admin",password:"QA-only-password-2026"})});assert.equal(login.status,200);
  const db=new DatabaseSync(dbPath);const now=new Date().toISOString();
  const customer="00000000-0000-4000-8000-000000000010",other="00000000-0000-4000-8000-000000000011";
  db.prepare("INSERT INTO customers(id,code,javis_client_slug,full_name,business_name,phone,fanpage_url,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run(customer,"QA-A","qa-brand","Khách QA","Thương hiệu QA","0900000000","https://facebook.com/qa-brand",now,now);
  db.prepare("INSERT INTO customers(id,code,javis_client_slug,full_name,business_name,phone,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(other,"QA-B","qa-other","Khách B","Brand ngoài quyền","",now,now);
  db.prepare("UPDATE users SET pin_hash=? WHERE username='qa-admin'").run(hashPassword("2749"));
  for(const [id,role,assigned] of [["qa-mod","MODERATOR",customer],["qa-unassigned","MODERATOR",null],["qa-director","DIRECTOR",customer],["qa-client","CUSTOMER",customer]]){
    db.prepare("INSERT INTO users(id,username,password_hash,pin_hash,role,is_active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)").run(id,id,hashPassword("QA-only-password-2026"),hashPassword("2749"),role,now,now);
    if(assigned)db.prepare("INSERT INTO user_fanpage_access(user_id,customer_id) VALUES(?,?)").run(id,assigned);
  }
  function tokenFor(username){const user=db.prepare("SELECT id FROM users WHERE username=?").get(username),token=randomBytes(32).toString("hex");db.prepare("INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"),user.id,"2099-01-01T00:00:00.000Z",now);return token;}
  const adminToken=tokenFor("qa-admin");
  const api=async(body)=>{const response=await fetch(origin+"/api/admin/studio",{method:"POST",headers:{"Content-Type":"application/json",Cookie:"pk_session="+adminToken},body:JSON.stringify(body)});const data=await response.json();assert.equal(response.status>=200&&response.status<300,true,JSON.stringify(data));return data;};
  const {chromium}=await import(pathToFileURL(path.resolve(process.argv[2])).href);
  browser=await chromium.launch({channel:"chrome",headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:1100}});await context.addCookies([{name:"pk_session",value:adminToken,url:origin}]);
  const page=await context.newPage(),consoleErrors=[];page.on("pageerror",(error)=>consoleErrors.push(error.message));
  async function unlock(){await page.getByRole("group",{name:"Bàn phím nhập mã PIN"}).waitFor();for(const digit of "2749")await page.getByRole("button",{name:digit,exact:true}).click();await page.getByRole("group",{name:"Bàn phím nhập mã PIN"}).waitFor({state:"hidden"});await page.waitForSelector('h1:visible');}
  await page.goto(origin+"/dashboard/brand-kit");await page.waitForLoadState("networkidle");await unlock();
  await page.getByRole("button",{name:"Brand cần thao tác"}).click();await page.getByRole("button",{name:/Thương hiệu QA Chưa có hồ sơ/}).click();
  await page.locator("#brand-brandName").waitFor();assert.equal(await page.locator("#brand-brandName").inputValue(),"Thương hiệu QA");
  assert.equal(await page.getByText("Hồ sơ Javis đang áp dụng",{exact:true}).count(),1);
  assert.equal(await page.getByText("Xem hồ sơ cũ",{exact:true}).count(),0);
  assert.equal(await page.getByText("Tìm thương hiệu được phân công",{exact:true}).count(),0);
  assert.equal(await page.getByText("Xác minh",{exact:true}).count(),0);
  assert.equal(await page.getByRole("textbox",{name:/Nguồn xác nhận/}).count(),0);
  await page.locator("#brand-products").fill("Cà phê và trà, dữ liệu QA tổng hợp");
  await page.locator("#brand-tone").fill("Gần gũi, ngắn gọn");
  await page.getByRole("combobox",{name:"Gắn logo lên ảnh",exact:true}).selectOption("never");
  await page.getByLabel("Số bài mỗi tháng (nếu có)",{exact:true}).fill("10");
  await page.locator("#brand-brandType").selectOption("internal");
  assert.equal(await page.getByLabel("Số tháng hợp đồng (nếu có)",{exact:true}).count(),0);
  await page.getByLabel("Kế hoạch nội bộ",{exact:true}).fill("2 bài/ngày, một bài sáng và một bài chiều");
  await page.locator("#brand-brandType").selectOption("customer");
  assert.equal(await page.getByLabel("Số bài mỗi tháng (nếu có)",{exact:true}).inputValue(),"10");
  await page.locator("#brand-brandType").selectOption("internal");
  await page.getByRole("button",{name:"Lưu Brand Kit",exact:true}).click();
  await page.getByText("Đã lưu Brand Kit để dùng cho bài viết mới.",{exact:true}).waitFor();
  await page.getByText("Dashboard và hồ sơ Javis đã đồng bộ phiên bản 1.",{exact:true}).waitFor();
  const currentKit=readFileSync(path.join(runtime,"fanpages/qa-brand/brand-kit.md"),"utf8");
  assert.ok(currentKit.includes("Guideline đang dùng trong dữ liệu kiểm thử."));
  assert.ok(currentKit.includes("<!-- pkd-dashboard-brand-kit:start revision=1"));
  assert.ok(!currentKit.includes("private-internal-note"));
  checks.push("Saving Brand Kit updates the existing Javis file with a managed section, preserves its detailed guidance and shows verified sync status");
  const savedProfile=db.prepare("SELECT * FROM studio_profiles WHERE customer_id=?").get(customer),savedData=JSON.parse(savedProfile.data);
  assert.equal(savedProfile.active_revision,1);assert.equal(savedData.postingPlan,"2 bài/ngày, một bài sáng và một bài chiều");assert.equal(savedData.postsPerMonth,"10");assert.deepEqual(savedData.confirmations,{});
  assert.equal(db.prepare("SELECT count(*) AS n FROM studio_discord").get().n,0,"Existing Brand must not provision Discord");
  assert.equal(db.prepare("SELECT count(*) AS n FROM publishing_slots").get().n,0);
  checks.push("Basic Brand Kit saves without verification, preserves hidden fields, activates for content, and existing Brand creates no Discord request or schedule");
  for(const width of [1440,390])for(const theme of ["light","dark"]){await page.setViewportSize({width,height:width===390?844:1100});await page.evaluate((theme)=>{document.documentElement.dataset.theme=theme;document.documentElement.style.colorScheme=theme;window.scrollTo(0,0);},theme);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),"Horizontal overflow on Brand Kit");await page.screenshot({path:path.join(root,`brand-${width}-${theme}.png`),fullPage:true});}
  const reviewToken=tokenFor("qa-admin");await context.addCookies([{name:"pk_session",value:reviewToken,url:approval}]);
  await page.setViewportSize({width:1440,height:1100});await page.goto(approval+"/review");await page.waitForLoadState("networkidle");await unlock();
  await page.getByRole("button",{name:/Brand ngoài quyền/}).first().click();
  await page.getByRole("button",{name:/Thương hiệu QA/}).last().click();
  await page.getByRole("button",{name:/^Tạo bài$/}).click();
  const composer=page.getByRole("dialog",{name:/Tạo bài cho/});await composer.waitFor();
  assert.equal(await composer.getByRole("button",{name:"Brand cần thao tác"}).count(),0,"Composer uses the Brand already selected in review");
  await composer.getByLabel("Tiêu đề",{exact:true}).fill("Bài thủ công QA");await composer.getByLabel("Nội dung caption",{exact:true}).fill("Nội dung riêng cho thử nghiệm QA trên kho dữ liệu tách biệt.");
  await composer.getByRole("button",{name:"Lưu bản nháp",exact:true}).click();await composer.getByText("Đã lưu từng bài vào kho nháp.",{exact:false}).waitFor();checks.push("Existing review Create button opens manual/AI Composer scoped to selected Brand; manual saves outside review queue");
  assert.equal(db.prepare("SELECT count(*) AS n FROM studio_drafts").get().n,1);assert.equal(db.prepare("SELECT count(*) AS n FROM content_items").get().n,0);
  for(const width of [1440,390])for(const theme of ["light","dark"]){await page.setViewportSize({width,height:width===390?844:1100});await page.evaluate((theme)=>{document.documentElement.dataset.theme=theme;document.documentElement.style.colorScheme=theme;},theme);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),"Horizontal overflow on Composer");await page.screenshot({path:path.join(root,`composer-${width}-${theme}.png`),fullPage:true});}
  await composer.getByRole("button",{name:"AI tạo bài",exact:true}).click();
  await composer.getByLabel("Tạo nhiều bài trong một đợt",{exact:true}).check();
  await composer.getByLabel("Số bài muốn tạo (1-30)",{exact:true}).fill("2");
  await composer.getByLabel("Prompt nội dung",{exact:true}).fill("Hai góc kể chuyện riêng của thương hiệu QA");
  checks.push("Review Composer exposes batch AI prompt, count and reference upload");
  const referenceBytes=await sharp({create:{width:64,height:64,channels:3,background:"#336699"}}).png().toBuffer();
  await composer.getByLabel("Tải Ảnh tham chiếu AI",{exact:true}).setInputFiles([{name:"qa-reference-a.png",mimeType:"image/png",buffer:referenceBytes},{name:"qa-reference-b.png",mimeType:"image/png",buffer:referenceBytes}]);
  await composer.getByRole("button",{name:"Gỡ qa-reference-b.png",exact:true}).waitFor();
  const mediaRowsBeforeRemoval=Number(db.prepare("SELECT count(*) AS n FROM studio_media").get().n);
  await composer.getByRole("button",{name:"Gỡ qa-reference-a.png",exact:true}).click();
  assert.equal(await composer.getByRole("button",{name:"Gỡ qa-reference-a.png",exact:true}).count(),0);
  await composer.getByRole("group",{name:"Ảnh tham chiếu AI",exact:true}).locator("summary").click();
  await composer.getByRole("button",{name:"Chọn qa-reference-a.png",exact:true}).click();
  await composer.getByRole("button",{name:"Gỡ qa-reference-a.png",exact:true}).waitFor();
  assert.equal(Number(db.prepare("SELECT count(*) AS n FROM studio_media").get().n),mediaRowsBeforeRemoval);
  await composer.getByRole("button",{name:"Gỡ qa-reference-b.png",exact:true}).click();
  await composer.getByRole("button",{name:"Gỡ qa-reference-a.png",exact:true}).click();
  checks.push("Real reference uploads have explicit remove buttons, can be selected again from the library and do not delete saved files");
  await composer.getByRole("button",{name:"Đợt mới",exact:true}).click();
  await page.getByRole("button",{name:"Đóng cửa sổ tạo bài"}).click();
  assert.equal((await fetch(origin+"/dashboard/content",{headers:{Cookie:"pk_session="+adminToken},redirect:"manual"})).status,307);
  assert.equal((await fetch(origin+"/api/review/studio",{headers:{Cookie:"pk_session="+adminToken}})).status,404);
  assert.equal((await fetch(approval+"/api/admin/studio",{headers:{Cookie:"pk_session="+adminToken}})).status,404);
  checks.push("Dashboard has no Composer route; Brand and content APIs are separated by host");
  const contentApi=async(body)=>{const response=await fetch(approval+"/api/review/studio",{method:"POST",headers:{"Content-Type":"application/json",Cookie:"pk_session="+adminToken},body:JSON.stringify(body)});const data=await response.json();assert.equal(response.status>=200&&response.status<300,true,JSON.stringify(data));return data;};
  for(const [username,status] of [["qa-mod",200],["qa-director",200],["qa-unassigned",404],["qa-client",403]]){
    const token=tokenFor(username);const response=await fetch(origin+"/api/admin/studio?view=profile&customerId="+customer,{headers:{Cookie:"pk_session="+token}});assert.equal(response.status,status,username);
    assert.equal((await fetch(origin+"/api/admin/studio?view=profile&customerId="+other,{headers:{Cookie:"pk_session="+token}})).status,username==="qa-client"?403:404);
  }checks.push("Live HTTP role/assignment matrix and direct-ID denials");
  const image=await sharp({create:{width:1200,height:1200,channels:3,background:{r:40,g:70,b:120}}}).png().toBuffer();
  const form=new FormData();form.append("file",new Blob([image],{type:"image/png"}),"qa-image.png");
  const uploadResponse=await fetch(approval+"/api/review/studio/media?customerId="+customer+"&role=final",{method:"POST",headers:{Cookie:"pk_session="+adminToken},body:form});
  assert.equal(uploadResponse.status,201);const uploaded=(await uploadResponse.json()).media;checks.push("Real multipart upload and image decode");
  assert.equal((await fetch(approval+"/api/review/studio/media?id="+uploaded.id,{headers:{Cookie:"pk_session="+tokenFor("qa-unassigned")}})).status,404);
  const aiId=crypto.randomUUID(),ai=(await contentApi({action:"create_batch",requestId:aiId,customerId:customer,mode:"ai",prompt:"Hai góc kể chuyện riêng của thương hiệu QA",count:2,referenceIds:[]})).batch;
  const contentJob=crypto.randomUUID(),resultDir=path.join(runtime,"studio-jobs",contentJob),imageDir=path.join(runtime,"fanpages/qa-brand/assets/studio",contentJob);mkdirSync(resultDir,{recursive:true});mkdirSync(imageDir,{recursive:true});writeFileSync(path.join(imageDir,"generated.png"),image);
  const contentPayload={items:ai.items.map((i)=>({id:i.id,version:i.version})),brandSlug:"qa-brand",brandName:"Thương hiệu QA",profile:{},prompt:ai.prompt};
  db.prepare("INSERT INTO studio_jobs(id,customer_id,kind,payload,payload_hash,status,created_by,created_at,updated_at) VALUES(?,?,?,?,?,'queued','qa-admin',?,?)").run(contentJob,customer,"content",JSON.stringify(contentPayload),"test-only",now,now);
  writeFileSync(path.join(resultDir,"result.json"),JSON.stringify({jobId:contentJob,result:{items:[{id:ai.items[0].id,title:"Một câu chuyện QA",caption:"Buổi sáng ghé quán, chọn một chỗ ngồi bên khung cửa và nghe câu chuyện của riêng mình.",images:[`qa-brand/assets/studio/${contentJob}/generated.png`]},{id:ai.items[1].id,error:"Lỗi ảnh giả lập để kiểm tra kết quả từng bài"}]}}));
  await contentApi({action:"refresh_job",id:contentJob});assert.equal(db.prepare("SELECT status FROM studio_drafts WHERE id=?").get(ai.items[0].id).status,"draft");assert.equal(db.prepare("SELECT status FROM studio_drafts WHERE id=?").get(ai.items[1].id).status,"failed");
  const countBefore=Number(db.prepare("SELECT count(*) AS n FROM studio_media").get().n);await contentApi({action:"refresh_job",id:contentJob});assert.equal(Number(db.prepare("SELECT count(*) AS n FROM studio_media").get().n),countBefore);checks.push("Real HTTP/Python result ingestion, exact item IDs, partial failure and duplicate refresh");
  if(process.argv[3]){
    mkdirSync(path.join(runtime,"scripts"),{recursive:true});copyFileSync(path.resolve(process.argv[3]),path.join(runtime,"scripts/check_originality.py"));
    const current=(await (await fetch(origin+"/api/admin/studio?view=profile&customerId="+customer,{headers:{Cookie:"pk_session="+adminToken}})).json()).profile;
    const profile={...current.data,brandType:"internal",postingPlan:"2 bài/ngày, một bài sáng và một bài chiều",minImages:"1",logoRules:"never",planName:"",contractMonths:"",postsPerMonth:"",contractStart:"",address:"Địa chỉ QA",openingHours:"Theo hotline",products:"Dịch vụ QA",pricing:"Không đăng giá",pronouns:"Thương hiệu QA - Anh/Chị",forbiddenWords:"Từ cấm QA",sensitiveInfo:"Thông tin riêng tư",claimLimits:"Không hứa chắc ra đơn"};
    for(const key of ["brandType","postingPlan","brandName","fanpageUrl","phone","address","openingHours","products","pricing","pronouns","forbiddenWords","sensitiveInfo","claimLimits","minImages","logoRules"])profile.confirmations[key]={status:"confirmed",source:"Nguồn QA tổng hợp, không phải khách thật"};
    const internalVersion=(await api({action:"save_brand_kit",customerId:customer,revision:current.revision,data:{...profile,confirmations:{}}})).profile;
    const activeRevision=internalVersion.activeRevision;assert.equal(activeRevision,internalVersion.revision);
    assert.equal(db.prepare("SELECT count(*) AS n FROM publishing_slots").get().n,0);
    checks.push("Real HTTP save uses basic profile without confirmation fields or contract; no scheduling side effect");
    const itemId=ai.items[0].id,draft=db.prepare("SELECT * FROM studio_drafts WHERE id=?").get(itemId),media=JSON.parse(draft.media_ids).map((id)=>[id,db.prepare("SELECT sha256 FROM studio_media WHERE id=?").get(id).sha256]);
    const digest=createHash("sha256").update(JSON.stringify([itemId,draft.title,draft.caption,media,activeRevision])).digest("hex"),qaJob=crypto.randomUUID(),qaDir=path.join(runtime,"studio-jobs",qaJob);mkdirSync(qaDir,{recursive:true});
    db.prepare("INSERT INTO studio_jobs(id,customer_id,kind,payload,payload_hash,status,created_by,created_at,updated_at) VALUES(?,?,?,?,?,'queued','qa-admin',?,?)").run(qaJob,customer,"qa",JSON.stringify({itemId,digest}),"test-only",now,now);
    writeFileSync(path.join(qaDir,"result.json"),JSON.stringify({jobId:qaJob,result:{digest,checks:["accuracy","language","visuals","brand","originality","rights"].map((key)=>({key,passed:true,evidence:"Bằng chứng QA tổng hợp trong bộ thử, không phải bài thật"}))}}));
    await contentApi({action:"refresh_job",id:qaJob});const checked=db.prepare("SELECT status,version,qa FROM studio_drafts WHERE id=?").get(itemId);assert.equal(checked.status,"qa_passed",checked.qa);
    const sent=await contentApi({action:"submit_review",id:itemId,version:checked.version});assert.ok(sent.file.includes(itemId));const output=readFileSync(path.join(runtime,"fanpages",sent.file),"utf8");assert.ok(output.includes('status: "Chờ duyệt"')||output.includes("status: Chờ duyệt"));assert.equal(output.includes("publish_job_id"),false);assert.equal(db.prepare("SELECT status FROM studio_drafts WHERE id=?").get(itemId).status,"in_review");checks.push("Actual originality scanner, stored QA digest and explicit existing-engine review export");
  }
  for(const [username,status] of [["qa-mod",200],["qa-director",200],["qa-unassigned",404],["qa-client",403]]){
    const token=tokenFor(username);const response=await fetch(approval+"/api/review/studio?view=batches&customerId="+customer,{headers:{Cookie:"pk_session="+token}});assert.equal(response.status,status,username);
    assert.equal((await fetch(approval+"/api/review/studio?view=profile&customerId="+customer,{headers:{Cookie:"pk_session="+token}})).status,username==="qa-client"?403:404);
  }
  checks.push("Content API role matrix and profile denial on approval");
  assert.equal((await fetch(approval+"/api/admin/studio",{headers:{Cookie:"pk_session="+adminToken}})).status,404);
  assert.equal((await fetch(disabled+"/api/admin/studio",{headers:{Cookie:"pk_session="+adminToken}})).status,404);
  assert.equal((await fetch(origin+"/api/admin/content/x/decision",{method:"POST",headers:{Cookie:"pk_session="+adminToken,"Content-Type":"application/json"},body:"{}"})).status,404);checks.push("Approval isolation, disabled rollout, publishing API isolation");
  const scheduleWrites=[];
  await page.route("**/api/admin/content/*/schedule",async(route)=>{scheduleWrites.push(route.request().url());await route.abort();});
  const scheduleItem={id:"calendar-qa",code:"QA-LICH",title:"Kiểm tra lịch đầy đủ",caption:"Nội dung dùng riêng cho kiểm tra lịch.",mediaUrls:[],status:"pending_review",rawStatus:"Chờ duyệt",scheduledAt:"2026-12-20T00:30:00.000Z",customerName:"Thương hiệu QA",customerSlug:"qa-brand",customerId:customer,fanpageConnected:true,logoUrl:null,feedback:"",feedbackHistory:"",scheduleError:"",editRequestedByRole:"",postId:"",editable:true,actions:["approve"]};
  await page.route("**/api/admin/content",async(route)=>{assert.equal(route.request().method(),"GET");await route.fulfill({json:{ok:true,items:[scheduleItem]}});});
  await page.goto(approval+"/review");await page.waitForLoadState("networkidle");await unlock();
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:width===390?844:1100});
    await page.getByRole("button",{name:"Chọn ngày trên lịch",exact:true}).click();
    const calendar=page.getByRole("group",{name:"Lịch chọn ngày đăng",exact:true});await calendar.waitFor();await calendar.scrollIntoViewIfNeeded();
    const box=await calendar.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=width,"Calendar stays inside viewport");
    for(const name of ["Tháng trước","Tháng sau","Hôm nay","Đóng"]){const control=calendar.getByRole("button",{name,exact:true});assert.ok(await control.evaluate((element)=>{const r=element.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return Boolean(hit&&element.contains(hit));}),"Calendar control clipped: "+name);}
    await page.screenshot({path:path.join(root,`calendar-${width}.png`),fullPage:true});
    await calendar.getByRole("button",{name:"Chọn ngày 25/12/2026",exact:true}).click();
    assert.equal(await page.locator("#schedule-calendar-qa").inputValue(),"25/12/2026");
  }
  assert.equal(scheduleWrites.length,0);checks.push("Review calendar shows all rows and footer without clipping on desktop/mobile; choosing a date never saves a schedule automatically");
  assert.equal(consoleErrors.length,0,consoleErrors.join("\n"));checks.push("No browser page errors, no horizontal overflow at 390/1440, light/dark screenshots");
  db.close();
  writeFileSync(path.join(root,"report.json"),JSON.stringify({passed:true,checks,screenshots:readdirSync(root).filter((file)=>file.endsWith(".png")).length,consoleErrors},null,2));console.log(JSON.stringify({passed:true,checks,artifactDirectory:root},null,2));
}catch(error){writeFileSync(path.join(root,"failure.txt"),String(error.stack));if(browser){for(const context of browser.contexts())for(const page of context.pages()){await page.screenshot({path:path.join(root,"failure.png"),fullPage:true}).catch(()=>{});writeFileSync(path.join(root,"failure-dom.txt"),await page.locator("body").innerText().catch(()=>""));}}console.error(error);process.exitCode=1;}
finally{if(browser)await browser.close();for(const p of processes)if(p.exitCode===null)p.kill();writeFileSync(path.join(root,"server.log"),logs.join(""));}
