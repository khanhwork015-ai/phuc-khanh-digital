/** Local-only browser acceptance tests. Supply an already installed Playwright module path. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash,randomBytes } from "node:crypto";
import { mkdirSync,writeFileSync,readFileSync,readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "../src/lib/password.ts";
import {styleMarkdown,parseStyleMarkdown} from "../src/lib/fanpage-style.ts";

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
  const origin=await start(3375,"dashboard");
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
  const adminToken=tokenFor("qa-mod");
  const agents=path.resolve(runtime,"../agents");mkdirSync(agents);writeFileSync(path.join(agents,"crm-qa-brand.md"),"---\ntype: agent\nslug: crm-qa-brand\n---\nQA");
  const sample=parseStyleMarkdown(readFileSync("docs/superpowers/plans/2026-12-15-mau-phong-cach-phuc-khanh-digital.md","utf8"));
  const result={...sample,scope:"reference"};
  const jobId=randomBytes(16).toString("hex").replace(/(.{8})(.{4}).(.{3}).(.{3})(.{12})/,"$1-$2-4$3-8$4-$5");
  db.prepare("INSERT INTO studio_jobs(id,customer_id,kind,payload,payload_hash,status,result,created_by,created_at,updated_at) VALUES(?,?,'brand_analysis',?,'test','completed',?,'qa-mod',?,?)").run(jobId,customer,JSON.stringify({brandSlug:"qa-brand",scan:{mode:"reference",url:sample.source}}),JSON.stringify(result),now,now);
  const {chromium}=await import(pathToFileURL(path.resolve(process.argv[2])).href);
  browser=await chromium.launch({channel:"chrome",headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:1100}});await context.addCookies([{name:"pk_session",value:adminToken,url:origin}]);
  const page=await context.newPage(),consoleErrors=[];page.on("pageerror",(error)=>consoleErrors.push(error.message));
  async function unlock(){await page.getByRole("group",{name:"Bàn phím nhập mã PIN"}).waitFor();for(const digit of "2749")await page.getByRole("button",{name:digit,exact:true}).click();await page.getByRole("group",{name:"Bàn phím nhập mã PIN"}).waitFor({state:"hidden"});await page.waitForSelector('h1:visible');}
  page.setDefaultTimeout(6500);
  await page.goto(origin+"/dashboard/brand-kit");await page.waitForLoadState("networkidle");await unlock();
  await page.getByRole("button",{name:"Brand cần thao tác"}).click();await page.getByRole("button",{name:/Thương hiệu QA Chưa có hồ sơ/}).click();
  await page.locator("#brand-brandName").waitFor();assert.equal(await page.locator("#brand-brandName").inputValue(),"Thương hiệu QA");
  const panel=page.locator("fieldset").filter({hasText:"Phân tích Fanpage"}).first();
  const button=name=>page.getByRole("button",{name,exact:true});
  await panel.getByLabel("Link trang cần phân tích").fill("https://facebook.com/groups/123");
  await button("Phân tích").click();await panel.getByText(/Dán link HTTPS/).waitFor();
  const upload=panel.locator('input[type="file"]');
  await upload.setInputFiles({name:"wrong.md",mimeType:"text/markdown",buffer:Buffer.from(styleMarkdown(sample))});
  await panel.getByText(/chính chủ thuộc Brand khác/).waitFor();
  await panel.locator("summary").filter({hasText:"Lần phân tích"}).click();await button("Xem kết quả").click();
  await panel.getByText(result.report.voice,{exact:true}).waitFor();
  const [download]=await Promise.all([page.waitForEvent("download"),button("Tải xuống .md").click()]);
  const downloaded=path.join(root,"download.md");await download.saveAs(downloaded);assert.deepEqual(parseStyleMarkdown(readFileSync(downloaded,"utf8")),result);
  await button("Đóng").click();await upload.setInputFiles(downloaded);await button("Nạp vào Brand Kit").waitFor();
  checks.push("Mod opens fixture result, invalid link and foreign Brand blocked, downloads and reimports identical Markdown");
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:width===390?844:1100});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),"Horizontal overflow at "+width);
    await panel.screenshot({path:path.join(root,"panel-"+width+".png")});
  }
  await button("Nạp vào Brand Kit").click();assert.equal(db.prepare("SELECT count(*) AS n FROM studio_profiles").get().n,0);
  await page.locator("#brand-products").fill("Cà phê và trà");await page.locator("#brand-pronouns").fill("Quán và bạn");
  async function save(n){
    const response=page.waitForResponse(r=>r.url().endsWith("/api/admin/studio")&&r.request().method()==="POST");
    await button("Lưu Brand Kit").click();const r=await response;const saved=await r.json();assert.ok(r.ok(),saved.message);assert.equal(saved.profile.activeRevision,n);assert.equal(saved.profile.data.fanpageStyle?.scope,n===2?undefined:"reference");
    const kit=readFileSync(path.join(runtime,"fanpages/qa-brand/brand-kit.md"),"utf8");assert.ok(kit.includes("Guideline đang dùng"));assert.equal(kit.includes(result.report.voice),n!==2,saved.sync.message);
  }
  await save(1);await panel.locator("summary").filter({hasText:"Trong biểu mẫu"}).click();await button("Bỏ khỏi biểu mẫu").click();await save(2);
  await page.locator("summary").filter({hasText:"Lịch sử thay đổi"}).click();await button("Bản 1").click();await button("Nạp bản này để chỉnh sửa").click();await save(3);
  assert.equal(db.prepare("SELECT count(*) AS n FROM publishing_slots").get().n,0);assert.equal(db.prepare("SELECT count(*) AS n FROM studio_discord").get().n,0);
  checks.push("Save, remove and restore with real local sync, no publish or Discord, 390 and 1440 layout");
  assert.deepEqual(consoleErrors,[]);
  db.close();
  writeFileSync(path.join(root,"report.json"),JSON.stringify({passed:true,checks,screenshots:readdirSync(root).filter((file)=>file.endsWith(".png")).length,consoleErrors},null,2));console.log(JSON.stringify({passed:true,checks,artifactDirectory:root},null,2));
}catch(error){writeFileSync(path.join(root,"failure.txt"),String(error.stack));if(browser){for(const context of browser.contexts())for(const page of context.pages()){await page.screenshot({path:path.join(root,"failure.png"),fullPage:true}).catch(()=>{});writeFileSync(path.join(root,"failure-dom.txt"),await page.locator("body").innerText().catch(()=>""));}}console.error(error);process.exitCode=1;}
finally{if(browser)await browser.close();for(const p of processes)if(p.exitCode===null)p.kill();writeFileSync(path.join(root,"server.log"),logs.join(""));}
