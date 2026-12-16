import { createHash, randomUUID } from "node:crypto";
import { facebookPage,scanSchema,styleSchema,styleGuide,styleMarkdown,type FanpageStyle } from "./fanpage-style.ts";
import { existsSync, lstatSync,readFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { z } from "zod";
import type { UserRole } from "../db/types.ts";
import { canEditCustomer } from "./fanpage-access.ts";
import { parseStudioBrandKit } from "./javis-markdown.ts";
import { videoTargetsSchema, batchSchema, brandFormSchema, basicBrandSections, brandTypeLabels, emptyBrandForm, qaKeys, qaResultSchema, type BrandForm, type QaResult } from "./studio-schema.ts";

export type StudioActor = {id:string;username:string;role:UserRole;customerIds:string[];studioService?:boolean};
export class StudioError extends Error { status:number; constructor(message:string,status=400){super(message);this.status=status;} }
export function migrateDashboardStudio(db:DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS studio_profiles(customer_id TEXT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, data TEXT NOT NULL, active_revision INTEGER, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS studio_profile_versions(customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,data TEXT NOT NULL,actor TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(customer_id,revision));
    CREATE TABLE IF NOT EXISTS studio_video_targets(draft_id TEXT PRIMARY KEY REFERENCES studio_drafts(id) ON DELETE CASCADE, targets TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS studio_media(id TEXT PRIMARY KEY,customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    role TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,storage_name TEXT NOT NULL,
    width INTEGER,height INTEGER,created_by TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS studio_media_customer ON studio_media(customer_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS studio_batches(id TEXT PRIMARY KEY,customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,payload_hash TEXT NOT NULL,prompt TEXT NOT NULL,reference_ids TEXT NOT NULL,created_by TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS studio_batch_customer ON studio_batches(customer_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS studio_drafts(id TEXT PRIMARY KEY,batch_id TEXT NOT NULL REFERENCES studio_batches(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL,title TEXT NOT NULL,caption TEXT NOT NULL,media_ids TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,
    qa TEXT,error TEXT NOT NULL DEFAULT '',review_file TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL,UNIQUE(batch_id,item_key));
    CREATE TABLE IF NOT EXISTS studio_jobs(id TEXT PRIMARY KEY,customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,payload TEXT NOT NULL,payload_hash TEXT NOT NULL,status TEXT NOT NULL,engine_id TEXT NOT NULL DEFAULT '',
    result TEXT,error TEXT NOT NULL DEFAULT '',created_by TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS studio_jobs_customer ON studio_jobs(customer_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS studio_events(id INTEGER PRIMARY KEY AUTOINCREMENT,customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS studio_discord(customer_id TEXT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',category_id TEXT NOT NULL DEFAULT '',category_name TEXT NOT NULL DEFAULT '',
    channels TEXT NOT NULL DEFAULT '{}',pending_name TEXT NOT NULL DEFAULT '',uncertain INTEGER NOT NULL DEFAULT 0,
    attempt_id TEXT NOT NULL DEFAULT '',lease_until TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS studio_discord_name ON studio_discord(category_name) WHERE category_name<>'';
    CREATE UNIQUE INDEX IF NOT EXISTS studio_discord_category ON studio_discord(category_id) WHERE category_id<>'';`);
}
function hash(value:unknown){return createHash("sha256").update(JSON.stringify(value)).digest("hex");}
function transaction<T>(db:DatabaseSync,fn:()=>T):T {db.exec("BEGIN IMMEDIATE");try{const result=fn();db.exec("COMMIT");return result;}catch(error){if(db.isTransaction)db.exec("ROLLBACK");throw error;}}
function event(db:DatabaseSync,actor:StudioActor,customerId:string,action:string,target:string){db.prepare("INSERT INTO studio_events(customer_id,actor,action,target,created_at) VALUES(?,?,?,?,?)").run(customerId,actor.username,action,target,new Date().toISOString());}
export function studioCustomer(db:DatabaseSync,actor:StudioActor,id:string){
  if(actor.role==="CUSTOMER")throw new StudioError("Chức năng chỉ dành cho nội bộ.",403);
  if(!canEditCustomer(actor,id))throw new StudioError("Không tìm thấy Brand được phân công.",404);
  const row=db.prepare("SELECT id,business_name AS name,phone,full_name AS contactName,fanpage_url AS fanpageUrl,javis_client_slug AS slug,plan FROM customers WHERE id=?").get(id) as
    {id:string;name:string;phone:string;contactName:string;fanpageUrl:string|null;slug:string|null;plan:string}|undefined;
  if(!row)throw new StudioError("Không tìm thấy Brand được phân công.",404);return row;
}
export function validateStyleTarget(db:DatabaseSync,customer:ReturnType<typeof studioCustomer>,style:Pick<FanpageStyle,"scope"|"source">){
  const slug=customer.slug;
  if(!slug||!/^[a-z0-9][a-z0-9-]*$/.test(slug)||slug==="reference"||
      db.prepare("SELECT count(*) AS n FROM customers WHERE javis_client_slug=? COLLATE NOCASE").get(slug)?.n!==1)
    throw new StudioError("Không xác định được CRM duy nhất của Brand.",409);
  if(style.scope!=="reference"&&style.scope!==slug)throw new StudioError("Hồ sơ thuộc Brand khác. Hãy phân tích lại ở chế độ tham khảo.",409);
  const root=process.env.JAVIS_FANPAGES_DIR?.trim();
  if(!root)throw new StudioError("Chưa kết nối thư mục Javis.",409);
  const agents=path.resolve(root,"..","..","agents"),file=path.join(agents,"crm-"+slug+".md");
  try{
    if(lstatSync(agents).isSymbolicLink()||!lstatSync(file).isFile()||lstatSync(file).size>512000)throw new Error();
    const header=readFileSync(file,"utf8").match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]||"";
    if(header.match(/^type:.*$/gm)?.join()!=="type: agent"||header.match(/^slug:.*$/gm)?.join()!=="slug: crm-"+slug)throw new Error();
  }catch{throw new StudioError("Cần Cộng sự crm-"+slug+" hợp lệ. Đã dừng để tránh giao nhầm.",409);}
  if(style.scope==="reference")return;
  const links=(customer.fanpageUrl||"").split(/\s+/);
  const fileName=path.join(root,slug,"ket-noi.md");
  if(existsSync(fileName)&&lstatSync(fileName).isFile()&&lstatSync(fileName).size<=1024*1024){
    const connection=readFileSync(fileName,"utf8");
    const id=connection.match(/^page_id:\s*["']?(\d{5,24})/m)?.[1];
    if(id)links.push("https://www.facebook.com/"+id);
    links.push(...parseStudioBrandKit("",connection).fanpageUrls);
  }
  if(!links.map(facebookPage).includes(style.source))throw new StudioError("Trang chưa khớp kết nối của Brand. Chọn trang tham khảo hoặc kiểm tra lại liên kết.",409);
}
export function listStudioBrands(db:DatabaseSync,actor:StudioActor){
  if(actor.role==="CUSTOMER")throw new StudioError("Chức năng chỉ dành cho nội bộ.",403);
  const args:SQLInputValue[]=actor.role==="ADMIN"?[]:[actor.id];
  return db.prepare(`SELECT c.id,c.business_name AS name,c.javis_client_slug AS slug,p.revision,p.active_revision AS activeRevision,p.updated_at AS updatedAt
    FROM customers c LEFT JOIN studio_profiles p ON p.customer_id=c.id ${actor.role==="ADMIN"?"":"WHERE EXISTS(SELECT 1 FROM user_fanpage_access a WHERE a.customer_id=c.id AND a.user_id=?)"}
    ORDER BY c.business_name LIMIT 500`).all(...args) as Array<{id:string;name:string;slug:string|null;revision:number|null;activeRevision:number|null;updatedAt:string|null}>;
}
export type StudioProfile = {customerId:string;revision:number;activeRevision:number|null;data:BrandForm;versions:Array<{revision:number;actor:string;createdAt:string}>};
function isPlaceholderPhone(value: string | null | undefined): boolean {
  const v = (value || "").trim();
  return !v || /^0{8,}$/.test(v.replace(/\s+/g, "")) || /chưa cập nhật|chưa có/i.test(v);
}

export function buildJavisPrefill(db:DatabaseSync,customer:ReturnType<typeof studioCustomer>):BrandForm {
  const data=emptyBrandForm();
  Object.assign(data,{
    brandType:customer.slug==="phuc-khanh-digital"||customer.slug==="phuc-khanh-studio"?"internal":"customer",
    brandName:customer.name,
    phone:isPlaceholderPhone(customer.phone)?"":customer.phone,
    contactName:customer.contactName===customer.slug?"":customer.contactName,
    fanpageUrl:customer.fanpageUrl||"",
    planName:customer.plan,
  });
  const assets=db.prepare("SELECT metadata FROM brand_assets WHERE customer_id=? ORDER BY updated_at DESC").all(customer.id);
  for(const asset of assets){
    let meta:Record<string,unknown>;try{meta=JSON.parse(String(asset.metadata||"{}"));}catch{continue;}
    for(const [from,to] of [["content","importedGuideline"],["hotline","phone"],["address","address"],["pronouns","pronouns"],["tone","tone"],["style","writingStyle"]] as const){
      if(typeof meta[from]==="string"){
        const val=String(meta[from]);
        if(to==="phone" && isPlaceholderPhone(val))continue;
        if(!data[to] || to==="phone") data[to]=val;
      }
    }
    if(!data.forbiddenWords && Array.isArray(meta.avoidWords))data.forbiddenWords=meta.avoidWords.filter((s)=>typeof s==="string").join("\n");
    if(!data.primaryColor && Array.isArray(meta.colors)){
      const colors=meta.colors.filter((c):c is string=>typeof c==="string"&&/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(c));
      [data.primaryColor,data.secondaryColor,data.accentColor]=[colors[0]||"",colors[1]||"",colors[2]||""];
    }
    if(!data.pricing && Array.isArray(meta.pricingLines))data.pricing=meta.pricingLines.map((line:unknown)=>{
      if(!line || typeof line!=="object")return "";const l=line as Record<string,unknown>;return `${String(l.name||"")} | ${String(l.price||"")}`;
    }).filter(Boolean).join("\n");
  }

  const fanpagesDir=process.env.JAVIS_FANPAGES_DIR?.trim();
  if(fanpagesDir && customer.slug && /^[a-zA-Z0-9_-]+$/.test(customer.slug)){
    const bkPath=path.join(fanpagesDir,customer.slug,"brand-kit.md");
    const knPath=path.join(fanpagesDir,customer.slug,"ket-noi.md");
    const bkText=existsSync(bkPath)?readFileSync(bkPath,"utf8"):"";
    const knText=existsSync(knPath)?readFileSync(knPath,"utf8"):"";
    if(bkText || knText){
      const parsed=parseStudioBrandKit(bkText,knText);
      const urls=Array.from(new Set([...data.fanpageUrl.split(/\r?\n/).map((s)=>s.trim()).filter(Boolean),...parsed.fanpageUrls]));
      if(urls.length)data.fanpageUrl=urls.join("\n");
      if(!data.products && parsed.products)data.products=parsed.products;
      if(parsed.pronouns)data.pronouns=parsed.pronouns;
      if(parsed.tone)data.tone=parsed.tone;
      if(parsed.avoidWords.length)data.forbiddenWords=parsed.avoidWords.join("\n");
      if(parsed.hotline && isPlaceholderPhone(data.phone))data.phone=parsed.hotline;
      if(parsed.minImages)data.minImages=parsed.minImages;
      data.logoRules="always";
      if(!data.primaryColor && bkText){
        const hexes=Array.from(new Set((bkText.match(/#[0-9a-fA-F]{6}\b/g)||[]).map((c)=>c.toUpperCase())));
        [data.primaryColor,data.secondaryColor,data.accentColor]=[hexes[0]||"",hexes[1]||"",hexes[2]||""];
      }
      if(!data.importedGuideline && bkText)data.importedGuideline=bkText.slice(0,24000);
    }
  }

  for(const role of ["avatar","logo_light","logo_dark"] as const){
    const media=db.prepare("SELECT id FROM studio_media WHERE customer_id=? AND role=? ORDER BY created_at DESC LIMIT 1").get(customer.id,role) as {id:string}|undefined;
    if(media)data.assets.push({id:media.id,role});
  }

  if(!data.pronouns)data.pronouns=customer.name+" - Anh/Chị";
  if(!data.minImages)data.minImages="1";
  if(!data.logoRules)data.logoRules="always";
  return data;
}

function prefill(db:DatabaseSync,customer:ReturnType<typeof studioCustomer>):BrandForm {
  return buildJavisPrefill(db,customer);
}
export function getStudioProfile(db:DatabaseSync,actor:StudioActor,customerId:string):StudioProfile{
  const customer=studioCustomer(db,actor,customerId);
  const row=db.prepare("SELECT revision,active_revision AS activeRevision,data FROM studio_profiles WHERE customer_id=?").get(customerId) as {revision:number;activeRevision:number|null;data:string}|undefined;
  return {customerId,revision:row?.revision??0,activeRevision:row?.activeRevision??null,data:row?brandFormSchema.parse(JSON.parse(row.data)):prefill(db,customer),
    versions:db.prepare("SELECT revision,actor,created_at AS createdAt FROM studio_profile_versions WHERE customer_id=? ORDER BY revision DESC LIMIT 50").all(customerId) as StudioProfile["versions"]};
}
export function profileVersion(db:DatabaseSync,actor:StudioActor,customerId:string,revision:number):BrandForm{
  studioCustomer(db,actor,customerId);const row=db.prepare("SELECT data FROM studio_profile_versions WHERE customer_id=? AND revision=?").get(customerId,revision);
  if(!row)throw new StudioError("Không tìm thấy phiên bản.",404);return brandFormSchema.parse(JSON.parse(String(row.data)));
}
const missingFieldLabels:Record<string,string>={
  brandName:"Tên thương hiệu",
  products:"Sản phẩm / dịch vụ chính",
  pronouns:"Cách xưng hô",
  minImages:"Số ảnh tối thiểu mỗi bài",
  logoRules:"Gắn logo lên ảnh",
  logo:"Logo (nền sáng/tối)",
};
function formatMissingFields(missing:string[]):string{
  return missing.map((key)=>missingFieldLabels[key]||key).join(", ");
}
export function missingBrandFields(data:BrandForm):string[]{
  const required: Array<keyof BrandForm>=["brandName","products","pronouns"];
  const missing=required.filter((key)=>!String(data[key]).trim()).map(String);
  return missing;
}
export function activateStudioProfile(db:DatabaseSync,actor:StudioActor,customerId:string,revision:number){
  return transaction(db,()=>{
    const profile=getStudioProfile(db,actor,customerId);
    if(profile.revision!==revision || !revision)throw new StudioError("Hồ sơ đã thay đổi, cần lưu và kiểm tra lại.",409);
    if(profile.data.fanpageStyle)validateStyleTarget(db,studioCustomer(db,actor,customerId),profile.data.fanpageStyle);
    const missing=missingBrandFields(profile.data);if(missing.length)throw new StudioError("Cần bổ sung thông tin cơ bản: "+formatMissingFields(missing),409);
    for(const asset of profile.data.assets)assertStudioMedia(db,customerId,[asset.id],[asset.role]);
    db.prepare("UPDATE studio_profiles SET active_revision=?,updated_by=?,updated_at=? WHERE customer_id=?").run(revision,actor.username,new Date().toISOString(),customerId);
    event(db,actor,customerId,"profile_activated",String(revision));return getStudioProfile(db,actor,customerId);
  });
}
export function brandProfileMarkdown(data:BrandForm,revision:number):string{
  const forbidden=data.forbiddenWords.split(/[\n,;]+/).map((s)=>s.trim()).filter(Boolean);
  const lines=["---","type: brand-kit",`dashboard_revision: ${revision}`,"data_origin: dashboard-form","forbidden_words_status: nhập từ Dashboard",`forbidden_words: ${JSON.stringify(forbidden)}`,"---","","# Brand Kit: "+data.brandName,"","Thông tin do người vận hành nhập. Mục còn trống không được AI tự suy đoán."];
  for(const section of basicBrandSections(data)){lines.push("",`## ${section.label}`);for(const field of section.fields){const value=field.key==="brandType"?brandTypeLabels[data.brandType||"customer"]:data[field.key];if(typeof value!=="string"||!value)continue;
    lines.push("",`### ${field.label}`,value);}}
  if(data.brandType==="internal"&&data.postingPlan)lines.push("","## Kế hoạch nội bộ",data.postingPlan);
  lines.push("","## Quy tắc logo",data.logoRules,"","## Tài sản đã đăng ký",...data.assets.map((a)=>`- ${a.role}: ${a.id}`));
  if(data.notesForAi)lines.push("","## Chỉ dẫn thêm cho cộng sự",data.notesForAi);
  if(data.fanpageStyle)lines.push("",styleGuide(data.fanpageStyle));
  if(data.importedGuideline)lines.push("","## Tài liệu gốc để đối chiếu",data.importedGuideline);
  return lines.join("\n")+"\n";
}
export function assertStudioMedia(db:DatabaseSync,customerId:string,ids:string[],roles?:string[]){
  if(new Set(ids).size!==ids.length)throw new StudioError("Tệp bị lặp trong cùng danh sách.");
  return ids.map((id)=>{const media=db.prepare("SELECT * FROM studio_media WHERE id=? AND customer_id=?").get(id,customerId) as StudioMedia|undefined;
    if(!media || roles && !roles.includes(media.role))throw new StudioError("Tệp không thuộc Brand hoặc sai vai trò.",400);return media;});
}
export function saveStudioProfile(db:DatabaseSync,actor:StudioActor,customerId:string,raw:unknown,options:{useForContent?:boolean;provisionDiscord?:boolean}={}):StudioProfile{
  studioCustomer(db,actor,customerId);const input=z.object({revision:z.number().int().min(0),data:brandFormSchema}).strict().parse(raw);
  if(options.useForContent){const missing=missingBrandFields(input.data);if(missing.length)throw new StudioError("Cần bổ sung thông tin cơ bản: "+formatMissingFields(missing),409);}
  for(const asset of input.data.assets)assertStudioMedia(db,customerId,[asset.id],[asset.role]);
  transaction(db,()=>{
    if(input.data.fanpageStyle)validateStyleTarget(db,studioCustomer(db,actor,customerId),input.data.fanpageStyle);
    const current=db.prepare("SELECT revision,json_extract(data,'$.fanpageStyle') AS style FROM studio_profiles WHERE customer_id=?").get(customerId);
    if(current?.style && !Object.hasOwn((raw as {data:object}).data,"fanpageStyle"))throw new StudioError("Phiên bản biểu mẫu cũ. Tải lại để giữ hồ sơ phong cách.",409);
    if(Number(current?.revision??0)!==input.revision)throw new StudioError("Hồ sơ đã thay đổi. Tải lại và đối chiếu trước khi lưu.",409);
    const revision=input.revision+1,now=new Date().toISOString(),data=JSON.stringify(input.data);
    db.prepare(`INSERT INTO studio_profiles(customer_id,revision,data,updated_by,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(customer_id) DO UPDATE SET revision=excluded.revision,data=excluded.data,updated_by=excluded.updated_by,updated_at=excluded.updated_at`).run(customerId,revision,data,actor.username,now);
    db.prepare("INSERT INTO studio_profile_versions(customer_id,revision,data,actor,created_at) VALUES(?,?,?,?,?)").run(customerId,revision,data,actor.username,now);
    event(db,actor,customerId,"profile_saved",String(revision));
    if(input.data.fanpageStyle)event(db,actor,customerId,"fanpage_style_saved",revision+":"+createHash("sha256").update(styleMarkdown(input.data.fanpageStyle)).digest("hex"));
    if(options.useForContent){db.prepare("UPDATE studio_profiles SET active_revision=? WHERE customer_id=?").run(revision,customerId);event(db,actor,customerId,"profile_activated",String(revision));}
    if(options.provisionDiscord)db.prepare("INSERT OR IGNORE INTO studio_discord(customer_id,updated_at) VALUES(?,?)").run(customerId,now);
  });return getStudioProfile(db,actor,customerId);
}
export function studioDiscordState(db:DatabaseSync,actor:StudioActor,customerId:string){
  studioCustomer(db,actor,customerId);
  const row=db.prepare("SELECT status,category_id AS categoryId,category_name AS categoryName,error FROM studio_discord WHERE customer_id=?").get(customerId);
  return row||null;
}
export type StudioMedia={id:string;customer_id:string;role:string;name:string;mime:string;size:number;sha256:string;storage_name:string;width:number|null;height:number|null;created_at:string};
function validatePostMedia(db:DatabaseSync,customerId:string,ids:string[],targets?:string[]){
  const files=assertStudioMedia(db,customerId,ids,["final"]);
  const video=files.some(file=>file.mime==="video/mp4");
  if(video!==Boolean(targets)||(video&&ids.length!==1))throw new StudioError("Bài video cần đúng một tệp MP4 và nơi đăng. Không ghép chung với ảnh.");
}
export type StudioDraft={videoTargets?:string[];id:string;batchId:string;key:string;title:string;caption:string;mediaIds:string[];status:string;version:number;qa:QaResult|null;error:string;reviewFile:string};
export type StudioBatch={id:string;customerId:string;mode:string;prompt:string;referenceIds:string[];createdAt:string;items:StudioDraft[]};
const draftSelect="SELECT (SELECT targets FROM studio_video_targets WHERE draft_id=studio_drafts.id) AS videoTargets,id,batch_id AS batchId,item_key AS key,title,caption,media_ids AS mediaIds,status,version,qa,error,review_file AS reviewFile FROM studio_drafts";
function presentDraft(row:Record<string,unknown>):StudioDraft{return {...row,videoTargets:row.videoTargets?JSON.parse(String(row.videoTargets)):undefined,mediaIds:JSON.parse(String(row.mediaIds)),qa:row.qa?JSON.parse(String(row.qa)):null} as StudioDraft;}
function ownDraft(db:DatabaseSync,actor:StudioActor,id:string){const row=db.prepare(draftSelect+" WHERE id=?").get(id);if(!row)throw new StudioError("Không tìm thấy bài nháp.",404);
  const batch=db.prepare("SELECT customer_id AS customerId FROM studio_batches WHERE id=?").get(String(row.batchId))!;
  studioCustomer(db,actor,String(batch.customerId));return {item:presentDraft(row),customerId:String(batch.customerId)};}
export function getStudioBatch(db:DatabaseSync,actor:StudioActor,id:string):StudioBatch{
  const row=db.prepare("SELECT id,customer_id AS customerId,mode,prompt,reference_ids AS referenceIds,created_at AS createdAt FROM studio_batches WHERE id=?").get(id);
  if(!row)throw new StudioError("Không tìm thấy đợt tạo bài.",404);studioCustomer(db,actor,String(row.customerId));
  return {...row,referenceIds:JSON.parse(String(row.referenceIds)),items:db.prepare(draftSelect+" WHERE batch_id=? ORDER BY rowid").all(id).map(presentDraft)} as StudioBatch;
}
export function listStudioBatches(db:DatabaseSync,actor:StudioActor,customerId:string){studioCustomer(db,actor,customerId);return db.prepare("SELECT id,mode,prompt,created_at AS createdAt FROM studio_batches WHERE customer_id=? ORDER BY created_at DESC LIMIT 30").all(customerId);}
export function createStudioBatch(db:DatabaseSync,actor:StudioActor,raw:unknown):StudioBatch{
  const input=batchSchema.parse(raw);studioCustomer(db,actor,input.customerId);const payloadHash=hash(input);
  transaction(db,()=>{
    const existing=db.prepare("SELECT payload_hash AS hash FROM studio_batches WHERE id=?").get(input.requestId);
    if(existing){if(existing.hash!==payloadHash)throw new StudioError("Mã đợt đã dùng cho nội dung khác.",409);return;}
    assertStudioMedia(db,input.customerId,input.referenceIds,["reference","document"]);
    if(input.mode==="manual")for(const item of input.posts)validatePostMedia(db,input.customerId,item.mediaIds,item.videoTargets);
    const now=new Date().toISOString();
    db.prepare("INSERT INTO studio_batches(id,customer_id,mode,payload_hash,prompt,reference_ids,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)").run(input.requestId,input.customerId,input.mode,payloadHash,input.prompt,JSON.stringify(input.referenceIds),actor.username,now);
    const items=input.mode==="manual"?input.posts:Array.from({length:input.count},()=>({key:randomUUID(),title:"",caption:"",mediaIds:[]}));
    for(const item of items){
      const draftId=randomUUID();
      db.prepare("INSERT INTO studio_drafts(id,batch_id,item_key,title,caption,media_ids,status,updated_at) VALUES(?,?,?,?,?,?,?,?)")
      .run(draftId,input.requestId,item.key,item.title,item.caption,JSON.stringify(item.mediaIds),input.mode==="manual"?"draft":"waiting_ai",now);
      if("videoTargets" in item && item.videoTargets)db.prepare("INSERT INTO studio_video_targets VALUES(?,?)").run(draftId,JSON.stringify(item.videoTargets));
    }
    event(db,actor,input.customerId,"batch_created",input.requestId);
  });return getStudioBatch(db,actor,input.requestId);
}
export function updateStudioDraft(db:DatabaseSync,actor:StudioActor,id:string,raw:unknown){
  const input=z.object({videoTargets:videoTargetsSchema,version:z.number().int().positive(),title:z.string().trim().min(1).max(240),caption:z.string().min(1).max(20000),mediaIds:z.array(z.string().max(160)).max(10)}).strict().parse(raw);
  return transaction(db,()=>{const {item,customerId}=ownDraft(db,actor,id);
    if(item.version!==input.version || !["draft","failed","qa_failed","qa_passed"].includes(item.status))throw new StudioError("Bài đang được xử lý hoặc đã thay đổi. Tải lại trước khi sửa.",409);
    validatePostMedia(db,customerId,input.mediaIds,input.videoTargets);
    if(input.videoTargets)db.prepare("INSERT OR REPLACE INTO studio_video_targets VALUES(?,?)").run(id,JSON.stringify(input.videoTargets));
    else db.prepare("DELETE FROM studio_video_targets WHERE draft_id=?").run(id);
    db.prepare("UPDATE studio_drafts SET title=?,caption=?,media_ids=?,status='draft',qa=NULL,error='',version=version+1,updated_at=? WHERE id=?")
      .run(input.title,input.caption,JSON.stringify(input.mediaIds),new Date().toISOString(),id);event(db,actor,customerId,"draft_saved",id);
    return ownDraft(db,actor,id).item;
  });
}
export function draftDigest(db:DatabaseSync,id:string):string{
  const row=db.prepare(`SELECT d.title,d.caption,d.media_ids,b.customer_id FROM studio_drafts d JOIN studio_batches b ON b.id=d.batch_id WHERE d.id=?`).get(id);
  if(!row)throw new StudioError("Không tìm thấy bài nháp.",404);
  const media=assertStudioMedia(db,String(row.customer_id),JSON.parse(String(row.media_ids)),["final"]);
  const profile=db.prepare("SELECT active_revision FROM studio_profiles WHERE customer_id=?").get(String(row.customer_id));
  const video=db.prepare("SELECT targets FROM studio_video_targets WHERE draft_id=?").get(id);
  return hash([id,row.title,row.caption,media.map((m)=>[m.id,m.sha256]),profile?.active_revision??null,...(video?[JSON.parse(String(video.targets))]:[])]);
}
export function saveQaResult(db:DatabaseSync,actor:StudioActor,id:string,raw:unknown){
  const {item,customerId}=ownDraft(db,actor,id);
  if(!["draft","qa_failed","qa_passed"].includes(item.status))throw new StudioError("Bài đã bàn giao hoặc đang xử lý; không thay kết quả QA.",409);
  if(!raw || typeof raw!=="object" || (raw as {digest?:unknown}).digest!==draftDigest(db,id))throw new StudioError("Kết quả QA không còn khớp nội dung hoặc Brand Kit.",409);
  const result=qaResultSchema.parse(raw);if(new Set(result.checks.map((c)=>c.key)).size!==qaKeys.length)throw new StudioError("Thiếu hoặc lặp tiêu chí QA.");
  const passed=result.checks.every((c)=>c.passed);
  db.prepare("UPDATE studio_drafts SET qa=?,status=?,version=version+1,updated_at=? WHERE id=?").run(JSON.stringify(result),passed?"qa_passed":"qa_failed",new Date().toISOString(),id);
  event(db,actor,customerId,passed?"qa_passed":"qa_failed",id);
}
export function submitQaDraft(db:DatabaseSync,actor:StudioActor,id:string,raw:unknown){
  const input=z.object({version:z.number().int().positive()}).strict().parse(raw);const {item,customerId}=ownDraft(db,actor,id);
  if(item.version!==input.version || !["qa_passed","submitting_review"].includes(item.status) || !item.qa || item.qa.digest!==draftDigest(db,id) || !item.qa.checks.every((c)=>c.passed))throw new StudioError("Bài chưa đạt QA hoặc đã thay đổi. Chạy QA trước khi gửi duyệt.",409);
  return {item,customerId};
}
export function markStudioSubmitted(db:DatabaseSync,actor:StudioActor,id:string,file:string){const {customerId}=ownDraft(db,actor,id);const updated=db.prepare("UPDATE studio_drafts SET status='in_review',review_file=?,version=version+1,updated_at=? WHERE id=? AND status!='in_review'").run(file,new Date().toISOString(),id);if(updated.changes)event(db,actor,customerId,"sent_to_review",id);}
export type StudioJob={id:string;customerId:string;kind:string;payload:Record<string,unknown>;status:string;engineId:string;result:unknown;error:string;createdAt:string};
export function getStudioJob(db:DatabaseSync,actor:StudioActor,id:string):StudioJob{
  const row=db.prepare("SELECT id,customer_id AS customerId,kind,payload,status,engine_id AS engineId,result,error,created_at AS createdAt FROM studio_jobs WHERE id=?").get(id);
  if(!row)throw new StudioError("Không tìm thấy yêu cầu.",404);studioCustomer(db,actor,String(row.customerId));
  return {...row,payload:JSON.parse(String(row.payload)),result:row.result?JSON.parse(String(row.result)):null} as StudioJob;
}
export function listStyleJobs(db:DatabaseSync,actor:StudioActor,customerId:string){
  const {slug}=studioCustomer(db,actor,customerId);
  return db.prepare("SELECT id,status,error,created_at AS createdAt,json_extract(payload,'$.scan.url') AS url FROM studio_jobs WHERE customer_id=? AND kind='brand_analysis' AND json_extract(payload,'$.brandSlug')=? AND json_extract(payload,'$.scan.url') IS NOT NULL ORDER BY created_at DESC LIMIT 10").all(customerId,slug);
}
export function listStudioJobs(db:DatabaseSync,actor:StudioActor,customerId:string){studioCustomer(db,actor,customerId);return db.prepare("SELECT j.id,j.kind,j.status,j.error,j.created_at AS createdAt,json_extract(j.payload,'$.itemId') AS itemId,COALESCE(json_extract(j.payload,'$.batchId'),(SELECT d.batch_id FROM studio_drafts d WHERE d.id=json_extract(j.payload,'$.itemId'))) AS batchId FROM studio_jobs j WHERE j.customer_id=? ORDER BY j.created_at DESC LIMIT 60").all(customerId);}
export function createStudioJob(db:DatabaseSync,actor:StudioActor,raw:unknown):StudioJob{
  const input=z.object({requestId:z.string().uuid(),customerId:z.string().min(1).max(160),kind:z.enum(["brand_analysis","content","qa"]),scan:scanSchema.optional(),batchId:z.string().uuid().optional(),itemId:z.string().uuid().optional(),rework:z.boolean().optional(),prompt:z.string().max(20000).default("")}).strict().parse(raw);
  if(input.scan&&(input.kind!=="brand_analysis"||input.batchId||input.itemId||input.rework!==undefined||input.prompt))throw new StudioError("Yêu cầu phân tích không hợp lệ.");
  const customer=studioCustomer(db,actor,input.customerId);if(!customer.slug)throw new StudioError("Brand chưa có mã Javis.",409);
  transaction(db,()=>{
    const existing=db.prepare("SELECT payload_hash FROM studio_jobs WHERE id=?").get(input.requestId);
    if(existing){if(existing.payload_hash!==hash(input))throw new StudioError("Mã yêu cầu đã dùng cho nội dung khác.",409);return;}
    if(input.kind!=="content"){
      const active=db.prepare("SELECT payload FROM studio_jobs WHERE customer_id=? AND kind=? AND status IN ('created','submitting','queued','running','unknown')").all(input.customerId,input.kind);
      if(active.some((row)=>input.kind==="brand_analysis" || (JSON.parse(String(row.payload)) as {itemId?:string}).itemId===input.itemId))throw new StudioError("Đã có yêu cầu tương ứng chưa kết thúc. Kiểm tra lại tiến độ trước khi gửi mới.",409);
    }
    const recent=Number(db.prepare("SELECT count(*) AS n FROM studio_jobs WHERE created_by=? AND created_at>?").get(actor.username,new Date(Date.now()-3600000).toISOString())!.n);
    if(recent>=60)throw new StudioError("Đã đạt giới hạn yêu cầu AI trong một giờ. Vui lòng thử lại sau.",429);
    const profile=getStudioProfile(db,actor,input.customerId);
    if(input.scan)validateStyleTarget(db,customer,{scope:input.scan.mode==="own"?customer.slug!:"reference",source:input.scan.url});
    const contentProfile=input.kind!=="brand_analysis" && profile.activeRevision ? profileVersion(db,actor,input.customerId,profile.activeRevision) : profile.data;
    const {internalNotes: _privateNotes,fanpageStyle,...aiProfile}=contentProfile;void _privateNotes;
    if(fanpageStyle && profile.activeRevision && input.kind!=="brand_analysis")validateStyleTarget(db,customer,fanpageStyle);
    const payload:Record<string,unknown>={...input,brandSlug:customer.slug,brandName:customer.name,profile:aiProfile,profileRevision:profile.revision,activeRevision:profile.activeRevision};
    payload.requesterId=actor.id;
    if(input.scan){delete payload.profile;delete payload.brandName;}
    if(input.kind==="content"){
      if(!input.batchId)throw new StudioError("Thiếu đợt bài AI.");const batch=getStudioBatch(db,actor,input.batchId);
      if(batch.customerId!==input.customerId || batch.mode!=="ai")throw new StudioError("Đợt bài không thuộc Brand.",404);
      const items=batch.items.filter((i)=>input.rework?(i.status==="qa_failed"&&(!input.itemId||i.id===input.itemId)):(input.itemId?i.id===input.itemId:i.status==="waiting_ai"));
      if(!items.length || items.some((i)=>!(input.rework?["qa_failed"]:["waiting_ai","failed"]).includes(i.status)))throw new StudioError("Không có bài AI cần tạo.",409);
      const active=db.prepare("SELECT payload FROM studio_jobs WHERE customer_id=? AND kind='content' AND status IN ('created','submitting','queued','running','unknown')").all(input.customerId);
      if(active.length)throw new StudioError("Brand đang có yêu cầu AI chưa kết thúc. Kiểm tra lại tiến độ.",409);
      for(const item of items)db.prepare("UPDATE studio_drafts SET status='waiting_ai',version=version+1,qa=NULL,error='',updated_at=? WHERE id=?").run(new Date().toISOString(),item.id);
      payload.items=items.map((i)=>input.rework?{id:i.id,key:i.key,version:i.version+1,currentTitle:i.title,currentCaption:i.caption,qaFeedback:(i.qa?.checks||[]).filter((c)=>!c.passed).map((c)=>`${c.key}: ${c.evidence}`)}:{id:i.id,key:i.key,version:i.version+1});payload.prompt=batch.prompt;payload.references=assertStudioMedia(db,input.customerId,batch.referenceIds,["reference","document"]);
    }
    if(input.kind==="qa"){
      if(!input.itemId)throw new StudioError("Thiếu bài cần QA.");const {item,customerId}=ownDraft(db,actor,input.itemId);
      if(customerId!==input.customerId || !["draft","qa_failed","qa_passed"].includes(item.status))throw new StudioError("Bài không sẵn sàng cho QA.",409);
      const batch=getStudioBatch(db,actor,item.batchId);
      payload.prompt=batch.prompt;payload.references=assertStudioMedia(db,customerId,batch.referenceIds,["reference","document"]);
      payload.item=item;payload.digest=draftDigest(db,item.id);payload.media=assertStudioMedia(db,customerId,item.mediaIds,["final"]);
    }
    const now=new Date().toISOString();db.prepare("INSERT INTO studio_jobs(id,customer_id,kind,payload,payload_hash,status,created_by,created_at,updated_at) VALUES(?,?,?,?,?,'created',?,?,?)").run(input.requestId,input.customerId,input.kind,JSON.stringify(payload),hash(input),actor.username,now,now);
    event(db,actor,input.customerId,"job_created",input.requestId);
  });return getStudioJob(db,actor,input.requestId);
}
export function completeStudioJob(db:DatabaseSync,actor:StudioActor,id:string,raw:unknown){
  return transaction(db,()=>{
    const job=getStudioJob(db,actor,id);if(job.status==="completed")return job;
    if(job.status==="failed")throw new StudioError("Yêu cầu này đã kết thúc lỗi; không áp dụng kết quả về muộn.",409);
    if(job.payload.brandSlug!==studioCustomer(db,actor,job.customerId).slug)throw new StudioError("Brand đã đổi CRM. Hãy tạo yêu cầu mới.",409);
    if(job.kind==="brand_analysis"){
      const scan=job.payload.scan?scanSchema.parse(job.payload.scan):null;
      if(scan)validateStyleTarget(db,studioCustomer(db,actor,job.customerId),{scope:scan.mode==="own"?String(job.payload.brandSlug):"reference",source:scan.url});
      const result=scan?styleSchema.parse({source:scan.url,scope:scan.mode==="own"?job.payload.brandSlug:"reference",report:raw}):z.object({markdown:z.string().min(1).max(250000),missingFields:z.array(z.string().max(500)).max(100),sources:z.array(z.string().max(2000)).max(100)}).strict().parse(raw);
      db.prepare("UPDATE studio_jobs SET result=?,status='completed',updated_at=? WHERE id=?").run(JSON.stringify(result),new Date().toISOString(),id);
    }else if(job.kind==="content"){
      const result=z.object({items:z.array(z.union([z.object({id:z.string().uuid(),error:z.string().min(1).max(1000)}).strict(),z.object({id:z.string().uuid(),title:z.string().trim().min(1).max(240),caption:z.string().min(1).max(20000),mediaIds:z.array(z.string().max(160)).max(10)}).strict()])).min(1).max(30)}).strict().parse(raw);
      const targets=job.payload.items as Array<{id:string;version:number}>,expected=targets.map((i)=>i.id);
      if(expected.length!==result.items.length || new Set(result.items.map((i)=>i.id)).size!==expected.length || result.items.some((i)=>!expected.includes(i.id)))throw new StudioError("Kết quả không khớp từng bài đã giao.",409);
      for(const item of result.items){const own=ownDraft(db,actor,item.id),target=targets.find((candidate)=>candidate.id===item.id);
        if(own.customerId!==job.customerId || own.item.status!=="waiting_ai" || own.item.version!==target?.version || own.item.reviewFile)throw new StudioError("Bài đã thay đổi hoặc được bàn giao sau khi giao AI; bỏ kết quả cũ.",409);
        if("error" in item)db.prepare("UPDATE studio_drafts SET status='failed',error=?,updated_at=? WHERE id=?").run(item.error,new Date().toISOString(),item.id);
        else{assertStudioMedia(db,job.customerId,item.mediaIds,["final"]);db.prepare("UPDATE studio_drafts SET title=?,caption=?,media_ids=?,status='draft',qa=NULL,error='',version=version+1,updated_at=? WHERE id=?")
          .run(item.title,item.caption,JSON.stringify(item.mediaIds),new Date().toISOString(),item.id);}}
      db.prepare("UPDATE studio_jobs SET result=?,status='completed',updated_at=? WHERE id=?").run(JSON.stringify(result),new Date().toISOString(),id);
    }else{
      const result=qaResultSchema.parse(raw);saveQaResult(db,actor,String(job.payload.itemId),result);
      db.prepare("UPDATE studio_jobs SET result=?,status='completed',updated_at=? WHERE id=?").run(JSON.stringify(result),new Date().toISOString(),id);
    }
    event(db,actor,job.customerId,"job_completed",id);return getStudioJob(db,actor,id);
  });
}
export function failStudioJob(db:DatabaseSync,actor:StudioActor,id:string,message:string){
  transaction(db,()=>{
    const job=getStudioJob(db,actor,id);if(job.status==="completed" || job.status==="failed")return;
    db.prepare("UPDATE studio_jobs SET status='failed',error=?,updated_at=? WHERE id=?").run(message.slice(0,1000),new Date().toISOString(),id);
    if(job.kind==="content")for(const item of job.payload.items as Array<{id:string;version:number}>)
      db.prepare("UPDATE studio_drafts SET status='failed',error=?,updated_at=? WHERE id=? AND version=? AND status='waiting_ai'").run(message.slice(0,1000),new Date().toISOString(),item.id,item.version);
    event(db,actor,job.customerId,"job_failed",id);
  });
}
