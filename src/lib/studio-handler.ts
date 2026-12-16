import { z } from "zod";
import { createHash } from "node:crypto";
import { getSqliteDb } from "@/db/sqlite";
import { requireStudioApi,readStudioJson,studioApiError,studioJson } from "@/lib/studio-api";
import { StudioError,studioCustomer,listStyleJobs,validateStyleTarget,studioDiscordState,listStudioBrands,getStudioProfile,saveStudioProfile,profileVersion,buildJavisPrefill,
  createStudioBatch,listStudioBatches,getStudioBatch,updateStudioDraft,createStudioJob,getStudioJob,listStudioJobs,
  completeStudioJob,submitQaDraft,markStudioSubmitted,activateStudioProfile,brandProfileMarkdown,missingBrandFields,failStudioJob } from "@/lib/dashboard-studio";
import { runStudioBridge } from "@/lib/approval-bridge";
import { parseStudioBrandKit } from "@/lib/javis-markdown";
import { studioMediaRoot,studioMediaForJob,readStudioSource,readBrandConnectionSource,listBrandLogoCandidates,importStudioImage,legacyStudioPath,deleteStudioMedia } from "@/lib/studio-files";
import { mediaRoles, type BrandForm } from "@/lib/studio-schema";
import type { StudioProfile, StudioActor } from "@/lib/dashboard-studio";
import type { DatabaseSync } from "node:sqlite";

