import { after, NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireRoleApi } from "@/lib/api-auth";
import { contentRequestApiError, readContentRequestBody } from "@/lib/content-request-api";
import { ContentRequestError, createContentRequest, getContentRequest, listContentRequests } from "@/lib/content-requests";
import { dispatchContentRequestNotifications } from "@/lib/content-request-notifications";

export async function GET(req: Request) {
  const auth = await requireRoleApi((role) => role === "CUSTOMER");
  if (!auth.ok) return auth.response;
  try {
    const query = new URL(req.url).searchParams, db = getSqliteDb(), id = query.get("id");
    if (id) {
      const request = getContentRequest(db, auth.user, id);
      if (!request) throw new ContentRequestError("Không tìm thấy yêu cầu.", 404);
      return NextResponse.json({ ok: true, request });
    }
    return NextResponse.json({ ok: true, ...listContentRequests(db, auth.user, { page: Number(query.get("page") ?? 0), customerId: query.get("customerId") || undefined }) });
  } catch (error) { return contentRequestApiError(error); }
}
export async function POST(req: Request) {
  const auth = await requireRoleApi((role) => role === "CUSTOMER");
  if (!auth.ok) return auth.response;
  try {
    const result = createContentRequest(getSqliteDb(), auth.user, await readContentRequestBody(req));
    after(async () => { await dispatchContentRequestNotifications(getSqliteDb()); });
    return NextResponse.json({ ok: true, ...result, message: "Đã ghi nhận yêu cầu. Người phụ trách sẽ xem xét và phản hồi kế hoạch thực hiện." }, { status: result.created ? 201 : 200 });
  } catch (error) { return contentRequestApiError(error); }
}
