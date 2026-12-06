import type { DatabaseSync } from "node:sqlite";

export type GeneratedPost = { file: string; brandSlug: string; isAi: boolean; generationRequestId?: string };
export type ContentGenerationRequest = {
  id: string;
  requestedCount: number;
  status: "submitting" | "queued" | "completed" | "failed";
  baselineFiles: string;
};

const recoveryColumns = ["last_error", "resolved_at", "resolved_by", "resolution_note"] as const;
export const GENERATION_RECONCILIATION_DELAY_MS = 2 * 60_000;

export function needsContentGenerationMigration(db: DatabaseSync): boolean {
  const columns = db.prepare("PRAGMA table_info(content_generation_requests)").all() as Array<{ name: string }>;
  return recoveryColumns.some((name) => !columns.some((column) => column.name === name));
}

export function migrateContentGeneration(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS content_generation_requests (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    requested_by TEXT NOT NULL,
    requested_count INTEGER NOT NULL CHECK (requested_count BETWEEN 1 AND 30),
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('submitting', 'queued', 'completed', 'failed')),
    baseline_files TEXT NOT NULL DEFAULT '[]',
    job_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS content_generation_customer ON content_generation_requests(customer_id, created_at DESC);`);
  const columns = db.prepare("PRAGMA table_info(content_generation_requests)").all() as Array<{ name: string }>;
  for (const name of recoveryColumns) {
    if (!columns.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE content_generation_requests ADD COLUMN ${name} TEXT NOT NULL DEFAULT '';`);
    }
  }
}

export function countCreatedPosts(request: ContentGenerationRequest, brandSlug: string, posts: GeneratedPost[]): number {
  if (request.status === "failed") return 0;
  if (request.status === "completed") return request.requestedCount;
  const baseline = new Set<string>(JSON.parse(request.baselineFiles) as string[]);
  return Math.min(request.requestedCount, new Set(posts
    .filter((post) => post.brandSlug === brandSlug && post.isAi && post.generationRequestId === request.id && !baseline.has(post.file))
    .map((post) => post.file)).size);
}

export function refreshGenerationRequests(db: DatabaseSync, customerId: string, brandSlug: string, posts: GeneratedPost[]) {
  const requests = db.prepare(`SELECT id, requested_count AS requestedCount, status, baseline_files AS baselineFiles
    FROM content_generation_requests WHERE customer_id = ? ORDER BY created_at ASC`).all(customerId) as ContentGenerationRequest[];
  let creating = 0;
  let created = 0;
  for (const request of requests) {
    const completed = countCreatedPosts(request, brandSlug, posts);
    if (request.status !== "failed" && completed >= request.requestedCount && request.status !== "completed") {
      db.prepare("UPDATE content_generation_requests SET status = 'completed', last_error = '' WHERE id = ? AND status IN ('submitting','queued')").run(request.id);
    }
    created += completed;
    if (request.status === "queued" || request.status === "submitting") creating += Math.max(0, request.requestedCount - completed);
  }
  return { creating, created };
}

export function activeGenerationRequest(db: DatabaseSync, customerId: string, brandSlug: string, posts: GeneratedPost[]) {
  const request = db.prepare(`SELECT id, requested_count AS requestedCount, status, baseline_files AS baselineFiles,
    job_id AS jobId, created_at AS createdAt, last_error AS lastError FROM content_generation_requests
    WHERE customer_id=? AND status IN ('submitting','queued') ORDER BY created_at ASC LIMIT 1`).get(customerId) as
    (ContentGenerationRequest & { jobId: string; createdAt: string; lastError: string }) | undefined;
  if (!request) return null;
  const createdAt = Date.parse(request.createdAt);
  return {
    id: request.id, requestedCount: request.requestedCount, status: request.status,
    jobId: request.jobId, createdAt: request.createdAt, created: countCreatedPosts(request, brandSlug, posts),
    needsReconciliation: Number.isFinite(createdAt) && Date.now() - createdAt >= GENERATION_RECONCILIATION_DELAY_MS,
    lastError: request.lastError,
  };
}
