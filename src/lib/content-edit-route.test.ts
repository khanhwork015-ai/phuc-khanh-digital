import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

const nativeRequire = createRequire(import.meta.url);
function fixture(audience = "admin") {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE content_items(id TEXT, customer_id TEXT, javis_item_id TEXT, title TEXT);
    CREATE TABLE customers(id TEXT, business_name TEXT, javis_client_slug TEXT);
    INSERT INTO customers VALUES('a','Brand A','brand-a'),('b','Brand B','brand-b');
    INSERT INTO content_items VALUES('one','a','brand-a/bai-nhap/one.md','Original'),('two','b','brand-b/bai-nhap/two.md','Other');`);
  const state = { role: "ADMIN", customerIds: ["a"], session: true, calls: [] as unknown[][],
    result: { ok: true } as { ok: boolean; error?: string; conflict?: boolean }, syncs: 0 };
  const cache = new Map<string, { exports: Record<string, unknown> }>();
  const overrides: Record<string, unknown> = {
    "@/db/sqlite": { getSqliteDb: () => db },
    "@/lib/auth": { getSessionUser: async () => state.session ? { username: "editor", pinVerifiedUntil: new Date(Date.now()+600_000).toISOString(), role: state.role, customerIds: state.customerIds } : null },
    "@/lib/approval-bridge": { updateBridgePost: async (...args: unknown[]) => { state.calls.push(args); return state.result; } },
    "@/lib/javis-fs": { syncFromJavisLocalDir: async () => { state.syncs++; } },
    "@/lib/activity-engine": { engineAuditOffset: () => 0, recordContentActivity: async () => {} },
  };
  function load(filename: string): Record<string, unknown> {
    filename = path.resolve(filename);
    if (cache.has(filename)) return cache.get(filename)!.exports;
    const loaded = { exports: {} as Record<string, unknown> }; cache.set(filename, loaded);
    const code = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const localRequire = (name: string): unknown => {
      if (name in overrides) return overrides[name];
      if (name.startsWith("@/")) return load(path.join(process.cwd(), "src", `${name.slice(2)}.ts`));
      if (name.startsWith(".")) return load(path.resolve(path.dirname(filename), name.endsWith(".ts") ? name : `${name}.ts`));
      return nativeRequire(name);
    };
    vm.runInThisContext(`(function(require,module,exports){${code}\n})`, { filename })(localRequire, loaded, loaded.exports);
    return loaded.exports;
  }
  const route = load(`src/app/api/${audience}/content/[id]/route.ts`) as { PATCH: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response> };
  const payload = { title: "New title", caption: "New caption", expected: { title: "Original", caption: "Old caption", status: "Chờ khách duyệt" } };
  const request = (id = "one", body: unknown = payload) => route.PATCH(new Request(`http://localhost/api/${audience}/content/${id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
  return { db, state, payload, request };
}

test("save forwards the selected source file and original snapshot, then syncs the preview", async () => {
  const f = fixture();
  try {
    assert.equal((await f.request()).status, 200);
    assert.deepEqual(f.state.calls, [["brand-a/bai-nhap/one.md", f.payload, "editor"]]);
    assert.equal(f.state.syncs, 1);
  } finally { f.db.close(); }
});

test("edit endpoint rejects anonymous/customer and checks assigned Fanpages for management roles", async () => {
  const f = fixture();
  try {
    f.state.session = false; assert.equal((await f.request()).status, 401);
    f.state.session = true;
    f.state.role = "CUSTOMER"; assert.equal((await f.request()).status, 403);
    for (const role of ["MODERATOR", "DIRECTOR"]) {
      f.state.role = role;
      const count = f.state.calls.length;
      assert.equal((await f.request("two")).status, 404);
      assert.equal((await f.request("missing")).status, 404);
      assert.equal(f.state.calls.length, count);
      assert.equal((await f.request()).status, 200);
    }
  } finally { f.db.close(); }
});

test("invalid and empty edits never reach the engine", async () => {
  const f = fixture();
  try {
    for (const change of [{ title: " " }, { caption: "" }, { title: "x".repeat(301) }, { caption: "x".repeat(50001) }, { expected: {} }, { caption: 123 }]) {
      assert.equal((await f.request("one", { ...f.payload, ...change })).status, 400);
    }
    assert.equal(f.state.calls.length, 0);
    assert.equal(f.state.syncs, 0);
  } finally { f.db.close(); }
});

test("stale saves report a conflict and do not claim the preview was updated", async () => {
  const f = fixture();
  try {
    f.state.result = { ok: false, conflict: true, error: "Bài đã thay đổi" };
    const res = await f.request();
    assert.equal(res.status, 409);
    assert.equal((await res.json()).message, "Bài đã thay đổi");
    assert.equal(f.state.syncs, 0);
  } finally { f.db.close(); }
});

test("customer edits require a session and assigned Fanpage without opening the admin endpoint", async () => {
  const f = fixture("portal");
  try {
    assert.equal((await f.request()).status, 403);
    f.state.role = "CUSTOMER";
    f.state.session = false;
    assert.equal((await f.request()).status, 401);
    f.state.session = true;
    for (const id of ["two", "missing"]) assert.equal((await f.request(id)).status, 404);
    assert.equal(f.state.calls.length, 0);
    assert.equal((await f.request()).status, 200);
    assert.equal(f.state.syncs, 1);
    assert.deepEqual(f.state.calls[0], ["brand-a/bai-nhap/one.md", f.payload, "editor"]);
    assert.equal((await f.request("one", { ...f.payload, caption: " " })).status, 400);
    f.state.result = { ok: false, conflict: true, error: "Bài đã thay đổi" };
    assert.equal((await f.request()).status, 409);
    assert.equal(f.state.syncs, 1);
  } finally { f.db.close(); }
});
