import { videoResponse } from "@/lib/video-response";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { studioCustomer,StudioError,type StudioMedia } from "@/lib/dashboard-studio";
import { readStudioBytes,requireStudioApi,studioApiError,studioJson } from "@/lib/studio-api";
import { storeStudioUpload,studioMediaFile } from "@/lib/studio-files";

export async function handleStudioMediaGet(req:Request,kind:"brand"|"content"){try{
  const actor=await requireStudioApi(req,kind),db=getSqliteDb(),id=z.string().uuid().parse(new URL(req.url).searchParams.get("id"));
  const media=db.prepare("SELECT * FROM studio_media WHERE id=?").get(id) as StudioMedia|undefined;
  if(kind==="content"&&media&&!["final","reference","document"].includes(media.role))throw new StudioError("Không tìm thấy tệp.",404);
  if(!media)throw new StudioError("Không tìm thấy tệp.",404);studioCustomer(db,actor,media.customer_id);
  if(media.mime==="video/mp4")return videoResponse(req,studioMediaFile(media));
  const bytes=readFileSync(studioMediaFile(media));if(createHash("sha256").update(bytes).digest("hex")!==media.sha256)throw new StudioError("Tệp đã thay đổi ngoài hệ thống. Cần tải lại bản gốc.",409);
  return new NextResponse(new Uint8Array(bytes),{headers:{"Content-Type":media.mime,"Content-Length":String(bytes.length),"Cache-Control":"private, no-store","Vary":"Cookie",
    "X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; sandbox","Content-Disposition":media.mime==="application/pdf"?'attachment; filename="reference.pdf"':"inline"}});
}catch(error){return studioApiError(error);}}
export async function handleStudioMediaPost(req:Request,kind:"brand"|"content"){try{
  const actor=await requireStudioApi(req,kind),q=new URL(req.url).searchParams,db=getSqliteDb(),customerId=z.string().min(1).max(160).parse(q.get("customerId"));
  studioCustomer(db,actor,customerId);
  if(kind==="content"&&!["final","reference","document"].includes(q.get("role")||""))throw new StudioError("Loại tệp không dùng cho tạo bài.",400);
  const ctype=req.headers.get("content-type")||"";
  const raw=ctype.startsWith("application/octet-stream");
  if(!raw&&!ctype.startsWith("multipart/form-data;"))throw new StudioError("Cần tải tệp theo biểu mẫu.",415);
  const video=raw&&q.get("role")==="final"&&/\.mp4$/i.test(q.get("name")||"");
  const bytes=await readStudioBytes(req,video?90*1024*1024:10*1024*1024+65536);
  if(bytes.length===0)throw new StudioError("Tệp chưa đến được máy chủ (nội dung rỗng). Vui lòng thử lại; nếu vẫn lỗi báo Admin.",400);
  let data:Buffer,name:string;
  if(raw){data=bytes;name=(q.get("name")||"upload").slice(0,200);}
  else{
    let form:FormData;try{form=await new Request(req.url,{method:"POST",headers:{"Content-Type":ctype},body:new Uint8Array(bytes)}).formData();}catch{throw new StudioError("Gói tệp tải lên bị hỏng khi truyền. Vui lòng thử lại; nếu vẫn lỗi báo Admin.",400);}
    const file=form.get("file");if(!file || typeof file==="string")throw new StudioError("Chưa chọn tệp.");
    data=Buffer.from(await file.arrayBuffer());name=file.name;
  }
  const media=await storeStudioUpload(db,actor,customerId,data,name,q.get("role"));
  return studioJson({media:{id:media.id,role:media.role,name:media.name,mime:media.mime,size:media.size,width:media.width,height:media.height}},201);
}catch(error){return studioApiError(error);}}
