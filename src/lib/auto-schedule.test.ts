import assert from "node:assert/strict";
import test from "node:test";
import { formatVietnamSchedule, parseVietnamSchedule } from "./auto-schedule.ts";
import { buildCycleSlots } from "./cycle-planner.ts";
test("Ngày giờ chu kỳ theo Việt Nam và 100 chỗ không va nhau", () => {
  assert.equal(formatVietnamSchedule(new Date("2026-11-30T05:00:00Z")), "2026-11-30 12:00");
  assert.equal(parseVietnamSchedule("2026-11-30T12:00").toISOString(), "2026-11-30T05:00:00.000Z");
  const times = buildCycleSlots("2027-01-01", "2027-03-31", 100, []);
  assert.equal(times.length,100);
  assert.ok(times.every((time,index)=>!index || Date.parse(time)-Date.parse(times[index-1])>=4*3600000));
});
