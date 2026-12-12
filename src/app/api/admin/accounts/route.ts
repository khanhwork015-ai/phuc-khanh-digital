import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireAdminApi } from "@/lib/api-auth";
import { hashPassword } from "@/lib/auth";
import { createAccountSchema } from "@/lib/auth-schema";
import { replaceUserCustomers } from "@/lib/fanpage-access";
import { assignedCustomersExist } from "@/lib/account-access";
import { recordActivity } from "@/lib/activity-log";

export async function GET() {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const db = getSqliteDb();
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.role, u.is_active AS isActiveRaw, u.pin_hash AS pinHashRaw, u.pin_enabled AS pinEnabledRaw, u.customer_id AS customerId,
              c.business_name AS customerName, c.code AS customerCode, u.last_login_at AS lastLoginAt
       FROM users u
       LEFT JOIN customers c ON u.customer_id = c.id
       ORDER BY u.created_at DESC`,
    )
    .all() as Array<{
    id: string;
    username: string;
    role: string;
    isActiveRaw: number;
    pinHashRaw: string | null;
    pinEnabledRaw: number | null;
    customerId: string | null;
    customerName: string | null;
    customerCode: string | null;
    lastLoginAt: string | null;
  }>;

  const assignments = db.prepare(`SELECT a.user_id AS userId, c.id, c.code, c.business_name AS businessName
    FROM user_fanpage_access a JOIN customers c ON c.id = a.customer_id ORDER BY c.business_name`).all() as
    Array<{ userId: string; id: string; code: string; businessName: string }>;
  const accounts = rows.map((r) => ({
    id: r.id,
    username: r.username,
    role: r.role,
    isActive: r.isActiveRaw === 1,
    hasPin: Boolean(r.pinHashRaw),
    pinEnabled: r.pinEnabledRaw !== 0,
    customerId: r.customerId,
    customerName: r.customerName,
    customerCode: r.customerCode,
    customers: assignments.filter((a) => a.userId === r.id).map(({ id, code, businessName }) => ({ id, code, businessName })),
    customerIds: assignments.filter((a) => a.userId === r.id).map((a) => a.id),
    lastLoginAt: r.lastLoginAt,
  }));

  return NextResponse.json({ ok: true, accounts });
}

export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Dữ liệu không hợp lệ." }, { status: 400 });
  }

  const parsed = createAccountSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: parsed.error.issues[0]?.message ?? "Thông tin tài khoản không hợp lệ." },
      { status: 400 },
    );
  }

  const db = getSqliteDb();
  if (db.prepare("SELECT id FROM users WHERE lower(username) = ? LIMIT 1").get(parsed.data.username)) {
    return NextResponse.json({ ok: false, message: "Tên đăng nhập đã tồn tại." }, { status: 409 });
  }
  const customerIds = ["CUSTOMER", "MODERATOR", "DIRECTOR"].includes(parsed.data.role)
    ? [...new Set(parsed.data.customerIds ?? (parsed.data.customerId ? [parsed.data.customerId] : []))] : [];
  const linkedCustomerId = parsed.data.role === "CUSTOMER" ? customerIds[0] ?? null : null;
  if (!assignedCustomersExist(db, customerIds)) {
    return NextResponse.json({ ok: false, message: "Fanpage được gán không tồn tại." }, { status: 404 });
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    db.exec("BEGIN IMMEDIATE");
    db.prepare(
      `INSERT INTO users (id, username, password_hash, role, is_active, customer_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(id, parsed.data.username, hashPassword(parsed.data.password), parsed.data.role, linkedCustomerId, now, now);
    replaceUserCustomers(db, id, customerIds);
    recordActivity(db, { actorName: auth.user.username, actorRole: "ADMIN", action: "account_created",
      postTitle: parsed.data.username, detail: `Tài khoản: ${parsed.data.username}. Vai trò: ${parsed.data.role}. Gán ${customerIds.length} Fanpage.` });
    db.exec("COMMIT");

    return NextResponse.json(
      {
        ok: true,
        account: {
          id,
          username: parsed.data.username,
          role: parsed.data.role,
          isActive: true,
          customerId: linkedCustomerId,
          customerIds,
        },
      },
      { status: 201 },
    );
  } catch {
    db.exec("ROLLBACK");
    return NextResponse.json(
      { ok: false, message: "Tên đăng nhập đã tồn tại. Vui lòng chọn tên khác." },
      { status: 409 },
    );
  }
}
