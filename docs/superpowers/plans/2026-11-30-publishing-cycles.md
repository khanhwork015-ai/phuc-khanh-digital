# Cycle publishing implementation plan

**Goal:** Schedule one Brand by a persistent quota/period, reserve unwritten posts, and include overdue unpublished posts without auto approval.

**Design approved by user:** Per-Brand cycles with start/end dates and editable target. Durable slots span the whole cycle. Existing assignments stay stable when new posts arrive; posted/future queued items are fixed. Overdue pending/review/approved items join available future slots. No bulk-across-Brands or per-item auto button; manual edits remain guarded.

**Architecture:** Additive SQLite cycles/slots with backup before migration. Pure interval planner builds dates; web manages cycle configuration and view. The bundled Python engine applies explicit assignments under the existing process lock, mirrors SQLite and keeps permissions/4-hour publishing gates. SQLite-only QA uses the same stored plan. Expired queued jobs require confirmed cancellation before returning to approved only with valid existing approval proof, otherwise pending review; unknown attempts stay blocked.

- [x] Pure planner + additive migration tests: 10 slots in 30 days, stable partial inventory, fixed anchors, changed quotas, overlap and exhaustion.
- [x] Cycle APIs and source-safe application with permissions, reservation persistence, overdue posts and capacity warnings.
- [x] Per-Brand cycle panel: dates/quota, counters, reserved slots, apply; remove old all-Brand and per-item auto actions.
- [x] Verify tests/build/source–DB agreement/rendered UI; inspect diff and push. No production data edits in this session.

