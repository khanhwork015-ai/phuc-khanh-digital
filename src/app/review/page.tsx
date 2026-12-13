import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { canManageContent } from "@/lib/permissions";
import { PinGateOverlay } from "@/components/auth/PinGateOverlay";
import { PortalClient } from "@/components/portal/PortalClient";
import { ContentQueueClient } from "@/components/dashboard/ContentQueueClient";
import { ReviewShell } from "@/components/review/ReviewShell";
import { studioEnabledFor } from "@/lib/studio-flags";

export const metadata = { title: "Duyệt bài", robots: { index: false, follow: false } };
export default async function ReviewPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/review");
  return <PinGateOverlay initialHasPin={user.hasPin} initialPinVerifiedUntil={user.pinVerifiedUntil} username={user.username} portalLabel="Cổng duyệt bài">
    {user.pinVerifiedUntil && <ReviewShell username={user.username} role={user.role} pinAvailable={Boolean(user.pinEnabled !== false && user.hasPin)}>
      {user.role === "CUSTOMER" ? <PortalClient username={user.username} embedded /> : <ContentQueueClient canEdit={canManageContent(user.role)} isAdmin={user.role === "ADMIN"} mode="all" studioEnabled={studioEnabledFor(user.role)} />}
    </ReviewShell>}
  </PinGateOverlay>;
}