type StudioKind="brand"|"content";
async function queueStudioJob(db:DatabaseSync,actor:StudioActor,input:Record<string,unknown>){
  const job=createStudioJob(db,actor,input);
  const claim=db.prepare("UPDATE studio_jobs SET status='submitting',updated_at=? WHERE id=? AND status='created'").run(new Date().toISOString(),job.id);
  if(!claim.changes){
    const existing=getStudioJob(db,actor,job.id);
    if(existing.status==="failed")throw new StudioError(existing.error||"Yêu cầu trước đã thất bại. Dùng nút thử lại ở bài lỗi.",409);
    if(["created","submitting","unknown"].includes(existing.status))throw new StudioError("Yêu cầu đang được đối soát. Kiểm tra tiến độ trước khi thử lại.",409);
    return null;
  }
  try{
    const result=await runStudioBridge({action:"queue",job:{...job,payload:{...job.payload,assets:studioMediaForJob(db,job.customerId,job.payload)}},actor:actor.username,mediaRoot:studioMediaRoot()},actor.studioService?actor.id:undefined);
    if(!result.ok){if(result.uncertain)db.prepare("UPDATE studio_jobs SET status='unknown',error=? WHERE id=?").run(result.message||"Chưa xác nhận giao việc.",job.id);
      else failStudioJob(db,actor,job.id,result.message||"Javis chưa xác nhận yêu cầu.");throw new StudioError(result.message||"Javis chưa xác nhận yêu cầu.",502);}
    db.prepare("UPDATE studio_jobs SET status='queued',engine_id=?,updated_at=? WHERE id=? AND status='submitting'").run(result.id||"",new Date().toISOString(),job.id);
  }catch(error){if(!(error instanceof StudioError))db.prepare("UPDATE studio_jobs SET status='unknown',error='Chưa xác nhận phản hồi, kiểm tra lại bằng mã yêu cầu.' WHERE id=?").run(job.id);throw error;}
  return job;
}
async function submitDraftToReview(db:DatabaseSync,actor:StudioActor,id:string,version:{version:number}){
  const {item,customerId}=submitQaDraft(db,actor,id,version),customer=studioCustomer(db,actor,customerId);
  db.prepare("UPDATE studio_drafts SET status='submitting_review' WHERE id=? AND status='qa_passed'").run(id);
  const result=await runStudioBridge({action:"export",customerId,brandSlug:customer.slug,item,actor:actor.username,mediaRoot:studioMediaRoot()},actor.studioService?actor.id:undefined);
  if(!result.ok || !result.file){
    if(!result.uncertain)db.prepare("UPDATE studio_drafts SET status='qa_passed' WHERE id=? AND status='submitting_review'").run(id);
    throw new StudioError(result.message||"Chưa xác nhận bài vào cổng duyệt. Kiểm tra lại trước khi gửi lại.",502);
  }
  markStudioSubmitted(db,actor,id,result.file);return result.file;
}
// Tự động hoá: bài AI tạo xong -> tự QA -> đạt thì tự vào cổng duyệt. Lỗi từng bước không làm hỏng kết quả job.
async function autoQaAfterContent(db:DatabaseSync,actor:StudioActor,job:{customerId:string;payload:Record<string,unknown>}){
  for(const target of job.payload.items as Array<{id:string}>){
    try{const row=db.prepare("SELECT status FROM studio_drafts WHERE id=?").get(target.id);
      if(row?.status!=="draft")continue;
      await queueStudioJob(db,actor,{requestId:crypto.randomUUID(),customerId:job.customerId,kind:"qa",itemId:target.id,prompt:""});
    }catch{/* bài này để người dùng bấm QA thủ công */}
  }
}
const MAX_AUTO_REWORKS=2;
// Bài rớt QA -> tự giao AI viết lại theo lý do rớt (tối đa MAX_AUTO_REWORKS vòng), rồi QA lại. Chỉ chạy khi cả đợt đã QA xong và không còn việc AI đang chạy.
async function autoReworkBatch(db:DatabaseSync,actor:StudioActor,customerId:string,batchId:string){
  try{
    const busy=db.prepare("SELECT count(*) AS n FROM studio_jobs WHERE customer_id=? AND status IN ('created','submitting','queued','running','unknown') AND (kind='content' OR (kind='qa' AND json_extract(payload,'$.item.batchId')=?))").get(customerId,batchId);
    if(Number(busy?.n)>0)return;
    const failed=(db.prepare("SELECT id FROM studio_drafts WHERE batch_id=? AND status='qa_failed'").all(batchId) as Array<{id:string}>).filter((row)=>
      Number(db.prepare("SELECT count(*) AS n FROM studio_jobs WHERE kind='content' AND json_extract(payload,'$.rework')=1 AND instr(payload,?)>0").get(row.id)?.n)<MAX_AUTO_REWORKS);
    if(!failed.length)return;
    await queueStudioJob(db,actor,{requestId:crypto.randomUUID(),customerId,kind:"content",batchId,rework:true,prompt:""});
  }catch{/* để người dùng xem lý do rớt và xử lý */}
}
async function autoSubmitAfterQa(db:DatabaseSync,actor:StudioActor,itemId:string){
  try{const row=db.prepare("SELECT status,version FROM studio_drafts WHERE id=?").get(itemId);
    if(row?.status==="qa_passed")await submitDraftToReview(db,actor,itemId,{version:Number(row.version)});
    else if(row?.status==="qa_failed"){const d=db.prepare("SELECT batch_id AS batchId FROM studio_drafts WHERE id=?").get(itemId),b=db.prepare("SELECT customer_id AS customerId FROM studio_batches WHERE id=?").get(String(d?.batchId));
      if(d&&b)await autoReworkBatch(db,actor,String(b.customerId),String(d.batchId));}
  }catch{/* giữ ở trạng thái đạt QA để gửi thủ công */}
}

