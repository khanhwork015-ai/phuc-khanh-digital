import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { migrateCustomerSourceSync, queueCustomerSourceUpsert, queueCustomerSourceRemoval,
  drainCustomerSourceSync, pendingCustomerSourceSlugs } from "./customer-source-sync.ts";

const customer = { slug: "brand", businessName: "Brand mới", contractStatus: "active" as const };
function fixture() { const db = new DatabaseSync(":memory:"); migrateCustomerSourceSync(db); return db; }

test("Outbox migration idempotent, giữ pending và tombstone không phụ thuộc customer", () => {
  const db = fixture();
  try {
    queueCustomerSourceUpsert(db, customer); queueCustomerSourceRemoval(db, "deleted-brand"); migrateCustomerSourceSync(db);
    assert.deepEqual([...pendingCustomerSourceSlugs(db)].sort(), ["brand", "deleted-brand"]);
    assert.equal((db.prepare("PRAGMA foreign_key_list(customer_source_sync)").all()).length, 0);
  } finally { db.close(); }
});

test("Lỗi vận chuyển giữ outbox, lần drain sau nhận đúng phiên bản mới nhất", () => {
  const db = fixture();
  try {
    queueCustomerSourceUpsert(db, customer);
    const failed = drainCustomerSourceSync(db, () => { throw new Error("fixture unavailable"); });
    assert.equal(failed.pending, 1);
    queueCustomerSourceUpsert(db, { ...customer, businessName: "Tên cập nhật" });
    const delivered: string[] = [];
    assert.equal(drainCustomerSourceSync(db, change => { if (change.action === "upsert") delivered.push(change.customer.businessName); return true; }).pending, 0);
    assert.deepEqual(delivered, ["Tên cập nhật"]);
  } finally { db.close(); }
});

test("ACK chỉ xóa đúng version đã vận chuyển và giữ bản mới được cập nhật", () => {
  const db = fixture();
  try {
    queueCustomerSourceUpsert(db, customer);
    drainCustomerSourceSync(db, () => { queueCustomerSourceRemoval(db, customer.slug); return true; });
    assert.equal((db.prepare("SELECT action FROM customer_source_sync WHERE slug=?").get(customer.slug) as { action: string }).action, "remove");
  } finally { db.close(); }
});

test("Outbox enqueue cùng transaction bị rollback cùng dữ liệu nghiệp vụ", () => {
  const db = fixture();
  try {
    db.exec("BEGIN IMMEDIATE"); queueCustomerSourceUpsert(db, customer); db.exec("ROLLBACK");
    assert.equal(pendingCustomerSourceSlugs(db).size, 0);
  } finally { db.close(); }
});

test("Drain giữ khóa ghi giữa đọc source và ACK để tiến trình thứ hai không ghi snapshot cũ", () => {
  const temporaryRoot = path.resolve("work"); mkdirSync(temporaryRoot, { recursive: true });
  const temporaryDir = mkdtempSync(path.join(temporaryRoot, "source-drain-"));
  const filename = path.join(temporaryDir, "fixture.sqlite");
  const writer = new DatabaseSync(filename); const competitor = new DatabaseSync(filename);
  try {
    migrateCustomerSourceSync(writer); queueCustomerSourceUpsert(writer, customer);
    let competingWrites = 0;
    const result = drainCustomerSourceSync(writer, () => {
      assert.throws(() => {
        competitor.exec("BEGIN IMMEDIATE"); competingWrites++;
      }, /locked/, "another writer must wait until source delivery and its ACK complete");
      return true;
    });
    assert.equal(result.pending, 0); assert.equal(competingWrites, 0);
    competitor.exec("BEGIN IMMEDIATE");
    queueCustomerSourceRemoval(competitor, customer.slug); competitor.exec("COMMIT");
    assert.equal(pendingCustomerSourceSlugs(writer).size, 1, "next writer can persist a newer intent after ACK");
  } finally {
    competitor.close(); writer.close();
    assert.ok(temporaryDir.startsWith(temporaryRoot + path.sep)); rmSync(temporaryDir, { recursive: true, force: true });
  }
});
