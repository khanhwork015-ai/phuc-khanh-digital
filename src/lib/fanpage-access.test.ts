import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { canAccessCustomer, canEditCustomer, getUserCustomerIds, hasActiveCustomerAccount, migrateFanpageAccess, replaceUserCustomers } from "./fanpage-access.ts";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE customers (id TEXT PRIMARY KEY);
    CREATE TABLE users (id TEXT PRIMARY KEY, role TEXT, is_active INTEGER, customer_id TEXT REFERENCES customers(id));
    INSERT INTO customers VALUES ('page-a'), ('page-b'), ('page-c');
    INSERT INTO users VALUES ('customer', 'CUSTOMER', 1, 'page-a'), ('mod', 'MODERATOR', 1, NULL);`);
  return db;
}

test("Migration giữ liên kết cũ và không cấp lại quyền đã gỡ khi khởi động lần sau", () => {
  const db = fixture();
  try {
    migrateFanpageAccess(db);
    assert.deepEqual(getUserCustomerIds(db, "customer"), ["page-a"]);
    assert.deepEqual(getUserCustomerIds(db, "mod"), []);
    replaceUserCustomers(db, "customer", ["page-b", "page-c"]);
    migrateFanpageAccess(db);
    assert.deepEqual(getUserCustomerIds(db, "customer"), ["page-b", "page-c"]);
  } finally { db.close(); }
});

test("Tài khoản khách nhiều page được tính vào vòng duyệt của từng page, khoá sẽ mất quyền", () => {
  const db = fixture();
  try {
    migrateFanpageAccess(db);
    replaceUserCustomers(db, "customer", ["page-a", "page-b"]);
    assert.equal(hasActiveCustomerAccount(db, "page-a"), true);
    assert.equal(hasActiveCustomerAccount(db, "page-b"), true);
    assert.equal(hasActiveCustomerAccount(db, "page-c"), false);
    db.prepare("UPDATE users SET is_active = 0 WHERE id = ?").run("customer");
    assert.equal(hasActiveCustomerAccount(db, "page-b"), false);
    db.prepare("DELETE FROM users WHERE id = ?").run("customer");
    assert.deepEqual(getUserCustomerIds(db, "customer"), []);
  } finally { db.close(); }
});

test("Khách bị giới hạn theo page, còn nội bộ đọc toàn bộ nhưng chỉ sửa Brand được gán", () => {
  assert.equal(canAccessCustomer({ role: "CUSTOMER", customerIds: ["page-a", "page-b"] }, "page-b"), true);
  assert.equal(canAccessCustomer({ role: "CUSTOMER", customerIds: ["page-a"] }, "page-c"), false);
  assert.equal(canAccessCustomer({ role: "CUSTOMER", customerIds: [] }, "page-a"), false);
  for (const role of ["MODERATOR", "DIRECTOR"] as const) {
    assert.equal(canAccessCustomer({ role, customerIds: [] }, "page-c"), true);
    assert.equal(canEditCustomer({ role, customerIds: ["page-a"] }, "page-a"), true);
    assert.equal(canEditCustomer({ role, customerIds: ["page-a"] }, "page-b"), false);
    assert.equal(canEditCustomer({ role, customerIds: [] }, "page-a"), false);
  }
  assert.equal(canAccessCustomer({ role: "ADMIN", customerIds: [] }, "page-c"), true);
  assert.equal(canAccessCustomer({ role: "DIRECTOR", customerIds: [] }, "page-c"), true);
  assert.equal(canEditCustomer({ role: "ADMIN", customerIds: [] }, "page-c"), true);
  assert.equal(canEditCustomer({ role: "CUSTOMER", customerIds: ["page-a"] }, "page-a"), false);
});