const refreshingJobs=new Map<string,Promise<void>>();
async function refreshStudioJob(db:DatabaseSync,actor:StudioActor,job:ReturnType<typeof getStudioJob>){
  // Browser polling and the sweeper must share one import/completion attempt.
  const key=JSON.stringify([job.customerId,job.id]);
  const pending=refreshingJobs.get(key);if(pending)return pending;
  const refresh=refreshStudioJobOnce(db,actor,job);
  refreshingJobs.set(key,refresh);
  try{await refresh;}finally{if(refreshingJobs.get(key)===refresh)refreshingJobs.delete(key);}
}
async function refreshStudioJobOnce(db:DatabaseSync,actor:StudioActor,job:ReturnType<typeof getStudioJob>){
    if(job.status==="completed" || job.status==="failed")return;
    if(job.payload.scan&&Date.now()-Date.parse(job.createdAt)>60*60*1000){failStudioJob(db,actor,job.id,"Phân tích quá 60 phút. Kiểm tra nguồn rồi thử lại.");return;}
    const result=await runStudioBridge({action:"status",job,actor:actor.username,mediaRoot:studioMediaRoot()},actor.studioService?actor.id:undefined);
    if(!result.ok)throw new StudioError(result.message||"Chưa đọc được tiến độ.",503);
    if(result.status==="failed")failStudioJob(db,actor,job.id,result.message||"Cộng sự không hoàn thành yêu cầu.");
    else if(["created","running","queued","unknown"].includes(result.status||""))db.prepare("UPDATE studio_jobs SET status=?,engine_id=CASE WHEN ?<>'' THEN ? ELSE engine_id END,error=?,updated_at=? WHERE id=? AND status IN ('created','submitting','queued','unknown','running')").run(result.status!,result.id||"",result.id||"",result.status==="unknown"?result.message||"Chưa xác nhận giao việc.":"",new Date().toISOString(),job.id);
    else if(result.status==="completed"){
      try{
      let output=result.result;
      if(job.kind==="content"){
        const parsed=z.object({items:z.array(z.union([z.object({id:z.string().uuid(),error:z.string().max(1000)}).strict(),z.object({id:z.string().uuid(),title:z.string().trim().min(1).max(240),caption:z.string().min(1).max(20000),images:z.array(z.string().max(1000)).max(10)}).strict()])).min(1).max(30)}).strict().parse(output);
        const expected=(job.payload.items as Array<{id:string}>).map((i)=>i.id);
        if(parsed.items.length!==expected.length || new Set(parsed.items.map((i)=>i.id)).size!==expected.length || parsed.items.some((i)=>!expected.includes(i.id)))throw new StudioError("Kết quả sai mã bài đã giao.",409);
        const customer=studioCustomer(db,actor,job.customerId);
        const items:Array<{id:string;error:string}|{id:string;title:string;caption:string;mediaIds:string[]}>=[];
        for(const item of parsed.items){
          if("error" in item){items.push(item);continue;}
          try{
            const mediaIds:string[]=[];
            for(const file of item.images)mediaIds.push((await importStudioImage(db,actor,customer,file)).id);
            items.push({id:item.id,title:item.title,caption:item.caption,mediaIds});
          }catch(error){
            if(!(error instanceof StudioError) || ![400,404,413].includes(error.status))throw error;
            items.push({id:item.id,error:error.message.slice(0,1000)});
          }
        }
        output={items};
      }
      completeStudioJob(db,actor,job.id,output);
      }catch(error){
        if(error instanceof z.ZodError){
          const fields=error.issues.map((issue)=>issue.path.join(".")||"result").slice(0,5).join(", ");
          failStudioJob(db,actor,job.id,"AI trả kết quả không đúng định dạng tại: "+fields+". Thử lại bài lỗi.");
        }else if(error instanceof StudioError && [400,409].includes(error.status)){
          failStudioJob(db,actor,job.id,error.message);
        }
        throw error;
      }
      if(job.kind==="content")await autoQaAfterContent(db,actor,job);
      else if(job.kind==="qa")await autoSubmitAfterQa(db,actor,String(job.payload.itemId));
    }
}

