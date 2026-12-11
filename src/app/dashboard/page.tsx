import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { canReadOverview } from "@/lib/permissions";
import { approvalUrl } from "@/lib/app-surface";

export default async function DashboardPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/dashboard");
  if (user.role === "CUSTOMER") redirect(approvalUrl());
  redirect(canReadOverview(user.role) ? "/dashboard/overview" : "/dashboard/content-requests");
}
