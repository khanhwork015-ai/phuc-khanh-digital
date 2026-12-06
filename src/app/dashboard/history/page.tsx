import { redirect } from "next/navigation";
import { HistoryClient } from "@/components/dashboard/HistoryClient";
import { getSessionUser } from "@/lib/auth";

export default async function HistoryPage() {
  const user = await getSessionUser();
  if (!user?.pinVerifiedUntil) return null;
  if (user?.role !== "ADMIN") redirect("/dashboard/content");
  return <HistoryClient />;
}
