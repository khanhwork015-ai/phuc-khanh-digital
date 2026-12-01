# Customer content editing

Customers can edit the title and caption of their assigned posts while waiting for customer approval, then explicitly save and approve separately. Reuse the existing editor and canonical engine update rather than storing a portal-only copy. No dependencies, schema changes, publishing or access configuration changes.

Both HTTP and engine boundaries verify the active customer and assigned Fanpage. The engine checks current status and publishing markers under the existing publishing lock and compares the original title/caption/status to prevent overwrites. Preserve the internal approver, refresh the content digest, clear customer approval, and record the editor. Refresh the portal after saving; keep the draft on failure and allow refreshing stale data without silently replacing the draft.

Approaches: reuse the canonical update flow (chosen to preserve synchronization); updating only SQLite would diverge from publishing; sending a revision request would not meet self-service editing.
