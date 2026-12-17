import { NextResponse } from "next/server";
import { canEditCustomer, getUserCustomerIds } from "@/lib/fanpage-access";
import { getSqliteDb } from "@/db/sqlite";
import type { ContractStatus } from "@/db/types";
import { updateCustomerSchema } from "@/lib/admin-schemas";
import { requireCustomerManageApi } from "@/lib/api-auth";
import { isValidCrmSlug } from "@/lib/crm-agents";
import { flushCustomerSourceChanges } from "@/lib/javis-fs";
import { customerSourceSyncWarning, queueCustomerSourceRemoval, queueCustomerSourceUpsert } from "@/lib/customer-source-sync";

type CustomerRow = {
  full_name: string; business_name: string; phone: string; email: string | null; fanpage_url: string | null;
  plan: string; source: string; contract_status: string; monthly_fee: number; javis_client_slug: string | null; notes: string | null;
};
type SavedCustomer = {
  javisClientSlug: string | null; pageId: string | null; businessName: string; contractStatus: ContractStatus; notes: string | null;
};

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomerManageApi();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Dữ liệu không hợp lệ." }, { status: 400 });
  }

  const parsed = updateCustomerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật không hợp lệ." },
      { status: 400 },
    );
  }

  const db = getSqliteDb();
  const now = new Date().toISOString();
  let transaction = false;
  let updated: SavedCustomer;
  try {
    db.exec("BEGIN IMMEDIATE"); transaction = true;
    if (!canEditCustomer({ ...auth.user, customerIds: getUserCustomerIds(db, auth.user.id) }, id)) {
      db.exec("ROLLBACK"); transaction = false;
      return NextResponse.json({ ok: false, message: "Không có quyền quản lý Brand này." }, { status: 403 });
    }
    const current = db.prepare("SELECT * FROM customers WHERE id = ?").get(id) as CustomerRow | undefined;
    if (!current) {
      db.exec("ROLLBACK"); transaction = false;
      return NextResponse.json({ ok: false, message: "Không tìm thấy khách hàng." }, { status: 404 });
    }
    if (current.javis_client_slug && parsed.data.javisClientSlug !== undefined && parsed.data.javisClientSlug !== current.javis_client_slug) {
      db.exec("ROLLBACK"); transaction = false;
      return NextResponse.json({ ok: false, message: "Slug Javis đã liên kết không thể đổi hoặc xóa ở đây. Cần đối soát nguồn bài và quyền trước khi chuyển định danh Brand." }, { status: 409 });
    }
    if (!current.javis_client_slug && parsed.data.javisClientSlug && !isValidCrmSlug(db, parsed.data.javisClientSlug)) {
      db.exec("ROLLBACK"); transaction = false;
      return NextResponse.json({ ok: false, message: "Hãy chọn một Cộng sự CRM có sẵn. Slug sinh từ tên Cộng sự (crm-<slug>)." }, { status: 400 });
    }
    db.prepare(
      `UPDATE customers
       SET full_name = ?, business_name = ?, phone = ?, email = ?, fanpage_url = ?,
           plan = ?, source = ?, contract_status = ?, monthly_fee = ?, javis_client_slug = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      parsed.data.fullName ?? current.full_name,
      parsed.data.businessName ?? current.business_name,
      parsed.data.phone ?? current.phone,
      parsed.data.email === "" ? null : (parsed.data.email ?? current.email),
      parsed.data.fanpageUrl === "" ? null : (parsed.data.fanpageUrl ?? current.fanpage_url),
      parsed.data.plan ?? current.plan,
      parsed.data.source ?? current.source,
      parsed.data.contractStatus ?? current.contract_status,
      parsed.data.monthlyFee ?? current.monthly_fee,
      parsed.data.javisClientSlug === "" ? null : (parsed.data.javisClientSlug ?? current.javis_client_slug),
      parsed.data.notes === "" ? null : (parsed.data.notes ?? current.notes),
      now,
      id,
    );

    updated = db
      .prepare(
        `SELECT id, code, javis_client_slug AS javisClientSlug, page_id AS pageId,
         full_name AS fullName, business_name AS businessName, phone, email, fanpage_url AS fanpageUrl,
         plan, source, contract_status AS contractStatus, monthly_fee AS monthlyFee, notes
         FROM customers WHERE id = ?`,
      )
      .get(id) as SavedCustomer;

    if (updated.javisClientSlug) {
      queueCustomerSourceUpsert(db, {
        slug: updated.javisClientSlug,
        businessName: updated.businessName,
        pageId: updated.pageId,
        contractStatus: updated.contractStatus,
        notes: updated.notes,
      });
    }

    db.exec("COMMIT"); transaction = false;
  } catch {
    if (transaction) db.exec("ROLLBACK");
    return NextResponse.json(
      { ok: false, message: "Cập nhật thất bại. Kiểm tra lại slug Javis có bị trùng không." },
      { status: 400 },
    );
  }
  flushCustomerSourceChanges(db);
  return NextResponse.json({ ok: true, customer: updated, syncWarning: customerSourceSyncWarning(db, updated.javisClientSlug) });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomerManageApi();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const db = getSqliteDb();
  let transaction = false;
  let slug: string | null = null;
  try {
    db.exec("BEGIN IMMEDIATE"); transaction = true;
    if (!canEditCustomer({ ...auth.user, customerIds: getUserCustomerIds(db, auth.user.id) }, id)) {
      db.exec("ROLLBACK"); transaction = false;
      return NextResponse.json({ ok: false, message: "Không có quyền quản lý Brand này." }, { status: 403 });
    }
    const existing = db.prepare("SELECT javis_client_slug AS slug FROM customers WHERE id = ?").get(id) as { slug: string | null } | undefined;
    if (!existing) {
      db.exec("ROLLBACK"); transaction = false;
      return NextResponse.json({ ok: false, message: "Không tìm thấy khách hàng." }, { status: 404 });
    }
    slug = existing.slug;
    if (slug) queueCustomerSourceRemoval(db, slug);
    db.prepare("DELETE FROM customers WHERE id = ?").run(id);
    db.exec("COMMIT"); transaction = false;
  } catch {
    if (transaction) db.exec("ROLLBACK");
    return NextResponse.json({ ok: false, message: "Không thể xóa khách hàng lúc này. Dữ liệu chưa thay đổi." }, { status: 400 });
  }
  flushCustomerSourceChanges(db);
  return NextResponse.json({ ok: true, syncWarning: slug ? customerSourceSyncWarning(db, slug) : undefined });
}