// Chạy nền trên server: tự cập nhật mọi việc AI/QA đang chờ để luồng tạo bài -> QA -> sửa -> gửi duyệt không phụ thuộc việc có ai đang mở trang.
function studioServiceActor(db:DatabaseSync):StudioActor|null{
  const admin=db.prepare("SELECT id,username FROM users WHERE role='ADMIN' AND is_active=1 ORDER BY created_at LIMIT 1").get() as {id:string;username:string}|undefined;
  return admin?{...admin,role:"ADMIN",customerIds:[],studioService:true}:null;
}
let sweeping=false;
export async function sweepStudioJobs(){
  if(sweeping)return;sweeping=true;
  try{
    const db=getSqliteDb();
    const systemActor=studioServiceActor(db);if(!systemActor)return;
    const rows=db.prepare("SELECT id FROM studio_jobs WHERE status IN ('created','submitting','queued','running','unknown') ORDER BY updated_at,created_at,id LIMIT 30").all() as Array<{id:string}>;
    for(const row of rows){try{await refreshStudioJob(db,systemActor,getStudioJob(db,systemActor,row.id));}catch(error){console.error("[studio-sweeper]",row.id,error instanceof Error?error.message:error);}finally{db.prepare("UPDATE studio_jobs SET updated_at=? WHERE id=?").run(new Date().toISOString(),row.id);}}
    // Bài còn ở bản nháp mà chưa có việc QA nào (ví dụ lần xếp QA trước bị lỗi): xếp lại QA tự động.
    const stuck=db.prepare("SELECT d.id,b.customer_id AS customerId FROM studio_drafts d JOIN studio_batches b ON b.id=d.batch_id WHERE b.mode='ai' AND d.status='draft' AND d.updated_at<? AND NOT EXISTS(SELECT 1 FROM studio_jobs j WHERE j.kind='qa' AND json_extract(j.payload,'$.itemId')=d.id AND j.status IN ('created','submitting','queued','running','unknown')) AND (SELECT count(*) FROM studio_jobs j2 WHERE j2.kind='qa' AND json_extract(j2.payload,'$.itemId')=d.id)<3 LIMIT 10").all(new Date(Date.now()-60000).toISOString()) as Array<{id:string;customerId:string}>;
    for(const d of stuck){try{await queueStudioJob(db,systemActor,{requestId:crypto.randomUUID(),customerId:d.customerId,kind:"qa",itemId:d.id,prompt:""});}catch{/* thiếu điều kiện: bỏ qua */}}
  }finally{sweeping=false;}
}
function allowedJob(kind:StudioKind,job:{kind:string}){if((kind==="brand")!==(job.kind==="brand_analysis"))throw new StudioError("Không tìm thấy yêu cầu trên cổng này.",404);}
function syncMarkdown(profile:StudioProfile){return brandProfileMarkdown({...profile.data,importedGuideline:""},profile.activeRevision!);}
async function autoAttachBrandMedia(db:DatabaseSync,actor:StudioActor,customer:ReturnType<typeof studioCustomer>,data:BrandForm,brandKitText:string){
  if(!customer.slug)return;
  const knText=readBrandConnectionSource(customer.slug);
  const parsed=parseStudioBrandKit(brandKitText,knText);
  const candidates=listBrandLogoCandidates(customer.slug);
  const toRel=(ref:string)=>ref?(ref.startsWith(customer.slug+"/")?ref:`${customer.slug}/${ref}`):"";
  const pickCandidate=(pat:RegExp)=>candidates.find((c)=>pat.test(c))||"";
  const roleFiles:Record<"avatar"|"logo_light"|"logo_dark",string>={
    avatar:toRel(parsed.logoFiles.avatar)||pickCandidate(/avatar/i)||toRel(parsed.logoFiles.logo_fallback)||pickCandidate(/logo/i),
    logo_light:toRel(parsed.logoFiles.logo_light)||pickCandidate(/nen-sang|light/i)||toRel(parsed.logoFiles.logo_fallback)||pickCandidate(/logo/i),
    logo_dark:toRel(parsed.logoFiles.logo_dark)||pickCandidate(/nen-toi|dark/i)||toRel(parsed.logoFiles.logo_fallback)||pickCandidate(/logo/i),
  };
  for(const role of ["avatar","logo_light","logo_dark"] as const){
    if(data.assets.some((a)=>a.role===role))continue;
    const existing=db.prepare("SELECT id FROM studio_media WHERE customer_id=? AND role=? ORDER BY created_at DESC LIMIT 1").get(customer.id,role) as {id:string}|undefined;
    if(existing){data.assets.push({id:existing.id,role});continue;}
    const file=roleFiles[role];
    if(!file)continue;
    try{const media=await importStudioImage(db,actor,customer,file,role);data.assets.push({id:media.id,role});}catch{ /* Ignore unreadable/oversize legacy logo files. */ }
  }
}

function detectSyncDiffs(saved:BrandForm,javis:BrandForm):Array<{key:string;label:string}>{
  const checks:Array<{key:keyof BrandForm;label:string}>=[
    {key:"fanpageUrl",label:"Link Fanpage"},
    {key:"products",label:"Sản phẩm / dịch vụ chính"},
    {key:"pronouns",label:"Cách xưng hô"},
    {key:"forbiddenWords",label:"Từ / cụm từ cần tránh"},
    {key:"primaryColor",label:"Màu Primary"},
    {key:"secondaryColor",label:"Màu Secondary"},
    {key:"accentColor",label:"Màu nhấn"},
  ];
  const diffs:Array<{key:string;label:string}>=[];
  for(const c of checks){
    const s=String(saved[c.key]||"").trim(),j=String(javis[c.key]||"").trim();
    if(j && !s)diffs.push({key:c.key,label:c.label});
    else if(c.key==="fanpageUrl" && j && s!==j){
      const sSet=new Set(s.split(/\r?\n/).map((u)=>u.trim()).filter(Boolean));
      if(j.split(/\r?\n/).map((u)=>u.trim()).filter(Boolean).some((u)=>!sSet.has(u)))diffs.push({key:c.key,label:c.label});
    }
  }
  const savedRoles=new Set(saved.assets.map((a)=>a.role));
  if((["avatar","logo_light","logo_dark"] as const).some((r)=>javis.assets.some((a)=>a.role===r)&&!savedRoles.has(r))){
    diffs.push({key:"assets",label:"Avatar và logo"});
  }
  return diffs;
}

