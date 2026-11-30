import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migratePublishingCycles, saveCycle, getCycles } from './publishing-cycles.ts';

test('Kế hoạch giữ 10 chỗ khi mới có 5 bài, cập nhật chỉ tiêu và không chồng chu kỳ',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE customers(id TEXT PRIMARY KEY); CREATE TABLE content_items(id TEXT PRIMARY KEY,customer_id TEXT,status TEXT,published_at TEXT,scheduled_at TEXT,title TEXT); INSERT INTO customers VALUES ('brand');");
  try {
    migratePublishingCycles(db);migratePublishingCycles(db);
    const cycle=saveCycle(db,{customerId:'brand',startsOn:'2027-01-01',endsOn:'2027-01-30',targetCount:10});
    assert.equal(cycle.slots.length,10);assert.equal(cycle.assigned,0);
    assert.throws(()=>saveCycle(db,{customerId:'brand',startsOn:'2027-01-15',endsOn:'2027-02-14',targetCount:10}),/chồng/);
    const next=saveCycle(db,{id:cycle.id,customerId:'brand',startsOn:'2027-01-01',endsOn:'2027-01-30',targetCount:8,version:cycle.version});
    assert.equal(next.slots.length,8);assert.equal(getCycles(db,'brand').length,1);
    db.prepare("INSERT INTO content_items(id,customer_id,status,title) VALUES ('p','brand','pending_review','QA')").run();
    db.prepare("UPDATE publishing_slots SET content_item_id='p' WHERE id=?").run(next.slots[0].id);
    db.prepare("DELETE FROM content_items WHERE id='p'").run();
    assert.equal(getCycles(db,'brand')[0].slots.length,8);assert.equal(getCycles(db,'brand')[0].assigned,0);
    assert.throws(()=>saveCycle(db,{id:cycle.id,customerId:'brand',startsOn:'2027-01-01',endsOn:'2027-01-30',targetCount:9,version:cycle.version}),/thay đổi/);
  } finally {db.close();}
});
