import assert from "node:assert/strict";
import test from "node:test";
import { adminActions, customerActions } from "./approval-bridge.ts";

test("Admin thu hồi được cả bài chờ khách duyệt về chờ duyệt", () => {
  for (const status of ["Chờ duyệt", "Chờ khách duyệt", "Đã duyệt", "Sửa lại", "Chờ đăng", "Đã đăng"]) {
    const actions = adminActions({ status });
    assert.equal(actions.includes("delete"), status === "Chờ duyệt", status);
    assert.equal(actions.includes("recall"), ["Chờ khách duyệt", "Đã duyệt", "Chờ đăng", "Đã đăng"].includes(status), status);
  }
});

test("Khách hàng không có quyền huỷ hoặc thu hồi bài", () => {
  for (const status of ["Chờ duyệt", "Chờ khách duyệt", "Đã duyệt", "Sửa lại", "Chờ đăng", "Đã đăng"]) {
    const actions = customerActions({ status });
    assert.equal(actions.includes("delete"), false, status);
    assert.equal(actions.includes("recall"), false, status);
  }
});
