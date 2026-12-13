import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PinGateOverlay } from "@/components/auth/PinGateOverlay";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { getSessionUser } from "@/lib/auth";
import { isDashboardRole } from "@/lib/permissions";
import { approvalUrl } from "@/lib/app-surface";
import { studioEnabledFor } from "@/lib/studio-flags";

export const metadata: Metadata = {
  title: "Quản trị hệ thống",
  robots: { index: false, follow: false },
};

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login?next=/dashboard");
  }
  if (!isDashboardRole(user.role)) {
    redirect(approvalUrl());
  }

  return (
    <PinGateOverlay initialHasPin={user.hasPin} initialPinVerifiedUntil={user.pinVerifiedUntil} username={user.username} portalLabel="Bảng điều khiển quản trị">
      {user.pinVerifiedUntil && <DashboardShell username={user.username} role={user.role} pinAvailable={Boolean(user.pinEnabled !== false && user.hasPin)} studioEnabled={studioEnabledFor(user.role)}>
        {children}
      </DashboardShell>}
    </PinGateOverlay>
  );
}
