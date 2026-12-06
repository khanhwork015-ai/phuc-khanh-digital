import { Suspense } from "react";
import { ContentRequestsClient } from "@/components/dashboard/ContentRequestsClient";
import { getSessionUser } from "@/lib/auth";
import { canManageContent } from "@/lib/permissions";

export const metadata = { title: "Yêu cầu nội dung từ khách" };
export default async function ContentRequestsPage() {
  const user = await getSessionUser();
  if (!user?.pinVerifiedUntil) return null;
  return <Suspense fallback={<p className="text-sm text-fg-2">Đang tải yêu cầu…</p>}><ContentRequestsClient canEdit={Boolean(user && canManageContent(user.role))} /></Suspense>;
}
