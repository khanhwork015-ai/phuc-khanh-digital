import assert from "node:assert/strict";
import test from "node:test";
import { adminActions, customerActions, engineTimeToIso } from "./approval-bridge.ts";

test("Admin thu hồi được cả bài chờ khách duyệt về chờ duyệt", () => {
  for (const status of ["Chờ duyệt", "Chờ khách duyệt", "Đã duyệt", "Sửa lại", "Chờ đăng", "Đã đăng"]) {
    const actions = adminActions({ status });
    assert.equal(actions.includes("delete"), status === "Chờ duyệt", status);
    assert.equal(actions.includes("recall"), ["Chờ khách duyệt", "Đã duyệt", "Chờ đăng", "Đã đăng"].includes(status), status);
  }
});

test("Giờ nguồn luôn theo Việt Nam ngay cả khi máy chủ chạy UTC", () => {
  const previous=process.env.TZ;
  try {
    process.env.TZ="UTC";
    assert.equal(engineTimeToIso("2026-12-04 12:00"),"2026-12-04T05:00:00.000Z");
    assert.equal(engineTimeToIso("2026-12-04T05:00:00Z"),"2026-12-04T05:00:00.000Z");
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ=previous;
  }
});

test("Khách hàng không có quyền huỷ hoặc thu hồi bài", () => {
  for (const status of ["Chờ duyệt", "Chờ khách duyệt", "Đã duyệt", "Sửa lại", "Chờ đăng", "Đã đăng"]) {
    const actions = customerActions({ status });
    assert.equal(actions.includes("delete"), false, status);
    assert.equal(actions.includes("recall"), false, status);
  }
});
