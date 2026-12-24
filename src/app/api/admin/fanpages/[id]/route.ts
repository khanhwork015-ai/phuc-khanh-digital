import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { requireAdminApi } from "@/lib/api-auth";
import { setBrandAdminApproval } from "@/lib/approval-bridge";
import { hasActiveCustomerAccount } from "@/lib/fanpage-access";

const toggleApprovalSchema = z
  .object({
    requireCustomerApproval: z.boolean().optional(),
    requireAdminApproval: z.boolean().optional(),
  })
  .refine(
    (d) => d.requireCustomerApproval !== undefined || d.requireAdminApproval !== undefined,
    { message: "Cần truyền ít nhất 1 cấu hình duyệt bài." },
  );

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Dữ liệu không hợp lệ." }, { status: 400 });
  }

  const parsed = toggleApprovalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật không hợp lệ." },
      { status: 400 },
    );
  }

  const db = getSqliteDb();
  const existing = db
    .prepare(
      `SELECT id, javis_client_slug AS slug, require_customer_approval AS requireCustomerApproval, require_admin_approval AS requireAdminApproval
       FROM customers WHERE id = ? LIMIT 1`,
    )
    .get(id) as
    | { id: string; slug: string | null; requireCustomerApproval: number; requireAdminApproval: number }
    | undefined;
  if (!existing) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy Fanpage." }, { status: 404 });
  }

  const hasCustomer = hasActiveCustomerAccount(db, id);
  const nextCustomerApproval =
    parsed.data.requireCustomerApproval !== undefined
      ? parsed.data.requireCustomerApproval
      : Boolean(existing.requireCustomerApproval);
  const nextAdminApproval =
    parsed.data.requireAdminApproval !== undefined
      ? parsed.data.requireAdminApproval
      : Boolean(existing.requireAdminApproval);

  if (parsed.data.requireCustomerApproval === true && !hasCustomer) {
    return NextResponse.json(
      {
        ok: false,
        message: "Fanpage cần có ít nhất 1 tài khoản khách đang hoạt động mới có thể bật Cần Khách Duyệt.",
      },
      { status: 400 },
    );
  }

  const effectiveCustomerApproval = nextCustomerApproval && hasCustomer;
  if (!nextAdminApproval && !effectiveCustomerApproval) {
    return NextResponse.json(
      {
        ok: false,
        message: hasCustomer
          ? "Phải giữ ít nhất 1 bước duyệt (Admin hoặc Khách)."
          : "Fanpage cần bật Cần Khách Duyệt và có tài khoản khách hoạt động trước khi tắt Cần Admin Duyệt.",
      },
      { status: 400 },
    );
  }

  if (parsed.data.requireAdminApproval !== undefined && existing.slug) {
    const sync = await setBrandAdminApproval(existing.slug, nextAdminApproval, auth.user.username);
    if (!sync.ok) {
      return NextResponse.json(
        { ok: false, message: sync.error || "Không đồng bộ được cấu hình duyệt bài với hệ thống Javis." },
        { status: sync.forbidden ? 403 : 500 },
      );
    }
  }

  const now = new Date().toISOString();
  db.prepare(
    "UPDATE customers SET require_customer_approval = ?, require_admin_approval = ?, updated_at = ? WHERE id = ?",
  ).run(nextCustomerApproval ? 1 : 0, nextAdminApproval ? 1 : 0, now, id);

  return NextResponse.json({
    ok: true,
    requireCustomerApproval: effectiveCustomerApproval,
    requireAdminApproval: nextAdminApproval,
  });
}
