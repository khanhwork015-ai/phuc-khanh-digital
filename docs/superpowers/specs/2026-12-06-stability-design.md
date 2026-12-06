# Stability and recovery design

## Intent and scope

Implement the ten findings from the 2026-12-06 read-only audit. The operator asked for the most reliable practical upgrade and delegated routine implementation decisions. Preserve Next.js, React, SQLite, Python, current customer data, existing role/Brand rules and the unrelated FanpageLinksPanel working-tree edit. Work in the isolated checkout; do not deploy, touch live databases/engines/webhooks, install packages, commit or push.

## Approaches and decision

- Patch each UI symptom: small initially, but leaves the session/source/job consistency defects.
- Strengthen existing shared boundaries and persist recovery state: chosen by the implementing agent under the operator's autonomous-work preference. Reuse current libraries and SQLite; add only the state needed to survive the observed failures.
- Replace the scheduler/database/application architecture: unnecessary and outside this repair scope.

## Acceptance criteria

1. Every session-protected API requires a current server-side PIN verification. Password-only sessions can use auth/me, auth/pin and logout, but cannot access business APIs. Dashboard server pages return no business content before PIN; dashboard/review render only the PIN shell until verified, then refresh server content. Python web mutation gates enforce the same rule. Automatic publishing workers retain their existing approval/publish-token authentication.
2. Sessions have nullable `pin_verified_until` in UTC ISO format. PIN verification/creation sets a 10-minute verification window, bounded by session expiry. Expired/missing/malformed values fail closed. The UI locks again at expiry and can unlock without a login loop. Existing sessions must verify PIN after migration. Migration backs up an existing DB before schema changes.
3. Before canceling a job, persist a cancellation intent in source metadata, mirrored as a visible reconciliation warning; if this cannot be persisted, do not send the RPC. Publication preparation rejects a pending cancellation intent, including after a crash. After a confirmed cancellation, persist its safe checkpoint before proceeding. Rollback never restores metadata for a canceled job. If the process dies between the external ACK and its receipt/checkpoint, retain a visibly uncertain, blocked state; do not claim atomicity between Javis, files and SQLite. All publication attempts enforce the four-hour gap and uncertain-result checks, including legacy `publish_force_now` metadata.
4. Scheduler delivery returns `outcome: accepted | rejected | unknown` alongside the existing ok/id/error contract. Only an accepted receipt with an ID is accepted. Timeout, transport errors, 5xx, malformed/ID-less replies are unknown. Unknown delivery retains the same request ID and does not advertise a blind retry.
5. New generated posts carry `generation_request_id`; engine history exposes `generationRequestId`. A request counts only its own files, deduplicated and bounded by its requested count. Historical completed requests retain their completed count; uncorrelated active legacy requests require reconciliation rather than guessing.
6. Recovery does not assume an undocumented scheduler status API. An ADMIN-only `resolve_stopped` action requires the exact request/customer, expected status/job ID, a reason and explicit acknowledgement that the old work was checked and stopped/not accepted. It is unavailable for the first two minutes, records actor/time/reason, and rejects stale state. Acceptance updates use a conditional state transition so they cannot revive a resolved request. No automatic expiry or resubmission of uncertain work.
7. A non-empty Javis customer slug cannot be changed or cleared through ordinary edits. A customer without a slug can bind one once. UI and server enforce this; no automatic folder rename or identity migration.
8. Customer source changes use a durable SQLite outbox (`customer_source_sync`) written in the same transaction as customer/Lead changes. It includes deletion tombstones without a customer foreign key. Source writes use a same-directory temporary file and atomic rename. Drain serializes web writers with BEGIN IMMEDIATE and acknowledges only the matching version. Pending slugs are excluded from source-to-DB overwrite/recreation. Successful SQL changes return the saved entity plus a safe sync warning if the source is pending.
9. Lead conversion rechecks the converted marker inside BEGIN IMMEDIATE. SQL failure rolls back customer, Lead and outbox together. Source delivery occurs after commit and cannot cause a false rollback or failed-save response.
10. Sync POST supports an empty local-sync trigger and bounded validated UUID `syncedLeadIds`; ACK is idempotent, persisted before the local sync, and not undone by a source read failure. Unknown nonempty payload fields are rejected explicitly and documentation describes the actual contract.
11. The shared confirmation modal uses native modal behavior, contains Tab/Shift+Tab, blocks background interaction, preserves destructive confirmation, and restores focus on close/unmount. Keep the existing visual system.

## Ownership and interfaces

- Main: `auth.ts`, `api-auth.ts`, auth routes/UI/layout props, `pin-session.ts` and tests, `sqlite.ts` integration/backup, shared fixture adaptation, `ConfirmDialog.tsx`, integration and final checks.
- Publishing agent: `server.py`, `cycle_schedule.py` and related Python tests. Own `create_javis_job` delivery outcome. Do not edit Node bridge/generation files.
- Generation agent: generation library/API/UI/tests, `approval-bridge.ts`, `queue_content.py`, `history_source.py` and their tests. Export `needsContentGenerationMigration(db)` for the main schema backup gate. Own audit types only if needed for reconciliation.
- Data agent: customer/Lead/sync routes and UI, `customer-source-sync.ts` with `migrateCustomerSourceSync(db)`, `javis-fs.ts` source sync hook/writers, dedicated tests and sync guide. Main registers the migration and backup gate; data agent does not edit `sqlite.ts`.

No concurrent writers to the same file. Session fixtures representing an unlocked user must explicitly provide a future `pinVerifiedUntil`; password-only test fixtures must not.

## Validation and release boundary

Write meaningful regression tests first and observe their expected failure before changing product code. Use in-memory databases, temporary source trees and fake transports; do not load `.env.local` or run real publishing, scheduling, notifications or payment integrations. Run targeted tests, then full Node and Python suites, lint, independent typecheck and production build. Test old-schema migration/preservation, PIN allow/deny and expiry, recovery conflicts and partial cancellations. Inspect desktop/mobile browser journeys and modal keyboard behavior using a seeded QA DB in this worktree only.

Use independent read-only review after implementation, resolve material findings and rerun affected checks. Final evidence identifies HEAD plus the working-tree diff. Production rollout requires a separate authorized step with a DB backup, previous artifact and rollback procedure; this task prepares local code and a rollout note only.
