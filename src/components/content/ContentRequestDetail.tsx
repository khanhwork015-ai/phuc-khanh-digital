import { ExternalLink } from "lucide-react";
import { contentRequestStatusLabels, type ContentRequest, type ContentRequestStatus } from "@/lib/content-request-types";

export const requestInputClass = "w-full rounded-xl border border-line-strong bg-canvas px-3 py-2.5 text-sm text-fg placeholder:text-fg-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60";
export const requestButtonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line-strong px-4 py-2 text-sm font-semibold text-fg transition-colors motion-reduce:transition-none hover:bg-elevated focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-wait disabled:opacity-50";
export function requestTime(value: string, dayOnly = false) {
  return new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", ...(dayOnly ? {} : { timeStyle: "short" }) })
    .format(new Date(dayOnly ? value + "T00:00:00+07:00" : value));
}
export function ContentRequestStatus({ status }: { status: ContentRequestStatus }) {
  return <span className={"inline-flex rounded-lg border px-2.5 py-1 text-xs font-semibold " +
    (status === "needs_info" ? "border-amber-500/30 bg-amber-500/10 text-amber-300" : status === "completed" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : "border-line-accent bg-accent-muted text-accent")}>
    {contentRequestStatusLabels[status]}</span>;
}
export function ContentRequestDetail({ request }: { request: ContentRequest }) {
  const references = request.references.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return <div className="min-w-0 space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold text-fg">{request.code}</span><ContentRequestStatus status={request.status} /></div>
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      <div><dt className="text-xs text-fg-3">Brand</dt><dd className="mt-1 break-words font-semibold">{request.brandName}</dd></div>
      <div><dt className="text-xs text-fg-3">Người gửi</dt><dd className="mt-1 break-words">{request.customerName} · {request.requesterUsername}</dd></div>
      <div><dt className="text-xs text-fg-3">Gửi lúc</dt><dd className="mt-1 tabular-nums">{requestTime(request.createdAt)}</dd></div>
      <div><dt className="text-xs text-fg-3">Ngày mong muốn</dt><dd className="mt-1 tabular-nums">{request.requestedFor ? requestTime(request.requestedFor, true) : "Chưa chỉ định"}</dd></div>
    </dl>
    <section><h3 className="mb-2 text-sm font-semibold">Nội dung mong muốn</h3><p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-fg-2 [overflow-wrap:anywhere]">{request.content}</p></section>
    {references.length > 0 && <section><h3 className="mb-2 text-sm font-semibold">Tài liệu tham khảo</h3><ul className="space-y-2">
      {references.map((link, index) => <li key={index}><a href={link} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-start gap-1.5 break-all text-sm text-accent underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-accent">{link}<ExternalLink aria-hidden="true" size={14} className="mt-1 shrink-0" /></a></li>)}
    </ul></section>}
    <section className="border-t border-line pt-5"><h3 className="text-sm font-semibold">Trao đổi về yêu cầu</h3>
      {request.messages.length === 0 ? <p className="mt-2 text-sm text-fg-3">Người phụ trách sẽ phản hồi tại đây sau khi tiếp nhận.</p> : <ol className="mt-3 divide-y divide-line">
        {request.messages.map((message) => <li key={message.id} className="py-3 first:pt-0"><div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-xs"><strong className="text-fg">{message.actorRole === "CUSTOMER" ? "Khách hàng" : "Người phụ trách"} · {message.actorUsername}</strong><time className="tabular-nums text-fg-3" dateTime={message.createdAt}>{requestTime(message.createdAt)}</time></div><p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-fg-2 [overflow-wrap:anywhere]">{message.message}</p></li>)}
      </ol>}
    </section>
  </div>;
}
export function RequestPagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  if (total <= pageSize) return null;
  return <nav aria-label="Phân trang yêu cầu" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-fg-2">
    <span className="tabular-nums">Trang {page + 1}/{Math.ceil(total / pageSize)} · {total} yêu cầu</span><div className="flex gap-2">
      <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)} className={requestButtonClass}>Trang trước</button>
      <button type="button" disabled={(page + 1) * pageSize >= total} onClick={() => onPage(page + 1)} className={requestButtonClass}>Trang sau</button>
    </div></nav>;
}
