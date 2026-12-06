import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { migrateFanpageAccess, getUserCustomerIds, replaceUserCustomers } from "./fanpage-access.ts";
import { adminActions, customerActions, customerCanSee, mapBridgeStatus, mediaUrlFor, engineTimeToIso } from "./approval-bridge.ts";
import { accountChangeError } from "./account-access.ts";
import { migrateActivityLog, recordActivity } from "./activity-log.ts";

const nativeRequire = createRequire(import.meta.url);
const pageA = "00000000-0000-4000-8000-000000000001";
const pageB = "00000000-0000-4000-8000-000000000002";
const pageC = "00000000-0000-4000-8000-000000000003";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE customers (id TEXT PRIMARY KEY, code TEXT, business_name TEXT, javis_client_slug TEXT,
      require_customer_approval INTEGER DEFAULT 1, updated_at TEXT, full_name TEXT, plan TEXT DEFAULT 'standard',
      contract_status TEXT DEFAULT 'active', fanpage_url TEXT);
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE, role TEXT, is_active INTEGER,
      customer_id TEXT REFERENCES customers(id), password_hash TEXT DEFAULT 'hash', pin_hash TEXT, created_at TEXT, updated_at TEXT, last_login_at TEXT);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, pin_verified_until TEXT);
    CREATE TABLE content_items (id TEXT PRIMARY KEY, customer_id TEXT, javis_item_id TEXT, title TEXT,
      caption TEXT DEFAULT '', media_urls TEXT DEFAULT '[]', status TEXT DEFAULT 'pending_review', scheduled_at TEXT, published_at TEXT, updated_at TEXT);
    CREATE TABLE brand_assets (id TEXT, customer_id TEXT, title TEXT, asset_type TEXT, file_url TEXT, metadata TEXT, updated_at TEXT);
    INSERT INTO users (id, username, role, is_active) VALUES
      ('admin', 'admin', 'ADMIN', 1), ('mod', 'mod', 'MODERATOR', 1), ('client', 'client', 'CUSTOMER', 1);`);
  for (const [id, slug] of [[pageA, "page-a"], [pageB, "page-b"], [pageC, "page-c"]]) {
    db.prepare("INSERT INTO customers (id, code, business_name, javis_client_slug) VALUES (?, ?, ?, ?)").run(id, slug, slug, slug);
    db.prepare("INSERT INTO content_items (id, customer_id, javis_item_id, title, scheduled_at) VALUES (?, ?, ?, ?, ?)")
      .run(slug, id, `${slug}/bai-nhap/post.md`, slug, new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
  }
  migrateFanpageAccess(db);
  migrateActivityLog(db);
  replaceUserCustomers(db, "client", [pageA, pageB]);
  replaceUserCustomers(db, "mod", [pageA]);
  const state = { actorId: "admin", decisions: [] as Array<Record<string, unknown>>, mediaRoot: null as string | null, engineEnabled: false, schedules: [] as string[][],
    brandLinksFailure: null as "throw" | "reject" | null, brandLinkActions: [] as Array<{ action: string; actor: string }>, scheduleWarning: undefined as string | undefined };
  const posts = ["page-a", "page-b", "page-c"].map((slug) => ({
    file: `${slug}/bai-nhap/post.md`, fanpage_slug: slug, fanpage_name: slug, title: slug,
    status: "Chờ khách duyệt", body: "Caption", images: [], feedback: "", post_id: "", edit_requested_by_role: "",
  }));
  const overrides: Record<string, unknown> = {
    "@/db/sqlite": { getSqliteDb: () => db },
    "@/lib/auth": {
      getSessionUser: async () => {
        const row = db.prepare("SELECT * FROM users WHERE id = ? AND is_active = 1").get(state.actorId) as
          { id: string; username: string; role: string; customer_id: string | null } | undefined;
        return row ? { id: row.id, username: row.username, role: row.role, customerId: row.customer_id,
          customerIds: getUserCustomerIds(db, row.id), hasPin: true, pinVerifiedUntil: new Date(Date.now()+600_000).toISOString() } : null;
      },
      hashPassword: () => "test-hash", verifyPassword: () => true,
    },
    "@/lib/javis-fs": { syncFromJavisLocalDir: async () => ({ enabled: true, contentSynced: 3 }), getJavisFanpagesDir: () => state.mediaRoot, extractHexColors: () => [] },
    "@/lib/activity-engine": { engineAuditOffset: () => 0,
      recordContentActivity: async (targetDb: DatabaseSync, input: Parameters<typeof recordActivity>[1]) => recordActivity(targetDb, input),
      importActivitySources: async () => null },
    "@/lib/approval-bridge": { adminActions, customerActions, customerCanSee, mapBridgeStatus, mediaUrlFor, engineTimeToIso,
      listBridgePosts: async () => posts, listBrandLinks: async () => {
        if (state.brandLinksFailure === "throw") throw new Error("Command failed: C:/private/runtime/server.py --brand-links");
        return { ok: state.brandLinksFailure !== "reject", brands: [], pages: [], synced_at: "" };
      },
      requestMetaPagesSync: async (actor: string) => { state.brandLinkActions.push({ action:"sync", actor }); return { ok:true }; },
      linkBrandToPage: async (_slug: string, _pageId: string, actor: string) => { state.brandLinkActions.push({ action:"link", actor }); return { ok:true }; },
      unlinkBrandFromPage: async (_slug: string, actor: string) => { state.brandLinkActions.push({ action:"unlink", actor }); return { ok:true }; },
      getApprovalServerPath: () => state.engineEnabled ? "engine.py" : null,
      setBridgeSchedule: async (file: string) => { state.schedules.push([file]); return { ok: true, mirrorUpdated: true, warning: state.scheduleWarning, scheduledAt: new Date(Date.now()+24*3600000).toISOString() }; },
      setBridgeSchedules: async (files: string[]) => { state.schedules.push(files); return { ok: true, mirrorUpdated: true, warning: state.scheduleWarning, items: files.map((file, i) => ({ file, scheduledAt: new Date(Date.now()+(24+i*8)*3600000).toISOString() })) }; },
      decideBridgePost: async (input: Record<string, unknown>) => { state.decisions.push(input); return { ok: true }; } },
  };
  const modules = new Map<string, { exports: Record<string, unknown> }>();
  function load(relative: string): Record<string, (...args: never[]) => Promise<Response>> {
    const filename = path.resolve(relative);
    if (modules.has(filename)) return modules.get(filename)!.exports as ReturnType<typeof load>;
    const loadedModule = { exports: {} };
    modules.set(filename, loadedModule);
    const output = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    } }).outputText;
    const wrapper = vm.runInNewContext(`(function(require, module, exports) { ${output}\n })`, { crypto, URL, Buffer, console, process });
    wrapper((name: string) => {
      if (name in overrides) return overrides[name];
      if (name.startsWith("@/")) return load(`src/${name.slice(2)}.ts`);
      if (name.startsWith(".")) return load(path.resolve(path.dirname(filename), name));
      return nativeRequire(name);
    }, loadedModule, loadedModule.exports);
    return loadedModule.exports as ReturnType<typeof load>;
  }
  async function call(route: string, method: string, body?: unknown, id?: string, query = "", headers: Record<string, string> = {}) {
    const handler = load(`src/app/api/${route}/route.ts`)[method] as unknown as
      (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
    return handler(new Request(`https://example.com/api/${route}${query}`, {
      method, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    }), { params: Promise.resolve({ id: id ?? "" }) });
  }
  return { db, state, call, load, posts };
}

