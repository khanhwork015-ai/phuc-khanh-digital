# Customer content editing implementation plan

Goal: allow assigned customers to save edits safely before approval.
Architecture: share the validated update handler between separate admin/customer routes; keep canonical file writes and locking in the engine. Reuse the existing React editor.
Tech stack: Next.js, React, SQLite, Python. No new dependencies or schema changes.
Spec: ../specs/2026-12-02-customer-content-edit-design.md

- [x] Add failing engine and route tests for customer saves, ownership, status restrictions, conflict handling and internal approval preservation.
- [x] Share update API logic with explicit audience checks; allow customer editing in the engine only at customer review.
- [x] Connect the portal editor using canonical status rather than translated display labels; reload after saves/conflicts while retaining drafts on failure.
- [x] Run TypeScript tests, Python tests, typecheck, lint and production build; review the final diff.
