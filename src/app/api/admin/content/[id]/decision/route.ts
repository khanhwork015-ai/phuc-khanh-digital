import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { requireContentManageApi } from "@/lib/api-auth";
import { canEditCustomer, hasActiveCustomerAccount } from "@/lib/fanpage-access";
import { decideBridgePost, listBrandLinks } from "@/lib/approval-bridge";
import { syncFromJavisLocalDir } from "@/lib/javis-fs";
import { cycleDateError } from "@/lib/publishing-cycles";
import { scheduleError } from "@/lib/publish-policy";
import { engineAuditOffset, recordContentActivity } from "@/lib/activity-engine";

const adminDecisionSchema = z
  .object({
    action: z.enum(["approve", "request_edit", "retry_schedule", "publish_now", "delete", "recall"]),
    feedback: z.string().trim().max(1500, "Lý do tối đa 1500 ký tự.").optional(),
  })
  .refine((d) => !["request_edit", "recall"].includes(d.action) || (d.feedback && d.feedback.length >= 3), {
    message: "Vui lòng ghi rõ lý do cần sửa hoặc thu hồi (tối thiểu 3 ký tự).",
  });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Dữ liệu không hợp lệ." }, { status: 400 });
  }

  const parsed = adminDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ." },
      { status: 400 },
    );
  }
  if (auth.user.role !== "ADMIN" && ["delete", "recall", "publish_now"].includes(parsed.data.action)) {
    return NextResponse.json({ ok: false, message: "Chỉ Admin mới được huỷ hoặc thu hồi bài." }, { status: 403 });
  }

  const db = getSqliteDb();
  const existing = db
    .prepare(
      `SELECT
        ci.id,
        ci.title,
        c.business_name AS brandName,
        ci.customer_id AS customerId,
        ci.javis_item_id AS file,
        ci.scheduled_at AS scheduledAt,
        c.javis_client_slug AS customerSlug,
        c.require_customer_approval AS requireCustomerApproval
       FROM content_items ci
       JOIN customers c ON c.id = ci.customer_id
       WHERE ci.id = ?
       LIMIT 1`,
    )
    .get(id) as
    | {
        id: string;
        title: string;
        brandName: string;
        customerId: string;
        file: string;
        scheduledAt: string | null;
        customerSlug: string | null;
        requireCustomerApproval: number;
      }
    | undefined;
  if (!existing || !canEditCustomer(auth.user, existing.customerId)) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy bài viết." }, { status: 404 });
  }

  if (parsed.data.action === "approve" && !existing.scheduledAt) {
    const brandLinks = await listBrandLinks().catch(() => null);
    const slug = existing.customerSlug ?? "";
    const isConnected =
      brandLinks?.brands?.length ? Boolean(brandLinks.brands.find((b) => b.slug === slug)?.connected) : true;
    if (isConnected) {
      return NextResponse.json(
        { ok: false, message: "Vui lòng đặt lịch đăng (thủ công hoặc Tự sắp lịch) trước khi gửi khách duyệt." },
        { status: 400 },
      );
    }
  }

  if (["approve", "retry_schedule"].includes(parsed.data.action) && existing.scheduledAt) {
    const error = scheduleError(existing.scheduledAt) || cycleDateError(db, existing.customerId, existing.id, existing.scheduledAt);
    if (error) return NextResponse.json({ ok: false, message: error }, { status: 409 });
  }

  // The post goes to the customer only when the fanpage enables customer approval and has an active customer account.
  const customerAccount = hasActiveCustomerAccount(db, existing.customerId);
  const needsCustomer = Boolean(existing.requireCustomerApproval) && Boolean(customerAccount);

  const auditOffset = engineAuditOffset();
  const result = await decideBridgePost({
    file: existing.file,
    action: parsed.data.action,
    actorRole: "admin",
    actorUsername: auth.user.username,
    actorName: `${auth.user.role === "ADMIN" ? "Admin" : "Mod"} ${auth.user.username}`,
    feedback: parsed.data.feedback,
    needsCustomer,
  });
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, message: result.error || result.message || "Thao tác thất bại." },
      { status: result.forbidden ? 409 : 400 },
    );
  }
  await recordContentActivity(db, { actorName: auth.user.username, actorRole: auth.user.role,
    action: parsed.data.action, brandSlug: existing.customerSlug ?? "", brandName: existing.brandName,
    postFile: existing.file, postTitle: existing.title,
    detail: [parsed.data.feedback, result.message].filter(Boolean).join("\n") }, auditOffset);
  if (parsed.data.action === "delete") {
    db.prepare("DELETE FROM content_items WHERE id = ?").run(id);
  }
  await syncFromJavisLocalDir();
  return NextResponse.json({ ok: true, message: result.message ?? "Đã cập nhật." });
}
