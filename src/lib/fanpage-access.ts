import type { DatabaseSync } from "node:sqlite";
import type { UserRole } from "../db/types.ts";

export function migrateFanpageAccess(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_fanpage_access'").get()) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`CREATE TABLE user_fanpage_access (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, customer_id)
    );
    CREATE INDEX user_fanpage_access_customer ON user_fanpage_access(customer_id, user_id);
    INSERT INTO user_fanpage_access (user_id, customer_id)
      SELECT id, customer_id FROM users WHERE role = 'CUSTOMER' AND customer_id IS NOT NULL;`);
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

export function getUserCustomerIds(db: DatabaseSync, userId: string): string[] {
  return (db.prepare("SELECT customer_id AS id FROM user_fanpage_access WHERE user_id = ? ORDER BY customer_id")
    .all(userId) as Array<{ id: string }>).map((row) => row.id);
}

// Call inside the account write transaction so role and page access change together.
export function replaceUserCustomers(db: DatabaseSync, userId: string, customerIds: string[]) {
  db.prepare("DELETE FROM user_fanpage_access WHERE user_id = ?").run(userId);
  const insert = db.prepare("INSERT INTO user_fanpage_access (user_id, customer_id) VALUES (?, ?)");
  for (const id of new Set(customerIds)) insert.run(userId, id);
}

export function canAccessCustomer(user: { role: UserRole; customerIds: string[] }, customerId: string): boolean {
  return user.role !== "CUSTOMER" || user.customerIds.includes(customerId);
}

export function canEditCustomer(user: { role: UserRole; customerIds: string[] }, customerId: string): boolean {
  return user.role === "ADMIN" ||
    ((user.role === "DIRECTOR" || user.role === "MODERATOR") && user.customerIds.includes(customerId));
}

export function hasActiveCustomerAccount(db: DatabaseSync, customerId: string): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM user_fanpage_access a JOIN users u ON u.id = a.user_id
    WHERE a.customer_id = ? AND u.role = 'CUSTOMER' AND u.is_active = 1 LIMIT 1`).get(customerId));
}
