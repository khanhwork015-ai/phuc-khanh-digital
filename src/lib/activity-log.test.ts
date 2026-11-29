import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { activityTime, listActivity, migrateActivityLog, recordActivity } from "./activity-log.ts";

test("Lịch sử gom đúng người, loại thao tác, brand và ngày; tìm bài vẫn giữ đủ số lượng nhóm", () => {
  const db = new DatabaseSync(":memory:");
  try {
    migrateActivityLog(db);
    for (let i = 1; i <= 5; i++) recordActivity(db, { actorName: "khanh", actorRole: "ADMIN", action: "approve",
      brandSlug: "brand-a", brandName: "Brand A", postFile: `brand-a/post-${i}.md`, postTitle: `Bài ${i}`, occurredAt: "2026-11-29 10:00:00" });
    recordActivity(db, { actorName: "khach", actorRole: "CUSTOMER", action: "approve", brandSlug: "brand-a", brandName: "Brand A", occurredAt: "2026-11-29 10:00:00" });
    recordActivity(db, { actorName: "khanh", actorRole: "ADMIN", action: "approve", brandSlug: "brand-b", brandName: "Brand B", occurredAt: "2026-11-29 10:00:00" });
    const result = listActivity(db, { q: "Bài 3" });
    assert.equal(result.total, 1);
    assert.equal(result.groups![0].postCount, 5);
    assert.equal(listActivity(db, { groupId: result.groups![0].id }).total, 5);
    assert.equal(listActivity(db).total, 3);
  } finally { db.close(); }
});

test("Nhập lại cùng nguồn không trùng log; lịch sử sống độc lập khi xoá tài khoản hoặc bài", () => {
  const db = new DatabaseSync(":memory:");
  try {
    migrateActivityLog(db);
    const event = { eventKey: "engine:1", actorName: "old-admin", actorRole: "ADMIN" as const, action: "delete" as const, postTitle: "Bài đã xoá" };
    recordActivity(db, event); recordActivity(db, event);
    assert.equal(listActivity(db).groups![0].eventCount, 1);
    migrateActivityLog(db);
    assert.equal(listActivity(db).groups![0].actorName, "old-admin");
    recordActivity(db, { actorName: "AI", actorRole: "AI", action: "content_created", occurredAt: null });
    const group = listActivity(db, { action: "content_created" }).groups![0];
    assert.equal(listActivity(db, { groupId: group.id }).events![0].timePrecision, "unknown");
  } finally { db.close(); }
});

test("Thời gian engine theo giờ Việt Nam; sự kiện qua nửa đêm được gom theo ngày Việt Nam", () => {
  assert.equal(activityTime("2026-11-29 08:00:00"), "2026-11-29T01:00:00.000Z");
  assert.equal(activityTime("không rõ"), null);
  const db = new DatabaseSync(":memory:");
  try {
    migrateActivityLog(db);
    recordActivity(db, { actorName: "AI", actorRole: "AI", action: "content_created", occurredAt: "2026-11-28T18:00:00Z" });
    assert.equal(listActivity(db).groups![0].day, "2026-11-29");
  } finally { db.close(); }
});

test("Ngữ cảnh đăng nhập xác thực bổ sung vai trò cho log cũ mà không nhân đôi sự kiện", () => {
  const db = new DatabaseSync(":memory:");
  try {
    migrateActivityLog(db);
    const event = { eventKey: "engine:verified", actorName: "linh", action: "approve" as const, occurredAt: "2026-11-29 10:00:00" };
    recordActivity(db, { ...event, actorRole: "INTERNAL" });
    recordActivity(db, { ...event, actorRole: "MODERATOR", verifiedActor: true });
    const group = listActivity(db).groups![0];
    assert.equal(group.actorRole, "MODERATOR"); assert.equal(group.eventCount, 1);
  } finally { db.close(); }
});
