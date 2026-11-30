import assert from "node:assert/strict";
import test from "node:test";
import { buildCycleSlots } from "./cycle-planner.ts";

test("10 chỗ trải đều 30 ngày, giữ chỗ cho bài chưa viết", () => {
  const slots=buildCycleSlots("2026-12-01","2026-12-30",10,[]);
  assert.equal(slots.length,10);
  const days=slots.map(s=>new Date(Date.parse(s)+7*3600000).getUTCDate());
  assert.deepEqual(days,[2,5,8,11,14,17,20,23,26,29]);
  assert.ok(slots.every((s,i)=>!i || Date.parse(s)-Date.parse(slots[i-1])>=4*3600000));
});
test("Giữ nguyên mốc đã đăng và không cho chỉ tiêu thấp hơn số bài giữ lại", () => {
  const fixed=["2026-12-03T05:00:00.000Z","2026-12-10T13:00:00.000Z"];
  const slots=buildCycleSlots("2026-12-01","2026-12-30",10,fixed);
  assert.ok(fixed.every(s=>slots.includes(s)));
  assert.throws(()=>buildCycleSlots("2026-12-01","2026-12-30",1,fixed));
});
