import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { requireContentManageApi, requireRoleApi } from "@/lib/api-auth";
import { canEditCustomer, canAccessCustomer } from "@/lib/fanpage-access";
import { updateBridgePost } from "@/lib/approval-bridge";
import { syncFromJavisLocalDir } from "@/lib/javis-fs";
import { engineAuditOffset, recordContentActivity } from "@/lib/activity-engine";

const editSchema = z.object({
  title: z.string().trim().min(1, "Vui lòng nhập tiêu đề.").max(300),
  caption: z.string().trim().min(1, "Vui lòng nhập nội dung.").max(50000),
  expected: z.object({ title: z.string().max(300), caption: z.string().max(50000), status: z.string().max(50) }).strict(),
}).strict();

export async function updateContentApi(req: Request, { params }: { params: Promise<{ id: string }> }, audience: "admin" | "customer") {
  const auth = await (audience === "customer" ? requireRoleApi((role) => role === "CUSTOMER") : requireContentManageApi());
  if (!auth.ok) return auth.response;
  const parsed = editSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu sửa bài không hợp lệ." }, { status: 400 });
  const { id } = await params;
  const db = getSqliteDb();
  const post = db.prepare(`SELECT ci.title, ci.customer_id AS customerId, ci.javis_item_id AS file,
    c.business_name AS brandName, c.javis_client_slug AS slug FROM content_items ci
    JOIN customers c ON c.id=ci.customer_id WHERE ci.id=? LIMIT 1`).get(id) as
    { title: string; customerId: string; file: string; brandName: string; slug: string | null } | undefined;
  if (!post || !(audience === "customer" ? canAccessCustomer(auth.user, post.customerId) : canEditCustomer(auth.user, post.customerId))) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy bài viết." }, { status: 404 });
  }
  const offset = engineAuditOffset();
  const result = await updateBridgePost(post.file, parsed.data, auth.user.username);
  if (!result.ok) return NextResponse.json({ ok: false, message: result.error ?? "Không cập nhật được bài viết." }, { status: result.conflict || result.forbidden ? 409 : 400 });
  await recordContentActivity(db, { actorName: auth.user.username, actorRole: auth.user.role, action: "update_content",
    brandSlug: post.slug ?? "", brandName: post.brandName, postFile: post.file, postTitle: parsed.data.title,
    detail: "Sửa trực tiếp tiêu đề/nội dung tại cổng duyệt." }, offset);
  await syncFromJavisLocalDir();
  return NextResponse.json({ ok: true, message: result.message ?? "Đã cập nhật bài viết." });
}
