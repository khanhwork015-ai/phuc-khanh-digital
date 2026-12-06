import { OverviewClient } from "@/components/dashboard/OverviewClient";

import { getSessionUser } from "@/lib/auth";

export default async function DashboardOverviewPage() {
  const user = await getSessionUser();
  if (!user?.pinVerifiedUntil) return null;
  return <OverviewClient />;
}
