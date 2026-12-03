import type { DatabaseSync } from "node:sqlite";
import { monthlyCycleEnd } from "./cycle-dates.ts";
import { buildCycleSlots } from "./cycle-planner.ts";
import { scheduleError } from "./publish-policy.ts";

export function migratePublishingCycles(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS publishing_cycles (
    id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    starts_on TEXT NOT NULL, ends_on TEXT NOT NULL, target_count INTEGER NOT NULL CHECK(target_count BETWEEN 1 AND 120),
    version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS publishing_cycles_customer ON publishing_cycles(customer_id, starts_on, ends_on);
    CREATE TABLE IF NOT EXISTS publishing_slots (
    id TEXT PRIMARY KEY, cycle_id TEXT NOT NULL REFERENCES publishing_cycles(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, scheduled_at TEXT NOT NULL,
    content_item_id TEXT UNIQUE REFERENCES content_items(id) ON DELETE SET NULL,
    UNIQUE(cycle_id, position));
    CREATE INDEX IF NOT EXISTS publishing_slots_cycle ON publishing_slots(cycle_id, scheduled_at);`);
  const columns = db.prepare("PRAGMA table_info(publishing_cycles)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "duration_months")) db.exec("ALTER TABLE publishing_cycles ADD COLUMN duration_months INTEGER");
  if (!columns.some((column) => column.name === "repeat_origin")) db.exec("ALTER TABLE publishing_cycles ADD COLUMN repeat_origin TEXT");
}

export type Cycle = { id: string; customerId: string; startsOn: string; endsOn: string; targetCount: number; version: number; months: number | null; repeatOrigin: string | null; forever: number };
export type CycleSlot = { id: string; position: number; scheduledAt: string; contentItemId: string | null; title: string | null; status: string | null };
export type CycleAvailablePost = { id: string; title: string; status: string };

export function getCycles(db: DatabaseSync, customerId: string) {
  migratePublishingCycles(db);
  const cycles = db.prepare(`SELECT id, customer_id AS customerId, starts_on AS startsOn, ends_on AS endsOn,
    target_count AS targetCount, version, duration_months AS months, repeat_origin AS repeatOrigin, (repeat_origin IS NOT NULL) AS forever FROM publishing_cycles WHERE customer_id = ? ORDER BY starts_on DESC`).all(customerId) as Cycle[];
  return cycles.map((cycle) => {
    const slots = db.prepare(`SELECT s.id, s.position, s.scheduled_at AS scheduledAt, s.content_item_id AS contentItemId, c.title, c.status
      FROM publishing_slots s LEFT JOIN content_items c ON c.id = s.content_item_id WHERE s.cycle_id = ? ORDER BY s.scheduled_at, s.position`).all(cycle.id) as CycleSlot[];
    return { ...cycle, slots, assigned: slots.filter((slot) => slot.contentItemId).length,
      published: slots.filter((slot) => slot.status === "published").length,
      missed: slots.filter((slot) => !["published", "scheduled"].includes(slot.status ?? "") && Date.parse(slot.scheduledAt) <= Date.now() + 2 * 60000).length };
  });
}

export function getCycleAvailablePosts(db: DatabaseSync, customerId: string): CycleAvailablePost[] {
  migratePublishingCycles(db);
  return db.prepare(`SELECT p.id, p.title, p.status FROM content_items p
    WHERE p.customer_id = ? AND p.status IN ('pending_review','pending_client','approved')
      AND NOT EXISTS (SELECT 1 FROM publishing_slots s WHERE s.content_item_id = p.id)
    ORDER BY p.updated_at DESC, p.title COLLATE NOCASE`).all(customerId) as CycleAvailablePost[];
}

export function saveCycle(db: DatabaseSync, input: { id?: string; customerId: string; startsOn: string; endsOn: string; targetCount: number; version?: number; months?: number; forever?: boolean; repeatOrigin?: string }) {
  migratePublishingCycles(db);
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = input.id ? db.prepare("SELECT id, customer_id AS customerId, starts_on AS startsOn, ends_on AS endsOn, version, repeat_origin AS repeatOrigin FROM publishing_cycles WHERE id = ?").get(input.id) as Cycle | undefined : undefined;
    if (input.forever === undefined && existing?.repeatOrigin) input = { ...input, forever: true };
    if (input.months !== undefined || input.forever) {
      const end = (input.forever || input.months === 1) && existing?.repeatOrigin && existing.startsOn === input.startsOn ? existing.endsOn : input.repeatOrigin ? input.endsOn : monthlyCycleEnd(input.startsOn, input.forever ? 1 : input.months);
      if (!end) throw new Error("Số tháng cần là số nguyên từ 1 đến 120 và ngày bắt đầu hợp lệ.");
      input = { ...input, endsOn: end };
    }
    if (input.id && (!existing || existing.customerId !== input.customerId)) throw new Error("Không tìm thấy chu kỳ của Brand này.");
    if (existing && existing.version !== input.version) throw new Error("Kế hoạch vừa được thay đổi. Tải lại trước khi lưu.");
    if (db.prepare("SELECT id FROM publishing_cycles WHERE customer_id = ? AND starts_on <= ? AND ends_on >= ? AND id != ? LIMIT 1")
      .get(input.customerId, input.endsOn, input.startsOn, input.id ?? "")) throw new Error("Chu kỳ bị chồng với một kế hoạch đã có của Brand.");
    const previous = existing ? db.prepare(`SELECT s.content_item_id AS id, s.scheduled_at AS time, c.status FROM publishing_slots s
      JOIN content_items c ON c.id = s.content_item_id WHERE s.cycle_id = ?`).all(existing.id) as Array<{ id: string; time: string; status: string }> : [];
    if (previous.length && (existing!.startsOn !== input.startsOn || existing!.endsOn !== input.endsOn)) throw new Error("Chu kỳ đã gắn bài: giữ nguyên khoảng ngày; có thể chỉnh chỉ tiêu hoặc tạo chu kỳ kế tiếp.");
    const from = `${input.startsOn}T00:00:00+07:00`, until = `${input.endsOn}T23:59:59.999+07:00`;
    const locked = db.prepare(`SELECT id, status, CASE WHEN status = 'published' THEN published_at ELSE scheduled_at END AS time
      FROM content_items WHERE customer_id = ? AND status IN ('published','scheduled')`).all(input.customerId) as Array<{ id: string; status: string; time: string | null }>;
    if (locked.some((row) => !row.time || !Number.isFinite(Date.parse(row.time)))) throw new Error("Có bài đã/chờ đăng thiếu giờ hợp lệ. Cần đối soát trước khi lập kế hoạch.");
    const anchors = locked.filter((row) => (row.status === "published" || Date.parse(row.time!) > Date.now() + 2 * 60000) && Date.parse(row.time!) >= Date.parse(from) && Date.parse(row.time!) <= Date.parse(until)) as Array<{ id: string; status: string; time: string }>;
    for (const row of previous) if (!anchors.some((entry) => entry.id === row.id) && Date.parse(row.time) > Date.now() + 2 * 60000) anchors.push(row);
    const times = buildCycleSlots(input.startsOn, input.endsOn, input.targetCount, anchors.map((row) => row.time));
    const id = existing?.id ?? crypto.randomUUID(), now = new Date().toISOString();
    if (existing) db.prepare("UPDATE publishing_cycles SET starts_on = ?, ends_on = ?, target_count = ?, version = version + 1, updated_at = ? WHERE id = ?").run(input.startsOn, input.endsOn, input.targetCount, now, id);
    else db.prepare("INSERT INTO publishing_cycles (id,customer_id,starts_on,ends_on,target_count,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
      .run(id, input.customerId, input.startsOn, input.endsOn, input.targetCount, now, now);
    db.prepare("UPDATE publishing_cycles SET duration_months = ?, repeat_origin = ? WHERE id = ?")
      .run(input.forever ? 1 : input.months ?? null, input.forever ? input.repeatOrigin ?? existing?.repeatOrigin ?? input.startsOn : null, id);
    db.prepare("DELETE FROM publishing_slots WHERE cycle_id = ?").run(id);
    const remaining = [...anchors];
    times.forEach((time, position) => {
      const index = remaining.findIndex((row) => Date.parse(row.time) === Date.parse(time));
      const linked = index < 0 ? null : remaining.splice(index, 1)[0].id;
      db.prepare("INSERT INTO publishing_slots (id,cycle_id,position,scheduled_at,content_item_id) VALUES (?,?,?,?,?)").run(crypto.randomUUID(), id, position, time, linked);
    });
    db.exec("COMMIT");
    return getCycles(db, input.customerId).find((cycle) => cycle.id === id)!;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

export function cycleDateError(db: DatabaseSync, customerId: string, postId: string, time: string): string | null {
  const cycles = getCycles(db, customerId);
  if (!cycles.length) return null;
  const own = cycles.flatMap((cycle) => cycle.slots.map((slot) => ({ cycle, slot }))).find(({ slot }) => slot.contentItemId === postId);
  if (!own) return "Bài chưa có chỗ trong kế hoạch. Chọn Brand và Sắp đều trong chu kỳ trước khi đổi lịch/duyệt.";
  const day = new Date(Date.parse(time) + 7 * 3600000).toISOString().slice(0, 10);
  if (day < own.cycle.startsOn || day > own.cycle.endsOn) return "Lịch phải nằm trong chu kỳ của bài. Chọn chu kỳ kế tiếp nếu cần chuyển kỳ.";
  if (cycles.flatMap((cycle) => cycle.slots).some((slot) => slot.id !== own.slot.id && Math.abs(Date.parse(slot.scheduledAt) - Date.parse(time)) < 4 * 3600000)) return "Lịch cách một chỗ đã giữ trong kế hoạch dưới 4 giờ.";
  return null;
}

/** Resolve exact reservations before applying the ordinary four-hour conflict rule. */
export function planCyclePostMove(db: DatabaseSync, customerId: string, postId: string, time: string, version?: number) {
  const cycles = getCycles(db, customerId);
  const cycle = cycles.find((entry) => entry.slots.some((slot) => slot.contentItemId === postId));
  if (!cycle) throw new Error("Không tìm thấy bài trong kế hoạch của Brand này. Tải lại kế hoạch.");
  if (version !== undefined && cycle.version !== version) throw new Error("Kế hoạch vừa thay đổi. Tải lại trước khi đổi lịch.");
  const source = cycle.slots.find((slot) => slot.contentItemId === postId)!;
  const target = cycle.slots.find((slot) => Date.parse(slot.scheduledAt) === Date.parse(time));
  const scheduledAt = target?.scheduledAt ?? time;
  const error = scheduleError(scheduledAt);
  if (error) throw new Error(error);
  const day = new Date(Date.parse(scheduledAt) + 7 * 3600000).toISOString().slice(0, 10);
  if (day < cycle.startsOn || day > cycle.endsOn) throw new Error("Lịch phải nằm trong chu kỳ của bài. Chọn chu kỳ kế tiếp nếu cần chuyển kỳ.");
  const ids = [postId, ...(target?.contentItemId && target.id !== source.id ? [target.contentItemId] : [])];
  for (const id of ids) {
    const post = db.prepare("SELECT status,published_at AS publishedAt FROM content_items WHERE id=? AND customer_id=?").get(id, customerId) as { status: string; publishedAt: string | null } | undefined;
    if (!post || post.publishedAt || !["pending_review","pending_client","changes_requested","approved"].includes(post.status))
      throw new Error("Chỉ đổi lịch bài chưa đăng và chưa có job chờ đăng. Tải lại kế hoạch.");
  }
  const items = [{ id: postId, scheduledAt }, ...(ids.length === 2 ? [{ id: ids[1], scheduledAt: source.scheduledAt }] : [])];
  const reserved = cycles.flatMap((entry) => entry.slots).filter((slot) => slot.id !== source.id && slot.id !== target?.id).map((slot) => slot.scheduledAt);
  const posts = db.prepare(`SELECT id,status,CASE WHEN status='published' THEN published_at ELSE scheduled_at END AS time
    FROM content_items WHERE customer_id=? AND status IN ('pending_review','pending_client','changes_requested','approved','scheduled','published')`).all(customerId) as Array<{ id: string; status: string; time: string | null }>;
  for (const post of posts) {
    if (ids.includes(post.id)) continue;
    if (!post.time && !["scheduled","published"].includes(post.status)) continue;
    if (!post.time || !Number.isFinite(Date.parse(post.time))) throw new Error("Có bài có lịch không hợp lệ. Cần đối soát trước khi đổi lịch.");
    reserved.push(post.time);
  }
  for (const item of items) {
    const conflict = scheduleError(item.scheduledAt, reserved);
    if (conflict) throw new Error(conflict);
    reserved.push(item.scheduledAt);
  }
  return { cycleId: cycle.id, version: cycle.version, source, target, items, unchanged: target?.id === source.id };
}

/** A single transaction keeps both sides of a move/swap and the cycle version together. */
export function moveCyclePostSqlite(db: DatabaseSync, customerId: string, postId: string, time: string, version?: number) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const move = planCyclePostMove(db, customerId, postId, time, version);
    if (!move.unchanged) {
      const now = new Date().toISOString();
      if (move.target) {
        db.prepare("UPDATE publishing_slots SET content_item_id=NULL WHERE id IN (?,?)").run(move.source.id, move.target.id);
        db.prepare("UPDATE publishing_slots SET content_item_id=? WHERE id=?").run(postId, move.target.id);
        db.prepare("UPDATE publishing_slots SET content_item_id=? WHERE id=?").run(move.target.contentItemId, move.source.id);
      } else db.prepare("UPDATE publishing_slots SET scheduled_at=? WHERE id=?").run(time, move.source.id);
      for (const item of move.items) db.prepare("UPDATE content_items SET scheduled_at=?,updated_at=? WHERE id=? AND customer_id=?").run(item.scheduledAt, now, item.id, customerId);
      const result = db.prepare("UPDATE publishing_cycles SET version=version+1,updated_at=? WHERE id=? AND version=?").run(now, move.cycleId, move.version);
      if (result.changes !== 1) throw new Error("Kế hoạch vừa thay đổi. Tải lại trước khi đổi lịch.");
    }
    db.exec("COMMIT");
    return move;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

/** Update the date/time of an empty slot inside a cycle while enforcing cycle bounds and 4h gap. */
export function moveEmptyCycleSlotSqlite(db: DatabaseSync, customerId: string, slotId: string, time: string, version?: number) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const cycles = getCycles(db, customerId);
    const cycle = cycles.find((entry) => entry.slots.some((slot) => slot.id === slotId));
    if (!cycle) throw new Error("Không tìm thấy chỗ trong kế hoạch của Brand này. Tải lại kế hoạch.");
    if (version !== undefined && cycle.version !== version) throw new Error("Kế hoạch vừa thay đổi. Tải lại trước khi đổi lịch.");
    const source = cycle.slots.find((slot) => slot.id === slotId)!;
    if (source.contentItemId) throw new Error("Chỗ này đã có bài viết. Tải lại kế hoạch trước khi đổi lịch.");
    const unchanged = Date.parse(source.scheduledAt) === Date.parse(time);
    if (!unchanged) {
      const timeError = scheduleError(time);
      if (timeError) throw new Error(timeError);
      const day = new Date(Date.parse(time) + 7 * 3600000).toISOString().slice(0, 10);
      if (day < cycle.startsOn || day > cycle.endsOn) throw new Error("Lịch phải nằm trong chu kỳ. Chọn chu kỳ kế tiếp nếu cần chuyển kỳ.");
      const reserved = cycles.flatMap((entry) => entry.slots).filter((slot) => slot.id !== source.id).map((slot) => slot.scheduledAt);
      const posts = db.prepare(`SELECT status,CASE WHEN status='published' THEN published_at ELSE scheduled_at END AS time
        FROM content_items WHERE customer_id=? AND status IN ('pending_review','pending_client','changes_requested','approved','scheduled','published')`).all(customerId) as Array<{ status: string; time: string | null }>;
      for (const post of posts) {
        if (!post.time && !["scheduled","published"].includes(post.status)) continue;
        if (!post.time || !Number.isFinite(Date.parse(post.time))) throw new Error("Có bài có lịch không hợp lệ. Cần đối soát trước khi đổi lịch.");
        reserved.push(post.time);
      }
      const conflict = scheduleError(time, reserved);
      if (conflict) throw new Error(conflict);
      const now = new Date().toISOString();
      const slotUpdate = db.prepare("UPDATE publishing_slots SET scheduled_at=? WHERE id=? AND cycle_id=? AND content_item_id IS NULL").run(time, source.id, cycle.id);
      if (slotUpdate.changes !== 1) throw new Error("Chỗ trong kế hoạch vừa thay đổi. Tải lại trước khi đổi lịch.");
      const cycleUpdate = db.prepare("UPDATE publishing_cycles SET version=version+1,updated_at=? WHERE id=? AND version=?").run(now, cycle.id, cycle.version);
      if (cycleUpdate.changes !== 1) throw new Error("Kế hoạch vừa thay đổi. Tải lại trước khi đổi lịch.");
    }
    db.exec("COMMIT");
    return { cycleId: cycle.id, version: cycle.version, position: source.position, unchanged };
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

/** Materialize just the current month of a perpetual plan; never create publish jobs. */
export function ensureRecurringCycle(db: DatabaseSync, customerId: string, today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)) {
  const latest = getCycles(db, customerId)[0];
  if (!latest?.repeatOrigin || latest.endsOn >= today) return;
  const origin = latest.repeatOrigin;
  const [year, month, day] = origin.split("-").map(Number);
  const [nowYear, nowMonth] = today.split("-").map(Number);
  let offset = (nowYear - year) * 12 + nowMonth - month;
  const boundary = (n: number) => {
    const last = new Date(Date.UTC(year, month + n, 0)).getUTCDate();
    return new Date(Date.UTC(year, month - 1 + n, Math.min(day, last))).toISOString().slice(0, 10);
  };
  if (boundary(offset) > today) offset--;
  const startsOn = boundary(offset), endsOn = new Date(Date.parse(boundary(offset + 1) + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
  // Original boundaries prevent Jan 31 → Feb 28 from drifting permanently to the 28th.
  saveCycle(db, { customerId, startsOn, endsOn, targetCount: latest.targetCount, forever: true, repeatOrigin: origin });
}
