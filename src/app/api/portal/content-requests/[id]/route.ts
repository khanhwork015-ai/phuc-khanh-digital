import { after, NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireRoleApi } from "@/lib/api-auth";
import { contentRequestApiError, readContentRequestBody } from "@/lib/content-request-api";
import { replyToContentRequest } from "@/lib/content-requests";
import { dispatchContentRequestNotifications } from "@/lib/content-request-notifications";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoleApi((role) => role === "CUSTOMER");
  if (!auth.ok) return auth.response;
  try {
    const { id } = await params;
    const request = replyToContentRequest(getSqliteDb(), auth.user, id, await readContentRequestBody(req));
    after(async () => { await dispatchContentRequestNotifications(getSqliteDb()); });
    return NextResponse.json({ ok: true, request, message: "Đã gửi thông tin bổ sung cho người phụ trách." });
  } catch (error) { return contentRequestApiError(error); }
}
