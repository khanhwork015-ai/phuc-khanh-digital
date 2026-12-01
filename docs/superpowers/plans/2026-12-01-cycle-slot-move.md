# Đổi vị trí bài trong kế hoạch chu kỳ Implementation Plan

> **For agentic workers:** Implement task-by-task in this session. Steps use checkbox syntax for tracking.

**Goal:** Let reviewers move a cycle post to an exact existing slot time, swap with its occupant (or free it if the target is empty), and remove an unposted post from its slot without deleting the post.

**Architecture:** Keep slot ownership in `publishing_slots`; the existing “Lưu lịch” request detects an exact other-slot time and delegates the atomic move/swap to the approval engine. Add a cycle action for removing an eligible post from its slot. Engine source writes and SQLite mirror updates run under the existing publishing lock; SQLite-only mode uses a transaction.

**Tech Stack:** Next.js/TypeScript, SQLite, Python approval engine, Node test runner, Python `unittest`, Playwright for rendered UI checks.

**Spec:** `docs/superpowers/specs/2026-12-01-cycle-slot-move-design.md`

## Delivered scope and verification — 2026-12-01

- [x] Add visible “Đổi lịch” controls and keep “Đổi bài” discoverable with an explanation when no reserve posts exist.
- [x] Support occupied-slot swaps, empty-slot moves and arbitrary in-cycle schedule changes through both the cycle panel and the existing manual save.
- [x] Preserve review state/evidence; enforce Brand/session access, cycle versions, protected publish states and four-hour spacing; roll back source files and SQLite on failure.
- [x] Verify 78 Node tests, 66 Python tests, lint, typecheck, an isolated production build and desktop/mobile browser flows against a temporary database. Verify Vietnamese schedule interpretation with the browser set to a US timezone.
- [ ] Slot removal is outside this correction and remains a follow-up. The original tasks below also describe that deferred operation; they are not all marked complete.

## Global Constraints

- Current implementation scope (01/12/2026): visible per-post schedule controls and working exact-slot/manual schedule changes; slot removal remains a separate follow-up.
- Reuse `publishing-cycles.ts` for tested SQLite planning/mutations, route both manual saves and the cycle-panel move action through `cycle-actions.ts`, and mirror the operation under the Python publishing lock.
- Verify occupied/empty/manual moves, preserved statuses/approvals, stale versions, Brand/session access, live-job rejection, and rollback; then run Node/Python suites, lint, typecheck, build and desktop/mobile UI checks.

- Keep content and approval status unchanged when moving or removing a post.
- Never move a published post or alter a post with an active/queued publish job.
- A removed post stays in `content_items`; only its slot assignment and scheduled time are cleared.
- Moving to an exact occupied slot swaps both post-to-slot links and dates; moving to an empty slot leaves the previous slot empty.
- Keep existing cycle, Brand, permission, stale-version and 4-hour checks for other schedule changes.
- Do not create or update Facebook publish jobs during slot edits.

## Review Focus

- A requested time equals the post's current slot: normal save stays idempotent and must not make a duplicate assignment.
- A requested time is in another cycle or Brand: reject rather than moving a link across plans.
- A source or target post is `scheduled`/`published`, or has an in-flight publish marker: reject without changing source or SQLite.
- A source post is `changes_requested`, or the other occupant is `pending_client`: preserve both exact states and approval metadata while exchanging slots.
- The source mirror write fails after the first file is changed: restore all original files and leave SQLite unchanged.

---

### Task 1: Engine operations for slot move/swap and removal

**Files:**
- Modify: `tools/approval-ui/cycle_schedule.py`
- Modify: `tools/approval-ui/server.py`
- Test: `tools/approval-ui/test_cycle_schedule.py`

