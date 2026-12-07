import { after, NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireContentManageApi, requireDashboardReadApi } from "@/lib/api-auth";
import { contentRequestApiError, readContentRequestBody } from "@/lib/content-request-api";
import { ContentRequestError, contentRequestAssignees, createContentRequest, getContentRequest, listContentRequests } from "@/lib/content-requests";
import { dispatchContentRequestNotifications } from "@/lib/content-request-notifications";

export async function GET(req: Request) {
  const auth = await requireDashboardReadApi();
  if (!auth.ok) return auth.response;
  try {
    const query = new URL(req.url).searchParams, db = getSqliteDb(), id = query.get("id");
    if (id) {
      const request = getContentRequest(db, auth.user, id);
      if (!request) throw new ContentRequestError("Không tìm thấy yêu cầu.", 404);
      return NextResponse.json({ ok: true, request, assignees: contentRequestAssignees(db, auth.user) });
    }
    const result = listContentRequests(db, auth.user, {
      page: Number(query.get("page") ?? 0),
      status: query.get("status") || undefined,
      customerId: query.get("customerId") || undefined,
      q: query.get("q")?.trim(),
      countOnly: query.get("countOnly") === "1",
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) { return contentRequestApiError(error); }
}

export async function POST(req: Request) {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;
  try {
    const result = createContentRequest(getSqliteDb(), auth.user, await readContentRequestBody(req));
    after(async () => { await dispatchContentRequestNotifications(getSqliteDb()); });
    return NextResponse.json({ ok: true, ...result, message: "Đã gửi yêu cầu bài viết lên Dashboard và Discord." }, { status: result.created ? 201 : 200 });
  } catch (error) { return contentRequestApiError(error); }
}
