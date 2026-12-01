import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { verifyJavisSyncKey } from "@/lib/api-auth";
import { contentRequestApiError, readContentRequestBody } from "@/lib/content-request-api";
import { contentRequestSummary } from "@/lib/content-requests";
import { contentRequestReportText, dispatchContentRequestNotifications, queueContentRequestReport } from "@/lib/content-request-notifications";

export async function GET(req: Request) {
  if (!verifyJavisSyncKey(req)) return NextResponse.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  try {
    const query = new URL(req.url).searchParams;
    const summary = contentRequestSummary(getSqliteDb(), { from: query.get("from") || undefined, to: query.get("to") || undefined });
    return NextResponse.json({ ok: true, summary, reportText: contentRequestReportText(summary), detailChannel: "yêu-cầu-mới-từ-khách" });
  } catch (error) { return contentRequestApiError(error); }
}
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("dispatch") }).strict(),
  z.object({ action: z.literal("report"), from: z.string().optional(), to: z.string().optional() }).strict(),
]);
export async function POST(req: Request) {
  if (!verifyJavisSyncKey(req)) return NextResponse.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  try {
    const input = actionSchema.parse(await readContentRequestBody(req)), db = getSqliteDb();
    const report = input.action === "report" ? queueContentRequestReport(db, input) : undefined;
    const delivery = await dispatchContentRequestNotifications(db);
    return NextResponse.json({ ok: true, ...(report ? { report } : {}), delivery });
  } catch (error) { return contentRequestApiError(error); }
}
