"use client";

import { useEffect,useRef,useState } from "react";
import { Sparkles,X } from "lucide-react";
import { ContentStudioClient } from "@/components/dashboard/studio/ContentStudioClient";

export function ReviewContentStudioButton({customerId,brandName,onChanged,compact=false}:{customerId:string;brandName?:string;onChanged:()=>Promise<void>;compact?:boolean}){
  const [open,setOpen]=useState(false),dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current;if(!element)return;
    if(open&&!element.open)element.showModal();else if(!open&&element.open)element.close();
    if(!open)return;
    const previous=document.body.style.overflow;document.body.style.overflow="hidden";
    return()=>{document.body.style.overflow=previous;};
  },[open]);
  return <>
    <button type="button" aria-haspopup="dialog" onClick={()=>setOpen(true)} className={compact?"inline-flex min-h-10 items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-4 text-xs font-bold text-accent":"inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-line-accent bg-accent-muted px-3.5 py-2 text-xs font-semibold text-accent hover:border-accent"}><Sparkles size={14} aria-hidden="true"/>Tạo bài</button>
    <dialog ref={dialog} aria-label={`Tạo bài cho ${brandName||"Brand"}`} onCancel={(event)=>{event.preventDefault();setOpen(false);}} onClick={(event)=>{if(event.target===event.currentTarget)setOpen(false);}} className="m-auto max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),76rem)] overflow-y-auto rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/70">
      <div className="space-y-5 p-4 sm:p-6"><header className="flex items-start justify-between gap-3"><div><h2 className="text-xl font-semibold">Tạo bài · {brandName||"Brand đang chọn"}</h2><p className="mt-2 text-sm text-fg-2">Tạo một bài hoặc nhiều bài, viết thủ công hoặc giao AI. Bài mới được lưu nháp để kiểm tra trước khi gửi duyệt.</p></div><button type="button" onClick={()=>setOpen(false)} aria-label="Đóng cửa sổ tạo bài" className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-line"><X size={18}/></button></header>
        <ContentStudioClient customerId={customerId} brandName={brandName} embedded onSubmitted={onChanged}/>
      </div>
    </dialog>
  </>;
}
