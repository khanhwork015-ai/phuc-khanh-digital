import type { DatabaseSync } from "node:sqlite";

const PIN_TTL_MS = 60 * 60_000;

function isoTime(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : NaN;
}

export function isPinVerifiedUntil(value: unknown, now = Date.now()): value is string {
  return isoTime(value) > now;
}

export function sessionPinDeadline(value: unknown, expiresAt: string, now = Date.now()): string | null {
  return isPinVerifiedUntil(value, now) && isoTime(value) <= isoTime(expiresAt) ? value : null;
}

export function newPinDeadline(expiresAt: string, now = Date.now()): string | null {
  const end = Math.min(now + PIN_TTL_MS, isoTime(expiresAt));
  return end > now ? new Date(end).toISOString() : null;
}

export function needsPinSessionMigration(db: DatabaseSync): boolean {
  return !(db.prepare("PRAGMA table_info(sessions)").all() as Array<{ name: string }>).some(column => column.name === "pin_verified_until");
}

export function migratePinSessions(db: DatabaseSync) {
  if (needsPinSessionMigration(db)) db.exec("ALTER TABLE sessions ADD COLUMN pin_verified_until TEXT");
}
