import { OverviewClient } from "@/components/dashboard/OverviewClient";

import { getSessionUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { canReadOverview } from "@/lib/permissions";
import { approvalUrl } from "@/lib/app-surface";

export default async function DashboardOverviewPage() {
  const user = await getSessionUser();
  if (!user?.pinVerifiedUntil) return null;
  if (!canReadOverview(user.role)) redirect(user.role === "CUSTOMER" ? approvalUrl() : "/dashboard/content-requests");
  return <OverviewClient />;
}
