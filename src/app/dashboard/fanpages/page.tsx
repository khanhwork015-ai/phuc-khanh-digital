import { redirect } from "next/navigation";
import { FanpagesClient } from "@/components/dashboard/FanpagesClient";
import { getSessionUser } from "@/lib/auth";

export default async function DashboardFanpagesPage() {
  const user = await getSessionUser();
  if (!user?.pinVerifiedUntil) return null;
  if (user.role === "MODERATOR") redirect("/dashboard/overview");
  return <FanpagesClient canToggle={user?.role === "ADMIN"} />;
}
