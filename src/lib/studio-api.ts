import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { studioEnabledFor } from "@/lib/studio-flags";
import { StudioError } from "@/lib/dashboard-studio";
import { appSurface } from "@/lib/app-surface";
import { studioValidationMessage } from "@/lib/studio-schema";
import { isPinVerifiedUntil } from "@/lib/pin-session";
import { canManageContent } from "@/lib/permissions";

export const studioJson=(data:Record<string,unknown>,status=200)=>NextResponse.json({ok:true,...data},{status,headers:{"Cache-Control":"private, no-store","Vary":"Cookie"}});
export function studioApiError(error:unknown){
  if(!(error instanceof StudioError)&&!(error instanceof z.ZodError))console.error("[studio-api] unexpected error",error);
  const status=error instanceof StudioError?error.status:error instanceof z.ZodError?400:500;
  const message=error instanceof StudioError?error.message:error instanceof z.ZodError?studioValidationMessage(error.issues):"Không thực hiện được thao tác. Dữ liệu đã nhập được giữ lại để kiểm tra.";
  return NextResponse.json({ok:false,message},{status,headers:{"Cache-Control":"private, no-store"}});
}
export async function requireStudioApi(req:Request,kind:"brand"|"content"="brand"){
  const surface=appSurface(req.headers.get("host")||new URL(req.url).host);
  if(!studioEnabledFor() || kind==="brand"&&surface==="approval" || kind==="content"&&surface==="dashboard")throw new StudioError("Chức năng chưa được mở trên cổng này.",404);
  const user=await getSessionUser();if(!user)throw new StudioError("Vui lòng đăng nhập.",401);
  if(!isPinVerifiedUntil(user.pinVerifiedUntil))throw new StudioError("Vui lòng xác nhận mã PIN để tiếp tục.",403);
  if(user.role==="CUSTOMER")throw new StudioError("Chức năng chỉ dành cho nội bộ.",403);
  if(kind==="content"&&!canManageContent(user.role))throw new StudioError("Tài khoản không có quyền tạo bài.",403);
  if(!studioEnabledFor(user.role))throw new StudioError("Chức năng chưa được mở cho tài khoản này.",404);
  if(req.method!=="GET"){
    const origin=req.headers.get("origin"),expected=new URL(req.url);
    if(origin && new URL(origin).host!==(req.headers.get("host")||expected.host))throw new StudioError("Không chấp nhận yêu cầu từ trang khác.",403);
  }return user;
}
export async function readStudioBytes(req:Request,max:number):Promise<Buffer>{
  const length=Number(req.headers.get("content-length"));if(Number.isFinite(length)&&length>max)throw new StudioError("Dữ liệu tải lên quá lớn.",413);
  const reader=req.body?.getReader();if(!reader)return Buffer.alloc(0);const chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw new StudioError("Dữ liệu tải lên quá lớn.",413);}chunks.push(value);}}finally{reader.releaseLock();}
  return Buffer.concat(chunks,size);
}
export async function readStudioJson(req:Request):Promise<unknown>{
  if(!req.headers.get("content-type")?.includes("application/json"))throw new StudioError("Cần gửi dữ liệu JSON.",415);
  try{return JSON.parse((await readStudioBytes(req,2*1024*1024)).toString("utf8"));}catch(error){if(error instanceof StudioError)throw error;throw new StudioError("Dữ liệu JSON không hợp lệ.");}
}
