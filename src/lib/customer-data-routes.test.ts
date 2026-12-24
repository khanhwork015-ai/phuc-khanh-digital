import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import type { UserRole } from "../db/types.ts";
import { canEditCustomer, getUserCustomerIds } from "./fanpage-access.ts";

const nativeRequire = createRequire(import.meta.url);
const sourceRoot = path.resolve("qa-fixture/fanpages");
const sourceRegistry = path.join(sourceRoot, "_khach-hang.md");
const registry = "| STT | Slug | Tên Fanpage | Page ID | Trạng thái | Hợp đồng | Phụ trách | Ghi chú |\n|---|---|---|---|---|---|---|---|\n| 1 | `old-brand` | Brand cũ | - | `active` | Standard | `admin` | Ghi chú cũ |\n";
const leadId = "10000000-0000-4000-8000-000000000001";

function fixture(databasePath = ":memory:") {
  const db = new DatabaseSync(databasePath);
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE customers(id TEXT PRIMARY KEY, code TEXT UNIQUE, javis_client_slug TEXT UNIQUE, page_id TEXT,
      full_name TEXT, business_name TEXT, phone TEXT, email TEXT, fanpage_url TEXT, plan TEXT, source TEXT,
      contract_status TEXT, monthly_fee INTEGER, notes TEXT, require_customer_approval INTEGER, require_admin_approval INTEGER DEFAULT 1, created_at TEXT, updated_at TEXT);
    CREATE TABLE leads(id TEXT PRIMARY KEY, full_name TEXT, phone TEXT, fanpage_url TEXT, plan TEXT,
      status TEXT, note TEXT, synced_to_javis INTEGER DEFAULT 0, converted_customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
      created_at TEXT, updated_at TEXT);
    CREATE TABLE content_items(id TEXT PRIMARY KEY, customer_id TEXT REFERENCES customers(id) ON DELETE CASCADE,
      javis_item_id TEXT, title TEXT, caption TEXT, media_type TEXT, media_urls TEXT, status TEXT, client_feedback TEXT,
      scheduled_at TEXT, published_at TEXT, updated_at TEXT);
    CREATE TABLE brand_assets(id TEXT PRIMARY KEY,customer_id TEXT REFERENCES customers(id) ON DELETE CASCADE,
      title TEXT,asset_type TEXT,file_url TEXT,metadata TEXT,updated_at TEXT);
    INSERT INTO customers VALUES('brand','OLD','old-brand',NULL,'Liên hệ','Brand cũ','0000000000',NULL,NULL,
      'standard','offline_contract','active',0,'Ghi chú cũ',1,1,'2026-01-01','2026-01-01');`);
  db.prepare("INSERT INTO leads VALUES(?, 'Khách mới', '0000000000', '', 'standard', 'new', NULL, 0, NULL, '2026-01-01', '2026-01-01')").run(leadId);
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY);
    INSERT INTO users VALUES ('admin'), ('mod'), ('other-mod');
    CREATE TABLE user_fanpage_access(
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      PRIMARY KEY(user_id,customer_id));`);
  const state = { authorized: true, role: "ADMIN" as UserRole, sourceAvailable: true, writeFailure: false, renameFailure: false, readFailure: false,
    writes: 0, renames: 0, beforeBegin: null as (() => void) | null };
  const files = new Map<string, string>([[sourceRegistry, registry]]);
  const cache = new Map<string, { exports: Record<string, unknown> }>();
  const sourceFs = {
    existsSync: (filename: string) => state.sourceAvailable && (path.resolve(filename) === sourceRoot || files.has(path.resolve(filename))),
    readdirSync: () => [],
    readFileSync: (filename: string) => {
      if (state.readFailure) throw new Error("simulated source read failure; private path must not appear in response");
      const contents = files.get(path.resolve(filename));
      if (contents === undefined) throw new Error("missing fixture source file");
      return contents;
    },
    writeFileSync: (filename: string, contents: string) => {
      if (state.writeFailure) throw new Error("simulated source write failure; private path must not appear in response");
      state.writes++;
      files.set(path.resolve(filename), contents);
    },
    renameSync: (from: string, to: string) => {
      if (state.renameFailure) throw new Error("simulated source rename failure");
      const contents = files.get(path.resolve(from));
      assert.notEqual(contents, undefined);
      files.set(path.resolve(to), contents!); files.delete(path.resolve(from)); state.renames++;
    },
    unlinkSync: (filename: string) => { files.delete(path.resolve(filename)); },
  };
  const auth = async () => {
    if (!state.authorized) return null;
    const id = state.role === "MODERATOR" ? "mod" : "admin";
    return { id, username: id, role: state.role, customerId: null, customerIds: getUserCustomerIds(db, id),
      hasPin: true, pinVerifiedUntil: "2099-01-01T00:00:00.000Z" };
  };
  const overrides: Record<string, unknown> = {
    "node:fs": sourceFs,
    "@/db/sqlite": { getSqliteDb: () => ({
      prepare: db.prepare.bind(db),
      exec: (sql: string) => {
        if (/^BEGIN\b/i.test(sql) && state.beforeBegin) {
          const beforeBegin = state.beforeBegin; state.beforeBegin = null; beforeBegin();
        }
        return db.exec(sql);
      },
    }) },
    "next/server": { NextResponse: { json: Response.json } },
    "@/lib/auth": { getSessionUser: auth },
    "@/lib/approval-bridge": { listBridgePosts: async () => [], engineTimeToIso: () => null, mapBridgeStatus: () => null, mediaUrlFor: (value: string) => value },
    "@/lib/activity-log": { recordActivity: () => {} },
    "@/lib/crm-agents": { isValidCrmSlug: () => true, listCrmAgents: () => [] },
    "@/lib/content-requests": { contentRequestSummary: () => ({}) },
    "@/lib/content-request-notifications": { contentRequestReportText: () => "fixture summary" },
  };
  function load(filename: string): Record<string, unknown> {
    filename = path.resolve(filename);
    if (cache.has(filename)) return cache.get(filename)!.exports;
    const mod = { exports: {} }; cache.set(filename, mod);
    const output = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    } }).outputText;
    const run = vm.runInNewContext("(function(require,module,exports){" + output + "\n})", {
      crypto, URL, Buffer, Response, Request, console: { error() {} }, process: { env: { JAVIS_FANPAGES_DIR: sourceRoot, JAVIS_SYNC_API_KEY: "fixture-key" } },
    });
    run((name: string) => {
      if (name in overrides) return overrides[name];
      if (name.startsWith("@/")) return load("src/" + name.slice(2) + ".ts");
      if (name.startsWith(".")) return load(path.resolve(path.dirname(filename), name));
      return nativeRequire(name);
    }, mod, mod.exports);
    return mod.exports;
  }
  if (existsSync("src/lib/customer-source-sync.ts")) {
    const migrate = load("src/lib/customer-source-sync.ts").migrateCustomerSourceSync as (db: DatabaseSync) => void;
    migrate(db);
  }
  async function call(route: string, method: string, body?: unknown, id = "", key = "fixture-key", rawBody?: string) {
    const handler = load("src/app/api/" + route + "/route.ts")[method] as (req: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
    return handler(new Request("https://example.com/api/" + route, { method,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      ...(rawBody !== undefined ? { body: rawBody } : body === undefined ? {} : { body: JSON.stringify(body) }),
    }), { params: Promise.resolve({ id }) });
  }
  return { db, state, files, load, call };
}

