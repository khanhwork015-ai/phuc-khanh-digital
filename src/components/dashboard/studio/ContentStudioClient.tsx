"use client";

import { useCallback,useEffect,useRef,useState } from "react";
import { Check,Plus,Save,Sparkles,RefreshCw,ShieldCheck } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";
import { FacebookPostPreview } from "@/components/content/FacebookPostPreview";
import { qaLabels,batchSchema,studioValidationMessage } from "@/lib/studio-schema";
import type { StudioBatch,StudioDraft } from "@/lib/dashboard-studio";
import { StudioBrandPicker,StudioMediaPicker,StudioJobs,StudioMessage,StudioApiContext,useStudioFetch,useStudioApiBase,inputClass,buttonClass,primaryButtonClass } from "./StudioShared";

function PostMedia({customerId,ids,targets,onChange}:{customerId:string;ids:string[];targets?:string[];onChange:(ids:string[],targets?:string[])=>void}){
  return <div className="space-y-3">
    <label>Loại bài <select className={inputClass} value={targets?"video":"image"} onChange={e=>onChange([],e.target.value==="video"?["reels"]:undefined)}>
      <option value="image">Ảnh / văn bản</option><option value="video">Video</option></select></label>
    {targets&&<fieldset className="flex flex-wrap gap-4"><legend className="mb-2">Nơi đăng video</legend>
      {Object.entries({reels:"Reels",page:"Trang"}).map(([key,label])=><label key={key} className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={targets.includes(key)} disabled={(targets.length===1&&targets.includes(key))} onChange={e=>onChange(ids,e.target.checked?[...targets,key]:targets.filter(t=>t!==key))}/>{label}</label>)}
    </fieldset>}
    <StudioMediaPicker key={targets?"video":"image"} video={!!targets} multiple={!targets} customerId={customerId} role="final" selected={ids} onChange={next=>onChange(next,targets)}/>
  </div>;
}
function previewUrl(base:string,id:string,targets?:string[]){return base+"/media?id="+id+(targets?"&video="+targets.join(","):"");}
type ManualPost={videoTargets?:string[];key:string;title:string;caption:string;mediaIds:string[]};
const blankPost=():ManualPost=>({key:crypto.randomUUID(),title:"",caption:"",mediaIds:[]});
const statusLabels:Record<string,string>={draft:"Nháp",waiting_ai:"Đang chờ AI",failed:"Tạo bài lỗi",qa_failed:"QA chưa đạt",qa_passed:"QA đạt",submitting_review:"Đang xác nhận gửi duyệt",in_review:"Đã vào cổng duyệt"};
type ComposerProps={customerId?:string;brandName?:string;embedded?:boolean;onSubmitted?:()=>Promise<void>};
export function ContentStudioClient(props:ComposerProps={}){return <StudioApiContext.Provider value="/api/review/studio"><ContentStudioForm key={props.customerId||"select"} {...props}/></StudioApiContext.Provider>;}
function ContentStudioForm({customerId:fixedCustomerId,brandName,embedded=false,onSubmitted}:ComposerProps){
  const studioFetch=useStudioFetch(),apiBase=useStudioApiBase(),toast=useToast();
  const [customerId,setCustomerId]=useState(fixedCustomerId||""),[mode,setMode]=useState<"manual"|"ai">("manual"),[multiple,setMultiple]=useState(false),[count,setCount]=useState(2),[posts,setPosts]=useState<ManualPost[]>([]),[prompt,setPrompt]=useState(""),[references,setReferences]=useState<string[]>([]),[documents,setDocuments]=useState<string[]>([]);
  const [batch,setBatch]=useState<StudioBatch|null>(null),[batches,setBatches]=useState<Array<{id:string;mode:string;createdAt:string}>>([]),[error,setError]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[jobsRefresh,setJobsRefresh]=useState(0),[dirty,setDirty]=useState(false),[nextBrand,setNextBrand]=useState<string|null>(null);
  const submission=useRef<{id:string;payload:string}|null>(null);
  const customerScope=useRef(customerId);customerScope.current=customerId;
  useEffect(()=>{setPosts([blankPost()]);},[]);
  const loadBatches=useCallback(async(id:string,signal?:AbortSignal)=>{try{const r=await studioFetch<{batches:typeof batches}>("?view=batches&customerId="+encodeURIComponent(id),undefined,signal);if(!signal?.aborted)setBatches(r.batches);}catch(e){if(!signal?.aborted)setError((e as Error).message);}},[studioFetch]);
  useEffect(()=>{if(!customerId)return;const c=new AbortController();void loadBatches(customerId,c.signal);return()=>c.abort();},[customerId,loadBatches]);
  function selectBrand(id:string){setCustomerId(id);setBatch(null);setBatches([]);setReferences([]);setDocuments([]);setPosts([blankPost()]);setPrompt("");setDirty(false);submission.current=null;setError("");setMessage("");}
  useEffect(()=>{if(!dirty)return;const handler=(e:BeforeUnloadEvent)=>{e.preventDefault();};window.addEventListener("beforeunload",handler);return()=>window.removeEventListener("beforeunload",handler);},[dirty]);
  async function openBatch(id:string){setBusy(true);setError("");try{const result=await studioFetch<{batch:StudioBatch}>("?view=batch&id="+id);setBatch(result.batch);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function refreshBatch(){if(batch){const scope=customerId,r=await studioFetch<{batch:StudioBatch}>("?view=batch&id="+batch.id);if(customerScope.current===scope&&r.batch.customerId===scope)setBatch(r.batch);}}
  async function queueAi(target:StudioBatch){const result=await studioFetch<{job:{status:string;error?:string}}>("",{action:"create_job",requestId:target.id,customerId:target.customerId,kind:"content",batchId:target.id,prompt:""});if(!["queued","running","completed"].includes(result.job.status))throw new Error(result.job.error||"Chưa xác nhận giao việc AI. Kiểm tra tiến độ.");setJobsRefresh((n)=>n+1);}
  async function create(){if(!customerId||busy)return;setBusy(true);setError("");setMessage("");const tid=toast.loading(mode==="ai"?"Đang lưu đợt và giao AI…":"Đang lưu bản nháp…");try{
    const payload={customerId,mode,prompt:mode==="ai"?prompt:"",referenceIds:mode==="ai"?[...references,...documents]:[],...(mode==="manual"?{posts:multiple?posts:posts.slice(0,1)}:{count:multiple?count:1})};
    const serialized=JSON.stringify(payload);if(submission.current?.payload!==serialized)submission.current={id:crypto.randomUUID(),payload:serialized};
    const input={...payload,requestId:submission.current!.id};const validation=batchSchema.safeParse(input);if(!validation.success)throw new Error(studioValidationMessage(validation.error.issues));
    const r=await studioFetch<{batch:StudioBatch}>("",{action:"create_batch",...input});setBatch(r.batch);setDirty(false);await loadBatches(customerId);
    if(mode==="ai"){try{await queueAi(r.batch);setPrompt("");setReferences([]);setDocuments([]);setMessage("Đã giao AI tạo bài. Khi xong và đạt QA, bài sẽ tự vào Chờ duyệt cho Admin.");toast.update(tid,{type:"success",title:"Đã giao AI tạo bài",description:"Bài đạt QA sẽ tự vào Chờ duyệt."});}catch(e){const msg="Đợt đã được lưu. "+(e as Error).message;setError(msg);toast.update(tid,{type:"error",title:"Đã lưu đợt nhưng chưa giao được AI",description:(e as Error).message});setJobsRefresh((n)=>n+1);}}
    else{setMessage("Đã lưu từng bài vào kho nháp. Kiểm tra QA trước khi gửi duyệt.");toast.update(tid,{type:"success",title:"Đã lưu bản nháp",description:"Kiểm tra QA trước khi gửi duyệt."});}
  }catch(e){const msg=(e as Error).message;setError(msg);toast.update(tid,{type:"error",title:"Không lưu được đợt nội dung",description:msg});}finally{setBusy(false);}}
  function changePost(key:string,patch:Partial<ManualPost>){setPosts((items)=>items.map((item)=>item.key===key?{...item,...patch}:item));setDirty(true);}
  return <div className="space-y-6">{!embedded&&<header><h1 className="text-2xl font-semibold">Tạo bài{brandName?" · "+brandName:""}</h1><p className="mt-2 text-base text-fg-2">Viết thủ công hoặc giao AI, lưu nháp rồi kiểm tra QA trước khi gửi duyệt.</p></header>}
    {!fixedCustomerId&&<StudioBrandPicker value={customerId} disabled={busy} onChange={(id)=>{if(dirty)setNextBrand(id);else selectBrand(id);}}/>}
    <StudioMessage error={error} message={message}/>
    {customerId&&<>
      <section className="space-y-5 rounded-2xl border border-line bg-surface p-4 sm:p-5"><h2 className="text-lg font-semibold">Đợt nội dung mới</h2><fieldset disabled={busy} className="space-y-5">
        <div className="flex flex-wrap gap-3"><button className={buttonClass+(mode==="manual"?" border-accent bg-accent/10":"")} type="button" aria-pressed={mode==="manual"} onClick={()=>setMode("manual")}>Viết thủ công</button><button className={buttonClass+(mode==="ai"?" border-accent bg-accent/10":"")} type="button" aria-pressed={mode==="ai"} onClick={()=>setMode("ai")}><Sparkles size={18}/>AI tạo bài</button></div>
        <label className={"inline-flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-4 py-2.5 text-base font-medium transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent "+(multiple?"border-accent bg-accent/10 text-fg":"border-line bg-canvas text-fg-2 hover:border-line-strong hover:text-fg")}>
          <input className="sr-only" type="checkbox" checked={multiple} onChange={(e)=>setMultiple(e.target.checked)}/>
          <span aria-hidden="true" className={"flex size-6 shrink-0 items-center justify-center rounded-md border transition-colors "+(multiple?"border-accent bg-accent text-canvas":"border-line-strong bg-surface text-transparent")}>
            <Check size={16} strokeWidth={3}/>
          </span>
          <span>Tạo nhiều bài trong một đợt</span>
          <span className="rounded-md bg-elevated px-2 py-0.5 text-xs text-fg-2">Tối đa 30 bài</span>
        </label>
        {mode==="ai"?<><label className="block space-y-2"><span className="text-base">Prompt nội dung</span><textarea className={inputClass+" min-h-36"} maxLength={20000} value={prompt} onChange={(e)=>{setPrompt(e.target.value);setDirty(true);}} placeholder="Mục tiêu, chủ đề, góc kể chuyện và điều muốn lưu ý…"/></label>{multiple&&<label className="block space-y-2"><span className="text-base">Số bài muốn tạo (1-30)</span><input className={inputClass} type="number" min={1} max={30} value={count} onChange={(e)=>{setCount(Number(e.target.value));setDirty(true);}}/></label>}
          <StudioMediaPicker customerId={customerId} role="reference" selected={references} onChange={(ids)=>{setReferences(ids);setDirty(true);}}/><StudioMediaPicker customerId={customerId} role="document" selected={documents} onChange={(ids)=>{setDocuments(ids);setDirty(true);}}/><p className="text-sm text-fg-2">Ảnh tham chiếu là brief cho AI. Ảnh đăng được chọn riêng ở từng bản nháp.</p>
        </>:<>{(multiple?posts:posts.slice(0,1)).map((post,index)=><article key={post.key} className="space-y-4 rounded-xl border border-line p-4"><h3 className="text-base font-semibold">Bài {index+1}</h3><label className="block space-y-2"><span className="text-base">Tiêu đề</span><input className={inputClass} maxLength={240} value={post.title} onChange={(e)=>changePost(post.key,{title:e.target.value})}/></label><label className="block space-y-2"><span className="text-base">Nội dung caption</span><textarea className={inputClass+" min-h-40"} maxLength={20000} value={post.caption} onChange={(e)=>changePost(post.key,{caption:e.target.value})}/></label><PostMedia customerId={customerId} ids={post.mediaIds} targets={post.videoTargets} onChange={(mediaIds,videoTargets)=>changePost(post.key,{mediaIds,videoTargets})}/><details><summary className="min-h-11 cursor-pointer text-base">Xem trước bài</summary><FacebookPostPreview pageName="Brand đang chọn" timeLabel="Bản nháp" caption={post.caption} mediaUrls={post.mediaIds.map((id)=>previewUrl(apiBase,id,post.videoTargets))}/></details></article>)}{multiple&&<button type="button" className={buttonClass} disabled={posts.length>=30} onClick={()=>{setPosts((items)=>[...items,blankPost()]);setDirty(true);}}><Plus size={18}/>Thêm bài ({posts.length}/30)</button>}</>}
        <div className="flex flex-wrap gap-3"><button type="button" className={primaryButtonClass} disabled={busy} onClick={()=>void create()}>{mode==="ai"?<Sparkles size={18}/>:<Save size={18}/>} {mode==="ai"?"Tạo bài":"Lưu bản nháp"}</button>{(dirty||prompt||references.length>0||documents.length>0)&&<button type="button" className={buttonClass} onClick={()=>{submission.current=null;setPosts([blankPost()]);setPrompt("");setReferences([]);setDocuments([]);setDirty(false);setMessage("");}}>Xoá nhập</button>}</div>
      </fieldset></section>
      <StudioJobs key={customerId} customerId={customerId} refresh={jobsRefresh} onUpdated={()=>{void refreshBatch().catch((e)=>{if(customerScope.current===customerId)setError((e as Error).message);});}}/>
      {batch?.customerId===customerId&&(batch.mode==="manual"||batch.items.some((i)=>i.status!=="waiting_ai"))&&<section className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{batch.items.length} bài trong đợt</h2><button type="button" className={buttonClass} disabled={busy} onClick={()=>void openBatch(batch.id)}><RefreshCw size={18}/>Cập nhật bài</button></div>
        {batch.items.map((item)=><DraftCard key={item.id} item={item} batch={batch} onSubmitted={onSubmitted} onUpdated={async()=>{setJobsRefresh((n)=>n+1);await refreshBatch();}}/>)}</section>}
      {batches.length>0&&<details className="rounded-2xl border border-line bg-surface p-4"><summary className="flex min-h-9 cursor-pointer items-center justify-between text-base font-semibold"><span>Các đợt đã tạo ({batches.length})</span></summary><div className="mt-3 space-y-3"><div className="flex flex-wrap gap-2">{batches.slice(0,5).map((b)=><button type="button" className={buttonClass+(batch?.id===b.id?" border-accent":"")} key={b.id} disabled={busy} onClick={()=>void openBatch(b.id)}>{b.mode==="ai"?"AI":"Thủ công"} · {new Date(b.createdAt).toLocaleString("vi-VN")}</button>)}</div>{batches.length>5&&<details><summary className="min-h-9 cursor-pointer text-sm text-fg-2">Đợt cũ hơn ({batches.length-5})</summary><div className="mt-2 flex flex-wrap gap-2">{batches.slice(5).map((b)=><button type="button" className={buttonClass+(batch?.id===b.id?" border-accent":"")} key={b.id} disabled={busy} onClick={()=>void openBatch(b.id)}>{b.mode==="ai"?"AI":"Thủ công"} · {new Date(b.createdAt).toLocaleString("vi-VN")}</button>)}</div></details>}</div></details>}
    </>}
    <ConfirmDialog open={nextBrand!==null} onClose={()=>setNextBrand(null)} onConfirm={()=>{selectBrand(nextBrand!);setNextBrand(null);}} title="Đổi Brand đang soạn" description="Nội dung chưa lưu sẽ không được chuyển sang Brand khác. Anh/chị có thể hủy để lưu nháp trước." confirmLabel="Đổi Brand"/>
  </div>;
}
function DraftCard({item,batch,onUpdated,onSubmitted}:{item:StudioDraft;batch:StudioBatch;onUpdated:()=>Promise<void>;onSubmitted?:()=>Promise<void>}){
  const studioFetch=useStudioFetch(),apiBase=useStudioApiBase(),toast=useToast();
  const [videoTargets,setTargets]=useState(item.videoTargets),[title,setTitle]=useState(item.title),[caption,setCaption]=useState(item.caption),[mediaIds,setMediaIds]=useState(item.mediaIds),[baseVersion,setBaseVersion]=useState(item.version),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[confirm,setConfirm]=useState(false);
  useEffect(()=>{if(!dirty){setTargets(item.videoTargets);setTitle(item.title);setCaption(item.caption);setMediaIds(item.mediaIds);setBaseVersion(item.version);}},[item,dirty]);
  const editable=["draft","failed","qa_failed","qa_passed"].includes(item.status);
  async function act(action:"save"|"qa"|"retry"|"submit"){
    if(busy)return;setBusy(true);setError("");
    const loadingText=action==="save"?"Đang lưu chỉnh sửa…":action==="qa"?"Đang gửi yêu cầu QA…":action==="retry"?"Đang gửi AI thử lại…":"Đang gửi bài vào cổng duyệt…";
    const successText=action==="save"?"Đã lưu chỉnh sửa bản nháp.":action==="qa"?"Đã gửi yêu cầu QA.":action==="retry"?"Đã xếp hàng AI thử lại.":"Đã gửi bài vào cổng duyệt.";
    const tid=toast.loading(loadingText);
    try{
      if(action==="save"){await studioFetch("",{action:"update_draft",id:item.id,version:baseVersion,title,caption,mediaIds,videoTargets});setDirty(false);}
      else if(action==="qa"||action==="retry")await studioFetch("",{action:"create_job",requestId:crypto.randomUUID(),customerId:batch.customerId,kind:action==="qa"?"qa":"content",...(action==="qa"?{itemId:item.id}:{batchId:batch.id,itemId:item.id}),prompt:""});
      else{await studioFetch("",{action:"submit_review",id:item.id,version:item.version});setConfirm(false);await onSubmitted?.();}
      await onUpdated();
      toast.update(tid,{type:"success",title:successText});
    }catch(e){const msg=(e as Error).message;setError(msg);toast.update(tid,{type:"error",title:"Thao tác chưa hoàn tất",description:msg});}finally{setBusy(false);}
  }
  const failedCheck=item.qa?.checks.find((c)=>!c.passed);
  const wrap=(children:React.ReactNode)=>item.status==="in_review"?<details className="rounded-2xl border border-line bg-surface p-4"><summary className="flex min-h-9 cursor-pointer flex-wrap items-center justify-between gap-2"><span className="text-base font-semibold">{item.title}</span><span className="rounded-lg bg-elevated px-3 py-1 text-sm text-fg-2">{statusLabels.in_review}</span></summary><div className="mt-4 space-y-4">{children}</div></details>:<article className="space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">{children}</article>;
  return wrap(<><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg font-semibold">{item.title||"Bài đang chờ AI"}</h3><span className="rounded-lg bg-elevated px-3 py-2 text-sm text-fg-2">{statusLabels[item.status]||item.status}</span></div>{item.status==="qa_failed"&&failedCheck&&<p className="text-sm text-red-500">QA chưa đạt: {qaLabels[failedCheck.key]}. {failedCheck.evidence}</p>}<StudioMessage error={error||item.error}/>
    {editable&&<fieldset disabled={busy} className="space-y-4"><label className="block space-y-2"><span className="text-base">Tiêu đề bản nháp</span><input className={inputClass} maxLength={240} value={title} onChange={(e)=>{setTitle(e.target.value);setDirty(true);}}/></label><label className="block space-y-2"><span className="text-base">Caption bản nháp</span><textarea className={inputClass+" min-h-40"} value={caption} maxLength={20000} onChange={(e)=>{setCaption(e.target.value);setDirty(true);}}/></label><PostMedia customerId={batch.customerId} ids={mediaIds} targets={videoTargets} onChange={(ids,targets)=>{setMediaIds(ids);setTargets(targets);setDirty(true);}}/></fieldset>}
    {item.caption&&<details><summary className="min-h-11 cursor-pointer text-base">Xem trước Facebook</summary><FacebookPostPreview pageName="Brand đang chọn" timeLabel="Bản nháp" caption={dirty?caption:item.caption} mediaUrls={(dirty?mediaIds:item.mediaIds).map((id)=>previewUrl(apiBase,id,dirty?videoTargets:item.videoTargets))}/></details>}
    {item.qa&&<div className="space-y-2 rounded-xl border border-line p-3"><h4 className="text-base font-medium">Kết quả QA</h4>{item.qa.checks.map((check)=><p className={"break-words text-sm "+(check.passed?"text-fg-2":"text-red-500")} key={check.key}>{qaLabels[check.key]}: {check.passed?"Đạt":"Chưa đạt"}. {check.evidence}</p>)}</div>}
    <div className="flex flex-wrap gap-3">{editable&&<><button type="button" className={buttonClass} disabled={busy||!dirty} onClick={()=>void act("save")}><Save size={17}/>Lưu sửa</button>{batch.mode==="ai"&&item.status==="draft"&&!dirty?<span className="self-center text-sm text-muted">Đang tự QA, đạt sẽ tự gửi Admin duyệt.</span>:<button type="button" className={buttonClass} disabled={busy||dirty||!item.caption} onClick={()=>void act("qa")}><ShieldCheck size={17}/>{item.status==="qa_failed"?"QA lại":"Yêu cầu QA"}</button>}</>}{batch.mode==="ai"&&item.status==="failed"&&<button type="button" className={buttonClass} disabled={busy||dirty} onClick={()=>void act("retry")}>AI thử lại bài lỗi</button>}{["qa_passed","submitting_review"].includes(item.status)&&<button type="button" className={buttonClass+" border-accent"} disabled={busy||dirty} onClick={()=>setConfirm(true)}>{item.status==="submitting_review"?"Kiểm tra lại gửi duyệt":"Gửi vào cổng duyệt"}</button>}</div>
    {item.reviewFile&&<p className="break-all text-sm text-fg-2">Bài đã chuyển: {item.reviewFile}</p>}
    <ConfirmDialog open={confirm} onClose={()=>setConfirm(false)} onConfirm={()=>act("submit")} title="Gửi bài đã đạt QA" description="Bài sẽ vào hàng chờ Admin duyệt hiện có. Lịch đăng và thao tác đăng tiếp tục theo quy trình duyệt." confirmLabel="Gửi duyệt" errorMessage={error}/>
  </>);
}