test("Brand Kit trong cổng duyệt chỉ giới hạn Brand cho khách, nội bộ xem toàn bộ", async () => {
  const { db, state, call } = fixture();
  try {
    state.actorId = "client";
    assert.equal((await (await call("review/brand-kit", "GET")).json()).customers.length, 2);
    assert.equal((await call("review/brand-kit", "GET", undefined, undefined, `?customerId=${pageB}`)).status, 200);
    assert.equal((await call("review/brand-kit", "GET", undefined, undefined, `?customerId=${pageC}`)).status, 404);
    state.actorId = "mod";
    assert.equal((await (await call("review/brand-kit", "GET")).json()).customers.length, 3);
    assert.equal((await call("review/brand-kit", "GET", undefined, undefined, `?customerId=${pageB}`)).status, 200);
    state.actorId = "admin";
    assert.equal((await call("review/brand-kit", "GET", undefined, undefined, `?customerId=${pageC}`)).status, 200);
  } finally { db.close(); }
});

test("Kết nối Fanpage chỉ cho Admin và lỗi engine không lộ dòng lệnh hoặc giả danh sách rỗng", async () => {
  const { db, state, call } = fixture();
  try {
    for (const actor of ["missing", "mod", "client"]) {
      state.actorId=actor;
      const status=actor === "missing" ? 401 : 403;
      assert.equal((await call("admin/fanpages/links","GET")).status,status);
      for (const body of [{ action:"sync" },{ action:"link",slug:"page-a",pageId:"123456" },{ action:"unlink",slug:"page-a" }])
        assert.equal((await call("admin/fanpages/links","POST",body)).status,status);
    }
    assert.equal(state.brandLinkActions.length,0);
    state.actorId="admin";
    assert.equal((await call("admin/fanpages/links","GET")).status,200);
    assert.equal((await call("admin/fanpages/links","POST",{ action:"sync" })).status,200);
    assert.deepEqual(state.brandLinkActions,[{ action:"sync",actor:"admin" }]);
    for (const failure of ["throw","reject"] as const) {
      state.brandLinksFailure=failure;
      const response=await call("admin/fanpages/links","GET");
      const body=await response.json();
      assert.equal(response.status,502);
      assert.equal(body.ok,false);
      assert.doesNotMatch(body.message,/Command failed|private|server\.py/);
    }
  } finally { db.close(); }
});

