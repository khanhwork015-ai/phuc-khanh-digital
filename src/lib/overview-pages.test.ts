import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import type { UserRole } from "../db/types.ts";
import { canReadOverview } from "./permissions.ts";

async function renderPage(page: string, role: UserRole | null) {
  const loadedModule = { exports: {} as { default?: () => Promise<unknown> } };
  const source = ts.transpileModule(readFileSync(`src/app/dashboard/${page}page.tsx`, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const mocks: Record<string, unknown> = {
    "@/lib/auth": { getSessionUser: async () => role ? { role, pinVerifiedUntil: "2099-01-01" } : null },
    "@/lib/permissions": { canReadOverview },
    "@/lib/app-surface": { approvalUrl: () => "/review" },
    "next/navigation": { redirect: (url: string) => { throw new Error(`redirect:${url}`); } },
    "react/jsx-runtime": { jsx: (type: unknown) => type },
    "@/components/dashboard/OverviewClient": { OverviewClient: "overview" },
    "@/components/dashboard/FanpagesClient": { FanpagesClient: "fanpages" },
  };
  vm.runInNewContext("(function(require,module,exports){" + source + "\n})")((name: string) => {
    assert.ok(name in mocks, name);
    return mocks[name];
  }, loadedModule, loadedModule.exports);
  return loadedModule.exports.default!();
}

test("Trang Tổng quan chặn MOD và khách khi mở trực tiếp", async () => {
  for (const role of ["ADMIN", "DIRECTOR"] as const) assert.equal(await renderPage("overview/", role), "overview");
  await assert.rejects(renderPage("overview/", "MODERATOR"), /redirect:\/dashboard\/content-requests/);
  await assert.rejects(renderPage("overview/", "CUSTOMER"), /redirect:\/review/);
  assert.equal(await renderPage("overview/", null), null);
});

test("Dashboard mặc định và trang Fanpages không đưa MOD về Tổng quan", async () => {
  for (const role of ["ADMIN", "DIRECTOR"] as const) await assert.rejects(renderPage("", role), /redirect:\/dashboard\/overview/);
  await assert.rejects(renderPage("", "MODERATOR"), /redirect:\/dashboard\/content-requests/);
  await assert.rejects(renderPage("fanpages/", "MODERATOR"), /redirect:\/dashboard\/content-requests/);
  await assert.rejects(renderPage("", "CUSTOMER"), /redirect:\/review/);
  await assert.rejects(renderPage("", null), /redirect:\/login/);
});
