import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireAdminApi } from "@/lib/api-auth";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { updateAccountSchema } from "@/lib/auth-schema";
import type { UserRole } from "@/db/types";
import { getUserCustomerIds, replaceUserCustomers } from "@/lib/fanpage-access";
import { accountChangeError, assignedCustomersExist, disableApprovalWithoutCustomer } from "@/lib/account-access";
import { recordActivity } from "@/lib/activity-log";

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

  const parsed = updateAccountSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật không hợp lệ." },
      { status: 400 },
    );
  }

  if (id === auth.user.id && parsed.data.isActive === false) {
    return NextResponse.json(
      { ok: false, message: "Không thể tự khóa tài khoản quản trị viên đang đăng nhập." },
      { status: 400 },
    );
  }

  const db = getSqliteDb();
  const current = db
    .prepare("SELECT id, username, role, customer_id, is_active, password_hash, pin_hash, pin_enabled FROM users WHERE id = ?")
    .get(id) as
    | {
        id: string;
        username: string;
        role: UserRole;
        customer_id: string | null;
        is_active: number;
        password_hash: string;
        pin_hash: string | null;
        pin_enabled: number | null;
      }
    | undefined;

  if (!current) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy tài khoản." }, { status: 404 });
  }

  if (parsed.data.newPassword) {
    if (!parsed.data.currentPassword || !verifyPassword(parsed.data.currentPassword, current.password_hash)) {
      return NextResponse.json(
        { ok: false, message: "Mật khẩu hiện tại không chính xác." },
        { status: 400 },
      );
    }
  }

  const nextActive = typeof parsed.data.isActive === "boolean" ? (parsed.data.isActive ? 1 : 0) : current.is_active;
  const nextRole = parsed.data.role ?? current.role;
  const oldCustomerIds = getUserCustomerIds(db, id);
  const nextCustomerIds = ["CUSTOMER", "MODERATOR", "DIRECTOR"].includes(nextRole)
    ? [...new Set(parsed.data.customerIds ?? oldCustomerIds)] : [];
  const permissionError = accountChangeError(db, auth.user.id, id, nextRole, nextActive === 1);
  if (permissionError) return NextResponse.json({ ok: false, message: permissionError }, { status: 400 });
  if (nextRole === "CUSTOMER" && nextCustomerIds.length === 0) {
    return NextResponse.json({ ok: false, message: "Khách hàng cần ít nhất một Fanpage được gán." }, { status: 400 });
  }
  if (!assignedCustomersExist(db, nextCustomerIds)) {
    return NextResponse.json({ ok: false, message: "Fanpage được gán không tồn tại." }, { status: 404 });
  }
  const nextHash = parsed.data.newPassword ? hashPassword(parsed.data.newPassword) : current.password_hash;
  const nextPinHash = parsed.data.resetPin ? null : current.pin_hash;
  const nextPinEnabled = typeof parsed.data.pinEnabled === "boolean" ? (parsed.data.pinEnabled ? 1 : 0) : (current.pin_enabled ?? 1);
  const pinToggled = nextPinEnabled !== (current.pin_enabled ?? 1);
  const now = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE");
  try {
    const lockedPermissionError = accountChangeError(db, auth.user.id, id, nextRole, nextActive === 1);
    if (lockedPermissionError) {
      db.exec("ROLLBACK");
      return NextResponse.json({ ok: false, message: lockedPermissionError }, { status: 400 });
    }
    db.prepare("UPDATE users SET is_active = ?, password_hash = ?, pin_hash = ?, pin_enabled = ?, updated_at = ?, role = ?, customer_id = ? WHERE id = ?").run(
      nextActive,
      nextHash,
      nextPinHash,
      nextPinEnabled,
      now,
      nextRole,
      nextRole === "CUSTOMER" ? nextCustomerIds[0] : null,
      id,
    );
    replaceUserCustomers(db, id, nextCustomerIds);

    if (parsed.data.resetPin || pinToggled) {
      db.prepare("UPDATE sessions SET pin_verified_until=NULL WHERE user_id=?").run(id);
    }

    if (parsed.data.isActive === false || parsed.data.newPassword || parsed.data.role !== undefined || parsed.data.customerIds !== undefined) {
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    }

    disableApprovalWithoutCustomer(db, oldCustomerIds);
    const permissionsChanged = parsed.data.role !== undefined || parsed.data.customerIds !== undefined;
    recordActivity(db, { actorName: auth.user.username, actorRole: "ADMIN",
      action: permissionsChanged ? "permissions_changed" : "account_updated", postTitle: current.username,
      detail: permissionsChanged
        ? `Tài khoản: ${current.username}. ${current.role} → ${nextRole}. Fanpage trước: ${oldCustomerIds.join(", ") || "Không có"}. Fanpage sau: ${nextCustomerIds.join(", ") || "Không có"}.`
        : `Tài khoản: ${current.username}. ${parsed.data.newPassword ? "Đổi mật khẩu (không lưu nội dung mật khẩu)." : parsed.data.resetPin ? "Đặt lại PIN." : pinToggled ? (nextPinEnabled ? "Bật mã PIN." : "Tắt mã PIN.") : nextActive ? "Mở khoá tài khoản." : "Khoá tài khoản."}` });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return NextResponse.json({
    ok: true,
    account: { id, role: nextRole, customerIds: nextCustomerIds, isActive: nextActive === 1, hasPin: Boolean(nextPinHash), pinEnabled: nextPinEnabled === 1 },
  });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  if (id === auth.user.id) {
    return NextResponse.json(
      { ok: false, message: "Không thể tự xóa tài khoản quản trị viên đang đăng nhập." },
      { status: 400 },
    );
  }

  const db = getSqliteDb();
  const target = db.prepare("SELECT id, username, role, customer_id FROM users WHERE id = ? LIMIT 1").get(id) as
    | { id: string; username: string; role: string; customer_id: string | null }
    | undefined;

  if (!target) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy tài khoản." }, { status: 404 });
  }

  const permissionError = accountChangeError(db, auth.user.id, id, "CUSTOMER", false);
  if (permissionError) return NextResponse.json({ ok: false, message: permissionError }, { status: 400 });
  const customerIds = getUserCustomerIds(db, id);

  db.exec("BEGIN IMMEDIATE");
  try {
    const lockedPermissionError = accountChangeError(db, auth.user.id, id, "CUSTOMER", false);
    if (lockedPermissionError) {
      db.exec("ROLLBACK");
      return NextResponse.json({ ok: false, message: lockedPermissionError }, { status: 400 });
    }
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    db.prepare("DELETE FROM users WHERE id = ?").run(id);

    disableApprovalWithoutCustomer(db, customerIds);
    recordActivity(db, { actorName: auth.user.username, actorRole: "ADMIN", action: "account_deleted",
      postTitle: target.username, detail: `Đã xoá tài khoản ${target.username} (${target.role}) và thu hồi các phiên đăng nhập.` });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return NextResponse.json({ ok: true });
}