test("Middleware tách cổng, chặn quản trị trên duyệt và không đẩy F5 dashboard sang duyệt", () => {
  const { db, load } = fixture();
  try {
    const middleware = load("src/middleware.ts").middleware as unknown as (request: Request) => Response;
    const { NextRequest } = nativeRequire("next/server");
    function request(host: string, route: string, method = "GET") {
      return middleware(new NextRequest(`https://${host}${route}`, { method, headers: { host, cookie: "pk_session=test", "sec-fetch-dest": "document" } }));
    }
    assert.equal(new URL(request("duyet.phuckhanh.digital", "/dashboard/accounts").headers.get("location")!).pathname, "/review");
    assert.equal(request("duyet.phuckhanh.digital", "/api/admin/history").status, 404);
    assert.equal(request("duyet.phuckhanh.digital", "/api/admin/content/post/decision", "POST").headers.get("x-middleware-next"), "1");
    assert.equal(request("dashboard.phuckhanh.digital", "/dashboard/accounts").headers.get("x-middleware-next"), "1");
    assert.equal(request("dashboard.phuckhanh.digital", "/api/admin/content/post/decision", "POST").status, 404);
    assert.equal(new URL(request("dashboard.phuckhanh.digital", "/dashboard/content").headers.get("location")!).hostname, "duyet.phuckhanh.digital");
  } finally { db.close(); }
});

test("Chỉ Admin có thể đọc, tạo hoặc đổi quyền tài khoản qua API", async () => {
  const { db, state, call } = fixture();
  try {
    for (const actor of ["mod", "client"]) {
      state.actorId = actor;
      assert.equal((await call("admin/accounts", "GET")).status, 403);
      assert.equal((await call("admin/accounts", "POST", { username: "evil", password: "password123", role: "ADMIN" })).status, 403);
      assert.equal((await call("admin/accounts/[id]", "PATCH", { role: "ADMIN" }, actor)).status, 403);
    }
    assert.equal(db.prepare("SELECT 1 FROM users WHERE username = 'evil'").get(), undefined);
  } finally { db.close(); }
});

test("Đặt lại PIN thu hồi xác nhận ở mọi phiên của đúng tài khoản", async () => {
  const { db, call } = fixture();
  try {
    db.exec(`UPDATE users SET pin_hash='old-pin' WHERE id='mod';
      INSERT INTO sessions VALUES('mod-one','mod','2099-01-01T00:00:00.000Z'),('mod-two','mod','2099-01-01T00:00:00.000Z'),('admin-one','admin','2099-01-01T00:00:00.000Z');`);
    assert.equal((await call("admin/accounts/[id]", "PATCH", { resetPin: true }, "mod")).status, 200);
    assert.equal(db.prepare("SELECT pin_hash FROM users WHERE id='mod'").get()!.pin_hash, null);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sessions WHERE user_id='mod' AND pin_verified_until IS NULL").get()!.n, 2);
    assert.equal(db.prepare("SELECT pin_verified_until FROM sessions WHERE id='admin-one'").get()!.pin_verified_until, "2099-01-01T00:00:00.000Z");
  } finally { db.close(); }
});

test("Lịch sử và chi tiết chỉ Admin xem được, thao tác thành công được ghi đúng người và Brand", async () => {
  const { db, state, call } = fixture();
  try {
    state.actorId = "mod";
    assert.equal((await call("admin/history", "GET")).status, 403);
    await call("admin/content/[id]/decision", "POST", { action: "approve" }, "page-a");
    state.actorId = "client";
    assert.equal((await call("admin/history", "GET")).status, 403);
    await call("portal/content/[id]/decision", "POST", { action: "approve" }, "page-b");
    state.actorId = "admin";
    const data = await (await call("admin/history", "GET")).json();
    assert.equal(data.groups.length, 2);
    const clientGroup = data.groups.find((group: { actorRole: string }) => group.actorRole === "CUSTOMER");
    assert.equal(clientGroup.brandName, "page-b");
    const details = await (await call("admin/history", "GET", undefined, undefined, `?groupId=${clientGroup.id}`)).json();
    assert.equal(details.events[0].postTitle, "page-b");
    state.actorId = "mod";
    assert.equal((await call("admin/history", "GET", undefined, undefined, `?groupId=${clientGroup.id}`)).status, 403);
    state.actorId = "admin";
    assert.equal((await call("admin/history", "GET", undefined, undefined, "?page=-1")).status, 400);
    assert.equal((await call("admin/history", "GET", undefined, undefined, "?action=invalid")).status, 400);
  } finally { db.close(); }
});

test("AI chỉ ghi lịch sử bằng khoá tích hợp, đúng Brand và không tạo trùng sự kiện", async () => {
  const { db, call } = fixture();
  const previousKey = process.env.JAVIS_SYNC_API_KEY;
  process.env.JAVIS_SYNC_API_KEY = "qa-activity-test-key-only";
  try {
    const body = { file: "page-a/bai-nhap/post.md", brandSlug: "page-a", actorName: "cs-content-humanizer", createdAt: "2026-11-29T10:00:00+07:00" };
    assert.equal((await call("integrations/javis/activity", "POST", body)).status, 401);
    const headers = { Authorization: "Bearer qa-activity-test-key-only" };
    assert.equal((await call("integrations/javis/activity", "POST", { ...body, brandSlug: "page-b" }, undefined, "", headers)).status, 404);
    for (let i = 0; i < 2; i++) assert.equal((await call("integrations/javis/activity", "POST", body, undefined, "", headers)).status, 200);
    const event = db.prepare("SELECT actor_role, brand_name FROM activity_events").get() as { actor_role: string; brand_name: string };
    assert.equal(event.actor_role, "AI"); assert.equal(event.brand_name, "page-a");
    assert.equal((db.prepare("SELECT count(*) AS total FROM activity_events").get() as { total: number }).total, 1);
  } finally {
    db.close();
    if (previousKey === undefined) delete process.env.JAVIS_SYNC_API_KEY; else process.env.JAVIS_SYNC_API_KEY = previousKey;
  }
});

