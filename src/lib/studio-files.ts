import { createHash,randomUUID } from "node:crypto";
import { existsSync,mkdirSync,readdirSync,readFileSync,realpathSync,statSync,unlinkSync,writeFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import sharp, { type Metadata } from "sharp";
import { z } from "zod";
import { StudioError,assertStudioMedia,type StudioMedia,type StudioActor } from "./dashboard-studio.ts";
import { mediaRoles } from "./studio-schema.ts";

export function studioMediaRoot(){return path.join(path.dirname(path.resolve(process.env.LOCAL_DB_PATH?.trim()||path.join(process.cwd(),"data/phuckhanh.db"))),"studio-media");}
export function studioMediaFile(media:Pick<StudioMedia,"storage_name">):string{
  if(!/^[a-f0-9-]{36}\.(png|jpg|webp|pdf|mp4)$/.test(media.storage_name))throw new StudioError("Tệp không hợp lệ.",404);
  const root=realpathSync(studioMediaRoot()),file=realpathSync(path.join(root,media.storage_name));
  if(path.dirname(file)!==root || !statSync(file).isFile())throw new StudioError("Không tìm thấy tệp.",404);return file;
}
export async function storeStudioUpload(db:DatabaseSync,actor:StudioActor,customerId:string,bytes:Buffer,name:string,rawRole:unknown):Promise<StudioMedia>{
  const role=z.enum(mediaRoles).parse(rawRole);const video=role==="final"&&/\.mp4$/i.test(name);
  if(video&&bytes.length>90*1024*1024)throw new StudioError("Video tối đa 90 MB.",413);
  if(bytes.length===0 || (!video&&bytes.length>10*1024*1024))throw new StudioError("Mỗi tệp tối đa 10 MB.",413);
  let mime:string,extension:string,width:number|null=null,height:number|null=null;
  if(video){
    if(bytes.toString("ascii",4,8)!=="ftyp"||!bytes.includes("moov")||!bytes.includes("mdat")||!bytes.includes("vide")||!bytes.includes("avc1"))throw new StudioError("Cần video MP4 H.264 hợp lệ.");
    mime="video/mp4";extension="mp4";
  }else if(bytes.subarray(0,5).toString()==="%PDF-"){
    if(!["document","reference"].includes(role)||!bytes.subarray(-2048).toString().includes("%%EOF"))throw new StudioError("PDF chỉ dùng làm tài liệu tham chiếu.");
    mime="application/pdf";extension="pdf";
  }else{
    let metadata:Metadata;try{metadata=await sharp(bytes,{limitInputPixels:36_000_000,failOn:"warning"}).metadata();}catch{throw new StudioError("Tệp không phải ảnh PNG, JPEG hoặc WebP hợp lệ.");}
    if(!metadata.format || !["png","jpeg","webp"].includes(metadata.format) || (metadata.pages||1)>1 || !metadata.width || !metadata.height)throw new StudioError("Chỉ nhận ảnh tĩnh PNG, JPEG, WebP.");
    // Decode pixels as well as the header so corrupt uploads never become registered media.
    try{await sharp(bytes,{limitInputPixels:36_000_000,failOn:"warning"}).stats();}catch{throw new StudioError("Ảnh bị hỏng hoặc không đọc được.");}
    extension=metadata.format==="jpeg"?"jpg":metadata.format;mime=metadata.format==="jpeg"?"image/jpeg":`image/${metadata.format}`;width=metadata.width;height=metadata.height;
  }
  const id=randomUUID(),storageName=`${id}.${extension}`,now=new Date().toISOString(),sha256=createHash("sha256").update(bytes).digest("hex");
  const root=studioMediaRoot();mkdirSync(root,{recursive:true});const destination=path.join(root,storageName);let written=false;
  db.exec("BEGIN IMMEDIATE");try{
    const used=Number(db.prepare("SELECT coalesce(sum(size),0) AS n FROM studio_media WHERE customer_id=?").get(customerId)!.n);
    const recent=Number(db.prepare("SELECT count(*) AS n FROM studio_media WHERE created_by=? AND created_at>?").get(actor.username,new Date(Date.now()-3600000).toISOString())!.n);
    if(used+bytes.length>1024*1024*1024 || recent>=120)throw new StudioError("Đã đạt giới hạn tải tệp. Vui lòng thử lại sau hoặc liên hệ Admin.",429);
    writeFileSync(destination,bytes,{flag:"wx"});written=true;
    db.prepare("INSERT INTO studio_media(id,customer_id,role,name,mime,size,sha256,storage_name,width,height,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id,customerId,role,path.basename(name.replaceAll("\\","/")).replace(/[\x00-\x1f]/g,"").slice(0,200)||`upload.${extension}`,mime,bytes.length,sha256,storageName,width,height,actor.username,now);
    db.prepare("INSERT INTO studio_events(customer_id,actor,action,target,created_at) VALUES(?,?,'media_uploaded',?,?)").run(customerId,actor.username,id,now);
    db.exec("COMMIT");
  }catch(error){if(db.isTransaction)db.exec("ROLLBACK");if(written)unlinkSync(destination);throw error;}
  return db.prepare("SELECT * FROM studio_media WHERE id=?").get(id) as StudioMedia;
}
export function resolveStudioBrandFile(fanpagesDir:string,slug:string,file:string){
  if(!/^[a-zA-Z0-9_-]+$/.test(slug)||file.includes("\\")||file.split("/").some((s)=>s===".."||s==="."))throw new StudioError("Đường dẫn ảnh không hợp lệ.");
  const rel=file.startsWith("workspace/fanpages/")?file.slice("workspace/fanpages/".length):file;
  if(!rel.startsWith(slug+"/"))throw new StudioError("Tệp không thuộc Brand.");
  try{
    const root=realpathSync(fanpagesDir),brand=realpathSync(path.join(root,slug)),resolved=realpathSync(path.join(root,rel));
    if(path.dirname(brand)!==root||!resolved.startsWith(brand+path.sep)||!statSync(resolved).isFile())throw new Error("outside");
    return resolved;
  }catch{throw new StudioError("Không tìm thấy tệp hợp lệ của Brand.",404);}
}
export async function importStudioImage(db:DatabaseSync,actor:StudioActor,customer:{id:string;slug:string|null},file:string,role:unknown="final"){
  const root=process.env.JAVIS_FANPAGES_DIR?.trim();if(!root||!customer.slug)throw new StudioError("Chưa cấu hình thư mục ảnh Javis.",409);
  const resolved=resolveStudioBrandFile(root,customer.slug,file);if(statSync(resolved).size>10*1024*1024)throw new StudioError("Ảnh AI quá lớn.",413);
  let bytes=readFileSync(resolved),filename=path.basename(resolved);
  if(path.extname(resolved).toLowerCase()===".svg"){
    bytes=await sharp(bytes,{density:300}).png().toBuffer();
    filename=filename.replace(/\.svg$/i,".png");
  }
  const hash=createHash("sha256").update(bytes).digest("hex"),parsedRole=z.enum(mediaRoles).parse(role);
  const existing=db.prepare("SELECT * FROM studio_media WHERE customer_id=? AND role=? AND sha256=? LIMIT 1").get(customer.id,parsedRole,hash) as StudioMedia|undefined;
  if(existing){studioMediaFile(existing);return existing;}
  return storeStudioUpload(db,actor,customer.id,bytes,filename,parsedRole);
}
export function legacyStudioPath(slug:string,fileUrl:string):string{
  if(!fileUrl.startsWith("/api/local-media?"))throw new StudioError("Chỉ nhập tài sản từ thư viện Javis đã lưu.");
  const file=new URL(fileUrl,"https://local.invalid").searchParams.get("path")||"";
  if(!file.startsWith(slug+"/")||file.split("/").some((part)=>part===".."||part===".")||file.includes("\\"))throw new StudioError("Tài sản không thuộc Brand.");
  return file;
}
export function studioMediaForJob(db:DatabaseSync,customerId:string,payload:Record<string,unknown>){
  const profile=payload.profile as {assets?:Array<{id:string}>}|undefined;
  const references=payload.references as Array<{id:string}>|undefined;
  const media=payload.media as Array<{id:string}>|undefined;
  const ids=Array.from(new Set([...(profile?.assets||[]),...(references||[]),...(media||[])].map((m)=>m.id)));
  return assertStudioMedia(db,customerId,ids).map((m)=>({id:m.id,role:m.role,path:studioMediaFile(m),sha256:m.sha256,mime:m.mime,width:m.width,height:m.height}));
}
export function readStudioSource(slug:string|null):{hash:string|null;content:string;available:boolean}{
  const root=process.env.JAVIS_FANPAGES_DIR?.trim();if(!slug||!root)return {hash:null,content:"",available:false};
  try{
    const file=resolveStudioBrandFile(root,slug,`${slug}/brand-kit.md`);if(statSync(file).size>1024*1024)throw new Error("oversize");
    const bytes=readFileSync(file);return {hash:createHash("sha256").update(bytes).digest("hex"),content:bytes.toString("utf8"),available:true};
  }catch{return {hash:null,content:"",available:false};}
}
export function readBrandConnectionSource(slug:string|null):string{
  const root=process.env.JAVIS_FANPAGES_DIR?.trim();if(!slug||!root)return "";
  try{
    const file=resolveStudioBrandFile(root,slug,`${slug}/ket-noi.md`);if(statSync(file).size>1024*1024)return "";
    return readFileSync(file,"utf8");
  }catch{return "";}
}
export function listBrandLogoCandidates(slug:string|null):string[]{
  const root=process.env.JAVIS_FANPAGES_DIR?.trim();if(!slug||!root)return [];
  const assetsDir=path.join(root,slug,"assets");
  if(!existsSync(assetsDir))return [];
  const found:string[]=[];
  try{
    const entries=readdirSync(assetsDir,{withFileTypes:true,recursive:true});
    for(const entry of entries){
      if(!entry.isFile())continue;
      const ext=path.extname(entry.name).toLowerCase();
      if(![".png",".jpg",".jpeg",".webp",".svg"].includes(ext))continue;
      const full=path.join(entry.parentPath,entry.name);
      const rel=path.relative(root,full).replace(/\\/g,"/");
      if(/logo|avatar/i.test(rel))found.push(rel);
    }
  }catch{return [];}
  return found.sort();
}
export function deleteStudioMedia(db:DatabaseSync,actor:StudioActor,customerId:string,mediaId:string):void{
  const media=db.prepare("SELECT * FROM studio_media WHERE id=? AND customer_id=?").get(mediaId,customerId) as StudioMedia|undefined;
  if(!media)throw new StudioError("Không tìm thấy tệp trong thư viện.",404);
  const inProfile=db.prepare("SELECT 1 FROM studio_profiles WHERE customer_id=? AND data LIKE ? LIMIT 1").get(customerId,`%${mediaId}%`);
  const inBatch=db.prepare("SELECT 1 FROM studio_batches WHERE customer_id=? AND reference_ids LIKE ? LIMIT 1").get(customerId,`%${mediaId}%`);
  const inDraft=db.prepare("SELECT 1 FROM studio_drafts d JOIN studio_batches b ON b.id=d.batch_id WHERE b.customer_id=? AND d.media_ids LIKE ? LIMIT 1").get(customerId,`%${mediaId}%`);
  if(inProfile||inBatch||inDraft)throw new StudioError("Tệp đang được dùng trong Brand Kit hoặc bài đã lưu, không thể xóa khỏi thư viện.",409);
  let filePath:string|null=null;
  try{filePath=studioMediaFile(media);}catch{filePath=null;}
  db.exec("BEGIN IMMEDIATE");
  try{
    db.prepare("DELETE FROM studio_media WHERE id=? AND customer_id=?").run(mediaId,customerId);
    db.prepare("INSERT INTO studio_events(customer_id,actor,action,target,created_at) VALUES(?,?,'media_deleted',?,?)").run(customerId,actor.username,mediaId,new Date().toISOString());
    db.exec("COMMIT");
  }catch(error){if(db.isTransaction)db.exec("ROLLBACK");throw error;}
  if(filePath){try{unlinkSync(filePath);}catch{ /* Best-effort cleanup after DB commit. */ }}
}
