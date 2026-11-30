# Bulk auto scheduling implementation plan

**Goal:** Fix single auto scheduling and add bulk scheduling without approving or publishing posts.

**Architecture:** Source markdown is authoritative whenever an approval engine is configured. Single and bulk requests share one scheduling service, and engine workers share one process lock. SQLite-only mode uses one immediate transaction. Both read the same posting-window policy.

**Scope:** Eligible pending-review, pending-customer and approved posts in the selected Brand or all visible Brands. Preserve published/scheduled posts, actual publication times, permissions and approval state. Four-hour minimum is per Fanpage; different Fanpages may share a slot. Default trial windows: 12:00 and 20:00 Vietnam time, subject to Brand-specific configured hours. No promise of increased reach.

- [x] Reproduce engine-only configuration and slot-allocation failures with tests; add bulk authorization, collision and concurrency fixtures.
- [x] Add a shared window policy and atomic bulk planner; use it for single auto, bulk and delayed-job spacing.
- [x] Replace duplicate web slot calculation with one service, add scoped bulk API/button and clear error handling.
- [x] Run web/Python tests, typecheck, lint, isolated production build and rendered QA; inspect diff and push relevant changes.

**Checks:** Unknown published timestamps and ambiguous workers block allocation. Invalid hours and exhausted horizon fail clearly. Repeated or concurrent requests never allocate within four hours on the same page. Scheduling never grants approval or creates a publishing job. Engine errors never silently fall back to a database-only success.