test("API Tổng quan chỉ cho Admin và Ban lãnh đạo, yêu cầu đăng nhập", async () => {
  const { db, state, load } = fixture();
  try {
    const guard = load("src/lib/api-auth.ts").requireOverviewReadApi as () => Promise<{ ok: boolean; response?: Response }>;
    for (const role of ["ADMIN", "DIRECTOR", "MODERATOR", "CUSTOMER"] as const) {
      state.role = role;
      const result = await guard();
      assert.equal(result.ok, role === "ADMIN" || role === "DIRECTOR");
      if (!result.ok) assert.equal(result.response!.status, 403);
    }
    state.authorized = false;
    assert.equal((await guard()).response!.status, 401);
  } finally { db.close(); }
});

test("MOD tạo khách được gán quyền Brand, giữ quyền cũ và không cấp cho MOD khác", async () => {
  const { db, state, call } = fixture();
  try {
    state.role = "MODERATOR";
    db.prepare("INSERT INTO user_fanpage_access VALUES ('mod','brand')").run();
    const response = await call("admin/customers", "POST", {
      fullName: "Khách mới", businessName: "Happy Home", javisClientSlug: "PKD-HAPPYHOME",
      userId: "other-mod", customerIds: ["brand"],
    });
    assert.equal(response.status, 201);
    const { customer } = await response.json();
    const customerIds = getUserCustomerIds(db, "mod");
    assert.ok(customerIds.includes("brand"));
    assert.ok(customerIds.includes(customer.id));
    assert.equal(customerIds.length, 2);
    assert.deepEqual(getUserCustomerIds(db, "other-mod"), []);
    assert.equal(canEditCustomer({ role: "MODERATOR", customerIds }, customer.id), true);
    assert.equal(canEditCustomer({ role: "MODERATOR", customerIds: [] }, customer.id), false);
    assert.equal(canEditCustomer({ role: "MODERATOR", customerIds }, "unassigned"), false);
  } finally { db.close(); }
});

