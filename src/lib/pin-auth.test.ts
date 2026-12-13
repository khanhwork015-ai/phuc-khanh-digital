import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { hashPassword, hashSessionToken } from "./password.ts";

const nativeRequire = createRequire(import.meta.url);
const now = Date.parse("2026-12-06T10:00:00.000Z");
const sessionId = hashSessionToken("qa-current-session");
const otherSessionId = hashSessionToken("qa-other-session");

function fixture(pin: string | null = "5678", expiresAt = "2026-12-07T10:00:00.000Z") {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,role TEXT,is_active INTEGER,customer_id TEXT,pin_hash TEXT,updated_at TEXT,pin_enabled INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE sessions(id TEXT PRIMARY KEY,user_id TEXT,expires_at TEXT,created_at TEXT,pin_verified_until TEXT);
    CREATE TABLE user_fanpage_access(user_id TEXT,customer_id TEXT);`);
  db.prepare("INSERT INTO users(id,username,role,is_active,customer_id,pin_hash,updated_at) VALUES('admin','qa-admin','ADMIN',1,NULL,?,NULL)").run(pin ? hashPassword(pin) : null);
  db.prepare("INSERT INTO sessions VALUES(?,'admin',?,'2026-12-06T09:00:00.000Z',NULL)").run(sessionId, expiresAt);
  db.prepare("INSERT INTO sessions VALUES(?,'admin','2026-12-07T10:00:00.000Z','2026-12-06T09:00:00.000Z',NULL)").run(otherSessionId);
  let clock = now;
  class FixtureDate extends Date {
    constructor(value: string | number = clock) { super(value); }
    static now() { return clock; }
  }
  const cache = new Map<string, { exports: Record<string, unknown> }>();
  const overrides: Record<string, unknown> = {
    "@/db/sqlite": { getSqliteDb: () => db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "qa-current-session" }) }) },
  };
  function load(filename: string): Record<string, unknown> {
    filename = path.resolve(filename);
    if (cache.has(filename)) return cache.get(filename)!.exports;
    const loadedModule = { exports: {} as Record<string, unknown> }; cache.set(filename, loadedModule);
    const code = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const run = vm.runInNewContext("(function(require,module,exports){" + code + "\n})", { Date: FixtureDate, crypto, Buffer, URL, console, process });
    run((name: string): unknown => {
      if (name in overrides) return overrides[name];
      if (name.startsWith("@/")) return load(`src/${name.slice(2)}.ts`);
      if (name.startsWith(".")) return load(path.resolve(path.dirname(filename), name.endsWith(".ts") ? name : `${name}.ts`));
      return nativeRequire(name);
    }, loadedModule, loadedModule.exports);
    return loadedModule.exports;
  }
  async function guard() {
    const requireAdminApi = load("src/lib/api-auth.ts").requireAdminApi as () => Promise<{ ok: boolean; response?: Response }>;
    return requireAdminApi();
  }
  async function verify(body: unknown) {
    const handler = load("src/app/api/auth/pin/route.ts").POST as (req: Request) => Promise<Response>;
    return handler(new Request("https://example.com/api/auth/pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  }
  const verification = (id = sessionId) => (db.prepare("SELECT pin_verified_until AS value FROM sessions WHERE id=?").get(id) as { value: string | null }).value;
  return { db, guard, verify, verification, setClock: (value: number) => { clock = value; } };
}

test("password-only Admin session cannot call business APIs before PIN verification", async () => {
  const f = fixture();
  try {
    const result = await f.guard();
    assert.equal(result.ok, false);
    assert.equal(result.response?.status, 403);
    assert.equal((await result.response!.json()).code, "PIN_REQUIRED");
  } finally { f.db.close(); }
});

test("expired, malformed and session-exceeding PIN timestamps fail closed", async () => {
  const f = fixture();
  try {
    for (const until of ["2026-12-06T09:59:59.999Z", "2026-12-06T10:00:00.000Z", "2026-12-06 10:05:00", "not-a-date", "2099-01-01T00:00:00.000Z"]) {
      f.db.prepare("UPDATE sessions SET pin_verified_until=? WHERE id=?").run(until, sessionId);
      assert.equal((await f.guard()).response?.status, 403, until);
    }
  } finally { f.db.close(); }
});

test("valid PIN unlocks only the current session and locks again at expiry", async () => {
  const f = fixture();
  try {
    assert.equal((await f.verify({ pin: "5678" })).status, 200);
    assert.equal(f.verification(), "2026-12-06T11:00:00.000Z");
    assert.equal(f.verification(otherSessionId), null);
    assert.equal((await f.guard()).ok, true);
    f.setClock(Date.parse("2026-12-06T11:00:00.000Z"));
    assert.equal((await f.guard()).response?.status, 403);
  } finally { f.db.close(); }
});

test("PIN verification is bounded by the password session expiry", async () => {
  const f = fixture("5678", "2026-12-06T10:03:00.000Z");
  try {
    const response = await f.verify({ pin: "5678" });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).pinVerifiedUntil, "2026-12-06T10:03:00.000Z");
    assert.equal(f.verification(), "2026-12-06T10:03:00.000Z");
  } finally { f.db.close(); }
});

test("wrong PIN never grants access and revoked sessions cannot verify PIN", async () => {
  const f = fixture();
  try {
    assert.equal((await f.verify({ pin: "1234" })).status, 401);
    assert.equal(f.verification(), null);
    f.db.prepare("DELETE FROM sessions WHERE id=?").run(sessionId);
    assert.equal((await f.verify({ pin: "5678" })).status, 401);
    assert.equal((await f.guard()).response?.status, 401);
  } finally { f.db.close(); }
});

test("PIN tắt: phiên được mở sẵn, API không đòi PIN, màn nhập PIN cũ được mở khoá và không tạo PIN", async () => {
  const f = fixture(null);
  try {
    assert.equal((await f.guard()).response?.status, 403);
    f.db.prepare("UPDATE users SET pin_enabled=0 WHERE id='admin'").run();
    assert.equal((await f.guard()).ok, true);
    const unlock = await f.verify({ pin: "1234" });
    assert.equal(unlock.status, 200);
    assert.equal((await unlock.json()).ok, true);
    assert.equal(f.db.prepare("SELECT pin_hash FROM users WHERE id='admin'").get()!.pin_hash, null);
    f.db.prepare("UPDATE users SET pin_enabled=1 WHERE id='admin'").run();
    assert.equal((await f.guard()).response?.status, 403);
  } finally { f.db.close(); }
});

test("first PIN requires matching confirmation and grants a bounded verification", async () => {
  const f = fixture(null);
  try {
    assert.equal((await f.verify({ pin: "5678", confirmPin: "1234" })).status, 400);
    assert.equal(f.verification(), null);
    assert.equal((await f.verify({ pin: "5678", confirmPin: "5678" })).status, 200);
    assert.equal(f.verification(), "2026-12-06T11:00:00.000Z");
    assert.equal((await f.guard()).ok, true);
  } finally { f.db.close(); }
});
