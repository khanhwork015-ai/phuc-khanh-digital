import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { ActivityAction, ActivityEvent, ActivityGroup, ActivityRole } from "./activity-types.ts";

export function migrateActivityLog(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS activity_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, event_key TEXT NOT NULL UNIQUE, group_key TEXT NOT NULL,
    actor_name TEXT NOT NULL, actor_role TEXT NOT NULL, action TEXT NOT NULL,
    brand_slug TEXT NOT NULL DEFAULT '', brand_name TEXT NOT NULL DEFAULT '',
    post_file TEXT NOT NULL DEFAULT '', post_title TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '',
    occurred_at TEXT, recorded_at TEXT NOT NULL, group_day TEXT NOT NULL,
    time_precision TEXT NOT NULL, source TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS activity_events_group ON activity_events(group_key, id DESC);
  CREATE INDEX IF NOT EXISTS activity_events_time ON activity_events(group_day DESC, id DESC);`);
}

export function activityTime(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  const raw = value.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00+07:00`
    : /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(raw) ? `${raw.replace(" ", "T")}+07:00` : raw;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export type ActivityInput = {
  eventKey?: string; actorName: string; actorRole: ActivityRole; action: ActivityAction;
  brandSlug?: string; brandName?: string; postFile?: string; postTitle?: string; detail?: string;
  occurredAt?: string | null; source?: string;
  verifiedActor?: boolean;
};

export function recordActivity(db: DatabaseSync, input: ActivityInput) {
  const recordedAt = new Date().toISOString();
  const occurredAt = input.occurredAt === undefined ? recordedAt : activityTime(input.occurredAt);
  const day = new Date(new Date(occurredAt ?? recordedAt).getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  const groupKey = createHash("sha256").update(JSON.stringify([
    input.actorName, input.actorRole, input.action, input.brandSlug ?? "", input.brandName ?? "", day,
  ])).digest("hex");
  const precision = !occurredAt ? "unknown" : /^\d{4}-\d{2}-\d{2}$/.test(input.occurredAt ?? "") ? "date" : "exact";
  db.prepare(`INSERT OR IGNORE INTO activity_events
    (event_key, group_key, actor_name, actor_role, action, brand_slug, brand_name, post_file, post_title, detail,
     occurred_at, recorded_at, group_day, time_precision, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    input.eventKey ?? `web:${randomUUID()}`, groupKey, input.actorName, input.actorRole, input.action,
    input.brandSlug ?? "", input.brandName ?? "", input.postFile ?? "", input.postTitle ?? "", input.detail ?? "",
    occurredAt, recordedAt, day, precision, input.source ?? "web",
  );
  if (input.verifiedActor && input.eventKey) {
    db.prepare(`UPDATE activity_events SET group_key = ?, actor_role = ?, brand_slug = ?, brand_name = ?,
      post_title = ?, detail = ? WHERE event_key = ? AND actor_role IN ('INTERNAL', 'UNKNOWN')`).run(
      groupKey, input.actorRole, input.brandSlug ?? "", input.brandName ?? "", input.postTitle ?? "", input.detail ?? "", input.eventKey,
    );
  }
}

export function listActivity(db: DatabaseSync, options: { q?: string; action?: string; page?: number; groupId?: string } = {}) {
  const page = Math.max(0, options.page ?? 0);
  if (options.groupId) {
    const total = (db.prepare("SELECT count(*) AS total FROM activity_events WHERE group_key = ?").get(options.groupId) as { total: number }).total;
    const events = db.prepare(`SELECT id, actor_name AS actorName, actor_role AS actorRole, action, brand_slug AS brandSlug,
      brand_name AS brandName, post_file AS postFile, post_title AS postTitle, detail, occurred_at AS occurredAt,
      recorded_at AS recordedAt, time_precision AS timePrecision, source FROM activity_events WHERE group_key = ?
      ORDER BY coalesce(occurred_at, recorded_at) DESC, id DESC LIMIT 20 OFFSET ?`).all(options.groupId, page * 20) as ActivityEvent[];
    return { events, total, page, pageSize: 20 };
  }
  const clauses: string[] = [];
  const args: SQLInputValue[] = [];
  if (options.action) { clauses.push("action = ?"); args.push(options.action); }
  // Match groups, then return every event in each matched group so counts stay complete.
  if (options.q) {
    clauses.push(`group_key IN (SELECT group_key FROM activity_events WHERE actor_name LIKE ? OR brand_name LIKE ? OR post_title LIKE ? OR post_file LIKE ? OR detail LIKE ?)`);
    args.push(...Array<SQLInputValue>(5).fill(`%${options.q}%`));
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const total = (db.prepare(`SELECT count(DISTINCT group_key) AS total FROM activity_events ${where}`).get(...args) as { total: number }).total;
  const groups = db.prepare(`SELECT group_key AS id, actor_name AS actorName, actor_role AS actorRole, action,
    brand_slug AS brandSlug, brand_name AS brandName, group_day AS day, count(*) AS eventCount,
    count(DISTINCT nullif(post_file, '')) AS postCount, max(coalesce(occurred_at, recorded_at)) AS latestAt,
    min(coalesce(occurred_at, recorded_at)) AS earliestAt FROM activity_events ${where}
    GROUP BY group_key ORDER BY latestAt DESC, max(id) DESC LIMIT 30 OFFSET ?`).all(...args, page * 30) as ActivityGroup[];
  return { groups, total, page, pageSize: 30 };
}