test("Tạo khách không cấp quyền cho Admin và chặn vai trò không được tạo", async () => {
  for (const role of ["ADMIN", "DIRECTOR", "CUSTOMER"] as const) {
    const { db, state, call } = fixture();
    try {
      state.role = role;
      const response = await call("admin/customers", "POST", { fullName: "Khách mới", businessName: "Happy Home" });
      assert.equal(response.status, role === "ADMIN" ? 201 : 403);
      assert.equal(db.prepare("SELECT count(*) AS n FROM user_fanpage_access").get()!.n, 0);
      assert.equal(db.prepare("SELECT count(*) AS n FROM customers").get()!.n, role === "ADMIN" ? 2 : 1);
    } finally { db.close(); }
  }
  const { db, state, call } = fixture();
  try {
    state.authorized = false;
    assert.equal((await call("admin/customers", "POST", { fullName: "Khách mới", businessName: "Happy Home" })).status, 401);
    assert.equal(db.prepare("SELECT count(*) AS n FROM customers").get()!.n, 1);
  } finally { db.close(); }
});

test("Lỗi gán quyền hoặc outbox rollback cả khách mới và quyền MOD", async () => {
  for (const table of ["user_fanpage_access", "customer_source_sync"]) {
    const { db, state, call } = fixture();
    try {
      state.role = "MODERATOR";
      db.exec(`CREATE TRIGGER reject_insert BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'fixture failure'); END;`);
      assert.equal((await call("admin/customers", "POST", { fullName: "Khách mới", businessName: "Happy Home" })).status, 400);
      assert.equal(db.prepare("SELECT count(*) AS n FROM customers").get()!.n, 1);
      assert.equal(db.prepare("SELECT count(*) AS n FROM user_fanpage_access").get()!.n, 0);
      assert.equal(db.prepare("SELECT count(*) AS n FROM customer_source_sync").get()!.n, 0);
      assert.equal(state.writes, 0);
    } finally { db.close(); }
  }
});

