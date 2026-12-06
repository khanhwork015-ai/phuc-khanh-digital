# Stability and recovery Implementation Plan

> Execution: main agent integrates independent owned subtasks, followed by read-only cross-review. No commits, pushes or deployment are authorized by this plan.

**Goal:** Fix the ten demonstrated audit findings while preserving current workflows and data.

**Architecture:** Strengthen existing guards and state transitions. Reuse SQLite for PIN verification and customer-source retry state, existing Python locking/checkpoints, and native dialog behavior.

**Tech Stack:** Existing Next.js 15 / React 19 / TypeScript / node:sqlite / Python stdlib. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-06-stability-design.md`

## Global constraints

- Isolated worktree only; preserve the unrelated FanpageLinksPanel edit unchanged.
- No live credentials, data, runtime engine, notification, schedule or publishing calls in tests.
- Sessions: nullable UTC ISO `pin_verified_until`, 10 minutes bounded by session expiry.
- Scheduler outcome: `accepted | rejected | unknown`. Canonical post correlation: `generation_request_id` / `generationRequestId`.
- Customer source outbox table: `customer_source_sync`; no foreign key that removes deletion tombstones.
- No blanket auto-retry for unknown outcomes; no undocumented scheduler endpoints.

## Review focus

1. Missing/malformed/expired PIN verification must deny APIs and Python mutations without breaking auth recovery.
2. Source/SQL failures after an irreversible external action must preserve the successful action's checkpoint.
3. Crash/timeout and stale reconciliation must not queue duplicate work or revive a closed request.
4. Two processes and legacy schemas must preserve data, pending source writes and migration backups.
5. Shared UI consumers must handle pending sync, locked slugs, PIN expiry and modal keyboard focus correctly.

## Task 1 — PIN boundary and schema integration (main)

Files: new `src/lib/pin-session.ts`/tests and auth-route tests; modify auth/API guards, PIN route, PinGateOverlay, dashboard/review props and `src/db/sqlite.ts`.

- [x] Add tests proving password-only/expired sessions are denied and verified sessions are allowed; migrate an old session table without data loss and bound verification by session expiry.
- [x] Run the targeted tests and record expected failure.
- [x] Implement the shared server verification and UI expiry behavior; register new data/generation migrations and backup predicates after their interfaces land.
- [x] Run targeted auth tests and allow/deny browser journeys with a QA DB.

## Task 2 — Publishing checkpoints and delivery outcomes (publishing agent)

Files: `tools/approval-ui/server.py`, `cycle_schedule.py`, owned publishing/cycle/runtime fixture tests.

- [x] Write failing tests: partial cancel, later write/SQL/audit failure, retry, legacy force flag and Python missing/expired PIN.
- [x] Reuse calendar cancellation checkpoints; enforce publish invariants unconditionally; add scheduler outcomes while preserving existing callers.
- [x] Run the affected Python tests, including positive mutation and automatic-worker paths.

## Task 3 — Correlated generation and controlled recovery (generation agent)

Files: generation library/API/UI/tests, bridge, queue/history helpers and their tests.

- [x] Add failing tests for accepted-but-lost response, same-ID retry, stale/unauthorized recovery, two-minute race protection, correct file correlation and legacy requests.
- [x] Add additive migration and `needsContentGenerationMigration(db)`; implement explicit delivery outcome and safe state transitions.
- [x] Add ADMIN reconciliation UI with required reason/acknowledgement and no implicit cancellation claims.
- [x] Run affected Node/Python tests; verify no undocumented scheduler API is called.

## Task 4 — Customer source durability and ACK (data agent)

Files: customer/Lead/sync routes, CustomersClient/LeadsClient, new customer-source-sync helper/tests, javis-fs, sync guide.

- [x] Add failing tests for locked slug, source I/O failure, pending overwrite protection, deletion tombstone, concurrent conversion and ACK contract.
- [x] Implement transactional source outbox, atomic registry writes and safe drain; expose saved-plus-pending results in UI.
- [x] Implement validated idempotent ACK and truthful documentation.
- [x] Run affected tests with temporary sources and in-memory SQLite.

## Task 5 — Shared confirmation dialog (main)

Files: `src/components/ui/ConfirmDialog.tsx`, browser fixture checks.

- [x] Reproduce Tab escape on the unchanged dialog in the seeded QA browser flow (baseline already recorded by the audit).
- [x] Use native modal behavior; preserve all confirmation fields and busy/escape rules; restore focus on unmount.
- [x] Verify Tab/Shift+Tab, Escape, focus restoration and mobile layout across representative shared consumers.

## Task 6 — Integration, review and final validation (main)

- [x] Inspect complete diff and resolve shared contracts; verify unrelated edit hashes.
- [x] Run full Node/Python suites, lint, independent typecheck and production build against the actual worktree.
- [x] Run QA browser positive/negative auth and affected UI journeys; stop owned test processes.
- [x] Obtain independent read-only cross-review; fix material findings and rerun affected checks.
- [x] Save local verification/rollout notes and report exact implementation state, residual external-scheduler limits and unrun production checks.

## Local execution result — 2026-12-06

- Base HEAD: `4c7a32e3f6d2efb135960414cb3cd8b46b4c5eff`, branch `codex/stability-20261206`, plus the working-tree changes. No commit, push or deployment performed.
- Final full Node suite: 144/144 passed. Full Python suite: 135 passed using the existing bundled runtime (default Python lacks PIL). Lint, independent typecheck, production build and diff checks passed.
- Edge/Chromium headless: ten groups of local QA journeys passed at 1440px and 390px, with no browser runtime errors. Temporary SQLite and fake generation responses only; no live scheduler, publishing or notifications.
- Independent read-only reviews covered auth/schema/modal, data/generation and Python publishing. Findings were corrected and affected checks repeated: PIN reset invalidation, recall/delete and queue Python guards, audit visibility, terminal generation IDs and pre-dispatch retry recovery.
- Unrelated FanpageLinksPanel content matches the original checkout SHA-256 exactly.
- Saved user-facing verification/rollout notes as `outputs/phuc-khanh-stability-2026-12-06.html` and `outputs/phuc-khanh-stability-verification.txt` in the chat workspace, including the source manifest and build identity. Production/Javis/Facebook, physical mobile devices, Safari and production load remain untested.
- Rollout remains separate: back up DB and Fanpage sources, retain the stable artifact/runtime, update web and Python together, run authorized safe smoke checks, and reconcile external outcomes before retrying. Code rollback cannot undo external actions or new database writes.
