import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

const nativeRequire = createRequire(import.meta.url);
function openApplicationDb(dbPath: string): DatabaseSync {
  const modules = new Map<string, { exports: Record<string, unknown> }>();
  const context = vm.createContext({ Buffer, crypto, console, process: { env: { LOCAL_DB_PATH: dbPath }, cwd: () => process.cwd() } });
  function load(filename: string): Record<string, unknown> {
    filename = path.resolve(filename);
    if (modules.has(filename)) return modules.get(filename)!.exports;
    const loadedModule = { exports: {} as Record<string, unknown> }; modules.set(filename, loadedModule);
    const code = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    } }).outputText;
    const localRequire = (name: string): unknown => {
      if (name.startsWith("@/")) return load(`src/${name.slice(2)}.ts`);
      if (name.startsWith(".")) return load(path.resolve(path.dirname(filename), name.endsWith(".ts") ? name : `${name}.ts`));
      return nativeRequire(name);
    };
    vm.runInContext(`(function(require,module,exports){${code}\n})`, context)(localRequire, loadedModule, loadedModule.exports);
    return loadedModule.exports;
  }
  return (load("src/db/sqlite.ts").getSqliteDb as () => DatabaseSync)();
}

test("schema upgrade backs up old sessions and generation rows before additive migration", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pk-upgrade-"));
  const dbPath = path.join(dir, "fixture.db");
  let db: DatabaseSync | undefined;
  try {
    db = openApplicationDb(dbPath);
    const hasColumn = (table: string, column: string) => (db!.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some(row => row.name === column);
    if (hasColumn("sessions", "pin_verified_until")) db.exec("ALTER TABLE sessions DROP COLUMN pin_verified_until");
    for (const column of ["last_error", "resolved_at", "resolved_by", "resolution_note"]) {
      if (hasColumn("content_generation_requests", column)) db.exec(`ALTER TABLE content_generation_requests DROP COLUMN ${column}`);
    }
    db.exec("DROP TABLE IF EXISTS customer_source_sync");
    db.exec(`INSERT INTO users(id,username,password_hash,role,created_at,updated_at) VALUES('u','fixture','hash','ADMIN','now','now');
      INSERT INTO sessions VALUES('s','u','2099-01-01T00:00:00.000Z','now');
      INSERT INTO customers(id,code,full_name,business_name,phone,created_at,updated_at) VALUES('c','C','Fixture','Fixture','0','now','now');
      INSERT INTO content_generation_requests(id,customer_id,requested_by,requested_count,status,created_at) VALUES('r','c','u',3,'queued','now');`);
    db.close(); db = openApplicationDb(dbPath);
    assert.equal(hasColumn("sessions", "pin_verified_until"), true);
    assert.equal(db.prepare("SELECT pin_verified_until FROM sessions WHERE id='s'").get()!.pin_verified_until, null);
    assert.equal(db.prepare("SELECT requested_count FROM content_generation_requests WHERE id='r'").get()!.requested_count, 3);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='customer_source_sync'").get());
    const backups = readdirSync(path.join(dir, "backups"));
    assert.equal(backups.length, 1);
    const backup = new DatabaseSync(path.join(dir, "backups", backups[0]), { readOnly: true });
    try {
      assert.equal(backup.prepare("SELECT count(*) AS n FROM sessions").get()!.n, 1);
      assert.equal((backup.prepare("PRAGMA table_info(sessions)").all() as Array<{ name: string }>).some(row => row.name === "pin_verified_until"), false);
    } finally { backup.close(); }
    db.close(); db = openApplicationDb(dbPath);
    assert.equal(readdirSync(path.join(dir, "backups")).length, 1, "reopening migrated schema must be idempotent");
  } finally { db?.close(); rmSync(dir, { recursive: true, force: true }); }
});
