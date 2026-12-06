import type { DatabaseSync } from "node:sqlite";
import type { ContractStatus } from "../db/types.ts";

export type CustomerSourcePayload = {
  slug: string;
  businessName: string;
  pageId?: string | null;
  contractStatus: ContractStatus;
  contractSummary?: string | null;
  notes?: string | null;
};
export type CustomerSourceChange =
  | { action: "upsert"; slug: string; customer: CustomerSourcePayload }
  | { action: "remove"; slug: string };

export const CUSTOMER_SOURCE_SYNC_WARNING = "Đã lưu thay đổi. Đồng bộ với Javis đang chờ; hệ thống sẽ thử lại khi tải dữ liệu. Không cần gửi lại thao tác.";

export function migrateCustomerSourceSync(db: DatabaseSync) {
  // No customer FK: a deletion receipt must survive the customer and its cascades.
  db.exec(`CREATE TABLE IF NOT EXISTS customer_source_sync (
    slug TEXT PRIMARY KEY,
    action TEXT NOT NULL CHECK(action IN ('upsert','remove')),
    payload TEXT NOT NULL,
    version TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`);
}

function queue(db: DatabaseSync, change: CustomerSourceChange) {
  db.prepare(`INSERT INTO customer_source_sync(slug,action,payload,version,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(slug) DO UPDATE SET
    action=excluded.action,payload=excluded.payload,version=excluded.version,updated_at=excluded.updated_at`)
    .run(change.slug, change.action, JSON.stringify(change), crypto.randomUUID(), new Date().toISOString());
}

export function queueCustomerSourceUpsert(db: DatabaseSync, customer: CustomerSourcePayload) {
  queue(db, { action: "upsert", slug: customer.slug, customer });
}

export function queueCustomerSourceRemoval(db: DatabaseSync, slug: string) {
  queue(db, { action: "remove", slug });
}

export function pendingCustomerSourceSlugs(db: DatabaseSync): Set<string> {
  return new Set((db.prepare("SELECT slug FROM customer_source_sync").all() as Array<{ slug: string }>).map(row => row.slug));
}

export function customerSourceSyncWarning(db: DatabaseSync, slug?: string | null): string | undefined {
  const pending = slug ? db.prepare("SELECT 1 FROM customer_source_sync WHERE slug=?").get(slug)
    : db.prepare("SELECT 1 FROM customer_source_sync LIMIT 1").get();
  return pending ? CUSTOMER_SOURCE_SYNC_WARNING : undefined;
}

export function drainCustomerSourceSync(db: DatabaseSync, deliver: (change: CustomerSourceChange) => boolean): { pending: number } {
  let transaction = false;
  try {
    // Synchronous filesystem delivery stays inside the writer lock. Two web
    // processes cannot replace the registry from different stale snapshots.
    db.exec("BEGIN IMMEDIATE"); transaction = true;
    const changes = db.prepare("SELECT slug,payload,version FROM customer_source_sync ORDER BY updated_at,slug").all() as
      Array<{ slug: string; payload: string; version: string }>;
    for (const row of changes) {
      try {
        if (deliver(JSON.parse(row.payload) as CustomerSourceChange)) {
          db.prepare("DELETE FROM customer_source_sync WHERE slug=? AND version=?").run(row.slug, row.version);
        }
      } catch {
        // Keep the exact durable intent. Retries replace the same slug and are
        // idempotent even if the process stopped after rename but before ACK.
      }
    }
    db.exec("COMMIT"); transaction = false;
  } catch {
    if (transaction) db.exec("ROLLBACK");
  }
  const pending = db.prepare("SELECT count(*) AS total FROM customer_source_sync").get() as { total: number };
  return { pending: pending.total };
}