test("Xoá bài vẫn giữ được tên bài và Brand trong lịch sử Admin", async () => {
  const { db, call } = fixture();
  try {
    assert.equal((await call("admin/content/[id]/decision", "POST", { action: "delete" }, "page-a")).status, 200);
    assert.equal(db.prepare("SELECT 1 FROM content_items WHERE id = 'page-a'").get(), undefined);
    const data = await (await call("admin/history", "GET")).json();
    const group = data.groups[0];
    assert.equal(group.action, "delete"); assert.equal(group.brandName, "page-a");
    const detail = await (await call("admin/history", "GET", undefined, undefined, `?groupId=${group.id}`)).json();
    assert.equal(detail.events[0].postTitle, "page-a");
  } finally { db.close(); }
});

test("Admin gán nhiều page và cấp quyền riêng, thay đổi sẽ thu hồi phiên cũ", async () => {
  const { db, call } = fixture();
  try {
    db.prepare("INSERT INTO sessions(id,user_id) VALUES ('old-session', 'mod')").run();
    assert.equal((await call("admin/accounts/[id]", "PATCH", { role: "MODERATOR", customerIds: [pageA, pageB] }, "mod")).status, 200);
    assert.deepEqual(getUserCustomerIds(db, "mod"), [pageA, pageB]);
    assert.equal(db.prepare("SELECT 1 FROM sessions WHERE user_id = 'mod'").get(), undefined);
    assert.equal((await call("admin/accounts/[id]", "PATCH", { role: "ADMIN" }, "mod")).status, 200);
    assert.equal((db.prepare("SELECT role FROM users WHERE id = 'mod'").get() as { role: string }).role, "ADMIN");
    assert.deepEqual(getUserCustomerIds(db, "mod"), []);
  } finally { db.close(); }
});

test("Tạo tài khoản khách nhiều page, dữ liệu sai không tạo tài khoản dở dang", async () => {
  const { db, call } = fixture();
  try {
    const created = await call("admin/accounts", "POST", { username: "multi.client", password: "password123", role: "CUSTOMER", customerIds: [pageA, pageB] });
    assert.equal(created.status, 201);
    const user = await created.json();
    assert.deepEqual(getUserCustomerIds(db, user.account.id), [pageA, pageB]);
    assert.equal((await call("admin/accounts", "POST", { username: "multi.client", password: "password123", role: "CUSTOMER", customerIds: [pageC] })).status, 409);
    assert.deepEqual(getUserCustomerIds(db, user.account.id), [pageA, pageB]);
    assert.equal((await call("admin/accounts", "POST", { username: "no.pages", password: "password123", role: "CUSTOMER", customerIds: [] })).status, 400);
    assert.equal((await call("admin/accounts", "POST", { username: "bad.page", password: "password123", role: "MODERATOR", customerIds: ["00000000-0000-4000-8000-000000000099"] })).status, 404);
    assert.equal(db.prepare("SELECT 1 FROM users WHERE username = 'bad.page'").get(), undefined);
  } finally { db.close(); }
});

test("Mod xem toàn bộ nhưng chỉ thao tác page được gán, không thể huỷ/thu hồi", async () => {
  const { db, state, call } = fixture();
  try {
    state.actorId = "mod";
    const list = await (await call("admin/content", "GET")).json();
    assert.deepEqual(list.items.map((item: { id: string }) => item.id), ["page-a", "page-b", "page-c"]);
    assert.equal(list.items[0].actions.includes("delete"), false);
    assert.equal((await call("admin/content/[id]/decision", "POST", { action: "approve" }, "page-a")).status, 200);
    for (const action of ["approve", "request_edit"]) {
      assert.equal((await call("admin/content/[id]/decision", "POST", { action, feedback: "Sửa giá" }, "page-b")).status, 404);
    }
    for (const action of ["delete", "recall"]) {
      assert.equal((await call("admin/content/[id]/decision", "POST", { action, feedback: "Sửa giá" }, "page-a")).status, 403);
    }
    assert.equal((await call("admin/content/[id]/schedule", "POST", { scheduledAt: new Date(Date.now()+24*3600000).toISOString() }, "page-b")).status, 404);
    db.prepare("UPDATE content_items SET status='approved' WHERE id='page-a'").run();
    assert.equal((await call("admin/content/[id]/schedule", "POST", { scheduledAt: new Date(Date.now()+24*3600000).toISOString() }, "page-a")).status, 200);
    assert.equal(state.decisions.length, 1);
    replaceUserCustomers(db, "mod", []);
    assert.equal((await (await call("admin/content", "GET")).json()).items.length, 3);
    assert.equal((await call("admin/content/[id]/decision", "POST", { action: "approve" }, "page-a")).status, 404);
  } finally { db.close(); }
});

