import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "@/lib/password";
import { migrateFanpageAccess } from "@/lib/fanpage-access";
import { migratePublishingCycles } from "@/lib/publishing-cycles";
import { migrateActivityLog } from "@/lib/activity-log";
import { migrateContentGeneration, needsContentGenerationMigration } from "@/lib/content-generation";
import { migrateContentRequests } from "@/lib/content-requests";
import { migratePinSessions, needsPinSessionMigration } from "@/lib/pin-session";
import { migrateCustomerSourceSync } from "@/lib/customer-source-sync";
import { migrateDashboardStudio } from "@/lib/dashboard-studio";

const globalForSqlite = globalThis as unknown as {
  pkSqlite?: DatabaseSync;
};

function initSchema(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      javis_client_slug TEXT UNIQUE,
      page_id TEXT,
      full_name TEXT NOT NULL,
      business_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      fanpage_url TEXT,
      plan TEXT NOT NULL DEFAULT 'standard',
      source TEXT NOT NULL DEFAULT 'offline_contract',
      contract_status TEXT NOT NULL DEFAULT 'active',
      monthly_fee INTEGER NOT NULL DEFAULT 0,
      require_customer_approval INTEGER NOT NULL DEFAULT 1,
      require_admin_approval INTEGER NOT NULL DEFAULT 1,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      pin_hash TEXT,
      pin_enabled INTEGER NOT NULL DEFAULT 1,
      role TEXT NOT NULL DEFAULT 'CUSTOMER',
      is_active INTEGER NOT NULL DEFAULT 1,
      customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      fanpage_url TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL DEFAULT 'standard',
      status TEXT NOT NULL DEFAULT 'new',
      note TEXT,
      synced_to_javis INTEGER NOT NULL DEFAULT 0,
      converted_customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brand_assets (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      asset_type TEXT NOT NULL DEFAULT 'guideline',
      file_url TEXT,
      metadata TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_items (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      javis_item_id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      caption TEXT NOT NULL,
      media_type TEXT NOT NULL DEFAULT 'image',
      media_urls TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending_client',
      client_feedback TEXT,
      scheduled_at TEXT,
      published_at TEXT,
      published_url TEXT,
      updated_at TEXT NOT NULL
    );
  `);

  const userCols = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === "pin_hash")) {
    db.exec("ALTER TABLE users ADD COLUMN pin_hash TEXT;");
  }
  if (!userCols.some((c) => c.name === "pin_enabled")) {
    db.exec("ALTER TABLE users ADD COLUMN pin_enabled INTEGER NOT NULL DEFAULT 1;");
  }

  const customerCols = db.prepare("PRAGMA table_info(customers)").all() as Array<{ name: string }>;
  if (!customerCols.some((c) => c.name === "require_customer_approval")) {
    db.exec(`
      ALTER TABLE customers ADD COLUMN require_customer_approval INTEGER NOT NULL DEFAULT 0;
      UPDATE customers
      SET require_customer_approval = 1
      WHERE EXISTS (
        SELECT 1 FROM users
        WHERE users.role = 'CUSTOMER' AND users.is_active = 1 AND users.customer_id = customers.id
      );
    `);
  }
  if (!customerCols.some((c) => c.name === "require_admin_approval")) {
    db.exec("ALTER TABLE customers ADD COLUMN require_admin_approval INTEGER NOT NULL DEFAULT 1;");
  }

  migratePinSessions(db);
  migrateCustomerSourceSync(db);
  migrateFanpageAccess(db);
  migrateActivityLog(db);
  migratePublishingCycles(db);
  migrateContentGeneration(db);
  migrateContentRequests(db);
  if (process.env.DASHBOARD_STUDIO_ENABLED === "1") migrateDashboardStudio(db);

  const adminUsername = process.env.SEED_ADMIN_USERNAME?.trim();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (adminUsername && adminPassword) {
    const existing = db.prepare("SELECT id FROM users WHERE username = ? LIMIT 1").get(adminUsername);
    if (!existing) {
      const now = new Date().toISOString();
      db.prepare(
        "INSERT INTO users (id, username, password_hash, role, is_active, created_at, updated_at) VALUES (?, ?, ?, 'ADMIN', 1, ?, ?)",
      ).run(crypto.randomUUID(), adminUsername, hashPassword(adminPassword), now, now);
    }
  }
}

export function getSqliteDb(): DatabaseSync {
  if (!globalForSqlite.pkSqlite) {
    const dbPath = process.env.LOCAL_DB_PATH?.trim() || path.join(process.cwd(), "data", "phuckhanh.db");
    mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = new DatabaseSync(dbPath);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'users'").get() &&
        (needsPinSessionMigration(db) || needsContentGenerationMigration(db) ||
         !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'customer_source_sync'").get() ||
         !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'user_fanpage_access'").get() ||
         !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'activity_events'").get() ||
         !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'publishing_cycles'").get() ||
         !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'content_generation_requests'").get() ||
         !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'publishing_slots'").get() ||
         !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'content_requests'").get() ||
         !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'content_request_messages'").get() ||
         !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'content_request_notifications'").get() ||
         !(db.prepare("PRAGMA table_info(content_request_notifications)").all() as Array<{ name: string }>).some((column) => column.name === "failed_webhook_hash") ||
         !(db.prepare("PRAGMA table_info(publishing_cycles)").all() as Array<{ name: string }>).some((column) => column.name === "repeat_origin") ||
         (process.env.DASHBOARD_STUDIO_ENABLED === "1" && ["studio_video_targets","studio_profiles","studio_profile_versions","studio_media","studio_batches","studio_drafts","studio_jobs","studio_events","studio_discord"]
           .some((table) => !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))))) {
      const backupDir = path.join(path.dirname(dbPath), "backups");
      mkdirSync(backupDir, { recursive: true });
      db.prepare("VACUUM INTO ?").run(path.join(backupDir, `before-schema-upgrade-${Date.now()}-${crypto.randomUUID()}.sqlite`));
    }
    initSchema(db);
    globalForSqlite.pkSqlite = db;
  }
  return globalForSqlite.pkSqlite;
}
