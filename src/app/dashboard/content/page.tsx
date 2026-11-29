import { ContentQueueClient } from "@/components/dashboard/ContentQueueClient";
import { getSessionUser } from "@/lib/auth";
import { canManageContent } from "@/lib/permissions";

export default async function DashboardContentPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const user = await getSessionUser();
  const { status } = await searchParams;
  return (
    <ContentQueueClient
      canEdit={user ? canManageContent(user.role) : false}
      initialFilter={status}
    />
  );
}
