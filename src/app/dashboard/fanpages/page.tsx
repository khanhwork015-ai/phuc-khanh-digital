import { FanpagesClient } from "@/components/dashboard/FanpagesClient";
import { getSessionUser } from "@/lib/auth";

export default async function DashboardFanpagesPage() {
  const user = await getSessionUser();
  if (!user?.pinVerifiedUntil) return null;
  return <FanpagesClient canToggle={user?.role === "ADMIN"} />;
}