test("Khách đổi giữa hai page được gán, không thấy hoặc duyệt page thứ ba", async () => {
  const { db, state, call } = fixture();
  try {
    state.actorId = "client";
    const response = await call("portal/overview", "GET", undefined, undefined, `?customerId=${pageB}`);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.customers.length, 2);
    assert.equal(data.selectedCustomerId, pageB);
    assert.deepEqual(data.contentItems.map((item: { id: string }) => item.id), ["page-b"]);
    assert.equal((await call("portal/overview", "GET", undefined, undefined, `?customerId=${pageC}`)).status, 404);
    assert.equal((await call("portal/content/[id]/decision", "POST", { action: "approve" }, "page-b")).status, 200);
    assert.equal((await call("portal/content/[id]/decision", "POST", { action: "approve" }, "page-c")).status, 404);
    assert.equal(state.decisions.length, 1);
  } finally { db.close(); }
});

test("Không hạ quyền chính mình hoặc bỏ tài khoản Admin hoạt động cuối cùng", async () => {
  const { db, call } = fixture();
  try {
    assert.equal((await call("admin/accounts/[id]", "PATCH", { role: "MODERATOR", customerIds: [] }, "admin")).status, 400);
    assert.equal((await call("admin/accounts/[id]", "DELETE", undefined, "admin")).status, 400);
    assert.equal((db.prepare("SELECT role FROM users WHERE id = 'admin'").get() as { role: string }).role, "ADMIN");
    assert.match(accountChangeError(db, "other-admin", "admin", "MODERATOR", true)!, /ít nhất một/);
  } finally { db.close(); }
});

test("Ảnh và tài liệu cũng bị giới hạn theo page, chặn đường dẫn vượt thư mục", async () => {
  const { db, state, call } = fixture();
  const fixtureRoot = path.join(process.cwd(), "data");
  mkdirSync(fixtureRoot, { recursive: true });
  const temp = mkdtempSync(path.join(fixtureRoot, "qa-page-access-"));
  try {
    state.mediaRoot = path.join(temp, "fanpages");
    for (const slug of ["page-a", "page-b", "page-c"]) {
      mkdirSync(path.join(state.mediaRoot, slug), { recursive: true });
      writeFileSync(path.join(state.mediaRoot, slug, "image.png"), "test-image");
      writeFileSync(path.join(state.mediaRoot, slug, "internal.md"), "Nội dung và góp ý nội bộ");
      writeFileSync(path.join(state.mediaRoot, slug, "settings.json"), '{"internal":true}');
      writeFileSync(path.join(state.mediaRoot, slug, "guide.pdf"), "test-document");
    }
    writeFileSync(path.join(temp, "secret.png"), "outside");
    state.actorId = "mod";
    assert.equal((await call("local-media", "GET", undefined, undefined, "?path=page-a/image.png")).status, 200);
    assert.equal((await call("local-media", "GET", undefined, undefined, "?path=page-b/image.png")).status, 200);
    assert.equal((await call("local-media", "GET", undefined, undefined, "?path=page-a/internal.md")).status, 404);
    assert.equal((await call("local-media", "GET", undefined, undefined, "?path=page-a/settings.json")).status, 404);
    assert.equal((await call("local-media", "GET", undefined, undefined, "?path=page-b/guide.pdf")).status, 200);
    state.actorId = "client";
    assert.equal((await call("local-media", "GET", undefined, undefined, "?path=page-b/image.png")).status, 200);
    for (const variant of ["original", "preview", "thumb"]) {
      for (const file of ["internal.md", "settings.json"]) {
        assert.equal((await call("local-media", "GET", undefined, undefined, `?path=page-b/${file}&variant=${variant}`)).status, 404);
      }
    }
    assert.equal((await call("local-media", "GET", undefined, undefined, "?path=page-c/image.png")).status, 404);
    assert.equal((await call("local-media", "GET", undefined, undefined, "?path=../secret.png")).status, 404);
  } finally {
    db.close();
    assert.equal(path.dirname(path.resolve(temp)), fixtureRoot);
    rmSync(temp, { recursive: true, force: true });
  }
});

test("Mod chỉ sửa được Brand Kit khi Admin gán quyền Brand", async () => {
  const { db, state, call } = fixture();
  try {
    state.actorId = "mod";
    const created = await call("admin/brand-assets", "POST", {
      customerId: pageA,
      title: "Hồ sơ page A",
      assetType: "guideline",
      content: "Tông thân thiện",
    });
    assert.equal(created.status, 201);
    const assetId = (await created.json()).id as string;
    assert.equal((await call("admin/brand-assets/[id]", "PATCH", { title: "Hồ sơ page A mới" }, assetId)).status, 200);
    assert.equal((await call("admin/brand-assets", "POST", {
      customerId: pageB,
      title: "Hồ sơ page B",
      assetType: "guideline",
    })).status, 403);
    replaceUserCustomers(db, "mod", []);
    assert.equal((await call("admin/brand-assets/[id]", "PATCH", { title: "Không được sửa" }, assetId)).status, 403);
  } finally { db.close(); }
});

