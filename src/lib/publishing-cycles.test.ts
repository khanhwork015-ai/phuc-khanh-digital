import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migratePublishingCycles, saveCycle, getCycles, ensureRecurringCycle } from './publishing-cycles.ts';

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

test('Chu kỳ nhiều tháng và vĩnh viễn giữ chỉ tiêu, tạo đúng kỳ hiện tại và không lặp chỗ', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE customers(id TEXT PRIMARY KEY); CREATE TABLE content_items(id TEXT PRIMARY KEY,customer_id TEXT,status TEXT,published_at TEXT,scheduled_at TEXT,title TEXT); INSERT INTO customers VALUES ('brand'),('other');");
  try {
    const finite = saveCycle(db, { customerId:'other', startsOn:'2027-01-01', endsOn:'2027-01-31', months:12, targetCount:20 });
    assert.equal(finite.endsOn, '2027-12-31'); assert.equal(finite.slots.length,20);
    const edited = saveCycle(db, { id:finite.id, version:finite.version, customerId:'other', startsOn:'2027-02-01', endsOn:'2027-02-28', months:6, targetCount:20 });
    assert.equal(edited.startsOn,'2027-02-01'); assert.equal(edited.endsOn,'2027-07-31');
    const root = saveCycle(db, { customerId:'brand', startsOn:'2026-01-31', endsOn:'2026-02-27', forever:true, targetCount:10 });
    assert.equal(root.forever,1);
    ensureRecurringCycle(db,'brand','2026-03-01');
    const feb = getCycles(db,'brand')[0];
    assert.equal(feb.startsOn,'2026-02-28'); assert.equal(feb.endsOn,'2026-03-30');
    assert.equal(feb.forever,1); assert.equal(feb.slots.length,10); assert.equal(feb.assigned,0);
    ensureRecurringCycle(db,'brand','2026-03-01'); assert.equal(getCycles(db,'brand').length,2);
    const saved = saveCycle(db, { id:feb.id, customerId:'brand', startsOn:feb.startsOn, endsOn:feb.endsOn, months:1, forever:true, targetCount:12, version:feb.version });
    assert.equal(saved.endsOn,'2026-03-30'); assert.equal(saved.repeatOrigin,'2026-01-31');
    ensureRecurringCycle(db,'brand','2026-08-15');
    const august = getCycles(db,'brand')[0];
    assert.equal(august.startsOn,'2026-07-31'); assert.equal(august.endsOn,'2026-08-30'); assert.equal(august.targetCount,12);
    assert.equal(getCycles(db,'other').length,1);
    saveCycle(db, { id:august.id, customerId:'brand', startsOn:august.startsOn, endsOn:august.endsOn, months:1, forever:false, targetCount:12, version:august.version });
    ensureRecurringCycle(db,'brand','2026-09-15'); assert.equal(getCycles(db,'brand').length,3);
    assert.equal(getCycles(db,'brand')[0].forever,0);
  } finally { db.close(); }
});
