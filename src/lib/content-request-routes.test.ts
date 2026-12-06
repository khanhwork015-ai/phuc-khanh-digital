import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { migrateFanpageAccess, replaceUserCustomers, getUserCustomerIds } from "./fanpage-access.ts";
import { migrateContentRequests } from "./content-requests.ts";

const nativeRequire = createRequire(import.meta.url);
function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE customers(id TEXT PRIMARY KEY, business_name TEXT, full_name TEXT);
    CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,role TEXT,is_active INTEGER,customer_id TEXT);
    INSERT INTO customers VALUES('a','Brand A','Khách A'),('b','Brand B','Khách B');
    INSERT INTO users VALUES('admin','admin','ADMIN',1,NULL),('client','client','CUSTOMER',1,NULL),
      ('other','other','CUSTOMER',1,NULL),('mod','mod','MODERATOR',1,NULL),('director','director','DIRECTOR',1,NULL);`);
  migrateFanpageAccess(db); migrateContentRequests(db);
  replaceUserCustomers(db,"client",["a","b"]); replaceUserCustomers(db,"other",["a"]); replaceUserCustomers(db,"mod",["a"]); replaceUserCustomers(db,"director",["b"]);
  const state = { actor: "client", jobs: [] as Array<() => Promise<unknown>> };
  const cache = new Map<string,{exports: Record<string, unknown>}>();
  const overrides: Record<string,unknown> = {
    "@/db/sqlite": { getSqliteDb: () => db },
    "@/lib/auth": { getSessionUser: async () => {
      const user = db.prepare("SELECT * FROM users WHERE id = ? AND is_active = 1").get(state.actor);
      return user ? { ...user, customerIds: getUserCustomerIds(db,state.actor), hasPin:true, pinVerifiedUntil: new Date(Date.now()+600_000).toISOString() } : null;
    } },
    "next/server": { ...nativeRequire("next/server"), after: (job: () => Promise<unknown>) => state.jobs.push(job) },
  };
  function load(filename: string): Record<string, unknown> {
    filename = path.resolve(filename);
    if (cache.has(filename)) return cache.get(filename)!.exports;
    const mod = { exports: {} }; cache.set(filename,mod);
    const output = ts.transpileModule(readFileSync(filename,"utf8"), { compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true} }).outputText;
    const run = vm.runInNewContext("(function(require,module,exports){" + output + "\n})", { crypto,URL,Buffer,console,process,fetch,AbortSignal,Response });
    run((name: string) => {
      if (name in overrides) return overrides[name];
      if (name.startsWith("@/")) return load("src/" + name.slice(2) + ".ts");
      if (name.startsWith(".")) return load(path.resolve(path.dirname(filename),name));
      return nativeRequire(name);
    },mod,mod.exports);
    return mod.exports;
  }
  async function call(route: string, method="GET", body?: unknown, id="", query="", key="") {
    const handler = load("src/app/api/" + route + "/route.ts")[method] as (req:Request, context:{params:Promise<{id:string}>})=>Promise<Response>;
    return handler(new Request("https://example.com/api/" + route + query,{method,headers:{"Content-Type":"application/json",Authorization:"Bearer " + key},
      ...(body === undefined ? {} : {body:JSON.stringify(body)})}),{params:Promise.resolve({id})});
  }
  return { db,state,call };
}

test("API khách chống giả người gửi/Brand, gửi lặp không trùng và không trả nội bộ", async () => {
  const {db,state,call}=fixture();
  try {
    const input={customerId:"b",submissionKey:crypto.randomUUID(),content:"Muốn giới thiệu sản phẩm mới",requestedFor:"",references:""};
    assert.equal((await call("portal/content-requests","POST",{...input,requesterUsername:"admin"})).status,400);
    assert.equal((await call("portal/content-requests","POST",{...input,customerId:"unknown"})).status,404);
    const response=await call("portal/content-requests","POST",input); assert.equal(response.status,201);
    const created=(await response.json()).request;
    assert.equal((await call("portal/content-requests","POST",input)).status,200);
    assert.equal((await (await call("portal/content-requests")).json()).total,1);
    state.actor="other";
    assert.equal((await call("portal/content-requests","GET",undefined,"","?id="+created.id)).status,404);
    state.actor="admin";
    assert.equal((await call("admin/content-requests/[id]","PATCH",{version:1,internalNote:"Chỉ nội bộ",status:"received"},created.id)).status,200);
    state.actor="client";
    const detail=await (await call("portal/content-requests","GET",undefined,"","?id="+created.id)).json();
    assert.equal("internalNote" in detail.request,false);
    assert.equal(JSON.stringify(detail).includes("Chỉ nội bộ"),false);
    db.prepare("UPDATE users SET is_active=0 WHERE id='client'").run();
    assert.equal((await call("portal/content-requests")).status,401);
  } finally {db.close();}
});

test("API quản trị chặn khách, còn nội bộ chỉ ghi Brand được gán", async () => {
  const {db,state,call}=fixture();
  try {
    const created=await (await call("portal/content-requests","POST",{customerId:"b",submissionKey:crypto.randomUUID(),content:"Mong muốn nội dung cho Brand B"})).json();
    assert.equal((await call("admin/content-requests")).status,403);
    state.actor="mod";
    assert.equal((await (await call("admin/content-requests")).json()).total,0);
    assert.equal((await call("admin/content-requests/[id]","PATCH",{version:1,status:"received"},created.request.id)).status,404);
    state.actor="director";
    assert.equal((await (await call("admin/content-requests")).json()).total,1);
    assert.equal((await call("admin/content-requests/[id]","PATCH",{version:1,status:"received"},created.request.id)).status,200);
    assert.equal((await call("admin/content-requests","GET",undefined,"","?status=bad")).status,400);
    assert.equal((await call("admin/content-requests","GET",undefined,"","?page=-1")).status,400);
  } finally {db.close();}
});

test("API bot cần khóa tích hợp và mặc định chỉ lấy tổng hợp, không phải chi tiết khách", async () => {
  const {db,call}=fixture(),previous=process.env.JAVIS_SYNC_API_KEY;
  process.env.JAVIS_SYNC_API_KEY="test-only-content-requests-key";
  try {
    await call("portal/content-requests","POST",{customerId:"a",submissionKey:crypto.randomUUID(),content:"Nội dung riêng không nằm trong báo cáo"});
    assert.equal((await call("integrations/javis/content-requests")).status,401);
    const response=await call("integrations/javis/content-requests","GET",undefined,"","","test-only-content-requests-key");
    assert.equal(response.status,200);
    const data=await response.json();
    assert.equal(data.summary.received,1);
    assert.equal(JSON.stringify(data).includes("Nội dung riêng"),false);
    assert.equal((await call("integrations/javis/content-requests","POST",{action:"report",from:"2026-02-30",to:"2026-12-01"},"","","test-only-content-requests-key")).status,400);
  } finally {db.close(); if(previous===undefined)delete process.env.JAVIS_SYNC_API_KEY;else process.env.JAVIS_SYNC_API_KEY=previous;}
});