test("Duyệt không cần lịch; chỉ bài đã duyệt mới được xếp lịch", async () => {
  const { db, call, state } = fixture();
  try {
    db.prepare("UPDATE content_items SET status = 'pending_review', scheduled_at = ? WHERE id = 'page-a'")
      .run(new Date(Date.now() - 60 * 60 * 1000).toISOString());
    const before = state.decisions.length;
    assert.equal((await call("admin/content/[id]/decision", "POST", { action: "approve" }, "page-a")).status, 200);
    assert.equal(state.decisions.length, before + 1);
    db.prepare("INSERT INTO content_items (id, customer_id, javis_item_id, title, status, published_at) VALUES ('published', ?, 'old.md', 'Old', 'published', ?)")
      .run(pageA, new Date().toISOString());
    const close = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
    db.prepare("UPDATE content_items SET status = 'approved' WHERE id = 'page-a'").run();
    assert.equal((await call("admin/content/[id]/schedule", "POST", { scheduledAt: close }, "page-a")).status, 409);
    const valid = new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString();
    assert.equal((await call("admin/content/[id]/schedule", "POST", { scheduledAt: valid }, "page-a")).status, 200);
    db.prepare("UPDATE content_items SET status = 'pending_client' WHERE id = 'page-a'").run();
    assert.equal((await call("admin/content/[id]/schedule", "POST", { scheduledAt: new Date(Date.now()+24*3600000).toISOString() }, "page-a")).status, 409);
  } finally { db.close(); }
});

test("Lịch thủ công ghi nguồn khi chỉ có engine, không phụ thuộc thư mục Fanpage", async () => {
  const { db, call, state } = fixture();
  try {
    state.engineEnabled = true;
    assert.equal((await call("admin/content/[id]/schedule", "POST", { scheduledAt: new Date(Date.now()+24*3600000).toISOString() }, "page-a")).status, 409);
    db.prepare("UPDATE content_items SET status = 'approved' WHERE id = 'page-a'").run();
    assert.equal((await call("admin/content/[id]/schedule", "POST", { scheduledAt: new Date(Date.now()+24*3600000).toISOString() }, "page-a")).status, 200);
    assert.equal(state.schedules.length, 1);
  } finally { db.close(); }
});

test("Calendar: tự xếp đúng một Brand, giữ lịch tương lai, không phụ thuộc slot cũ", async () => {
  const { db, call, state } = fixture();
  try {
    db.prepare("UPDATE content_items SET scheduled_at=NULL WHERE id='page-a'").run();
    db.prepare("UPDATE content_items SET status='approved' WHERE id='page-a'").run();
    const fixed = new Date(Date.now()+3*86400000).toISOString();
    db.prepare("INSERT INTO content_items(id,customer_id,javis_item_id,title,status,scheduled_at) VALUES('fixed',?,'fixed.md','Fixed','approved',?)").run(pageA,fixed);
    const saved = await (await call("review/cycles","POST",{action:"save",customerId:pageA,startsOn:"2099-01-01",endsOn:"2099-01-31",targetCount:10})).json();
    db.prepare("UPDATE publishing_slots SET content_item_id='page-a' WHERE id=?").run(saved.cycle.slots[0].id);
    const manual = new Date(Date.now()+10*86400000).toISOString();
    const moved = await call("admin/content/[id]/schedule","POST",{scheduledAt:manual},"page-a");
    assert.equal(moved.status,200,JSON.stringify(await moved.json()));
    assert.equal(db.prepare("SELECT content_item_id FROM publishing_slots WHERE id=?").get(saved.cycle.slots[0].id)!.content_item_id,null);
    db.prepare("UPDATE content_items SET scheduled_at=NULL WHERE id='page-a'").run();
    state.actorId="mod";
    assert.equal((await call("admin/content/schedule-all","POST",{customerId:pageB})).status,404);
    const auto = await call("admin/content/schedule-all","POST",{customerId:pageA});
    assert.equal(auto.status,200,JSON.stringify(await auto.json()));
    assert.equal(db.prepare("SELECT scheduled_at FROM content_items WHERE id='fixed'").get()!.scheduled_at,fixed);
    assert.ok(Date.parse(db.prepare("SELECT scheduled_at FROM content_items WHERE id='page-a'").get()!.scheduled_at as string)>Date.now()+2*3600000);
    state.actorId="client";
    assert.equal((await call("admin/content/schedule-all","POST",{customerId:pageA})).status,403);
  } finally { db.close(); }
});

test("Lưu lịch đã thành công vẫn báo cảnh báo nhật ký từ engine cho người dùng", async () => {
  const { db, call, state } = fixture();
  try {
    state.engineEnabled = true;
    state.scheduleWarning = "Đã lưu lịch nguồn và web; chưa ghi được đầy đủ nhật ký thao tác.";
    db.prepare("UPDATE content_items SET status='approved' WHERE id='page-a'").run();
    const response = await call("admin/content/[id]/schedule", "POST", { scheduledAt: new Date(Date.now() + 86400000).toISOString() }, "page-a");
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.ok, true);
    assert.ok(data.message.includes(state.scheduleWarning));
    db.prepare("UPDATE content_items SET scheduled_at=NULL WHERE id='page-a'").run();
    const batch = await call("admin/content/schedule-all", "POST", { customerId: pageA });
    const batchData = await batch.json();
    assert.equal(batch.status, 200);
    assert.equal(batchData.ok, true);
    assert.ok(batchData.message.includes(state.scheduleWarning));
  } finally { db.close(); }
});