test("Customer cho phép thiếu hoặc xóa số điện thoại, vẫn từ chối số quá ngắn", async () => {
  for (const phone of [undefined, "", "   "]) {
    const { db, call } = fixture();
    try {
      const response = await call("admin/customers", "POST", {
        fullName: "Khách mới", businessName: "Brand mới", javisClientSlug: "no-phone",
        ...(phone === undefined ? {} : { phone }),
      });
      assert.equal(response.status, 201);
      assert.equal((await response.json()).customer.phone, "");
    } finally { db.close(); }
  }
  const { db, call } = fixture();
  try {
    const original = db.prepare("SELECT phone FROM customers WHERE id='brand'").get()!.phone;
    assert.equal((await call("admin/customers/[id]", "PATCH", { notes: "Giữ số hiện có" }, "brand")).status, 200);
    assert.equal(db.prepare("SELECT phone FROM customers WHERE id='brand'").get()!.phone, original);
    assert.equal((await call("admin/customers/[id]", "PATCH", { phone: "" }, "brand")).status, 200);
    assert.equal(db.prepare("SELECT phone FROM customers WHERE id='brand'").get()!.phone, "");
    for (const phone of ["123", "1".repeat(21)]) {
      assert.equal((await call("admin/customers", "POST", { fullName: "Khách mới", businessName: "Brand mới", phone })).status, 400);
      assert.equal((await call("admin/customers/[id]", "PATCH", { phone }, "brand")).status, 400);
    }
    assert.equal((await call("admin/customers/[id]", "PATCH", { phone: "0900000000" }, "brand")).status, 200);
  } finally { db.close(); }
});

test("Customer và Lead giữ nguyên slug chữ hoa khi lưu và đồng bộ registry", async () => {
  for (const route of ["admin/customers", "admin/leads/[id]/convert"]) {
    const { db, files, call } = fixture();
    try {
      const response = await call(route, "POST", {
        fullName: "Khách mới", businessName: "Happy Home", javisClientSlug: " PKD-HAPPYHOME ",
      }, leadId);
      assert.equal(response.status, 201);
      assert.ok(db.prepare("SELECT id FROM customers WHERE javis_client_slug=?").get("PKD-HAPPYHOME"));
      assert.ok(files.get(sourceRegistry)!.includes("`PKD-HAPPYHOME`"));
    } finally { db.close(); }
  }
});

test("Slug vẫn chặn ký tự đường dẫn và ký tự ngoài mã cho phép", async () => {
  const { db, state, call } = fixture();
  try {
    for (const javisClientSlug of ["../brand", "PKD/BRAND", "PKD\\BRAND", "PKD BRAND", "PKD|BRAND", "PKD-ĐẸP"]) {
      for (const route of ["admin/customers", "admin/leads/[id]/convert"]) {
        assert.equal((await call(route, "POST", {
          fullName: "Khách mới", businessName: "Happy Home", javisClientSlug,
        }, leadId)).status, 400);
      }
      assert.equal((await call("admin/customers/[id]", "PATCH", { javisClientSlug }, "brand")).status, 400);
    }
    assert.equal(state.writes, 0);
  } finally { db.close(); }
});

test("Customer slug đã gắn không đổi hoặc xóa; customer chưa có slug được gắn một lần", async () => {
  const { db, state, call } = fixture();
  try {
    for (const javisClientSlug of ["new-brand", ""]) {
      assert.equal((await call("admin/customers/[id]", "PATCH", { javisClientSlug }, "brand")).status, 409);
    }
    assert.equal(state.writes, 0);
    assert.equal((await call("admin/customers/[id]", "PATCH", { javisClientSlug: "old-brand", businessName: "Tên mới" }, "brand")).status, 200);
    db.prepare("UPDATE customers SET javis_client_slug=NULL WHERE id='brand'").run();
    assert.equal((await call("admin/customers/[id]", "PATCH", { javisClientSlug: "PKD-HAPPYHOME" }, "brand")).status, 200);
    assert.equal(db.prepare("SELECT javis_client_slug FROM customers WHERE id='brand'").get()!.javis_client_slug, "PKD-HAPPYHOME");
    assert.equal((await call("admin/customers/[id]", "PATCH", { javisClientSlug: "other" }, "brand")).status, 409);
  } finally { db.close(); }
});

