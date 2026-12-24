import type { DatabaseSync } from "node:sqlite";
import type { UserRole } from "../db/types.ts";
import { hasActiveCustomerAccount } from "./fanpage-access.ts";

export function accountChangeError(db: DatabaseSync, actorId: string, targetId: string, role: UserRole, active: boolean): string | null {
  if (actorId === targetId && (!active || role !== "ADMIN")) return "Không thể tự khoá hoặc hạ quyền Admin đang đăng nhập.";
  const current = db.prepare("SELECT role, is_active FROM users WHERE id = ?").get(targetId) as { role: string; is_active: number } | undefined;
  if (current?.role === "ADMIN" && current.is_active === 1 && (!active || role !== "ADMIN") &&
      !db.prepare("SELECT 1 FROM users WHERE role = 'ADMIN' AND is_active = 1 AND id != ? LIMIT 1").get(targetId)) {
    return "Phải giữ ít nhất một tài khoản Admin đang hoạt động.";
  }
  return null;
}

export function assignedCustomersExist(db: DatabaseSync, ids: string[]): boolean {
  const find = db.prepare("SELECT 1 FROM customers WHERE id = ?");
  return ids.every((id) => Boolean(find.get(id)));
}

export function disableApprovalWithoutCustomer(db: DatabaseSync, ids: string[]) {
  const update = db.prepare(
    "UPDATE customers SET require_customer_approval = 0, require_admin_approval = 1, updated_at = ? WHERE id = ?",
  );
  for (const id of new Set(ids)) {
    if (!hasActiveCustomerAccount(db, id)) update.run(new Date().toISOString(), id);
  }
}