test("Calendar: khách thấy summary bài chờ admin, không nhận nội dung nội bộ hoặc thao tác direct ID", async () => {
  const { db, call, state, posts } = fixture();
  try {
    state.actorId="client"; posts[0].status="Chờ duyệt"; posts[0].body="Nội dung nội bộ"; posts[0].feedback="Góp ý nội bộ";
    const data=await (await call("portal/overview","GET",undefined,undefined,`?customerId=${pageA}`)).json();
    assert.equal(data.contentItems.length,0);
    assert.equal(data.calendarItems.length,1);
    assert.equal(data.calendarItems[0].locked,true);
    assert.equal(data.calendarItems[0].title,"page-a");
    assert.equal(data.calendarItems[0].caption,undefined); assert.equal(data.calendarItems[0].feedback,undefined); assert.equal(data.calendarItems[0].file,undefined);
    for (const action of ["approve","request_edit"]) assert.equal((await call("portal/content/[id]/decision","POST",{action,feedback:"Sửa bài"},"page-a")).status,409);
    assert.equal(state.decisions.length,0);
  } finally { db.close(); }
});

test("Calendar: trả ngày đăng thực tế và chặn mọi duyệt/hẹn lại khi quá hạn", async () => {
  const { db, call, state } = fixture();
  try {
    const actual="2026-12-01T05:30:00.000Z";
    db.prepare("UPDATE content_items SET status='published',published_at=? WHERE id='page-a'").run(actual);
    const items=(await (await call("admin/content","GET")).json()).items;
    assert.equal(items.find((post:{id:string})=>post.id==="page-a").publishedAt,actual);
    db.prepare("UPDATE content_items SET status='pending_client',scheduled_at=? WHERE id='page-a'").run(new Date(Date.now()-3600000).toISOString());
    assert.equal((await call("admin/content/[id]/decision","POST",{action:"retry_schedule"},"page-a")).status,409);
    assert.equal((await call("admin/content/[id]/decision","POST",{action:"publish_now"},"page-a")).status,400);
    state.actorId="client";
    assert.equal((await call("portal/content/[id]/decision","POST",{action:"approve"},"page-a")).status,200);
    assert.equal(state.decisions.length,1);
    assert.equal((await call("portal/content/[id]/decision","POST",{action:"request_edit",feedback:"Sửa nội dung"},"page-a")).status,200);
  } finally { db.close(); }
});

test("Calendar: bài xám đang sửa luôn khóa popup khách, vẫn giữ lịch sử sửa của khách ở danh sách", async () => {
  const { db, call, state, posts } = fixture();
  try {
    state.actorId = "client";
    posts[0].status = "Sửa lại";
    posts[0].edit_requested_by_role = "customer";
    const data = await (await call("portal/overview", "GET", undefined, undefined, `?customerId=${pageA}`)).json();
    assert.equal(data.contentItems.length, 1);
    assert.equal(data.calendarItems[0].status, "changes_requested");
    assert.equal(data.calendarItems[0].locked, true);
  } finally { db.close(); }
});
test("Chu kỳ chỉ xếp bài đã duyệt, giữ 10 chỗ và không gắn lịch cho bài chờ duyệt", async () => {
  const { db, call, state } = fixture();
  try {
    db.prepare("UPDATE content_items SET status = 'pending_review', scheduled_at = ?").run(new Date(Date.now()-86400000).toISOString());
    db.prepare("UPDATE content_items SET status='approved' WHERE id='page-a'").run();
    for (let i=0;i<4;i++) db.prepare("INSERT INTO content_items (id,customer_id,javis_item_id,title,status) VALUES (?,?,?,?,'pending_review')").run('extra-'+i,pageA,'extra-'+i+'.md','Extra '+i);
    state.actorId='mod';
    const start=new Date(Date.now()+86400000+7*3600000).toISOString().slice(0,10);
    const end=new Date(Date.parse(start+'T00:00:00Z')+29*86400000).toISOString().slice(0,10);
    assert.equal((await call('review/cycles','POST',{action:'save',customerId:pageB,startsOn:start,endsOn:end,targetCount:10})).status,404);
    const saved=await call('review/cycles','POST',{action:'save',customerId:pageA,startsOn:start,endsOn:end,targetCount:10});
    assert.equal(saved.status,200);const cycle=(await saved.json()).cycle;
    assert.equal(cycle.slots.length,10);assert.equal(cycle.assigned,0);
    const result=await call('review/cycles','POST',{action:'apply',customerId:pageA,id:cycle.id});
    assert.equal(result.status,200);const applied=(await result.json()).cycle;
    assert.equal(applied.assigned,1);assert.equal(applied.slots.filter((s:{contentItemId:string|null})=>!s.contentItemId).length,9);
    assert.equal(db.prepare("SELECT count(*) AS n FROM content_items WHERE customer_id=? AND status='pending_review' AND scheduled_at IS NOT NULL").get(pageA)!.n,0);
    db.prepare("UPDATE content_items SET status='approved' WHERE id LIKE 'extra-%'").run();
    const approved=await call('review/cycles','POST',{action:'apply',customerId:pageA,id:cycle.id});
    assert.equal(approved.status,200);const approvedCycle=(await approved.json()).cycle;
    assert.equal(approvedCycle.assigned,5);
    assert.equal(db.prepare("SELECT count(*) AS n FROM content_items WHERE customer_id=? AND status='pending_review' AND scheduled_at IS NOT NULL").get(pageA)!.n,0);
    const times=approvedCycle.slots.filter((s:{contentItemId:string|null})=>s.contentItemId).map((s:{scheduledAt:string})=>s.scheduledAt);
    assert.ok(Date.parse(times[4])-Date.parse(times[0])>10*86400000);
    const first=approvedCycle.slots.find((s:{contentItemId:string})=>s.contentItemId==='page-a').scheduledAt;
    for(let i=4;i<6;i++)db.prepare("INSERT INTO content_items (id,customer_id,javis_item_id,title,status) VALUES (?,?,?,?,'pending_review')").run('extra-'+i,pageA,'extra-'+i+'.md','Extra '+i);
    const again=await (await call('review/cycles','POST',{action:'apply',customerId:pageA,id:cycle.id})).json();
    assert.equal(again.cycle.assigned,5);assert.equal(again.cycle.slots.find((s:{contentItemId:string})=>s.contentItemId==='page-a').scheduledAt,first);
    db.prepare("UPDATE content_items SET status='approved' WHERE id IN ('extra-4','extra-5')").run();
    const more=await call('review/cycles','POST',{action:'apply',customerId:pageA,id:cycle.id});
    assert.equal((await more.json()).cycle.assigned,7);
    assert.equal((await call('admin/content/schedule-all','POST',{ids:['page-a','page-b']})).status,400);
    assert.equal((await call('admin/content/[id]/schedule','POST',{auto:true},'page-a')).status,200);
    state.actorId='client';assert.equal((await call('review/cycles','GET',undefined,undefined,'?customerId='+pageA)).status,403);
    assert.equal((await call('review/cycles','POST',{action:'apply',customerId:pageA,id:cycle.id})).status,403);
  } finally {db.close();}
});

