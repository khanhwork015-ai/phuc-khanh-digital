import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { verifyJavisSyncKey } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { syncFromJavisLocalDir } from "@/lib/javis-fs";

const creationSchema = z.object({
  file: z.string().trim().min(1).max(500), brandSlug: z.string().trim().min(1).max(160),
  actorName: z.string().trim().min(1).max(160), createdAt: z.string().datetime({ offset: true }),
});

export async function POST(req: Request) {
  if (!verifyJavisSyncKey(req)) return NextResponse.json({ ok: false, message: "Unauthorized" }, { status: 401 });
  let body: unknown;
  try { body = await req.json(); }
  catch { return NextResponse.json({ ok: false, message: "Dữ liệu không hợp lệ." }, { status: 400 }); }
  const parsed = creationSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Thông tin tác giả hoặc thời gian tạo không hợp lệ." }, { status: 400 });
  await syncFromJavisLocalDir();
  const db = getSqliteDb();
  const post = db.prepare(`SELECT ci.title, c.business_name AS brandName FROM content_items ci
    JOIN customers c ON c.id = ci.customer_id WHERE ci.javis_item_id = ? AND c.javis_client_slug = ? LIMIT 1`)
    .get(parsed.data.file, parsed.data.brandSlug) as { title: string; brandName: string } | undefined;
  if (!post) return NextResponse.json({ ok: false, message: "Chưa có bài thuộc Brand này. Đồng bộ bài trước khi ghi nhận tác giả." }, { status: 404 });
  recordActivity(db, { eventKey: `post-created:${parsed.data.file}`, actorName: parsed.data.actorName, actorRole: "AI",
    action: "content_created", brandSlug: parsed.data.brandSlug, brandName: post.brandName,
    postFile: parsed.data.file, postTitle: post.title, occurredAt: parsed.data.createdAt, source: "integration" });
  return NextResponse.json({ ok: true });
}
