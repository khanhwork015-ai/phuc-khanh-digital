import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import * as cycles from "./publishing-cycles.ts";

function fixture(run: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE customers(id TEXT PRIMARY KEY);
      CREATE TABLE content_items(id TEXT PRIMARY KEY,customer_id TEXT,status TEXT,published_at TEXT,scheduled_at TEXT,title TEXT,updated_at TEXT);
      INSERT INTO customers VALUES ('brand'),('other');
      INSERT INTO content_items VALUES ('p1','brand','approved',NULL,'2099-01-02T05:00:00.000Z','One',NULL),
        ('p2','brand','approved',NULL,'2099-01-05T05:00:00.000Z','Two',NULL),
        ('p3','other','pending_review',NULL,NULL,'Other',NULL);`);
    cycles.migratePublishingCycles(db);
    db.exec(`INSERT INTO publishing_cycles(id,customer_id,starts_on,ends_on,target_count,version,created_at,updated_at)
      VALUES ('cycle','brand','2099-01-01','2099-01-31',3,1,'','');
      INSERT INTO publishing_slots VALUES ('s1','cycle',0,'2099-01-02T05:00:00.000Z','p1'),
        ('s2','cycle',1,'2099-01-05T05:00:00.000Z','p2'),('s3','cycle',2,'2099-01-08T05:00:00.000Z',NULL);`);
    run(db);
  } finally { db.close(); }
}

test("Đổi giờ trùng slot hoán đổi cả hai bài, giữ trạng thái và giờ của slot", () => fixture((db) => {
  cycles.moveCyclePostSqlite(db, "brand", "p1", "2099-01-05T05:00:00.000Z", 1);
  assert.deepEqual(db.prepare("SELECT id,content_item_id,scheduled_at FROM publishing_slots ORDER BY id").all().map((row) => ({ ...row })), [
    { id:"s1", content_item_id:"p2", scheduled_at:"2099-01-02T05:00:00.000Z" },
    { id:"s2", content_item_id:"p1", scheduled_at:"2099-01-05T05:00:00.000Z" },
    { id:"s3", content_item_id:null, scheduled_at:"2099-01-08T05:00:00.000Z" },
  ]);
  assert.deepEqual(db.prepare("SELECT id,status,scheduled_at FROM content_items WHERE customer_id='brand' ORDER BY id").all().map((row) => ({ ...row })), [
    { id:"p1", status:"approved", scheduled_at:"2099-01-05T05:00:00.000Z" },
    { id:"p2", status:"approved", scheduled_at:"2099-01-02T05:00:00.000Z" },
  ]);
  assert.equal(db.prepare("SELECT version FROM publishing_cycles").get()!.version, 2);
}));

test("Chuyển sang slot trống giải phóng chỗ cũ", () => fixture((db) => {
  cycles.moveCyclePostSqlite(db, "brand", "p1", "2099-01-08T05:00:00.000Z", 1);
  assert.equal(db.prepare("SELECT content_item_id FROM publishing_slots WHERE id='s1'").get()!.content_item_id, null);
  assert.equal(db.prepare("SELECT content_item_id FROM publishing_slots WHERE id='s3'").get()!.content_item_id, "p1");
}));

test("Danh sách bài có thể xếp lịch chỉ chứa bài đã duyệt", () => fixture((db) => {
  db.exec("INSERT INTO content_items VALUES ('pending','brand','pending_review',NULL,NULL,'Pending',NULL),('approved','brand','approved',NULL,NULL,'Approved',NULL)");
  assert.deepEqual(cycles.getCycleAvailablePosts(db, "brand").map((post) => ({ ...post })), [{ id:"approved", title:"Approved", status:"approved" }]);
}));

test("Giờ thủ công đổi chính slot hiện tại, lưu lại cùng giờ không tăng phiên bản", () => fixture((db) => {
  cycles.moveCyclePostSqlite(db, "brand", "p1", "2099-01-03T05:00:00.000Z", 1);
  assert.equal(db.prepare("SELECT scheduled_at FROM publishing_slots WHERE id='s1'").get()!.scheduled_at, "2099-01-03T05:00:00.000Z");
  cycles.moveCyclePostSqlite(db, "brand", "p1", "2099-01-03T05:00:00.000Z", 2);
  assert.equal(db.prepare("SELECT version FROM publishing_cycles").get()!.version, 2);
}));

test("Từ chối sai Brand, phiên bản cũ, ngoài chu kỳ, giờ quá hạn và khoảng cách dưới 4 giờ", () => fixture((db) => {
  for (const [brand, id, time, version] of [
    ["other","p1","2099-01-05T05:00:00.000Z",1],
    ["brand","p3","2099-01-05T05:00:00.000Z",1],
    ["brand","p1","2099-01-05T05:00:00.000Z",0],
    ["brand","p1","2099-02-05T05:00:00.000Z",1],
    ["brand","p1","2000-01-05T05:00:00.000Z",1],
    ["brand","p1","2099-01-05T06:00:00.000Z",1],
  ] as const) assert.throws(() => cycles.moveCyclePostSqlite(db, brand, id, time, version));
  assert.equal(db.prepare("SELECT version FROM publishing_cycles").get()!.version, 1);
}));

test("Không đổi bài nguồn hoặc đích đã đăng/chờ đăng", () => {
  for (const id of ["p1","p2"]) for (const status of ["scheduled","published"]) fixture((db) => {
    db.prepare("UPDATE content_items SET status=? WHERE id=?").run(status,id);
    assert.throws(() => cycles.moveCyclePostSqlite(db, "brand", "p1", "2099-01-05T05:00:00.000Z", 1));
    assert.equal(db.prepare("SELECT content_item_id FROM publishing_slots WHERE id='s1'").get()!.content_item_id, "p1");
  });
});

test("Bài chưa duyệt không được gắn hoặc chuyển vào chỗ chu kỳ", () => {
  for (const id of ["p1","p2"]) for (const status of ["pending_review","pending_client","changes_requested"]) fixture((db) => {
    db.prepare("UPDATE content_items SET status=? WHERE id=?").run(status,id);
    assert.throws(() => cycles.moveCyclePostSqlite(db, "brand", "p1", "2099-01-05T05:00:00.000Z", 1), /đã duyệt/);
    assert.equal(db.prepare("SELECT version FROM publishing_cycles").get()!.version, 1);
    assert.equal(db.prepare("SELECT content_item_id FROM publishing_slots WHERE id='s1'").get()!.content_item_id, "p1");
  });
});

test("Lỗi ghi bài thứ hai hoàn tác cả liên kết, lịch và phiên bản", () => fixture((db) => {
  db.exec("CREATE TRIGGER fail_second BEFORE UPDATE ON content_items WHEN OLD.id='p2' BEGIN SELECT RAISE(ABORT,'write failed'); END;");
  assert.throws(() => cycles.moveCyclePostSqlite(db, "brand", "p1", "2099-01-05T05:00:00.000Z", 1), /write failed/);
  assert.equal(db.prepare("SELECT content_item_id FROM publishing_slots WHERE id='s1'").get()!.content_item_id, "p1");
  assert.equal(db.prepare("SELECT scheduled_at FROM content_items WHERE id='p1'").get()!.scheduled_at, "2099-01-02T05:00:00.000Z");
  assert.equal(db.prepare("SELECT version FROM publishing_cycles").get()!.version, 1);
}));

test("Đổi ngày giờ chỗ trống trong kế hoạch và chặn xung đột dưới 4 giờ", () => fixture((db) => {
  const moved = cycles.moveEmptyCycleSlotSqlite(db, "brand", "s3", "2099-01-12T02:00:00.000Z", 1);
  assert.equal(moved.unchanged, false);
  assert.equal(db.prepare("SELECT scheduled_at FROM publishing_slots WHERE id='s3'").get()!.scheduled_at, "2099-01-12T02:00:00.000Z");
  assert.equal(db.prepare("SELECT version FROM publishing_cycles").get()!.version, 2);
  assert.throws(() => cycles.moveEmptyCycleSlotSqlite(db, "brand", "s3", "2099-01-05T06:00:00.000Z", 2));
  assert.throws(() => cycles.moveEmptyCycleSlotSqlite(db, "brand", "s3", "2099-02-05T05:00:00.000Z", 2));
  assert.throws(() => cycles.moveEmptyCycleSlotSqlite(db, "brand", "s1", "2099-01-15T05:00:00.000Z", 2));
}));
