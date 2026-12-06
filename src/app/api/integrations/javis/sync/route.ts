import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { verifyJavisSyncKey } from "@/lib/api-auth";
import { syncFromJavisLocalDir } from "@/lib/javis-fs";
import { contentRequestSummary } from "@/lib/content-requests";
import { contentRequestReportText } from "@/lib/content-request-notifications";

const syncPayload = z.object({ syncedLeadIds: z.array(z.string().uuid()).max(1_000).default([]) }).strict();

export async function GET(req: Request) {
  if (!verifyJavisSyncKey(req)) {
    return NextResponse.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }

  const db = getSqliteDb();
  const unsyncedLeads = db.prepare("SELECT * FROM leads WHERE synced_to_javis = 0").all();
  const clientDecisions = db
    .prepare(
      `SELECT ci.id, ci.javis_item_id AS javisItemId, c.javis_client_slug AS javisClientSlug,
              ci.status, ci.client_feedback AS clientFeedback, ci.updated_at AS updatedAt
       FROM content_items ci
       INNER JOIN customers c ON ci.customer_id = c.id
       WHERE ci.status IN ('approved', 'changes_requested')`,
    )
    .all();

  const requestSummary = contentRequestSummary(db);
  return NextResponse.json({ ok: true, unsyncedLeads, clientDecisions,
    contentRequestSummary: requestSummary, contentRequestReportText: contentRequestReportText(requestSummary) });
}

export async function POST(req: Request) {
  if (!verifyJavisSyncKey(req)) {
    return NextResponse.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > 80_000) return NextResponse.json({ ok: false, message: "Yêu cầu đồng bộ quá lớn." }, { status: 400 });
    body = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return NextResponse.json({ ok: false, message: "JSON đồng bộ không hợp lệ." }, { status: 400 });
  }
  const parsed = syncPayload.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Chỉ hỗ trợ syncedLeadIds gồm tối đa 1000 UUID. Dữ liệu Brand và bài được đọc từ nguồn Javis local." }, { status: 400 });

  const db = getSqliteDb();
  let transaction = false;
  let acknowledgedLeads = 0;
  try {
    db.exec("BEGIN IMMEDIATE"); transaction = true;
    const acknowledge = db.prepare("UPDATE leads SET synced_to_javis=1,updated_at=? WHERE id=? AND synced_to_javis=0");
    const now = new Date().toISOString();
    for (const id of new Set(parsed.data.syncedLeadIds)) acknowledgedLeads += Number(acknowledge.run(now, id).changes);
    db.exec("COMMIT"); transaction = false;
  } catch {
    if (transaction) db.exec("ROLLBACK");
    return NextResponse.json({ ok: false, message: "Chưa lưu được xác nhận Lead. Có thể gửi lại cùng các ID." }, { status: 503 });
  }

  // ACK is durable before pulling local files. A source outage must not tell
  // consumers to receive and process the same leads again.
  try {
    const result = await syncFromJavisLocalDir();
    return NextResponse.json({ ok: true, acknowledgedLeads, ...result, syncWarning: result.syncWarning || result.error });
  } catch {
    return NextResponse.json({ ok: true, acknowledgedLeads, syncWarning: "Đã lưu xác nhận Lead. Chưa đọc được dữ liệu Javis local; có thể thử đồng bộ lại sau." });
  }
}
