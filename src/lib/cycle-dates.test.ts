import assert from "node:assert/strict";
import test from "node:test";
import { monthlyCycleEnd } from "./cycle-dates.ts";

test("Chu kỳ một tháng tự tính ngày kết thúc, kể cả tháng ngắn và năm nhuận", () => {
  assert.equal(monthlyCycleEnd("2026-11-30"), "2026-12-29");
  assert.equal(monthlyCycleEnd("2027-01-01"), "2027-01-31");
  assert.equal(monthlyCycleEnd("2027-01-31"), "2027-02-27");
  assert.equal(monthlyCycleEnd("2028-01-31"), "2028-02-28");
  assert.equal(monthlyCycleEnd("2026-12-15"), "2027-01-14");
  assert.equal(monthlyCycleEnd(""), "");
  assert.equal(monthlyCycleEnd("2027-02-30"), "");
  assert.equal(monthlyCycleEnd("2026-11-30", 3), "2027-02-27");
  assert.equal(monthlyCycleEnd("2026-11-30", 12), "2027-11-29");
  assert.equal(monthlyCycleEnd("2026-11-30", 0), "");
});
