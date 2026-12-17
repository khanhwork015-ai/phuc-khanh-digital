import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { createCustomerSchema } from "@/lib/admin-schemas";
import type { ContractStatus } from "@/db/types";
import { requireCustomerManageApi, requireDashboardReadApi } from "@/lib/api-auth";
import { flushCustomerSourceChanges, syncFromJavisLocalDir } from "@/lib/javis-fs";
import { customerSourceSyncWarning, queueCustomerSourceUpsert } from "@/lib/customer-source-sync";
import { leadPlanLabels } from "@/lib/lead-fields";
import { canAccessCustomer, canEditCustomer } from "@/lib/fanpage-access";
import { isValidCrmSlug } from "@/lib/crm-agents";

const selectCols = `
  id,
  code,
  javis_client_slug AS javisClientSlug,
  page_id AS pageId,
  full_name AS fullName,
  business_name AS businessName,
  phone,
  email,
  fanpage_url AS fanpageUrl,
  plan,
  source,
  contract_status AS contractStatus,
  monthly_fee AS monthlyFee,
  notes
`;

export async function GET() {
  const auth = await requireDashboardReadApi();
  if (!auth.ok) return auth.response;

  let syncWarning: string | undefined;
  try { const sync = await syncFromJavisLocalDir(); syncWarning = sync.syncWarning || sync.error; }
  catch { syncWarning = "Không đọc được dữ liệu Javis. Danh sách đang hiển thị dữ liệu đã lưu trên hệ thống."; }
  const db = getSqliteDb();
  const rows = (db.prepare(`SELECT ${selectCols} FROM customers ORDER BY created_at DESC`).all() as Array<{ id: string }>)
    .filter((row) => canAccessCustomer(auth.user, row.id));
  return NextResponse.json({ ok: true, customers: rows.map((row) => ({ ...row, canEdit: canEditCustomer(auth.user, row.id) })), syncWarning: syncWarning || customerSourceSyncWarning(db) });
}

export async function POST(req: Request) {
  const auth = await requireCustomerManageApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Dữ liệu không hợp lệ." }, { status: 400 });
  }

  const parsed = createCustomerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu khách hàng không hợp lệ." },
      { status: 400 },
    );
  }

  const db = getSqliteDb();
  if (parsed.data.javisClientSlug && !isValidCrmSlug(db, parsed.data.javisClientSlug)) {
    return NextResponse.json({ ok: false, message: "Hãy chọn một Cộng sự CRM có sẵn. Slug sinh từ tên Cộng sự (crm-<slug>)." }, { status: 400 });
  }
  const id = crypto.randomUUID();
  const code = `PKD-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  const now = new Date().toISOString();
  const slug =
    parsed.data.javisClientSlug ||
    parsed.data.businessName
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") ||
    code.toLowerCase();

  let transaction = false;
  try {
    db.exec("BEGIN IMMEDIATE"); transaction = true;
    db.prepare(
      `INSERT INTO customers
       (id, code, javis_client_slug, full_name, business_name, phone, email, fanpage_url, plan, source, contract_status, monthly_fee, notes, require_customer_approval, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      id,
      code,
      slug,
      parsed.data.fullName,
      parsed.data.businessName,
      parsed.data.phone ?? "",
      parsed.data.email || null,
      parsed.data.fanpageUrl || null,
      parsed.data.plan,
      parsed.data.source,
      parsed.data.contractStatus,
      parsed.data.monthlyFee,
      parsed.data.notes || null,
      now,
      now,
    );

    if (auth.user.role === "MODERATOR") {
      db.prepare("INSERT INTO user_fanpage_access (user_id, customer_id) VALUES (?, ?)").run(auth.user.id, id);
    }

    queueCustomerSourceUpsert(db, {
      slug,
      businessName: parsed.data.businessName,
      contractStatus: parsed.data.contractStatus as ContractStatus,
      contractSummary: leadPlanLabels[parsed.data.plan],
      notes: parsed.data.notes || null,
    });
    db.exec("COMMIT"); transaction = false;
  } catch {
    if (transaction) db.exec("ROLLBACK");
    return NextResponse.json(
      { ok: false, message: "Không thể tạo khách hàng. Kiểm tra lại slug Javis có bị trùng không." },
      { status: 400 },
    );
  }
  flushCustomerSourceChanges(db);
  const customer = db.prepare(`SELECT ${selectCols} FROM customers WHERE id = ?`).get(id);
  return NextResponse.json({ ok: true, customer, syncWarning: customerSourceSyncWarning(db, slug) }, { status: 201 });
}