test("API chu kỳ chỉ hoán đổi bài đã duyệt, đồng thời kiểm tra Brand, vai trò và version", async () => {
  const { db, call, state } = fixture();
  try {
    const saved = await (await call("review/cycles", "POST", { action:"save", customerId:pageA, startsOn:"2099-01-01", endsOn:"2099-01-31", targetCount:3 })).json();
    const cycle = saved.cycle;
    db.prepare("INSERT INTO content_items(id,customer_id,javis_item_id,title,status) VALUES ('second',?,'page-a/bai-nhap/second.md','Second','pending_client')").run(pageA);
    for (const [index,id] of [[0,"page-a"],[1,"second"]] as const) {
      db.prepare("UPDATE publishing_slots SET content_item_id=? WHERE id=?").run(id,cycle.slots[index].id);
      db.prepare("UPDATE content_items SET scheduled_at=? WHERE id=?").run(cycle.slots[index].scheduledAt,id);
    }
    assert.equal((await call("review/cycles", "POST", { action:"move",customerId:pageA,id:cycle.id,contentItemId:"page-a",scheduledAt:cycle.slots[1].scheduledAt,version:1 })).status,409);
    db.prepare("UPDATE content_items SET status='approved' WHERE id IN ('page-a','second')").run();
    const response = await call("review/cycles", "POST", { action:"move",customerId:pageA,id:cycle.id,contentItemId:"page-a",scheduledAt:cycle.slots[1].scheduledAt,version:1 });
    const swap = await response.json();
    assert.equal(response.status,200,JSON.stringify(swap));
    assert.equal(swap.items.length,2);
    assert.equal(db.prepare("SELECT content_item_id FROM publishing_slots WHERE id=?").get(cycle.slots[0].id)!.content_item_id,"second");
    assert.equal(db.prepare("SELECT status FROM content_items WHERE id='second'").get()!.status,"approved");
    const body = { action:"move", customerId:pageA, id:cycle.id, contentItemId:"page-a", scheduledAt:cycle.slots[2].scheduledAt, version:2 };
    state.actorId="missing"; assert.equal((await call("review/cycles","POST",body)).status,401);
    state.actorId="client"; assert.equal((await call("review/cycles","POST",body)).status,403);
    state.actorId="mod";
    assert.equal((await call("review/cycles","POST",{ ...body,customerId:pageB })).status,404);
    assert.equal((await call("review/cycles","POST",{ ...body,contentItemId:"page-b" })).status,409);
    assert.equal((await call("review/cycles","POST",{ ...body,id:"wrong-cycle" })).status,409);
    assert.equal((await call("review/cycles","POST",{ ...body,version:1 })).status,409);
    assert.equal((await call("review/cycles","POST",{ ...body,scheduledAt:"invalid-time" })).status,409);
    const moved = await call("review/cycles","POST",body);
    assert.equal(moved.status,200);
    const result=await moved.json();
    assert.equal(result.cycle.version,3);
    assert.equal(result.cycle.slots.find((slot:{id:string})=>slot.id===cycle.slots[1].id).contentItemId,null);
    assert.equal(result.cycle.slots.find((slot:{id:string})=>slot.id===cycle.slots[2].id).contentItemId,"page-a");
  } finally { db.close(); }
});
