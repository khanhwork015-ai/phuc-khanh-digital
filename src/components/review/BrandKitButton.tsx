"use client";
import { Palette, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BrandKitSummary } from "@/components/ui/BrandKitSummary";

type Asset = { title: string; assetType: string; fileUrl: string | null; metadata: {
  hotline?: string; address?: string; pronouns?: string; tone?: string; style?: string;
  avoidWords?: string[]; pricingLines?: Array<{ name: string; price: string }>; colors?: string[];
} | null };
type Kit = { customer: { code: string; businessName: string }; assets: Asset[] };
export function BrandKitButton({ customerId, customerSlug }: { customerId?: string; customerSlug?: string | null }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Kit | null>(null);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    const controller = new AbortController();
    setData(null); setError("");
    const query = new URLSearchParams(customerId ? { customerId } : { customerSlug: customerSlug ?? "" });
    void fetch(`/api/review/brand-kit?${query}`, { signal: controller.signal, cache: "no-store" }).then(async (res) => {
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.message ?? "Không tải được Brand Kit.");
      if (!controller.signal.aborted) setData(json);
    }).catch((failure) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Lỗi kết nối."); });
    return () => controller.abort();
  }, [open, customerId, customerSlug]);
  const metadata = data?.assets.map((asset) => asset.metadata).filter((item) => item !== null) ?? [];
  return <>
    <button type="button" disabled={!customerId && !customerSlug} onClick={() => setOpen(true)}
      title={!customerId && !customerSlug ? "Chọn một Brand để xem Brand Kit" : undefined}
      className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-line px-3.5 text-xs font-semibold text-accent hover:bg-elevated disabled:opacity-45"><Palette aria-hidden="true" size={14} />Brand Kit</button>
    {open && <dialog ref={dialog} aria-label="Brand Kit" onCancel={(event) => event.preventDefault()}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-hidden rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/75">
      <div onClick={(event) => event.stopPropagation()} className="flex max-h-[90dvh] flex-col overflow-hidden">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3.5 sm:px-6"><h2 className="text-lg font-bold">Brand Kit</h2>
          <button type="button" aria-label="Đóng Brand Kit" onClick={() => setOpen(false)} className="rounded-lg border border-line bg-surface p-2 hover:bg-elevated"><X size={18} /></button></div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
        {error ? <p role="alert" className="text-sm text-red-400">{error}</p> : !data ? <p role="status" className="text-sm text-fg-2">Đang tải Brand Kit…</p> : <>
          <BrandKitSummary brandName={data.customer.businessName} brandCode={data.customer.code}
            logoUrl={data.assets.find((asset) => asset.assetType === "image")?.fileUrl}
            hotline={metadata.find((m) => m.hotline)?.hotline} address={metadata.find((m) => m.address)?.address}
            pronouns={metadata.find((m) => m.pronouns)?.pronouns} tone={metadata.find((m) => m.tone)?.tone}
            style={metadata.find((m) => m.style)?.style} avoidWords={[...new Set(metadata.flatMap((m) => m.avoidWords ?? []))]}
            colors={[...new Set(metadata.flatMap((m) => m.colors ?? []))]} pricingLines={metadata.find((m) => m.pricingLines?.length)?.pricingLines} />
          {data.assets.length === 0 && <p className="mt-3 text-sm text-fg-2">Brand này chưa có tài liệu nhận diện.</p>}
        </>}
        </div>
      </div>
    </dialog>}
  </>;
}
