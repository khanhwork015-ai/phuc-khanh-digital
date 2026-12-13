import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { hashPassword, hashSessionToken, verifyPassword } from "./password.ts";

const nativeRequire = createRequire(import.meta.url);
const mine = hashSessionToken("me");
const other = hashSessionToken("other-device");

function fixture(opts: { pin?: string | null; pinEnabled?: number } = {}) {
  const pin = opts.pin === undefined ? "1234" : opts.pin;
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,role TEXT,is_active INTEGER,customer_id TEXT,password_hash TEXT,pin_hash TEXT,updated_at TEXT,pin_enabled INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE sessions(id TEXT PRIMARY KEY,user_id TEXT,expires_at TEXT,created_at TEXT,pin_verified_until TEXT);
    CREATE TABLE user_fanpage_access(user_id TEXT,customer_id TEXT);`);
  const future = new Date(Date.now() + 3600_000).toISOString();
  db.prepare("INSERT INTO users(id,username,role,is_active,password_hash,pin_hash,pin_enabled) VALUES('u','khach','CUSTOMER',1,?,?,?)")
    .run(hashPassword("matkhau-cu-1"), pin ? hashPassword(pin) : null, opts.pinEnabled ?? 1);
  db.prepare("INSERT INTO sessions VALUES(?,'u',?,?,?)").run(mine, future, future, future);
  db.prepare("INSERT INTO sessions VALUES(?,'u',?,?,?)").run(other, future, future, future);
  const cache = new Map<string, { exports: Record<string, unknown> }>();
  const overrides: Record<string, unknown> = {
    "@/db/sqlite": { getSqliteDb: () => db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "me" }) }) },
    "@/lib/activity-log": { recordActivity: () => undefined },
  };
  function load(filename: string): Record<string, unknown> {
    filename = path.resolve(filename);
    if (cache.has(filename)) return cache.get(filename)!.exports;
    const mod = { exports: {} as Record<string, unknown> }; cache.set(filename, mod);
    const code = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const run = vm.runInNewContext("(function(require,module,exports){" + code + "\n})", { Date, crypto, Buffer, URL, console, process });
    run((name: string): unknown => {
      if (name in overrides) return overrides[name];
      if (name.startsWith("@/")) return load(`src/${name.slice(2)}.ts`);
      if (name.startsWith(".")) return load(path.resolve(path.dirname(filename), name.endsWith(".ts") ? name : `${name}.ts`));
      return nativeRequire(name);
    }, mod, mod.exports);
    return mod.exports;
  }
  const post = (body: unknown) => (load("src/app/api/auth/account/route.ts").POST as (r: Request) => Promise<Response>)(
    new Request("https://example.com/api/auth/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const user = () => db.prepare("SELECT password_hash, pin_hash FROM users WHERE id='u'").get() as { password_hash: string; pin_hash: string | null };
  const sessionIds = () => (db.prepare("SELECT id FROM sessions").all() as Array<{ id: string }>).map((r) => r.id);
  const verified = (id: string) => (db.prepare("SELECT pin_verified_until v FROM sessions WHERE id=?").get(id) as { v: string | null }).v;
  return { db, post, user, sessionIds, verified };
}

test("changing password needs the current password and signs out only other devices", async () => {
  const f = fixture();
  try {
    assert.equal((await f.post({ action: "password", currentPassword: "sai-roi-nhe", newPassword: "matkhau-moi-2" })).status, 400);
    assert.ok(verifyPassword("matkhau-cu-1", f.user().password_hash));
    assert.equal((await f.post({ action: "password", currentPassword: "matkhau-cu-1", newPassword: "matkhau-cu-1" })).status, 400);
    assert.equal((await f.post({ action: "password", currentPassword: "matkhau-cu-1", newPassword: "ngan" })).status, 400);
    assert.equal((await f.post({ action: "password", currentPassword: "matkhau-cu-1", newPassword: "matkhau-moi-2" })).status, 200);
    assert.ok(verifyPassword("matkhau-moi-2", f.user().password_hash));
    assert.deepEqual(f.sessionIds(), [mine]);
  } finally { f.db.close(); }
});

test("changing PIN needs the current PIN, keeps this device unlocked and relocks the others", async () => {
  const f = fixture();
  try {
    assert.equal((await f.post({ action: "pin", currentPin: "9999", newPin: "4321" })).status, 400);
    assert.equal((await f.post({ action: "pin", currentPin: "1234", newPin: "12a4" })).status, 400);
    assert.equal((await f.post({ action: "pin", currentPin: "1234", newPin: "1234" })).status, 400);
    assert.equal((await f.post({ action: "pin", currentPin: "1234", newPin: "4321" })).status, 200);
    assert.ok(verifyPassword("4321", f.user().pin_hash!));
    assert.ok(f.verified(mine));
    assert.equal(f.verified(other), null);
  } finally { f.db.close(); }
});

test("PIN cannot be changed when PIN is off or not created yet", async () => {
  const off = fixture({ pinEnabled: 0 });
  try {
    assert.equal((await off.post({ action: "pin", currentPin: "1234", newPin: "4321" })).status, 400);
    assert.ok(verifyPassword("1234", off.user().pin_hash!));
  } finally { off.db.close(); }
  const none = fixture({ pin: null });
  try { assert.equal((await none.post({ action: "pin", currentPin: "1234", newPin: "4321" })).status, 400); } finally { none.db.close(); }
});

test("an expired session or unknown action is rejected", async () => {
  const f = fixture();
  try {
    assert.equal((await f.post({ action: "role", role: "ADMIN" })).status, 400);
    f.db.prepare("UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z'").run();
    assert.equal((await f.post({ action: "password", currentPassword: "matkhau-cu-1", newPassword: "matkhau-moi-2" })).status, 401);
  } finally { f.db.close(); }
});