test("Customer create lưu thành công và cảnh báo khi source lỗi, rồi retry đồng bộ an toàn", async () => {
  const { db, state, files, call } = fixture();
  try {
    state.writeFailure = true;
    const response = await call("admin/customers", "POST", { fullName: "Khách mới", businessName: "Brand mới", phone: "0000000000", javisClientSlug: "new-brand" });
    assert.equal(response.status, 201);
    const saved = await response.json();
    assert.equal(saved.ok, true); assert.equal(typeof saved.syncWarning, "string");
    assert.equal(saved.syncWarning.includes("private path"), false);
    assert.equal((db.prepare("SELECT count(*) AS total FROM customer_source_sync").get() as { total: number }).total, 1);
    assert.equal(files.get(sourceRegistry), registry, "source must remain intact on failed write");
    state.writeFailure = false;
    await call("admin/customers", "GET");
    assert.equal((db.prepare("SELECT count(*) AS total FROM customer_source_sync").get() as { total: number }).total, 0);
    assert.ok(files.get(sourceRegistry)!.includes("new-brand")); assert.ok(state.renames > 0);
  } finally { db.close(); }
});

test("Customer PATCH đang chờ sync không bị nguồn cũ ghi đè khi đọc lại", async () => {
  const { db, state, call } = fixture();
  try {
    state.writeFailure = true;
    const response = await call("admin/customers/[id]", "PATCH", { businessName: "Tên đã lưu", notes: "Ghi chú mới" }, "brand");
    assert.equal(response.status, 200); assert.equal(typeof (await response.json()).syncWarning, "string");
    await call("admin/customers", "GET");
    const customer = db.prepare("SELECT business_name,notes FROM customers WHERE id='brand'").get();
    assert.equal(customer!.business_name, "Tên đã lưu"); assert.equal(customer!.notes, "Ghi chú mới");
  } finally { db.close(); }
});

test("Registry rename lỗi giữ nguyên source, dọn file tạm và retry đúng thay đổi đã lưu", async () => {
  const { db, state, files, call } = fixture();
  try {
    state.renameFailure = true;
    const response = await call("admin/customers/[id]", "PATCH", { businessName: "Tên đã lưu" }, "brand");
    assert.equal(response.status, 200);
    assert.equal(typeof (await response.json()).syncWarning, "string");
    assert.equal(state.writes, 1, "temporary file must have been written before rename fails");
    assert.equal(files.get(sourceRegistry), registry, "failed replacement cannot truncate the existing registry");
    assert.deepEqual([...files.keys()], [sourceRegistry], "owned temporary must be removed after rename failure");
    assert.equal((db.prepare("SELECT count(*) AS total FROM customer_source_sync").get() as { total: number }).total, 1);
    state.renameFailure = false;
    await call("admin/customers", "GET");
    assert.ok(files.get(sourceRegistry)!.includes("Tên đã lưu"));
    assert.equal((db.prepare("SELECT count(*) AS total FROM customer_source_sync").get() as { total: number }).total, 0);
  } finally { db.close(); }
});

test("Customer delete giữ tombstone khi source lỗi để không hồi sinh ở lần sync sau", async () => {
  const { db, state, files, call } = fixture();
  try {
    state.writeFailure = true;
    const response = await call("admin/customers/[id]", "DELETE", undefined, "brand");
    assert.equal(response.status, 200); assert.equal(typeof (await response.json()).syncWarning, "string");
    await call("admin/customers", "GET");
    assert.equal((db.prepare("SELECT count(*) AS total FROM customers").get() as { total: number }).total, 0);
    assert.equal((db.prepare("SELECT action FROM customer_source_sync WHERE slug='old-brand'").get() as { action: string }).action, "remove");
    state.writeFailure = false; await call("admin/customers", "GET");
    assert.equal(files.get(sourceRegistry)!.includes("old-brand"), false);
    assert.equal((db.prepare("SELECT count(*) AS total FROM customer_source_sync").get() as { total: number }).total, 0);
  } finally { db.close(); }
});

