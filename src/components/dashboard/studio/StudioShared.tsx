"use client";

import Image from "next/image";
import { createContext,useContext,useCallback,useEffect,useRef,useState } from "react";
import { Loader2,RefreshCw,Trash2,Upload,X } from "lucide-react";
import { SelectDropdown } from "@/components/ui/SelectDropdown";
import { useToast } from "@/components/ui/ToastProvider";
import type { BrandForm } from "@/lib/studio-schema";

export const inputClass="min-h-11 w-full min-w-0 rounded-xl border border-line bg-canvas px-3 py-2 text-base text-fg focus:border-accent focus:outline-none";
export const buttonClass="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line px-4 py-2 text-base text-fg hover:bg-elevated disabled:cursor-not-allowed disabled:opacity-50";
export const primaryButtonClass="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-accent bg-accent px-4 py-2 text-base font-medium !text-canvas hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-50";
export type StudioBrand={id:string;name:string;slug:string|null;revision:number|null;activeRevision:number|null;updatedAt:string|null};
export type MediaChoice={id:string;role:string;name:string;mime:string;size:number;width:number|null;height:number|null};
export const StudioApiContext=createContext("/api/admin/studio");
export function useStudioApiBase(){return useContext(StudioApiContext);}
export function useStudioFetch(){const base=useStudioApiBase();return useCallback(<T,>(query:string,body?:Record<string,unknown>,signal?:AbortSignal)=>fetchStudio<T>(base,query,body,signal),[base]);}
export function studioFetch<T>(query:string,body?:Record<string,unknown>,signal?:AbortSignal):Promise<T>{return fetchStudio<T>("/api/admin/studio",query,body,signal);}
async function fetchStudio<T>(base:string,query:string,body?:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
  const response=await fetch(base+query,{method:body?"POST":"GET",cache:"no-store",signal,...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await response.json() as T & {ok?:boolean;message?:string};
  if(!response.ok||!data.ok)throw new Error(data.message||"Chưa tải được dữ liệu. Vui lòng thử lại.");return data;
}
export function StudioMessage({error,message}:{error?:string;message?:string}){return <div aria-live="polite">{error&&<p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-base text-red-500">{error}</p>}{message&&<p role="status" className="rounded-xl border border-accent/30 bg-accent/10 p-3 text-base text-fg">{message}</p>}</div>;}
export function StudioBrandPicker({value,onChange,disabled=false}:{value:string;onChange:(id:string)=>void;disabled?:boolean}){
  const [brands,setBrands]=useState<StudioBrand[]>([]),[error,setError]=useState(""),[loading,setLoading]=useState(true);
  const studioFetch=useStudioFetch();
  const load=useCallback(async(signal?:AbortSignal)=>{setLoading(true);setError("");try{const result=await studioFetch<{brands:StudioBrand[]}>("",undefined,signal);setBrands(result.brands);}catch(e){if(!signal?.aborted)setError((e as Error).message);}finally{if(!signal?.aborted)setLoading(false);}},[studioFetch]);
  useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[load]);
  return <section className="space-y-3 rounded-2xl border border-line bg-surface p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-base font-semibold">Chọn Brand</h2><button className={buttonClass} type="button" onClick={()=>void load()} disabled={disabled||loading} aria-label="Tải lại danh sách Brand"><RefreshCw size={18}/></button></div>
    <SelectDropdown value={value} onChange={onChange} disabled={disabled||loading} ariaLabel="Brand cần thao tác" searchable searchPlaceholder="Tìm Brand..." options={brands.map((b)=>({value:b.id,label:b.name,sublabel:b.activeRevision?`Đang hoạt động: phiên bản ${b.activeRevision}`:b.revision?`Nháp phiên bản ${b.revision}`:"Chưa có hồ sơ Dashboard"}))}/>
    {loading&&<p className="flex items-center gap-2 text-sm text-fg-2"><Loader2 size={16} className="animate-spin"/>Đang tải Brand…</p>}
    {!loading&&!brands.length&&!error&&<p className="text-base text-fg-2">Chưa có Brand được phân công. Admin có thể tạo khách hàng tại mục Khách hàng hoặc cấp Brand cho tài khoản.</p>}
    <StudioMessage error={error}/>
  </section>;
}
export const mediaRoleLabels:Record<BrandForm["assets"][number]["role"],string>={avatar:"Avatar",logo_light:"Logo dùng trên nền sáng",logo_dark:"Logo dùng trên nền tối",logo_transparent:"Logo trong suốt",reference:"Ảnh tham chiếu AI",final:"Ảnh đăng bài",document:"Tài liệu tham khảo"};
export function StudioLegacyAssets({customerId,onImported}:{customerId:string;onImported:(id:string,role:BrandForm["assets"][number]["role"])=>void}){
  const studioFetch=useStudioFetch();
  const [assets,setAssets]=useState<Array<{id:string;title:string;assetType:string}>>([]),[assetId,setAssetId]=useState(""),[role,setRole]=useState<BrandForm["assets"][number]["role"]>("logo_light"),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{const c=new AbortController();void studioFetch<{assets:typeof assets}>("?view=legacy_assets&customerId="+encodeURIComponent(customerId),undefined,c.signal).then((r)=>{if(!c.signal.aborted)setAssets(r.assets);}).catch((e)=>{if(!c.signal.aborted)setError((e as Error).message);});return()=>c.abort();},[customerId,studioFetch]);
  if(!assets.length&&!error)return null;
  return <fieldset className="space-y-3 rounded-xl border border-line p-3" disabled={busy}><legend className="px-1 text-base">Nhập tài sản Javis đang có</legend><SelectDropdown value={assetId} onChange={setAssetId} ariaLabel="Tài sản Javis cũ" options={assets.map((a)=>({value:a.id,label:a.title}))}/><label className="block space-y-2"><span className="text-base">Dùng tài sản với vai trò</span><select className={inputClass} value={role} onChange={(e)=>setRole(e.target.value as typeof role)}>{(["avatar","logo_light","logo_dark","logo_transparent","document"] as const).map((r)=><option key={r} value={r}>{mediaRoleLabels[r]}</option>)}</select></label><button type="button" className={buttonClass} disabled={!assetId||busy} onClick={async()=>{setBusy(true);setError("");try{const r=await studioFetch<{media:{id:string}}>("",{action:"import_asset",customerId,assetId,role});onImported(r.media.id,role);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Nhập vào hồ sơ nháp</button><StudioMessage error={error}/></fieldset>;
}
export function StudioMediaPicker({video=false,customerId,role,selected,onChange,multiple=true,disabled=false}:{video?:boolean;customerId:string;role:BrandForm["assets"][number]["role"];selected:string[];onChange:(ids:string[])=>void;multiple?:boolean;disabled?:boolean}){
  const studioFetch=useStudioFetch(),apiBase=useStudioApiBase(),toast=useToast();
  const [media,setMedia]=useState<MediaChoice[]>([]),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const uploadRequest=useRef<AbortController|null>(null),selectedKey=selected.join(",");
  useEffect(()=>{setBusy(false);setMedia([]);return()=>uploadRequest.current?.abort();},[customerId]);
  const load=useCallback(async(signal?:AbortSignal)=>{try{const result=await studioFetch<{media:MediaChoice[]}>("?view=media&customerId="+encodeURIComponent(customerId),undefined,signal);if(!signal?.aborted)setMedia(result.media);}catch(e){if(!signal?.aborted)setError((e as Error).message);}},[customerId,studioFetch]);
  useEffect(()=>{const controller=new AbortController();setError("");void load(controller.signal);return()=>controller.abort();},[load,selectedKey]);
  async function upload(files:FileList|null){if(!files)return;const controller=new AbortController();uploadRequest.current=controller;setBusy(true);setError("");const ids=multiple?[...selected]:[];try{for(const file of Array.from(files).slice(0,multiple?10:1)){
    if(video&&(!file.name.toLowerCase().endsWith(".mp4")||file.size>90*1024*1024))throw new Error("Chọn MP4 tối đa 90 MB.");
    const response=await fetch(`${apiBase}/media?customerId=${encodeURIComponent(customerId)}&role=${role}&name=${encodeURIComponent(file.name)}`,{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:file,signal:controller.signal});
    const data=await response.json() as {ok?:boolean;message?:string;media:MediaChoice};if(controller.signal.aborted)return;if(!response.ok||!data.ok)throw new Error(data.message||"Không tải được tệp.");ids.push(data.media.id);onChange(multiple?Array.from(new Set(ids)).slice(0,10):ids.slice(-1));
  }}catch(e){if(!controller.signal.aborted)setError((e as Error).message);}finally{if(!controller.signal.aborted){await load(controller.signal);setBusy(false);}}}
  return <fieldset disabled={disabled||busy} className="min-w-0 space-y-3 rounded-xl border border-line p-3"><legend className="px-1 text-base">{video?"Video đăng":mediaRoleLabels[role]}</legend>
    <div className="flex flex-wrap items-center gap-3"><label className={buttonClass+" relative cursor-pointer"}><Upload size={17}/>{busy?"Đang tải…":"Tải tệp"}<input className="absolute inset-0 w-full cursor-pointer opacity-0" aria-label={"Tải "+(video?"video":mediaRoleLabels[role])} type="file" multiple={multiple} accept={video?"video/mp4":role==="document"||role==="reference"?"image/png,image/jpeg,image/webp,application/pdf":"image/png,image/jpeg,image/webp"} onChange={(e)=>{void upload(e.target.files);e.target.value="";}}/></label><span className="text-sm text-fg-2">{video?"MP4 H.264, tối đa 90 MB. Reels dọc 9:16, 3 đến 90 giây. Tin tối đa 60 giây.":"Tối đa 10 MB/tệp. PDF dùng làm tài liệu."}</span></div>
    {selected.length>0&&<div className="space-y-2"><p className="text-sm font-medium">Đang chọn ({selected.length})</p><div className={multiple?"grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4":"grid grid-cols-1 gap-3"}>{media.filter((m)=>m.role===role&&(m.mime==="video/mp4")===video&&selected.includes(m.id)).map((m)=><div key={m.id} className="min-w-0 space-y-2 rounded-xl border border-accent bg-accent/10 p-2.5">
      {m.mime.startsWith("image/")?<Image unoptimized width={180} height={120} className="h-24 w-full rounded-lg bg-elevated object-contain" src={apiBase+"/media?id="+m.id} alt={m.name}/>:<div className="flex h-24 items-center justify-center rounded-lg bg-elevated text-sm text-fg-2">{video?"Video MP4":"Tài liệu PDF"}</div>}
      <span className="block truncate text-sm" title={m.name}>{m.name}</span><button type="button" aria-label={"Gỡ "+m.name} className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-3 text-sm text-fg hover:bg-elevated" onClick={()=>onChange(selected.filter((id)=>id!==m.id))}><X size={16} aria-hidden="true"/>{m.mime.startsWith("image/")?"Gỡ ảnh":"Gỡ tệp"}</button>
    </div>)}</div></div>}
    {media.some((m)=>m.role===role&&(m.mime==="video/mp4")===video&&!selected.includes(m.id))&&<details className="space-y-3"><summary className="min-h-11 cursor-pointer text-sm font-medium">Chọn từ thư viện ({media.filter((m)=>m.role===role&&(m.mime==="video/mp4")===video&&!selected.includes(m.id)).length})</summary><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{media.filter((m)=>m.role===role&&(m.mime==="video/mp4")===video&&!selected.includes(m.id)).map((m)=><div key={m.id} className="min-w-0 space-y-2 rounded-xl border border-line p-2">
      <button type="button" disabled={disabled||busy} aria-label={"Chọn "+m.name} className="w-full min-w-0 text-left disabled:opacity-50" onClick={()=>onChange(multiple?[...selected,m.id].slice(0,10):[m.id])}>
        {m.mime.startsWith("image/")?<Image unoptimized width={180} height={120} className="h-24 w-full rounded-lg bg-elevated object-contain" src={apiBase+"/media?id="+m.id} alt={m.name}/>:<div className="flex h-24 items-center justify-center rounded-lg bg-elevated text-sm text-fg-2">{video?"Video MP4":"Tài liệu PDF"}</div>}
        <span className="mt-2 block truncate text-sm" title={m.name}>{m.name}</span><span className="text-xs text-fg-2">Chọn tệp</span>
      </button>
      <button type="button" disabled={disabled||busy} aria-label={"Xóa khỏi thư viện "+m.name} className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-xs text-fg-2 hover:border-red-500/40 hover:text-red-400 disabled:opacity-50" onClick={async()=>{setBusy(true);setError("");const tid=toast.loading("Đang xóa tệp khỏi thư viện…");try{await studioFetch("",{action:"delete_media",customerId,mediaId:m.id});setMedia((items)=>items.filter((item)=>item.id!==m.id));toast.update(tid,{type:"success",title:"Đã xóa tệp khỏi thư viện"});}catch(e){const msg=(e as Error).message;setError(msg);toast.update(tid,{type:"error",title:"Không xóa được tệp",description:msg});}finally{setBusy(false);}}}><Trash2 size={14} aria-hidden="true"/>Xóa khỏi thư viện</button>
    </div>)}</div></details>}
    <StudioMessage error={error}/>
  </fieldset>;
}
const jobLabels:Record<string,string>={created:"Chưa gửi",submitting:"Đang gửi",queued:"Đã xếp hàng",running:"Đang xử lý",unknown:"Chưa xác nhận, cần kiểm tra",completed:"Hoàn tất",failed:"Lỗi"};
const activeStatuses=["created","submitting","queued","running","unknown"];
type JobSummary={id:string;kind:string;status:string;error:string;createdAt:string;batchId?:string|null;itemId?:string|null};
const jobName=(kind:string)=>kind==="brand_analysis"?"Phân tích Brand Kit":kind==="content"?"Viết bài AI":"Kiểm tra QA";
type JobGroup={key:string;createdAt:string;jobs:JobSummary[]};
function groupJobs(jobs:JobSummary[]):JobGroup[]{
  const map=new Map<string,JobGroup>();
  for(const job of jobs){const key=job.batchId||job.id,g=map.get(key);if(g){g.jobs.push(job);if(job.createdAt<g.createdAt)g.createdAt=job.createdAt;}else map.set(key,{key,createdAt:job.createdAt,jobs:[job]});}
  return [...map.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
function groupSummary(g:JobGroup){
  const content=g.jobs.find((j)=>j.kind==="content"),qa=g.jobs.filter((j)=>j.kind==="qa"),single=g.jobs.length===1&&!content&&!qa.length;
  const failed=g.jobs.filter((j)=>j.status==="failed").length,active=g.jobs.some((j)=>activeStatuses.includes(j.status));
  const parts:string[]=[];
  if(content)parts.push("Viết bài: "+(jobLabels[content.status]||content.status));
  if(qa.length)parts.push("QA: "+qa.filter((j)=>j.status==="completed").length+"/"+qa.length+" xong"+(qa.some((j)=>j.status==="failed")?", "+qa.filter((j)=>j.status==="failed").length+" lỗi":""));
  if(single)parts.push(jobName(g.jobs[0].kind)+": "+(jobLabels[g.jobs[0].status]||g.jobs[0].status));
  return {text:parts.join(" · "),failed,active,done:!failed&&!active};
}
export function StudioJobs({customerId,refresh,onProposal,onUpdated,onFinished}:{customerId:string;refresh:number;onProposal?:(markdown:string)=>void;onUpdated?:()=>void;onFinished?:()=>void}){
  const studioFetch=useStudioFetch();
  const [jobs,setJobs]=useState<JobSummary[]>([]),[error,setError]=useState(""),[busy,setBusy]=useState(false),[result,setResult]=useState<{markdown?:string;missingFields?:string[];sources?:string[]}|null>(null);
  const pending=useRef<AbortController|null>(null);
  const load=useCallback(async(signal?:AbortSignal)=>{try{const data=await studioFetch<{jobs:JobSummary[]}>("?view=jobs&customerId="+encodeURIComponent(customerId),undefined,signal);if(!signal?.aborted)setJobs(data.jobs);}catch(e){if(!signal?.aborted)setError((e as Error).message);}},[customerId,studioFetch]);
  useEffect(()=>{const c=new AbortController();setResult(null);setJobs([]);setError("");setBusy(false);void load(c.signal);return()=>{c.abort();pending.current?.abort();};},[load,refresh]);
  const checkAll=useCallback(async(targets:JobSummary[])=>{if(!targets.length)return;pending.current?.abort();const controller=new AbortController();pending.current=controller;setBusy(true);setError("");try{
    for(const job of targets){const data=await studioFetch<{job:JobSummary&{result:typeof result}}>("",{action:"refresh_job",id:job.id},controller.signal);
      if(controller.signal.aborted)return;if(data.job.kind==="brand_analysis"&&data.job.result)setResult(data.job.result);
      if(["completed","failed"].includes(data.job.status))onFinished?.();}
    await load(controller.signal);if(!controller.signal.aborted)onUpdated?.();
  }catch(e){if(!controller.signal.aborted)setError((e as Error).message);}finally{if(!controller.signal.aborted)setBusy(false);}},[studioFetch,load,onUpdated,onFinished]);
  const activeJobs=jobs.filter((j)=>["queued","running","unknown","submitting"].includes(j.status)),activeKey=activeJobs.map((j)=>j.id+j.status).join(",");
  const checkRef=useRef(checkAll);checkRef.current=checkAll;const activeRef=useRef(activeJobs);activeRef.current=activeJobs;
  useEffect(()=>{if(!activeKey)return;const t=setInterval(()=>{void checkRef.current(activeRef.current);},10000);return()=>clearInterval(t);},[activeKey]);
  const groups=groupJobs(jobs).map((g)=>({g,s:groupSummary(g)})),attention=groups.filter((x)=>!x.s.done),history=groups.filter((x)=>x.s.done);
  const row=(job:JobSummary)=><div key={job.id} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"><span>{jobName(job.kind)}: {jobLabels[job.status]||job.status}</span>{job.error&&<span className="w-full text-red-500">{job.error}</span>}</div>;
  const card=({g,s}:{g:JobGroup;s:ReturnType<typeof groupSummary>})=><details key={g.key} open={!s.done} className="rounded-xl border border-line p-3"><summary className="min-h-9 cursor-pointer text-base"><span className="font-medium">{new Date(g.createdAt).toLocaleString("vi-VN")}</span><span className={"ml-2 "+(s.failed?"text-red-500":"text-fg-2")}>{s.text}</span></summary>
    <div className="mt-2 space-y-1.5">{g.jobs.map(row)}<details className="text-xs text-fg-2"><summary className="cursor-pointer">Chi tiết</summary>{g.jobs.map((j)=><p key={j.id} className="break-all">{jobName(j.kind)}: {j.id}</p>)}</details></div></details>;
  return <section className="space-y-3 rounded-2xl border border-line bg-surface p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Tiến độ AI và QA</h2>
      <button type="button" className={buttonClass} disabled={busy||!activeJobs.length} onClick={()=>void checkAll(activeJobs)}>{busy?<Loader2 size={17} className="animate-spin"/>:<RefreshCw size={17}/>}Làm mới</button></div>
    {!jobs.length&&<p className="text-base text-fg-2">Chưa có yêu cầu. Khi gửi, tiến độ tự cập nhật ở đây.</p>}
    {jobs.length>0&&!attention.length&&<p className="text-base text-fg-2">Không có việc nào đang chạy hoặc lỗi.</p>}
    {attention.map(card)}
    {history.length>0&&<details className="rounded-xl border border-line p-3"><summary className="min-h-9 cursor-pointer text-base text-fg-2">Lịch sử ({history.length} đợt đã xong)</summary><div className="mt-2 space-y-2">{history.slice(0,5).map(card)}{history.length>5&&<p className="text-xs text-fg-2">Chỉ hiện 5 đợt gần nhất.</p>}</div></details>}
    {result?.markdown&&<div className="space-y-3 rounded-xl border border-accent/40 p-4"><h3 className="font-semibold">Đề xuất của Cộng sự</h3><pre className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words font-sans text-base leading-relaxed">{result.markdown}</pre>{Boolean(result.missingFields?.length)&&<ul className="list-inside list-disc text-base text-fg-2">{result.missingFields!.map((field,i)=><li key={i}>{field}</li>)}</ul>}{result.sources?.length?<p className="whitespace-pre-wrap text-sm text-fg-2">Nguồn: {result.sources.join("\n")}</p>:null}{onProposal&&<button type="button" className={buttonClass} onClick={()=>onProposal(result.markdown!)}>Đưa vào bản nháp để chỉnh sửa</button>}</div>}
    <StudioMessage error={error}/>
  </section>;
}
