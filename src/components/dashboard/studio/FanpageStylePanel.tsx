"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import {Download,ScanSearch,Upload} from "lucide-react";
import {parseStyleMarkdown,styleFields,styleKeys,styleMarkdown,styleSchema,pageSchema,type FanpageStyle} from "@/lib/fanpage-style";
import {studioFetch,buttonClass,inputClass,primaryButtonClass} from "./StudioShared";

type Job={id:string;createdAt:string;status:string;url:string;error:string};
const finished=(j:Job)=>["completed","failed"].includes(j.status);
const states:Record<string,string>={created:"Đang chuẩn bị",submitting:"Đang giao",queued:"Đang chờ CRM",running:"Đang phân tích",unknown:"Chờ xác nhận",completed:"Đã có kết quả",failed:"Không hoàn tất"};
function download(style:FanpageStyle){
  const url=URL.createObjectURL(new Blob([styleMarkdown(style)],{type:"text/markdown;charset=utf-8"}));
  const a=document.createElement("a");a.download="phong-cach-"+style.scope+".md";a.href=url;a.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function FanpageStylePanel({customerId,slug,initialUrl,current,onChange,disabled}:{
  customerId:string;slug:string|null;initialUrl:string;current:FanpageStyle|null;
  onChange:(style:FanpageStyle|null)=>void;disabled:boolean;
}){
  const [url,setUrl]=useState(initialUrl.split(/\r?\n/)[0]||""),[own,setOwn]=useState(Boolean(initialUrl));
  const [jobs,setJobs]=useState<Job[]>([]),[preview,setPreview]=useState<FanpageStyle|null>(null);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const [retry,setRetry]=useState(0);
  const fileInput=useRef<HTMLInputElement>(null);
  const load=useCallback(async(signal?:AbortSignal)=>{
    const r=await studioFetch<{jobs:Job[]}>("?view=style_jobs&customerId="+encodeURIComponent(customerId),undefined,signal);
    if(!signal?.aborted)setJobs(r.jobs);
  },[customerId]);
  useEffect(()=>{const c=new AbortController();void load(c.signal).catch(e=>{if(!c.signal.aborted)setError(e.message);});return ()=>c.abort();},[load]);
  const running=jobs.find(j=>!finished(j));
  useEffect(()=>{
    if(!running||busy)return;
    const c=new AbortController();
    const timer=window.setTimeout(async()=>{
      try{
        const r=await studioFetch<{job:Job&{result:unknown}}>("",{action:"refresh_job",id:running.id},c.signal);
        if(c.signal.aborted)return;
        setError("");
        if(r.job.status==="completed"){
          const style=styleSchema.parse(r.job.result);setPreview(prev=>prev||style);
        }
        await load(c.signal);
      }catch(e){if(!c.signal.aborted){setError((e as Error).message);setRetry(v=>v+1);}}
    },12000);
    return ()=>{c.abort();window.clearTimeout(timer);};
  },[running,load,busy,retry]);
  async function perform(task:()=>Promise<void>){
    setBusy(true);setError("");setNotice("");
    try{await task();}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function start(){
    const page=pageSchema.safeParse(url);if(!page.success)throw new Error("Dán link HTTPS trực tiếp đến trang Facebook, bỏ link bài viết hoặc nhóm.");
    setPreview(null);
    try{await studioFetch("",{action:"create_job",kind:"brand_analysis",customerId,requestId:crypto.randomUUID(),scan:{url:page.data,mode:own?"own":"reference"}});}
    finally{await load();}
  }
  async function openResult(id:string){
    const {job}=await studioFetch<{job:{customerId:string;result:unknown}}>("?view=job&id="+encodeURIComponent(id));
    if(job.customerId!==customerId)throw new Error("Kết quả thuộc Brand khác.");
    setPreview(styleSchema.parse(job.result));
  }
  async function upload(file:File){
    setPreview(null);
    if(!/\.md$/i.test(file.name)||file.size>150000)throw new Error("Chọn hồ sơ .md v1 tối đa 150 KB.");
    const candidate=parseStyleMarkdown(new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer()));
    if(candidate.scope!=="reference"&&candidate.scope!==slug)throw new Error("Hồ sơ chính chủ thuộc Brand khác. Hãy quét lại ở chế độ tham khảo.");
    setPreview(candidate);
  }
  return <fieldset disabled={busy||disabled} className="min-w-0 space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-lg font-semibold"><ScanSearch size={20}/>Phân tích Fanpage</h2>
      <span className="break-all text-sm text-fg-2">{slug?"Cộng sự crm-"+slug:"Brand chưa có mã Javis"}</span></div>
    <p className="text-sm text-fg-2">Đọc tối đa 30 bài và 30 ảnh. Trang tham khảo chỉ dùng để học cách viết và bố cục. Giữ nguyên dữ kiện và nhận diện của Brand.</p>
    <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
      <input className={inputClass} type="url" aria-label="Link trang cần phân tích" placeholder="https://www.facebook.com/…" value={url} onChange={e=>setUrl(e.target.value)}/>
      <select aria-label="Loại trang" className={inputClass} value={own?"own":"reference"} onChange={e=>setOwn(e.target.value==="own")}><option value="own">Trang chính chủ</option><option value="reference">Trang tham khảo</option></select>
      <button type="button" className={primaryButtonClass} disabled={!slug||!url.trim()||!!running} onClick={()=>void perform(start)}>Phân tích</button>
    </div>
    <div className="flex flex-wrap gap-2"><input type="file" ref={fileInput} hidden accept=".md" onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void perform(()=>upload(f));}}/>
      <button type="button" className={buttonClass} onClick={()=>fileInput.current?.click()}><Upload size={16}/>Tải hồ sơ .md lên</button>
      <button type="button" className={buttonClass} onClick={()=>void perform(()=>load())}>Cập nhật tiến độ</button></div>
    {busy&&<p role="status">Đang xử lý…</p>}{error&&<p role="alert" className="break-words text-red-600">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {jobs.length>0&&<details open={!!running||jobs[0].status==="failed"}><summary className="cursor-pointer py-2">Lần phân tích gần nhất · {states[jobs[0].status]}</summary>
      {jobs.map(j=><div key={j.id} className="flex flex-wrap items-center gap-2 border-t border-line py-2 text-sm"><span className="min-w-0 flex-1 break-all">{j.url}<br/>{new Date(j.createdAt).toLocaleString("vi-VN")} · {states[j.status]}</span>
      {j.status==="completed"&&<button type="button" className={buttonClass} onClick={()=>void perform(()=>openResult(j.id))}>Xem kết quả</button>}{j.error&&<p className="w-full break-words">{j.error}</p>}</div>)}
    </details>}
    {current&&<details><summary className="cursor-pointer break-all py-2">Trong biểu mẫu · {current.source}</summary><pre className="whitespace-pre-wrap break-words py-3 font-sans text-sm">{styleMarkdown(current)}</pre>
      <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} onClick={()=>download(current)}>Tải hồ sơ trong biểu mẫu</button><button type="button" className={buttonClass} onClick={()=>{onChange(null);setNotice("Đã bỏ khỏi biểu mẫu. Bấm Lưu Brand Kit để xác nhận.");}}>Bỏ khỏi biểu mẫu</button></div></details>}
    {preview&&<div className="space-y-3 border-t border-line pt-4"><h3 className="font-semibold">Xem trước · {preview.scope==="reference"?"Tham khảo":"Chính chủ"}</h3>
      <p className="break-all text-sm">{preview.source}</p>
      <dl className="space-y-3">{styleKeys.map(k=><div key={k}><dt className="text-sm font-medium text-fg-2">{styleFields[k]}</dt>
      {current&&current.report[k]!==preview.report[k]&&<dd className="break-words text-sm text-muted line-through">{current.report[k]}</dd>}<dd className="break-words">{preview.report[k]}</dd></div>)}</dl>
      <details><summary className="cursor-pointer py-2">Dẫn chứng ({preview.report.sources.length})</summary>{preview.report.sources.map(s=><p key={s} className="break-all text-sm">{s}</p>)}</details>
      <p className="text-sm text-fg-2">Kiểm tra nguồn, thông tin riêng và mức độ phù hợp. Chỉ thay phong cách trong biểu mẫu. Bấm Lưu Brand Kit để dùng cho bài mới.</p>
      <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass} onClick={()=>download(preview)}><Download size={16}/>Tải xuống .md</button>
      <button type="button" className={primaryButtonClass} disabled={!slug} onClick={()=>{onChange(preview);setPreview(null);setNotice("Đã nạp phong cách. Bấm Lưu Brand Kit để xác nhận.");}}>Nạp vào Brand Kit</button>
      <button type="button" className={buttonClass} onClick={()=>setPreview(null)}>Đóng</button></div></div>}
  </fieldset>;
}
