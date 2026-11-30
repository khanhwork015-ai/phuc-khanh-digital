import assert from "node:assert/strict";
import test from "node:test";
import { scheduleError } from "./publish-policy.ts";
test("Lịch phải ở tương lai và cách bài cùng page ít nhất 4 giờ", () => {
  const now = Date.parse("2026-11-30T04:00:00Z");
  assert.ok(scheduleError("2026-11-30T03:00:00Z", [], now));
  assert.ok(scheduleError(null, [], now));
  assert.ok(scheduleError("2026-11-30T05:00:00Z", ["2026-11-30T02:00:00Z"], now));
  assert.equal(scheduleError("2026-11-30T06:00:00Z", ["2026-11-30T02:00:00Z"], now), null);
});