function sourceSync(profile:StudioProfile,source:ReturnType<typeof readStudioSource>,javisData?:BrandForm){
  if(!profile.activeRevision)return {status:source.available?"source":"none",message:source.available?"Javis đang dùng hồ sơ hiện hành. Lưu biểu mẫu sẽ cập nhật vào cùng hồ sơ này.":"Lưu Brand Kit để tạo hồ sơ dùng chung với Javis."};
  const digest=createHash("sha256").update(syncMarkdown(profile)).digest("hex");
  const marker=`<!-- pkd-dashboard-brand-kit:start revision=${profile.activeRevision} digest=${digest} -->`;
  const hasMarker=source.content.includes(marker);
  const diffFields=javisData?detectSyncDiffs(profile.data,javisData):[];
  if(diffFields.length){
    return {status:"out_of_sync",message:`Dữ liệu Dashboard chưa khớp hoặc còn thiếu so với hồ sơ Javis ở: ${diffFields.map((d)=>d.label).join(", ")}.`,diffFields,javisData};
  }
  return hasMarker?{status:"synced",message:`Dashboard và hồ sơ Javis đã đồng bộ phiên bản ${profile.activeRevision}.`}:{status:"pending",message:"Phiên bản Dashboard đã lưu nhưng hồ sơ Javis chưa xác nhận đồng bộ. Kiểm tra hồ sơ hiện hành rồi đồng bộ lại."};
}

export async function handleStudioGet(req:Request,kind:StudioKind){try{
  const actor=await requireStudioApi(req,kind),db=getSqliteDb(),q=new URL(req.url).searchParams;
  const id=z.string().min(1).max(160),customerId=q.get("customerId")||"";
  const view=q.get("view")||"brands";
  const views=kind==="brand"?["brands","style_jobs","profile","version","jobs","job","media","legacy_assets"]:["brands","batches","batch","jobs","job","media"];
  if(!views.includes(view))throw new StudioError("Không có nội dung trên cổng này.",404);
  switch(view){
    case "brands":return studioJson({brands:listStudioBrands(db,actor)});
    case "style_jobs":return studioJson({jobs:listStyleJobs(db,actor,id.parse(customerId))});
    case "profile":{
      const profile=getStudioProfile(db,actor,id.parse(customerId));
      const customer=studioCustomer(db,actor,customerId),source=readStudioSource(customer.slug);
      const javisData=buildJavisPrefill(db,customer);
      await autoAttachBrandMedia(db,actor,customer,javisData,source.content);
      if(profile.revision===0){
        profile.data=javisData;
      }
      const active=profile.activeRevision&&profile.activeRevision!==profile.revision?{...profile,data:profileVersion(db,actor,customerId,profile.activeRevision)}:profile;
      return studioJson({profile,slug:customer.slug,source,sync:sourceSync(active,source,profile.revision>0?javisData:undefined),discord:studioDiscordState(db,actor,customerId),missing:missingBrandFields(profile.data),authority:process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY||"pending"});
    }
    case "version":return studioJson({data:profileVersion(db,actor,id.parse(customerId),z.coerce.number().int().positive().parse(q.get("revision")))});
    case "batches":return studioJson({batches:listStudioBatches(db,actor,id.parse(customerId))});
    case "batch":return studioJson({batch:getStudioBatch(db,actor,id.parse(q.get("id")))});
    case "jobs":return studioJson({jobs:listStudioJobs(db,actor,id.parse(customerId)).filter((job)=>kind==="brand"?job.kind==="brand_analysis":job.kind!=="brand_analysis")});
    case "job":{const job=getStudioJob(db,actor,id.parse(q.get("id")));allowedJob(kind,job);return studioJson({job});}
    case "media":{studioCustomer(db,actor,id.parse(customerId));return studioJson({media:db.prepare("SELECT id,role,name,mime,size,width,height,created_at AS createdAt FROM studio_media WHERE customer_id=? ORDER BY created_at DESC LIMIT 200").all(customerId)});}
    case "legacy_assets":{studioCustomer(db,actor,id.parse(customerId));return studioJson({assets:db.prepare("SELECT id,title,asset_type AS assetType FROM brand_assets WHERE customer_id=? AND file_url LIKE '/api/local-media?%' AND asset_type IN ('image','pdf') ORDER BY updated_at DESC LIMIT 200").all(customerId)});}
    default:throw new StudioError("Không tìm thấy nội dung.",404);
  }
}catch(error){return studioApiError(error);}}

