import { AccountsClient } from "@/components/dashboard/AccountsClient";
import { getSessionUser } from "@/lib/auth";
import { canManageAccounts } from "@/lib/permissions";
import { redirect } from "next/navigation";

export default async function DashboardAccountsPage() {
  const user = await getSessionUser();
  if (!user?.pinVerifiedUntil) return null;
  if (!user || !canManageAccounts(user.role)) redirect("/dashboard/content");
  return (
    <AccountsClient
      canEdit={user ? canManageAccounts(user.role) : false}
      currentUserId={user?.id}
    />
  );
}
