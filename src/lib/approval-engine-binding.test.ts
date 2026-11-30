import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getApprovalEngineBinding } from "./approval-bridge.ts";

test("Bridge chọn code đi kèm web và giữ runtime ngoài làm nguồn dữ liệu", () => {
  const dir=mkdtempSync(path.join(os.tmpdir(),"approval-binding-"));
  const old=process.env.JAVIS_APPROVAL_SERVER;
  try {
    const legacy=path.join(dir,"legacy-server.py"); writeFileSync(legacy,"raise Exception('old engine')");
    process.env.JAVIS_APPROVAL_SERVER=legacy;
    const binding=getApprovalEngineBinding();
    assert.equal(binding.runtimeServer,legacy);
    assert.equal(binding.server,path.join(process.cwd(),"tools/approval-ui/server.py"));
    assert.notEqual(binding.server,binding.runtimeServer);
  } finally {
    if(old===undefined)delete process.env.JAVIS_APPROVAL_SERVER;else process.env.JAVIS_APPROVAL_SERVER=old;
    assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep));
    rmSync(dir,{recursive:true,force:true});
  }
});
