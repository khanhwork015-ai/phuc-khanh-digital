import assert from "node:assert/strict";
import test from "node:test";
import { allowedSurfaceApi, appSurface, loginDestination, removedDashboardPage } from "./app-surface.ts";
test("Hai tiến trình và hostname chọn đúng giao diện, mọi vai trò vào chung cổng duyệt", () => {
  assert.equal(appSurface("localhost:3001", "approval"), "approval");
  assert.equal(appSurface("duyet.phuckhanh.digital", ""), "approval");
  assert.equal(appSurface("dashboard.phuckhanh.digital", ""), "dashboard");
  for (const role of ["ADMIN", "CUSTOMER", "MODERATOR", "DIRECTOR"] as const) assert.equal(loginDestination(role, "approval"), "/review");
  assert.equal(loginDestination("ADMIN", "dashboard"), "/dashboard");
  assert.equal(removedDashboardPage("/dashboard/brand-kit"), true);
  assert.equal(removedDashboardPage("/dashboard/accounts"), false);
});
test("Cổng duyệt không mở API quản trị tài khoản, lịch sử hoặc kết nối", () => {
  for (const path of ["/api/admin/accounts", "/api/admin/history", "/api/admin/fanpages/links", "/api/admin/customers", "/api/integrations/javis/activity"])
    assert.equal(allowedSurfaceApi("approval", path, "GET"), false, path);
  assert.equal(allowedSurfaceApi("approval", "/api/admin/content", "GET"), true);
  assert.equal(allowedSurfaceApi("approval", "/api/admin/content/a/decision", "POST"), true);
  assert.equal(allowedSurfaceApi("approval", "/api/review/brand-kit", "GET"), true);
});

test("Sắp lịch tất cả chỉ phục vụ POST trên cổng duyệt", () => {
  assert.equal(allowedSurfaceApi("approval", "/api/admin/content/schedule-all", "POST"), true);
  assert.equal(allowedSurfaceApi("approval", "/api/admin/content/schedule-all", "GET"), false);
  assert.equal(allowedSurfaceApi("dashboard", "/api/admin/content/schedule-all", "POST"), false);
});

test("sửa trực tiếp bài chỉ phục vụ PATCH trên cổng duyệt", () => {
  assert.equal(allowedSurfaceApi("approval", "/api/admin/content/a", "PATCH"), true);
  assert.equal(allowedSurfaceApi("dashboard", "/api/admin/content/a", "PATCH"), false);
  for (const method of ["GET", "POST", "DELETE"]) assert.equal(allowedSurfaceApi("approval", "/api/admin/content/a", method), false);
});

test("Brand Kit stays on Dashboard and the content Studio is isolated on approval", () => {
  assert.equal(removedDashboardPage("/dashboard/brand-kit",true),false);
  assert.equal(removedDashboardPage("/dashboard/content",true),true);
  assert.equal(removedDashboardPage("/dashboard/demo",true),true);
  assert.equal(removedDashboardPage("/dashboard/content-requests",false),false);
  for(const enabled of [false,true]){
    assert.equal(removedDashboardPage("/dashboard/brand-kit",enabled),!enabled);
    assert.equal(allowedSurfaceApi("approval","/api/admin/studio","POST"),false);
    assert.equal(allowedSurfaceApi("approval","/api/admin/studio/media","GET"),false);
    assert.equal(allowedSurfaceApi("approval","/api/review/studio","POST"),true);
    assert.equal(allowedSurfaceApi("approval","/api/review/studio/media","GET"),true);
    assert.equal(allowedSurfaceApi("dashboard","/api/review/studio","POST"),false);
    assert.equal(allowedSurfaceApi("dashboard","/api/admin/content/a/decision","POST"),false);
  }
});
