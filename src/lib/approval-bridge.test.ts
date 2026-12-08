import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import vm from "node:vm";
import ts from "typescript";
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
  assert.deepEqual(customerActions({ status: "Chờ duyệt" }), ["approve", "request_edit", "return_post"]);
  assert.deepEqual(
    customerActions({ status: "Chờ duyệt", customer_approved_at: "2026-12-07 15:00", customer_approved_by: "khach" }),
    ["request_edit", "return_post"],
  );
});

test("delete, recall and generation pass the current web session and database to the bundled runtime", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "approval-mutation-"));
  const previous = { server: process.env.JAVIS_APPROVAL_SERVER, db: process.env.LOCAL_DB_PATH };
  const calls: { args: string[]; options: { env: NodeJS.ProcessEnv } }[] = [];
  const execute = Object.assign(() => { throw new Error("Use promisified fixture transport"); }, {
    [promisify.custom]: (_bin: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
      calls.push({ args, options });
      return Object.assign(Promise.resolve({ stdout: '{"ok":true}' }), { child: { stdin: { on() {}, end() {} } } });
    },
  });
  const nativeRequire = createRequire(import.meta.url);
  const filename = path.resolve("src/lib/approval-bridge.ts");
  const code = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const loaded = { exports: {} as {
    decideBridgePost: (input: { file: string; action: "delete" | "recall"; actorRole: "admin"; actorUsername: string; feedback: string }) => Promise<{ ok: boolean }>;
    queueBridgeContent: (input: { requestId: string; customerId: string; brandSlug: string; brandName: string; count: number; note: string }) => Promise<{ ok: boolean }>;
  } };
  const run = vm.runInThisContext(`(function(require,module,exports){${code}\n})`, { filename });
  run((name: string) => {
    if (name === "node:child_process") return { execFile: execute };
    if (name === "next/headers") return { cookies: async () => ({ get: () => ({ value: "qa-session" }) }) };
    return nativeRequire(name);
  }, loaded, loaded.exports);
  try {
    process.env.JAVIS_APPROVAL_SERVER = path.join(dir, "legacy.py");
    process.env.LOCAL_DB_PATH = path.join(dir, "web.sqlite");
    writeFileSync(process.env.JAVIS_APPROVAL_SERVER, "raise Exception('legacy must not execute')");
    for (const action of ["delete", "recall"] as const) {
      assert.equal((await loaded.exports.decideBridgePost({ file: "brand/bai-nhap/one.md", action, actorRole: "admin", actorUsername: "admin", feedback: "QA recall" })).ok, true);
      const call = calls.at(-1)!;
      assert.equal(call.options.env.PK_WEB_SESSION_TOKEN, "qa-session");
      assert.equal(call.options.env.PK_WEB_DB_PATH, process.env.LOCAL_DB_PATH);
      assert.equal(call.options.env.PK_APPROVAL_RUNTIME_SERVER, process.env.JAVIS_APPROVAL_SERVER);
      assert.equal(call.args[2], path.join(process.cwd(), "tools/approval-ui", `${action}_post.py`));
      assert.equal(call.args[call.args.indexOf("--server") + 1], path.join(process.cwd(), "tools/approval-ui/server.py"));
    }
    await loaded.exports.queueBridgeContent({ requestId: crypto.randomUUID(), customerId: "qa-brand", brandSlug: "qa-brand", brandName: "QA Brand", count: 1, note: "" });
    const generation = calls.at(-1)!;
    assert.equal(generation.options.env.PK_WEB_SESSION_TOKEN, "qa-session");
    assert.equal(generation.options.env.PK_WEB_DB_PATH, process.env.LOCAL_DB_PATH);
    assert.equal(generation.args[2], path.join(process.cwd(), "tools/approval-ui/queue_content.py"));
  } finally {
    for (const [key, value] of [["JAVIS_APPROVAL_SERVER", previous.server], ["LOCAL_DB_PATH", previous.db]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
