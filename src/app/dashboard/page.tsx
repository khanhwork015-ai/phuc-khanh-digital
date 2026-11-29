import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";

export default async function DashboardPage() {
  const user = await getSessionUser();
  redirect(user?.role === "MODERATOR" ? "/dashboard/fanpages" : "/dashboard/overview");
}
