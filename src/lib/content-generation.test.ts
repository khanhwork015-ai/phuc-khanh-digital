import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import * as generation from "./content-generation.ts";
import { countCreatedPosts, migrateContentGeneration, refreshGenerationRequests, type ContentGenerationRequest } from "./content-generation.ts";

test("counts only new AI posts for the requested Brand and caps at the requested quantity", () => {
  const request: ContentGenerationRequest = {
    id: "request-1", requestedCount: 2, status: "queued", baselineFiles: JSON.stringify(["brand/old.md"]),
  };
  assert.equal(countCreatedPosts(request, "brand", [
    { file: "brand/old.md", brandSlug: "brand", isAi: true, generationRequestId: "request-1" },
    { file: "brand/new-1.md", brandSlug: "brand", isAi: true, generationRequestId: "request-1" },
    { file: "brand/new-1.md", brandSlug: "brand", isAi: true, generationRequestId: "request-1" },
    { file: "brand/new-2.md", brandSlug: "brand", isAi: true, generationRequestId: "request-1" },
    { file: "brand/new-3.md", brandSlug: "brand", isAi: true, generationRequestId: "request-1" },
    { file: "other/new.md", brandSlug: "other", isAi: true, generationRequestId: "request-1" },
    { file: "brand/manual.md", brandSlug: "brand", isAi: false, generationRequestId: "request-1" },
  ]), 2);
});

test("does not attribute another AI job or uncorrelated legacy files to this request", () => {
  const request: ContentGenerationRequest = { id: "mine", requestedCount: 2, status: "queued", baselineFiles: "[]" };
  assert.equal(countCreatedPosts(request, "brand", [
    { file: "brand/another-job.md", brandSlug: "brand", isAi: true, generationRequestId: "other" },
    { file: "brand/legacy.md", brandSlug: "brand", isAi: true },
  ]), 0);
});

test("historical completed requests keep their recorded count without guessing from remaining files", () => {
  const request: ContentGenerationRequest = { id: "legacy", requestedCount: 3, status: "completed", baselineFiles: "[]" };
  assert.equal(countCreatedPosts(request, "brand", []), 3);
});

test("refresh keeps an uncorrelated active request blocked instead of completing it from unrelated work", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE customers(id TEXT PRIMARY KEY); INSERT INTO customers VALUES('brand');");
    migrateContentGeneration(db);
    db.prepare(`INSERT INTO content_generation_requests(id,customer_id,requested_by,requested_count,status,created_at)
      VALUES ('mine','brand','admin',2,'submitting','2000-01-01T00:00:00.000Z')`).run();
    const counts = refreshGenerationRequests(db, "brand", "brand", [
      { file: "brand/unrelated-1.md", brandSlug: "brand", isAi: true, generationRequestId: "other" },
      { file: "brand/unrelated-2.md", brandSlug: "brand", isAi: true },
    ]);
    assert.equal(counts.created, 0);
    assert.equal(counts.creating, 2);
    assert.equal(db.prepare("SELECT status FROM content_generation_requests WHERE id='mine'").get()?.status, "submitting");
  } finally { db.close(); }
});

test("generation migration is detectable, additive and preserves old requests", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE customers(id TEXT PRIMARY KEY); INSERT INTO customers VALUES('brand');
      CREATE TABLE content_generation_requests (
        id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), requested_by TEXT NOT NULL,
        requested_count INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
        baseline_files TEXT NOT NULL DEFAULT '[]', job_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
      INSERT INTO content_generation_requests(id,customer_id,requested_by,requested_count,status,created_at)
        VALUES('legacy','brand','admin',2,'queued','2026-01-01T00:00:00.000Z');`);
    const needsMigration = Reflect.get(generation, "needsContentGenerationMigration") as ((db: DatabaseSync) => boolean) | undefined;
    assert.equal(typeof needsMigration, "function", "schema backup gate must detect missing recovery columns");
    assert.equal(needsMigration!(db), true);
    migrateContentGeneration(db);
    assert.equal(needsMigration!(db), false);
    assert.equal(db.prepare("SELECT status FROM content_generation_requests WHERE id='legacy'").get()?.status, "queued");
    assert.equal(db.prepare("SELECT resolution_note FROM content_generation_requests WHERE id='legacy'").get()?.resolution_note, "");
    migrateContentGeneration(db);
    assert.equal(db.prepare("SELECT count(*) AS count FROM content_generation_requests").get()?.count, 1);
  } finally { db.close(); }
});

test("does not count an unfinished request after it has been marked failed", () => {
  const request: ContentGenerationRequest = {
    id: "request-2", requestedCount: 1, status: "failed", baselineFiles: "[]",
  };
  assert.equal(countCreatedPosts(request, "brand", [{ file: "brand/new.md", brandSlug: "brand", isAi: true }]), 0);
});
