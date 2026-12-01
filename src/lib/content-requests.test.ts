import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { migrateFanpageAccess, replaceUserCustomers } from "./fanpage-access.ts";
import { createContentRequest, getContentRequest, listContentRequests, updateContentRequest, replyToContentRequest,
  contentRequestSummary, migrateContentRequests } from "./content-requests.ts";

export function requestFixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE customers(id TEXT PRIMARY KEY, code TEXT, business_name TEXT, full_name TEXT, javis_client_slug TEXT);
    CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT, role TEXT, is_active INTEGER, customer_id TEXT);
    INSERT INTO customers VALUES ('brand-a','A','Brand A','Khách A','brand-a'),('brand-b','B','Brand B','Khách B','brand-b');
    INSERT INTO users VALUES ('admin','admin','ADMIN',1,NULL),('director','director','DIRECTOR',1,NULL),
      ('mod','mod','MODERATOR',1,NULL),('client','client','CUSTOMER',1,NULL),('other','other','CUSTOMER',1,NULL);`);
  migrateFanpageAccess(db);
  replaceUserCustomers(db, "client", ["brand-a", "brand-b"]);
  replaceUserCustomers(db, "other", ["brand-a"]);
  replaceUserCustomers(db, "mod", ["brand-a"]);
  migrateContentRequests(db);
  const actor = (id: string) => ({ id, username: id, role: id === "admin" ? "ADMIN" as const : id === "director" ? "DIRECTOR" as const : id === "mod" ? "MODERATOR" as const : "CUSTOMER" as const,
    customerIds: id === "client" ? ["brand-a", "brand-b"] : ["brand-a"] });
  const input = { customerId: "brand-a", submissionKey: "00000000-0000-4000-8000-000000000001", content: "Muốn giới thiệu sản phẩm mới cho khách văn phòng.", requestedFor: "", references: "https://example.com/product" };
  return { db, actor, input };
}

test("Yêu cầu giữ người gửi từ phiên, lưu outbox cùng lúc và chống gửi trùng sau timeout", () => {
  const { db, actor, input } = requestFixture();
  try {
    const first = createContentRequest(db, actor("client"), input);
    const again = createContentRequest(db, actor("client"), input);
    assert.equal(first.request.code, "YC-0001");
    assert.equal(first.request.requesterUsername, "client");
    assert.equal(first.request.customerName, "Khách A");
    assert.equal(again.request.id, first.request.id);
    assert.equal(again.created, false);
    assert.equal((db.prepare("SELECT count(*) AS n FROM content_request_notifications").get() as { n: number }).n, 1);
    assert.throws(() => createContentRequest(db, actor("client"), { ...input, content: "Nội dung bị đổi sau lần gửi đầu tiên" }), /gửi|trùng|khóa/i);
    migrateContentRequests(db);
    assert.equal(listContentRequests(db, actor("admin")).total, 1);
  } finally { db.close(); }
});

test("Khách chỉ xem yêu cầu của mình; nội bộ xem toàn bộ và chỉ sửa Brand được gán", () => {
  const { db, actor, input } = requestFixture();
  try {
    const a = createContentRequest(db, actor("client"), input).request;
    const b = createContentRequest(db, actor("client"), { ...input, customerId: "brand-b", submissionKey: crypto.randomUUID() }).request;
    assert.equal(listContentRequests(db, actor("other")).total, 0);
    assert.equal(getContentRequest(db, actor("other"), a.id), null);
    assert.equal(getContentRequest(db, actor("mod"), b.id), null);
    assert.equal(listContentRequests(db, actor("mod")).total, 1);
    assert.equal(listContentRequests(db, actor("director")).total, 2);
    const directorUpdate = updateContentRequest(db, actor("director"), a.id, { version: 1, status: "received" });
    assert.equal(directorUpdate.status, "received");
    assert.throws(() => createContentRequest(db, actor("client"), { ...input, customerId: "unknown", submissionKey: crypto.randomUUID() }), /Brand|quyền/i);
    replaceUserCustomers(db, "client", ["brand-a"]);
    assert.equal(getContentRequest(db, { ...actor("client"), customerIds: ["brand-a"] }, b.id), null);
  } finally { db.close(); }
});

test("Cập nhật không ghi đè version cũ, không giao sai Brand và không lộ ghi chú nội bộ", () => {
  const { db, actor, input } = requestFixture();
  try {
    const a = createContentRequest(db, actor("client"), input).request;
    const updated = updateContentRequest(db, actor("admin"), a.id, { version: 1, status: "needs_info", internalNote: "Nội bộ: cần đối chiếu hợp đồng", assignedTo: "mod", reply: "Bạn bổ sung ngày áp dụng ưu đãi giúp đội ngũ nhé." });
    assert.equal(updated.version, 2);
    assert.equal(updated.assigneeUsername, "mod");
    const visible = getContentRequest(db, actor("client"), a.id)!;
    assert.equal("internalNote" in visible, false);
    assert.equal("notification" in visible, false);
    assert.equal(visible.messages.length, 1);
    assert.throws(() => updateContentRequest(db, actor("admin"), a.id, { version: 1, status: "completed", reply: "Đã xong" }), /thay đổi|tải lại/i);
    const answered = replyToContentRequest(db, actor("client"), a.id, { version: 2, message: "Ưu đãi áp dụng từ ngày 10 đến ngày 20." });
    assert.equal(answered.status, "received");
    assert.equal(answered.content, input.content);
    assert.equal(answered.messages.length, 2);
    assert.equal(answered.messages[1].actorRole, "CUSTOMER");
    const b = createContentRequest(db, actor("client"), { ...input, customerId: "brand-b", submissionKey: crypto.randomUUID() }).request;
    assert.throws(() => updateContentRequest(db, actor("admin"), b.id, { version: 1, assignedTo: "mod" }), /phụ trách|Brand/i);
    assert.throws(() => updateContentRequest(db, actor("admin"), b.id, { version: 1, status: "needs_info" }), /phản hồi/i);
  } finally { db.close(); }
});

test("Tổng hợp lấy ranh giới ngày Việt Nam và không chứa nội dung hoặc ghi chú khách", () => {
  const { db, actor, input } = requestFixture();
  try {
    const a = createContentRequest(db, actor("client"), input).request;
    const b = createContentRequest(db, actor("client"), { ...input, customerId: "brand-b", submissionKey: crypto.randomUUID() }).request;
    db.prepare("UPDATE content_requests SET created_at = ? WHERE id = ?").run("2026-11-30T17:00:00.000Z", a.id);
    db.prepare("UPDATE content_requests SET created_at = ? WHERE id = ?").run("2026-12-01T17:00:00.000Z", b.id);
    const summary = contentRequestSummary(db, { from: "2026-12-01", to: "2026-12-01" });
    assert.equal(summary.received, 1);
    assert.equal(summary.backlog.new, 2);
    assert.equal(summary.brands.find((brand) => brand.brandName === "Brand A")?.received, 1);
    assert.equal(summary.brands.find((brand) => brand.brandName === "Brand B")?.received, 0);
    assert.equal(JSON.stringify(summary).includes(input.content), false);
    assert.throws(() => contentRequestSummary(db, { from: "2026-02-30", to: "2026-12-01" }), /ngày/i);
  } finally { db.close(); }
});

test("Yêu cầu không nhận URL nguy hiểm, ngày sai hoặc spam bổ sung; rollback không để lại trao đổi dở dang", () => {
  const { db, actor, input } = requestFixture();
  try {
    for (const references of ["javascript:alert(1)", "file:///etc/passwd", "https://example.com\nftp://example.com"])
      assert.throws(() => createContentRequest(db, actor("client"), { ...input, references }));
    assert.throws(() => createContentRequest(db, actor("client"), { ...input, requestedFor: "2027-02-30" }));
    const a = createContentRequest(db, actor("client"), input).request;
    let version = a.version;
    for (let i = 0; i < 10; i++) version = replyToContentRequest(db, actor("client"), a.id, { version, message: "Bổ sung thông tin lần " + i }).version;
    assert.throws(() => replyToContentRequest(db, actor("client"), a.id, { version, message: "Spam thêm một phản hồi" }), /nhiều|ít phút/i);
    assert.equal(getContentRequest(db, actor("client"), a.id)!.messages.length, 10);
    assert.equal(getContentRequest(db, actor("client"), a.id)!.version, version);
  } finally { db.close(); }
});