export async function handleStudioPost(req:Request,kind:StudioKind){try{
  const actor=await requireStudioApi(req,kind),db=getSqliteDb(),raw=await readStudioJson(req);
  const body=z.object({action:z.string().max(40)}).passthrough().parse(raw),{action,...input}=body;
  const actions=kind==="brand"?["save_profile","save_brand_kit","import_asset","activate_profile","sync_profile","create_job","refresh_job","check_discord","delete_media"]:["create_batch","update_draft","create_job","refresh_job","submit_review","delete_media"];
  if(!actions.includes(action))throw new StudioError("Thao tác không có trên cổng này.",404);
  if(action==="delete_media"){
    const data=z.object({customerId:z.string().min(1).max(160),mediaId:z.string().uuid()}).strict().parse(input);
    studioCustomer(db,actor,data.customerId);
    deleteStudioMedia(db,actor,data.customerId,data.mediaId);
    return studioJson({deleted:true});
  }
  if(action==="save_brand_kit"){
    if(process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY!=="dashboard")throw new StudioError("Chưa mở lưu Brand Kit trên Dashboard.",409);
    const {customerId,sourceHash,...data}=z.object({customerId:z.string().min(1).max(160),sourceHash:z.string().regex(/^[a-f0-9]{64}$/).nullable().optional()}).passthrough().parse(input);
    const current=getStudioProfile(db,actor,customerId),customer=studioCustomer(db,actor,customerId);
    const source=readStudioSource(customer.slug);
    if(sourceHash!==undefined&&sourceHash!==source.hash)throw new StudioError("Hồ sơ Javis đã thay đổi. Tải lại và đối chiếu trước khi lưu.",409);
    const isNew=current.revision===0&&!source.available;
    if(isNew&&!customer.slug)throw new StudioError("Thương hiệu mới cần mã Javis từ mục Khách hàng.",409);
    const profile=saveStudioProfile(db,actor,customerId,data,{useForContent:true,provisionDiscord:isNew});
    let syncError="";
    try{const result=await runStudioBridge({action:"sync",customerId,brandSlug:customer.slug,revision:profile.activeRevision,expectedHash:source.hash,markdown:syncMarkdown(profile),mergeSource:true,actor:actor.username,mediaRoot:studioMediaRoot()});if(!result.ok)syncError=result.message||"Chưa xác nhận đồng bộ hồ sơ Javis.";}catch{syncError="Chưa xác nhận đồng bộ hồ sơ Javis. Dữ liệu Dashboard đã được lưu; kiểm tra lại trước khi thử lại.";}
    const discord=studioDiscordState(db,actor,customerId);
    if(discord&&discord.status!=="ready"){
      try{await runStudioBridge({action:"provision_discord",customerId,actor:actor.username});}catch{ /* The saved profile and durable Discord request remain available for reconciliation. */ }
    }
    const updatedSource=readStudioSource(customer.slug),sync=sourceSync(profile,updatedSource);
    return studioJson({profile,source:updatedSource,sync:syncError&&sync.status!=="synced"?{status:"pending",message:syncError}:sync,discord:studioDiscordState(db,actor,customerId)});
  }
  if(action==="check_discord"){
    const data=z.object({customerId:z.string().min(1).max(160)}).strict().parse(input);
    if(!studioDiscordState(db,actor,data.customerId))throw new StudioError("Brand chưa có yêu cầu tạo kênh.",404);
    await runStudioBridge({action:"provision_discord",customerId:data.customerId,actor:actor.username});
    return studioJson({discord:studioDiscordState(db,actor,data.customerId)});
  }
  if(action==="save_profile"){
    const {customerId,...data}=z.object({customerId:z.string().min(1).max(160)}).passthrough().parse(input);
    return studioJson({profile:saveStudioProfile(db,actor,customerId,data)});
  }
  if(action==="create_batch")return studioJson({batch:createStudioBatch(db,actor,input)},201);
  if(action==="import_asset"){
    const data=z.object({customerId:z.string().min(1).max(160),assetId:z.string().min(1).max(160),role:z.enum(mediaRoles)}).strict().parse(input);
    const customer=studioCustomer(db,actor,data.customerId),asset=db.prepare("SELECT file_url FROM brand_assets WHERE id=? AND customer_id=?").get(data.assetId,data.customerId);
    if(!asset||!customer.slug)throw new StudioError("Không tìm thấy tài sản của Brand.",404);
    const media=await importStudioImage(db,actor,customer,legacyStudioPath(customer.slug,String(asset.file_url)),data.role);
    return studioJson({media:{id:media.id,role:media.role,name:media.name,mime:media.mime}});
  }
  if(action==="activate_profile"){
    if(process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY!=="dashboard")throw new StudioError("Cần xác nhận Dashboard quản lý phiên bản hoạt động trước khi kích hoạt.",409);
    const data=z.object({customerId:z.string().min(1).max(160),revision:z.number().int().positive()}).strict().parse(input);
    return studioJson({profile:activateStudioProfile(db,actor,data.customerId,data.revision)});
  }
  if(action==="sync_profile"){
    if(process.env.DASHBOARD_STUDIO_BRAND_AUTHORITY!=="dashboard")throw new StudioError("Chưa cho phép ghi Brand Kit từ Dashboard sang Javis.",409);
    const data=z.object({customerId:z.string().min(1).max(160),revision:z.number().int().positive(),expectedHash:z.string().regex(/^[a-f0-9]{64}$/).nullable()}).strict().parse(input);
    const profile=getStudioProfile(db,actor,data.customerId),customer=studioCustomer(db,actor,data.customerId);
    if(profile.activeRevision!==data.revision)throw new StudioError("Phiên bản hoạt động đã thay đổi.",409);
    const snapshot=profileVersion(db,actor,data.customerId,data.revision);
    if(snapshot.fanpageStyle)validateStyleTarget(db,customer,snapshot.fanpageStyle);
    const result=await runStudioBridge({action:"sync",customerId:data.customerId,brandSlug:customer.slug,revision:data.revision,expectedHash:data.expectedHash,
      markdown:brandProfileMarkdown({...snapshot,importedGuideline:""},data.revision),mergeSource:true,actor:actor.username,mediaRoot:studioMediaRoot()});
    if(!result.ok)throw new StudioError(result.message||"Chưa xác nhận đồng bộ Brand Kit.",409);
    const source=readStudioSource(customer.slug);return studioJson({source,sync:sourceSync({...profile,data:snapshot},source),message:"Đã cập nhật hồ sơ Javis, giữ các hướng dẫn hiện hành."});
  }
  if(action==="update_draft"){
    const {id,...data}=z.object({id:z.string().uuid()}).passthrough().parse(input);return studioJson({item:updateStudioDraft(db,actor,id,data)});
  }
  if(action==="create_job"){
    const requestedKind=z.enum(["brand_analysis","content","qa"]).parse(input.kind);allowedJob(kind,{kind:requestedKind});
    const job=await queueStudioJob(db,actor,input);
    if(!job)return studioJson({job:getStudioJob(db,actor,String(input.requestId)),duplicate:true});
    return studioJson({job:getStudioJob(db,actor,job.id)},202);
  }
  if(action==="refresh_job"){
    const inputId=z.object({id:z.string().uuid()}).strict().parse(input),job=getStudioJob(db,actor,inputId.id);
    allowedJob(kind,job);
    await refreshStudioJob(db,actor,job);
    return studioJson({job:getStudioJob(db,actor,job.id)});
  }
  if(action==="submit_review"){
    const {id,...version}=z.object({id:z.string().uuid(),version:z.number().int().positive()}).strict().parse(input);
    const file=await submitDraftToReview(db,actor,id,version);return studioJson({file,message:"Bài đã vào cổng duyệt theo quy trình hiện có."});
  }
  throw new StudioError("Thao tác không hợp lệ.");
}catch(error){return studioApiError(error);}}