**Interfaces:**
- Add CLI `--move-cycle-post` with JSON input `{ "contentItemId": string, "scheduledAt": string }`; return `{ ok, mirrorUpdated, scheduledAt?, message?, error? }`.
- Add CLI `--remove-cycle-post` with JSON input `{ "cycleId": string, "slotId": string, "version": number }`; return `{ ok, mirrorUpdated, error? }`.
- Move resolves the current linked slot and an exact target slot in the same cycle. Same-slot saves are idempotent; empty target moves; occupied movable target swaps.

- [ ] **Step 1: Write failing engine tests** for occupied-slot swap (including `changes_requested` and `pending_client`, with unchanged approval fields), empty-slot move, current-slot no-op, slot removal retaining the post, and rejection of scheduled/published or stale/cross-cycle cases.
- [ ] **Step 2: Run `python tools/approval-ui/test_cycle_schedule.py`** and verify the new cases fail for the missing CLI operations.
- [ ] **Step 3: Implement locked, transactional CLI operations**; update both source frontmatter files and SQLite in one operation for swaps, and clear only the link plus schedule metadata for removal. Preserve rollback of every changed file and do not cancel or create jobs.
- [ ] **Step 4: Run `python tools/approval-ui/test_cycle_schedule.py`** and verify every new test passes.

### Task 2: Connect schedule saves and cycle removal to the engine

**Files:**
- Modify: `src/lib/approval-bridge.ts`
- Modify: `src/lib/cycle-actions.ts`
- Modify: `src/lib/content-scheduling.ts`
- Modify: `src/app/api/review/cycles/route.ts`
- Test: `src/lib/cycle-actions.test.ts`

**Interfaces:**
- Add `moveBridgeCyclePost(input: { contentItemId: string; scheduledAt: string; actor: string })` and `removeBridgeCyclePost(input: { cycleId: string; slotId: string; version: number; actor: string })`.
- Add a `remove` action to `POST /api/review/cycles`, guarded by existing `requireContentManageApi`, Brand access, and `canEditCustomer` checks.
- Before normal cycle date rejection, route exact times belonging to another slot through the move operation; normal arbitrary in-cycle schedule changes keep existing validation.

- [ ] **Step 1: Add failing Node tests** for exact-slot move dispatch and atomic SQLite-only empty move/swap/removal, including the five Review Focus cases owned by this layer.
- [ ] **Step 2: Run the focused Node tests** and verify they fail on the unimplemented cycle operations/guards.
- [ ] **Step 3: Implement bridge wrappers and cycle actions**; increment cycle version on successful mutations, return refreshed cycle/available-post data, and preserve `recordActivity` behavior.
- [ ] **Step 4: Integrate exact-slot requests into `scheduleContent`** without changing non-slot schedule handling or its existing 4-hour/cycle checks.
- [ ] **Step 5: Run the focused Node tests** and verify they pass.

### Task 3: Add the “Gỡ khỏi slot” control

**Files:**
- Modify: `src/components/review/CyclePlanPanel.tsx`

**Interfaces:**
- Add a per-row “Gỡ khỏi slot” action for future occupied slots whose status is `pending_review`, `pending_client`, `changes_requested`, or `approved`.
- Submit the selected cycle ID, slot ID, and cycle version; refresh the local cycle and available-post list only after API success.

- [ ] **Step 1: Add the button and busy/error handling** using the existing cycle panel button/message patterns; keep “Đi đến” and “Đổi bài” behavior intact.
- [ ] **Step 2: Run `npm run lint` and `npm run typecheck`** to check JSX, API payload and state typing.
- [ ] **Step 3: Render the reviewed cycle panel at desktop and mobile sizes**; verify the remove control is visible only for eligible future posts and works without deleting the content record.

### Task 4: Verify the complete change

**Files:**
- Verify: all files above; no additional production file expected unless an existing test requires it.

- [ ] **Step 1: Run `python tools/approval-ui/test_cycle_schedule.py`**.
- [ ] **Step 2: Run `npm test`, `npm run lint`, `npm run typecheck`, and `npm run build`**.
- [ ] **Step 3: Review `git diff --check`, the complete diff, final source/SQLite consistency tests, and working-tree status.**
