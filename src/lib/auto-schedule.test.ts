import assert from "node:assert/strict";
import test from "node:test";
import { pickAutoSlot, formatVietnamSchedule, parseVietnamSchedule } from "./auto-schedule.ts";
test("Tự sắp 100 bài dùng giờ Việt Nam, đúng khung và không va nhau", () => {
  const now = Date.parse("2026-11-30T02:00:00Z");
  const times: string[] = [];
  for (let i = 0; i < 100; i++) {
    const next = pickAutoSlot(times, now);
    assert.ok(["12:00", "20:00"].includes(formatVietnamSchedule(new Date(next)).slice(11)));
    assert.ok(times.every((taken) => Math.abs(Date.parse(next) - Date.parse(taken)) >= 4 * 3600000));
    times.push(next);
  }
  assert.equal(times[0], "2026-11-30T05:00:00.000Z");
  assert.equal(times[1], "2026-11-30T13:00:00.000Z");
  assert.equal(parseVietnamSchedule("2026-11-30T12:00").toISOString(), times[0]);
});
test("Mốc đã đăng, sát nửa đêm và dữ liệu lỗi không bị bỏ qua", () => {
  assert.equal(pickAutoSlot(["2026-11-30T03:00:00Z"], Date.parse("2026-11-30T02:00:00Z")), "2026-11-30T13:00:00.000Z");
  assert.equal(pickAutoSlot([], Date.parse("2026-11-30T16:30:00Z")), "2026-12-01T05:00:00.000Z");
  assert.throws(() => pickAutoSlot(["invalid"]), /không hợp lệ/);
});
