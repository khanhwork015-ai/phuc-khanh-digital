import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireDashboardReadApi } from "@/lib/api-auth";
import { contentRequestApiError } from "@/lib/content-request-api";
import { ContentRequestError, contentRequestAssignees, getContentRequest, listContentRequests } from "@/lib/content-requests";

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
    const result = listContentRequests(db, auth.user, { page: Number(query.get("page") ?? 0), status: query.get("status") || undefined,
      q: query.get("q")?.trim(), countOnly: query.get("countOnly") === "1" });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) { return contentRequestApiError(error); }
}
