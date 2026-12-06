import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import * as generation from "./content-generation.ts";
import { migrateActivityLog, recordActivity } from "./activity-log.ts";
import { canAccessCustomer, canEditCustomer } from "./fanpage-access.ts";
import type { SessionUser } from "./auth.ts";

type QueueResult = { ok: boolean; id?: string; error?: string; outcome?: "accepted" | "rejected" | "unknown" };
const nativeRequire = createRequire(import.meta.url);
const oldTime = "2000-01-01T00:00:00.000Z";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys=ON; CREATE TABLE customers(id TEXT PRIMARY KEY,business_name TEXT,javis_client_slug TEXT);
    INSERT INTO customers VALUES('brand-a','Brand A','brand-a'),('brand-b','Brand B','brand-b');`);
  generation.migrateContentGeneration(db); migrateActivityLog(db);
  const user: SessionUser = { id: "admin", username: "admin", role: "ADMIN", customerId: null,
    customerIds: [], hasPin: true, pinVerifiedUntil: "2099-01-01T00:00:00.000Z" };
  const state: { user: SessionUser | null; result: QueueResult; queueCalls: unknown[];
    posts: generation.GeneratedPost[]; queueHook?: () => Promise<QueueResult>; historyFailure?: boolean } = {
    user, result: { ok: true, id: "job-a", outcome: "accepted" }, queueCalls: [], posts: [],
  };
  const dependencies: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, options?: ResponseInit) => Response.json(body, options) } },
    "zod": nativeRequire("zod"), "@/db/sqlite": { getSqliteDb: () => db },
    "@/lib/api-auth": { requireContentManageApi: async () => {
      if (!state.user) return { ok: false, response: Response.json({ ok: false }, { status: 401 }) };
      if (state.user.role === "CUSTOMER") return { ok: false, response: Response.json({ ok: false }, { status: 403 }) };
      return { ok: true, user: state.user };
    } },
    "@/lib/fanpage-access": { canAccessCustomer, canEditCustomer },
    "@/lib/approval-bridge": {
      readEngineHistory: async () => {
        if (state.historyFailure) throw new Error("fixture history unavailable");
        return { ok: true, posts: state.posts, events: [] };
      },
      queueBridgeContent: async (input: unknown) => { state.queueCalls.push(input); return state.queueHook ? state.queueHook() : state.result; },
    },
    "@/lib/content-generation": generation,
    "@/lib/activity-log": { recordActivity },
  };
  const filename = path.resolve("src/app/api/review/content-generation/route.ts");
  const output = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const mod = { exports: {} as Record<string, (req: Request) => Promise<Response>> };
  const run = vm.runInNewContext("(function(require,module,exports){" + output + "\n})", {
    Request, Response, URL, crypto, console, Date, Buffer,
  }, { filename });
  run((name: string) => {
    assert.ok(Object.hasOwn(dependencies, name), "Unexpected dependency in isolated fixture: " + name);
    return dependencies[name];
  }, mod, mod.exports);
  const input = (requestId = crypto.randomUUID()) => ({ requestId, customerId: "brand-a", count: 2, note: "Nội dung fixture" });
  const call = (method: "GET" | "POST", body?: unknown, customerId = "brand-a", requestId?: string) => mod.exports[method](
    new Request("https://example.test/api/review/content-generation?customerId=" + customerId +
      (requestId === undefined ? "" : "&requestId=" + encodeURIComponent(requestId)), {
      method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }),
  );
  function insert(status: "submitting" | "queued" = "queued", createdAt = oldTime) {
    const requestId = crypto.randomUUID();
    db.prepare(`INSERT INTO content_generation_requests
      (id,customer_id,requested_by,requested_count,note,status,job_id,created_at)
      VALUES (?,'brand-a','admin',2,'fixture',?,?,?)`).run(requestId, status, status === "queued" ? "job-old" : "", createdAt);
    return requestId;
  }
  const resolution = (requestId: string, status: "submitting" | "queued" = "queued") => ({
    action: "resolve_stopped", requestId, customerId: "brand-a", expectedStatus: status,
    expectedJobId: status === "queued" ? "job-old" : "", reason: "Đã kiểm tra và dừng công việc cũ trên Javis", acknowledgeStopped: true,
  });
  return { db, state, input, call, insert, resolution };
}

test("unknown scheduler delivery retains the active ID and never queues the same request twice", async () => {
  const f = fixture();
  try {
    f.state.result = { ok: false, outcome: "unknown", error: "Mất phản hồi" };
    const input = f.input();
    const response = await f.call("POST", input);
    assert.equal(response.status, 502);
    assert.equal((await response.json()).retryable, false);
    assert.equal(f.db.prepare("SELECT status FROM content_generation_requests WHERE id=?").get(input.requestId)?.status, "submitting");
    await f.call("POST", input);
    assert.equal(f.state.queueCalls.length, 1);
    const blocked = await f.call("POST", f.input());
    assert.equal(blocked.status, 409);
    assert.equal(f.state.queueCalls.length, 1);
  } finally { f.db.close(); }
});

test("history failure before dispatch is explicitly retryable and creates no request", async () => {
  const f = fixture();
  try {
    f.state.historyFailure = true;
    const response = await f.call("POST", f.input());
    assert.equal(response.status, 503);
    assert.equal((await response.json()).retryable, true);
    assert.equal(f.state.queueCalls.length, 0);
    assert.equal(f.db.prepare("SELECT count(*) AS count FROM content_generation_requests").get()?.count, 0);
    f.state.historyFailure = false;
    assert.equal((await f.call("POST", f.input())).status, 200);
    assert.equal(f.state.queueCalls.length, 1);
  } finally { f.db.close(); }
});

test("validation, Brand and active-batch conflicts explicitly reject the unsent attempt", async () => {
  const f = fixture();
  try {
    const invalid = await f.call("POST", { ...f.input(), count: 0 });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).retryable, true);
    const missing = await f.call("POST", { ...f.input(), customerId: "missing-brand" });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).retryable, true);
    f.db.prepare("UPDATE customers SET javis_client_slug=NULL WHERE id='brand-a'").run();
    const noSlug = await f.call("POST", f.input());
    assert.equal(noSlug.status, 409);
    assert.equal((await noSlug.json()).retryable, true);
    f.db.prepare("UPDATE customers SET javis_client_slug='brand-a' WHERE id='brand-a'").run();
    f.insert();
    const active = await f.call("POST", f.input());
    assert.equal(active.status, 409);
    assert.equal((await active.json()).retryable, true);
    assert.equal(f.state.queueCalls.length, 0);
  } finally { f.db.close(); }
});

test("only a definitive rejection permits a new generation batch", async () => {
  const f = fixture();
  try {
    f.state.result = { ok: false, outcome: "rejected", error: "Scheduler từ chối" };
    const input = f.input();
    const rejected = await f.call("POST", input);
    assert.equal(rejected.status, 502);
    assert.equal((await rejected.json()).retryable, true);
    assert.equal(f.db.prepare("SELECT status FROM content_generation_requests WHERE id=?").get(input.requestId)?.status, "failed");
    const duplicate = await f.call("POST", input);
    assert.equal((await duplicate.json()).ok, false, "a rejected request must not later be reported as accepted");
    f.state.result = { ok: true, outcome: "accepted", id: "job-next" };
    assert.equal((await f.call("POST", f.input())).status, 200);
    assert.equal(f.state.queueCalls.length, 2);
  } finally { f.db.close(); }
});

test("an accepted-looking response without a job ID stays uncertain", async () => {
  const f = fixture();
  try {
    f.state.result = { ok: true, outcome: "accepted" };
    const input = f.input();
    const response = await f.call("POST", input);
    assert.equal((await response.json()).retryable, false);
    assert.equal(f.db.prepare("SELECT status FROM content_generation_requests WHERE id=?").get(input.requestId)?.status, "submitting");
  } finally { f.db.close(); }
});

test("progress exposes the active request and counts only files correlated to it", async () => {
  const f = fixture();
  try {
    const requestId = f.insert();
    f.state.posts = [{ file: "brand-a/mine.md", brandSlug: "brand-a", isAi: true, generationRequestId: requestId },
      { file: "brand-a/other.md", brandSlug: "brand-a", isAi: true, generationRequestId: "other" }];
    const response = await f.call("GET");
    const body = await response.json();
    assert.equal(body.created, 1);
    assert.equal(body.creating, 1);
    assert.equal(body.activeRequest.id, requestId);
    assert.equal(body.activeRequest.jobId, "job-old");
    assert.equal(body.canResolve, true);
  } finally { f.db.close(); }
});

test("progress reports the tracked request through active, completed and reconciled states", async () => {
  const f = fixture();
  try {
    const requestId = f.insert();
    const read = async () => (await (await f.call("GET", undefined, "brand-a", requestId)).json());
    assert.deepEqual((await read()).knownRequest, { id: requestId, status: "queued" });
    f.state.posts = ["one.md", "two.md"].map((file) => ({ file, brandSlug: "brand-a", isAi: true, generationRequestId: requestId }));
    const completed = await read();
    assert.equal(completed.activeRequest, null);
    assert.deepEqual(completed.knownRequest, { id: requestId, status: "completed" });
    f.db.prepare("UPDATE content_generation_requests SET status='failed' WHERE id=?").run(requestId);
    assert.deepEqual((await read()).knownRequest, { id: requestId, status: "failed" });
  } finally { f.db.close(); }
});

test("tracked request lookup validates IDs and never reports a different Brand's request", async () => {
  const f = fixture();
  try {
    const requestId = f.insert();
    const foreign = await f.call("GET", undefined, "brand-b", requestId);
    assert.equal(foreign.status, 200);
    assert.equal((await foreign.json()).knownRequest, null);
    const absent = await f.call("GET", undefined, "brand-a", crypto.randomUUID());
    assert.equal((await absent.json()).knownRequest, null);
    assert.equal((await f.call("GET", undefined, "brand-a", "not-a-request-id")).status, 400);
  } finally { f.db.close(); }
});

test("only Admin can resolve old work, with explicit acknowledgement and a reason", async () => {
  const f = fixture();
  try {
    const requestId = f.insert();
    f.state.user = { ...f.state.user!, role: "MODERATOR", customerIds: ["brand-a"] };
    assert.equal((await f.call("POST", f.resolution(requestId))).status, 403);
    f.state.user = { ...f.state.user, role: "ADMIN" };
    assert.equal((await f.call("POST", { ...f.resolution(requestId), acknowledgeStopped: false })).status, 400);
    assert.equal((await f.call("POST", { ...f.resolution(requestId), reason: "" })).status, 400);
    f.state.user = null;
    assert.equal((await f.call("POST", f.resolution(requestId))).status, 401);
    assert.equal(f.db.prepare("SELECT status FROM content_generation_requests WHERE id=?").get(requestId)?.status, "queued");
  } finally { f.db.close(); }
});

test("reconciliation rejects recent work and stale status, job or Brand", async () => {
  const f = fixture();
  try {
    const requestId = f.insert("submitting", new Date().toISOString());
    assert.equal((await f.call("POST", f.resolution(requestId, "submitting"))).status, 409);
    f.db.prepare("UPDATE content_generation_requests SET created_at=? WHERE id=?").run(oldTime, requestId);
    assert.equal((await f.call("POST", f.resolution(requestId))).status, 409);
    assert.equal((await f.call("POST", { ...f.resolution(requestId, "submitting"), expectedJobId: "wrong" })).status, 409);
    assert.equal((await f.call("POST", { ...f.resolution(requestId, "submitting"), customerId: "brand-b" })).status, 404);
  } finally { f.db.close(); }
});

test("reconciliation records actor, time and reason atomically, then allows another batch", async () => {
  const f = fixture();
  try {
    const requestId = f.insert();
    const response = await f.call("POST", f.resolution(requestId));
    assert.equal(response.status, 200);
    const row = f.db.prepare("SELECT status,resolved_by,resolved_at,resolution_note FROM content_generation_requests WHERE id=?").get(requestId);
    assert.equal(row?.status, "failed");
    assert.equal(row?.resolved_by, "admin");
    assert.ok(Date.parse(String(row?.resolved_at)) > 0);
    assert.equal(row?.resolution_note, f.resolution(requestId).reason);
    assert.equal(f.db.prepare("SELECT count(*) AS count FROM activity_events WHERE action='generation_resolved'").get()?.count, 1);
    assert.equal((await f.call("POST", f.resolution(requestId))).status, 409);
    assert.equal((await f.call("POST", f.input())).status, 200);
  } finally { f.db.close(); }
});

test("an audit write failure rolls back reconciliation and keeps the request active", async () => {
  const f = fixture();
  try {
    const requestId = f.insert();
    f.db.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON activity_events WHEN NEW.action='generation_resolved' BEGIN SELECT RAISE(ABORT,'audit unavailable'); END;");
    assert.equal((await f.call("POST", f.resolution(requestId))).status, 503);
    assert.equal(f.db.prepare("SELECT status FROM content_generation_requests WHERE id=?").get(requestId)?.status, "queued");
  } finally { f.db.close(); }
});

test("a late scheduler receipt cannot revive a request whose state changed", async () => {
  const f = fixture();
  try {
    let started!: () => void;
    let finish!: (result: QueueResult) => void;
    const queued = new Promise<void>(resolve => { started = resolve; });
    f.state.queueHook = () => { started(); return new Promise(resolve => { finish = resolve; }); };
    const input = f.input();
    const pending = f.call("POST", input);
    await queued;
    f.db.prepare("UPDATE content_generation_requests SET status='failed' WHERE id=?").run(input.requestId);
    finish({ ok: true, outcome: "accepted", id: "late-job" });
    assert.equal((await pending).status, 409);
    assert.equal(f.db.prepare("SELECT status FROM content_generation_requests WHERE id=?").get(input.requestId)?.status, "failed");
  } finally { f.db.close(); }
});
