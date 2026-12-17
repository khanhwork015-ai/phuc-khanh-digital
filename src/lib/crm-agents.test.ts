import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { isValidCrmSlug, listCrmAgents } from "./crm-agents.ts";

test("Danh sách Cộng sự CRM: chỉ agent crm-<slug> hợp lệ, đánh dấu cái đã gắn khách", () => {
  const base = mkdtempSync(path.join(os.tmpdir(), "crm-agents-"));
  const prev = process.env.JAVIS_FANPAGES_DIR;
  try {
    const fanpages = path.join(base, "workspace", "fanpages"); mkdirSync(fanpages, { recursive: true });
    const agents = path.join(base, "agents"); mkdirSync(agents);
    writeFileSync(path.join(agents, "crm-thay-tri.md"), "---\ntype: agent\nname: 07A - CRM - Thầy Trí\nslug: crm-thay-tri\n---\nx");
    writeFileSync(path.join(agents, "crm-da-gan.md"), "---\ntype: agent\nname: Đã gắn\nslug: crm-da-gan\n---\nx");
    writeFileSync(path.join(agents, "crm-sai-slug.md"), "---\ntype: agent\nname: Sai\nslug: crm-khac\n---\nx");
    writeFileSync(path.join(agents, "crm-Hoa.md"), "---\ntype: agent\nname: Chữ hoa\nslug: crm-Hoa\n---\nx");
    writeFileSync(path.join(agents, "cs-khac.md"), "---\ntype: agent\nname: Khác\nslug: cs-khac\n---\nx");
    process.env.JAVIS_FANPAGES_DIR = fanpages;
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE customers(id TEXT, javis_client_slug TEXT)");
    db.prepare("INSERT INTO customers VALUES('1','da-gan')").run();
    const list = listCrmAgents(db);
    assert.deepEqual(list.map((a) => [a.slug, a.taken]), [["thay-tri", false], ["da-gan", true]]);
    assert.equal(isValidCrmSlug(db, "thay-tri"), true);
    assert.equal(isValidCrmSlug(db, "khac"), false);
    assert.equal(isValidCrmSlug(db, "../thay-tri"), false);
    db.close();
  } finally {
    if (prev === undefined) delete process.env.JAVIS_FANPAGES_DIR; else process.env.JAVIS_FANPAGES_DIR = prev;
    rmSync(base, { recursive: true, force: true });
  }
});