test("Lead conversion không rollback SQL đã commit khi source lỗi; retry không tạo khách thứ hai", async () => {
  const { db, state, call } = fixture();
  try {
    state.writeFailure = true;
    const input = { businessName: "Brand từ Lead", javisClientSlug: "lead-brand", monthlyFee: 0 };
    const response = await call("admin/leads/[id]/convert", "POST", input, leadId);
    assert.equal(response.status, 201);
    const saved = await response.json(); assert.equal(saved.lead.status, "converted"); assert.equal(typeof saved.syncWarning, "string");
    assert.equal((await call("admin/leads/[id]/convert", "POST", input, leadId)).status, 409);
    assert.equal((db.prepare("SELECT count(*) AS total FROM customers").get() as { total: number }).total, 2);
  } finally { db.close(); }
});

test("Lead SQL failure rollback customer, Lead và outbox cùng nhau", async () => {
  const { db, state, call } = fixture();
  try {
    db.exec("CREATE TRIGGER reject_conversion BEFORE UPDATE ON leads BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
    assert.equal((await call("admin/leads/[id]/convert", "POST", { businessName: "Brand từ Lead", javisClientSlug: "lead-brand" }, leadId)).status, 400);
    assert.equal((db.prepare("SELECT count(*) AS total FROM customers").get() as { total: number }).total, 1);
    assert.equal((db.prepare("SELECT status FROM leads WHERE id=?").get(leadId) as { status: string }).status, "new");
    if (existsSync("src/lib/customer-source-sync.ts")) assert.equal((db.prepare("SELECT count(*) AS total FROM customer_source_sync").get() as { total: number }).total, 0);
    assert.equal(state.writes, 0);
  } finally { db.close(); }
});

test("Lead conversion đọc lại marker sau khi tiến trình cạnh tranh đã commit trước khóa ghi", async () => {
  const temporaryRoot = path.resolve("work"); mkdirSync(temporaryRoot, { recursive: true });
  const temporaryDir = mkdtempSync(path.join(temporaryRoot, "lead-conversion-"));
  const databasePath = path.join(temporaryDir, "fixture.sqlite");
  const { db, state, call } = fixture(databasePath);
  const competitor = new DatabaseSync(databasePath);
  try {
    // Deterministic interleaving: another process wins after any stale read,
    // immediately before this request acquires the SQLite writer lock.
    state.beforeBegin = () => {
      competitor.exec("BEGIN IMMEDIATE");
      competitor.prepare("UPDATE leads SET status='converted',converted_customer_id='brand' WHERE id=?").run(leadId);
      competitor.exec("COMMIT");
    };
    const response = await call("admin/leads/[id]/convert", "POST", { businessName: "Lần chuyển đổi thua", javisClientSlug: "losing-conversion" }, leadId);
    assert.equal(response.status, 409);
    assert.equal((db.prepare("SELECT count(*) AS total FROM customers").get() as { total: number }).total, 1);
    assert.equal((db.prepare("SELECT converted_customer_id FROM leads WHERE id=?").get(leadId) as { converted_customer_id: string }).converted_customer_id, "brand");
    assert.equal((db.prepare("SELECT count(*) AS total FROM customer_source_sync").get() as { total: number }).total, 0);
    assert.equal(state.writes, 0);
  } finally {
    competitor.close(); db.close();
    assert.ok(temporaryDir.startsWith(temporaryRoot + path.sep)); rmSync(temporaryDir, { recursive: true, force: true });
  }
});

test("Sync ACK xác thực, validate payload, dedupe và lặp lại không gây lỗi", async () => {
  const { db, call } = fixture();
  try {
    assert.equal((await call("integrations/javis/sync", "POST", { syncedLeadIds: [leadId] }, "", "wrong-key")).status, 401);
    for (const body of [{ syncedLeadIds: ["not-a-uuid"] }, { syncedLeadIds: Array(1001).fill(leadId) },
      { customers: [] }, { syncedLeadIds: "wrong" }, []]) {
      assert.equal((await call("integrations/javis/sync", "POST", body)).status, 400);
    }
    assert.equal((await call("integrations/javis/sync", "POST", undefined, "", "fixture-key", "{")).status, 400);
    assert.equal((await call("integrations/javis/sync", "POST", undefined, "", "fixture-key", " ".repeat(80_001))).status, 400);
    const unknown = "10000000-0000-4000-8000-000000000099";
    const first = await call("integrations/javis/sync", "POST", { syncedLeadIds: [leadId, leadId, unknown] });
    assert.equal(first.status, 200); assert.equal((await first.json()).acknowledgedLeads, 1);
    assert.equal((db.prepare("SELECT synced_to_javis FROM leads WHERE id=?").get(leadId) as { synced_to_javis: number }).synced_to_javis, 1);
    const repeated = await call("integrations/javis/sync", "POST", { syncedLeadIds: [leadId] });
    assert.equal(repeated.status, 200); assert.equal((await repeated.json()).acknowledgedLeads, 0);
    assert.equal((await call("integrations/javis/sync", "POST")).status, 200);
  } finally { db.close(); }
});

test("ACK đã lưu không bị mất nếu bước đồng bộ nguồn sau đó lỗi", async () => {
  const { db, state, call } = fixture();
  try {
    state.readFailure = true;
    const response = await call("integrations/javis/sync", "POST", { syncedLeadIds: [leadId] });
    assert.equal(response.status, 200); const result = await response.json();
    assert.equal(result.ok, true); assert.equal(result.acknowledgedLeads, 1); assert.equal(typeof result.syncWarning, "string");
    assert.equal((db.prepare("SELECT synced_to_javis FROM leads WHERE id=?").get(leadId) as { synced_to_javis: number }).synced_to_javis, 1);
    const pull = await call("integrations/javis/sync", "GET");
    assert.deepEqual((await pull.json()).unsyncedLeads, [], "a source outage must not cause the consumer to receive the same Lead again");
  } finally { db.close(); }
});


test("customer mutations enforce assigned Brand inside the transaction", async () => {
  const { db, state, call } = fixture();
  try {
    state.role = "MODERATOR";
    for (const method of ["PATCH", "DELETE"]) {
      const response = await call("admin/customers/[id]", method, method === "PATCH" ? { businessName: "Blocked change" } : undefined, "brand");
      assert.equal(response.status, 403);
      assert.equal(db.prepare("SELECT business_name FROM customers WHERE id='brand'").get()!.business_name, "Brand cũ");
    }
    db.exec("INSERT INTO user_fanpage_access VALUES('mod','brand')");
    const listed = await (await call("admin/customers", "GET")).json();
    assert.equal(listed.customers.find((c: { id: string }) => c.id === "brand").canEdit, true);
    state.beforeBegin = () => { db.exec("DELETE FROM user_fanpage_access WHERE user_id='mod'"); };
    assert.equal((await call("admin/customers/[id]", "PATCH", { businessName: "Revoked" }, "brand")).status, 403);
    db.exec("INSERT INTO user_fanpage_access VALUES('mod','brand')");
    assert.equal((await call("admin/customers/[id]", "PATCH", { businessName: "Allowed change" }, "brand")).status, 200);
    assert.equal((await call("admin/customers/[id]", "DELETE", undefined, "brand")).status, 200);
    assert.equal(db.prepare("SELECT id FROM customers WHERE id='brand'").get(), undefined);
  } finally { db.close(); }
});
