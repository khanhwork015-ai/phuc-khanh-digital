# Review actions implementation plan

**Goal:** Thu hồi bài Chờ khách duyệt về Chờ duyệt, sửa trực tiếp tiêu đề/caption tại cổng duyệt, khôi phục cuộn popup.

**Design:** Reuse existing recall workflow and review card. Admin retains recall permission; Admin/assigned Mod/Director can edit reviewable posts, matching existing content-management permissions. Customer accounts receive no new mutations. Save explicitly, retain media/internal notes and current review status, reload preview on success. Reject stale edits and posts already approved/scheduled/published or being published. Updating a pending-customer post stamps the editor's internal approval for the new content; the customer still must approve it.

**Approach:** Extend recall rather than create another transition. Add an authenticated PATCH endpoint backed by the existing Python engine and publishing lock, rather than edit the SQLite mirror. Disable Lenis on `/review` just as on dashboard/portal/login; bound popup height and allow native overflow.

**Stack:** Next.js/React, existing SQLite mirror, Python engine, node:test/unittest. No schema changes, dependencies, deployment or commits.

## Tasks

- [x] Add failing regression tests: pending-customer recall and role/action availability; direct editing preserving notes/media/status/digest, stale/invalid/unauthorized/inflight rejection; `/review` native-scroll policy.
- [x] Extend recall's accepted status and UI actions. Keep existing cancellation/removal checks.
- [x] Add engine edit command with real web session and Fanpage access verification, locked optimistic comparison and atomic file save. Preserve internal sections and audit actor.
- [x] Add PATCH `/api/admin/content/[id]` with content-management/Fanpage checks, payload validation and engine error handling; invalidate cache and sync mirror.
- [x] Add editor to existing review card, error/busy/cancel states and immediate refresh after save. Keep customer UI read-only for direct edits.
- [x] Disable smooth scroll on review route, bound nested dialogs for small viewports.
- [x] Run node/Python suites, lint, typecheck, build, review diff and inspect UI where local tools permit.

## Review focus

- Concurrent approval/edit must not overwrite an already approved/scheduled post.
- Internal notes/history and image paths must survive caption changes.
- Edited customer-review content must pass internal digest checks while still requiring customer consent.
- Empty/oversized input, missing/expired sessions and unassigned Fanpages must fail without file changes.
- Small screens and long content must keep save/cancel reachable with native scrolling.
