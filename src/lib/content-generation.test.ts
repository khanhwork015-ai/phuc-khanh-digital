import assert from "node:assert/strict";
import test from "node:test";
import { countCreatedPosts, type ContentGenerationRequest } from "./content-generation.ts";

test("counts only new AI posts for the requested Brand and caps at the requested quantity", () => {
  const request: ContentGenerationRequest = {
    id: "request-1", requestedCount: 2, status: "queued", baselineFiles: JSON.stringify(["brand/old.md"]),
  };
  assert.equal(countCreatedPosts(request, "brand", [
    { file: "brand/old.md", brandSlug: "brand", isAi: true },
    { file: "brand/new-1.md", brandSlug: "brand", isAi: true },
    { file: "brand/new-2.md", brandSlug: "brand", isAi: true },
    { file: "brand/new-3.md", brandSlug: "brand", isAi: true },
    { file: "other/new.md", brandSlug: "other", isAi: true },
    { file: "brand/manual.md", brandSlug: "brand", isAi: false },
  ]), 2);
});

test("does not count an unfinished request after it has been marked failed", () => {
  const request: ContentGenerationRequest = {
    id: "request-2", requestedCount: 1, status: "failed", baselineFiles: "[]",
  };
  assert.equal(countCreatedPosts(request, "brand", [{ file: "brand/new.md", brandSlug: "brand", isAi: true }]), 0);
});
