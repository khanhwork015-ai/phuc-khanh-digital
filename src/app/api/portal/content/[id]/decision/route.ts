import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { requireSessionApi } from "@/lib/api-auth";
import { customerCanSee, decideBridgePost, listBrandLinks, listBridgePosts } from "@/lib/approval-bridge";
import { syncFromJavisLocalDir } from "@/lib/javis-fs";
import { canAccessCustomer } from "@/lib/fanpage-access";
import { engineAuditOffset, recordContentActivity } from "@/lib/activity-engine";

const decisionSchema = z
  .object({
    action: z.enum(["approve", "request_edit", "return_post"]),
    feedback: z.string().trim().max(1500, "Góp ý tối đa 1500 ký tự.").optional(),
  })
  .refine((d) => d.action === "approve" || (d.feedback && d.feedback.length >= 3), {
    message: "Vui lòng ghi rõ lý do (tối thiểu 3 ký tự).",
  });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSessionApi();
  if (!auth.ok) return auth.response;

  if (auth.user.role !== "CUSTOMER") {
    return NextResponse.json({ ok: false, message: "Chỉ tài khoản khách hàng mới duyệt ở cổng này." }, { status: 403 });
  }

  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Dữ liệu không hợp lệ." }, { status: 400 });
  }

  const parsed = decisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu phản hồi không hợp lệ." },
      { status: 400 },
    );
  }

  const db = getSqliteDb();
  const existing = db
    .prepare(
      `SELECT ci.title, ci.scheduled_at AS scheduledAt, ci.customer_id AS customerId, ci.javis_item_id AS file,
              c.javis_client_slug AS slug, c.business_name AS businessName,
              c.require_customer_approval AS requireCustomerApproval, c.require_admin_approval AS requireAdminApproval
       FROM content_items ci INNER JOIN customers c ON ci.customer_id = c.id
       WHERE ci.id = ? LIMIT 1`,
    )
    .get(id) as
    | {
        title: string;
        scheduledAt: string | null;
        customerId: string;
        file: string;
        slug: string | null;
        businessName: string;
        requireCustomerApproval: number;
        requireAdminApproval: number;
      }
    | undefined;

  if (!existing || !existing.slug || !canAccessCustomer(auth.user, existing.customerId)) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy bài viết thuộc tài khoản của bạn." }, { status: 404 });
  }

  const post = (await listBridgePosts()).find((item) => item.file === existing.file && item.fanpage_slug === existing.slug);
  if (!post || !customerCanSee(post)) {
    return NextResponse.json({ ok:false, message:"Bài đang được chỉnh sửa nội bộ. Bạn chưa thể thao tác." }, { status:409 });
  }

  if (parsed.data.action === "approve") {
    const brandLinks = await listBrandLinks().catch(() => null);
    if (brandLinks?.brands?.length) {
      const connected = Boolean(brandLinks.brands.find((b) => b.slug === existing.slug)?.connected);
      if (!connected) {
        return NextResponse.json(
          { ok: false, message: "Fanpage chưa kết nối — chế độ xem bài mẫu chỉ hỗ trợ gửi yêu cầu sửa." },
          { status: 409 },
        );
      }
    }
  }

  const needsAdmin = Boolean(existing.requireAdminApproval) || !Boolean(existing.requireCustomerApproval);
  // The engine re-checks visibility and the allowed step (and bypasses admin step when disabled for this brand).
  const auditOffset = engineAuditOffset();
  const result = await decideBridgePost({
    file: existing.file,
    action: parsed.data.action,
    actorRole: "customer",
    actorUsername: auth.user.username,
    actorName: `Khách ${existing.businessName}`,
    actorFanpages: [existing.slug],
    feedback: parsed.data.feedback,
    needsAdmin,
  });
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, message: result.error || result.message || "Thao tác thất bại." },
      { status: result.forbidden ? 409 : 400 },
    );
  }
  await recordContentActivity(db, { actorName: auth.user.username, actorRole: "CUSTOMER", action: parsed.data.action,
    brandSlug: existing.slug, brandName: existing.businessName, postFile: existing.file, postTitle: existing.title,
    detail: [parsed.data.feedback, result.message].filter(Boolean).join("\n") }, auditOffset);
  await syncFromJavisLocalDir();
  return NextResponse.json({ ok: true, message: result.message ?? "Đã ghi nhận." });
}
