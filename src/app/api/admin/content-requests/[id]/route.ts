import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireContentManageApi } from "@/lib/api-auth";
import { contentRequestApiError, readContentRequestBody } from "@/lib/content-request-api";
import { updateContentRequest } from "@/lib/content-requests";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;
  try {
    const { id } = await params;
    const request = updateContentRequest(getSqliteDb(), auth.user, id, await readContentRequestBody(req));
    return NextResponse.json({ ok: true, request, message: "Đã cập nhật yêu cầu." });
  } catch (error) { return contentRequestApiError(error); }
}
