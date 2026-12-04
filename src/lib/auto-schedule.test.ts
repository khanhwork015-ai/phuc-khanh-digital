import assert from "node:assert/strict";
import test from "node:test";
import { formatVietnamSchedule, parseVietnamSchedule, planAutomaticSchedules } from "./auto-schedule.ts";
import { buildCycleSlots } from "./cycle-planner.ts";
test("Ngày giờ chu kỳ theo Việt Nam và 100 chỗ không va nhau", () => {
  assert.equal(formatVietnamSchedule(new Date("2026-11-30T05:00:00Z")), "2026-11-30 12:00");
  assert.equal(parseVietnamSchedule("2026-11-30T12:00").toISOString(), "2026-11-30T05:00:00.000Z");
  const times = buildCycleSlots("2027-01-01", "2027-03-31", 100, []);
  assert.equal(times.length,100);
  assert.ok(times.every((time,index)=>!index || Date.parse(time)-Date.parse(times[index-1])>=4*3600000));
});

test("Tự xếp mặc định một bài/ngày, giữ giãn cách và giãn đều theo chỉ tiêu cũ", () => {
  const now = Date.parse("2026-12-04T00:00:00Z");
  const anchors = ["2026-12-04T05:00:00Z"];
  const daily = planAutomaticSchedules(3, anchors, [], now);
  assert.equal(new Set(daily.map((time) => formatVietnamSchedule(new Date(time)).slice(0, 10))).size, 3);
  assert.equal(formatVietnamSchedule(new Date(daily[0])).slice(0, 10), "2026-12-05");
  assert.ok(daily.every((time) => Date.parse(time) >= now + 2 * 3600000));
  const spread = planAutomaticSchedules(3, [], [{ startsOn:"2026-12-05", endsOn:"2027-01-03", targetCount:10 }], now);
  assert.ok(Date.parse(spread[1]) - Date.parse(spread[0]) >= 2 * 86400000);
  const busy = planAutomaticSchedules(100, [], [{ startsOn:"2026-12-05", endsOn:"2027-01-03", targetCount:100 }], now);
  assert.ok(busy.every((time, i) => !i || Date.parse(time) - Date.parse(busy[i-1]) >= 4 * 3600000));
});

test("Lịch Vĩnh viễn giữ chỉ tiêu qua tháng ngắn mà không cần sinh ô kế hoạch", () => {
  const cycles = [{ startsOn: "2027-01-31", endsOn: "2027-02-27", targetCount: 10, repeatOrigin: "2027-01-31" }];
  const times = planAutomaticSchedules(2, [], cycles, Date.parse("2027-03-01T00:00:00Z"));
  assert.deepEqual(times, ["2027-03-01T05:00:00.000Z", "2027-03-04T13:00:00.000Z"]);
  const stopped = planAutomaticSchedules(2, [], [...cycles, { startsOn: "2027-02-28", endsOn: "2027-03-30", targetCount: 10, repeatOrigin: null }], Date.parse("2027-04-01T00:00:00Z"));
  assert.deepEqual(stopped, ["2027-04-01T05:00:00.000Z", "2027-04-02T05:00:00.000Z"]);
});
