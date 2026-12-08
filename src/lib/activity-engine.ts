import { statSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getApprovalServerPath, readEngineHistory } from "./approval-bridge.ts";
import { recordActivity, type ActivityInput } from "./activity-log.ts";
import type { ActivityAction, ActivityRole } from "./activity-types.ts";

const engineActions: Record<string, ActivityAction> = {
  admin_approve: "approve", customer_approve: "approve", request_edit: "request_edit", return_post: "return_post", schedule: "schedule", delete_post: "delete", recall_post: "recall", update_content: "update_content",
};

export function engineAuditOffset(): number {
  const server = getApprovalServerPath();
  try { return server ? statSync(path.join(path.dirname(server), "data", "audit.log")).size : 0; }
  catch { return 0; }
}

export async function recordContentActivity(db: DatabaseSync, input: ActivityInput, offset: number) {
  let event: Awaited<ReturnType<typeof readEngineHistory>>["events"][number] | undefined;
  try {
    const source = await readEngineHistory(offset, true);
    event = source.events.find((item) => item.actorName === input.actorName && item.file === input.postFile &&
      engineActions[item.action] === (input.action === "retry_schedule" ? "schedule" : input.action));
  } catch { /* The web record remains available when the engine audit is unavailable. */ }
  recordActivity(db, { ...input, eventKey: event?.eventKey, occurredAt: event?.occurredAt,
    source: event ? "engine" : "web", verifiedActor: true });
}

export async function importActivitySources(db: DatabaseSync): Promise<string | null> {
  try {
    const source = await readEngineHistory();
    const customers = db.prepare("SELECT javis_client_slug AS slug, business_name AS name FROM customers").all() as Array<{ slug: string; name: string }>;
    const brands = new Map(customers.map((row) => [row.slug, row.name]));
    const rows = db.prepare("SELECT javis_item_id AS file, title FROM content_items").all() as Array<{ file: string; title: string }>;
    const titles = new Map(rows.map((row) => [row.file, row.title]));
    const users = db.prepare("SELECT username, role FROM users").all() as Array<{ username: string; role: ActivityRole }>;
    const roles = new Map(users.map((row) => [row.username, row.role]));
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const event of source.events) {
        const action = engineActions[event.action];
        if (!action) continue;
        const slug = event.file.split("/")[0];
        // Legacy audit does not distinguish Admin from Mod; never infer historical roles from today's account role.
        const role = event.action === "customer_approve" ? "CUSTOMER" : event.action === "admin_approve" ? "INTERNAL"
          : ["delete_post", "recall_post"].includes(event.action) ? "ADMIN" : "UNKNOWN";
        recordActivity(db, { eventKey: event.eventKey, actorName: event.actorName, actorRole: role, action,
          brandSlug: slug, brandName: brands.get(slug) ?? slug, postFile: event.file,
          postTitle: titles.get(event.file) ?? path.basename(event.file, ".md"), detail: event.detail,
          occurredAt: event.occurredAt, source: "engine" });
      }
      for (const post of source.posts) {
        // shortcut: one creation per source file; use immutable content IDs if filenames are reused.
        recordActivity(db, { eventKey: `post-created:${post.file}`, actorName: post.creator,
          actorRole: post.isAi ? "AI" : roles.get(post.creator) ?? "UNKNOWN", action: "content_created",
          brandSlug: post.brandSlug, brandName: post.brandName, postFile: post.file, postTitle: post.title,
          occurredAt: post.createdAt || null, source: "metadata", detail: post.createdAt ? "Thông tin tác giả từ file bài nguồn." : "Có tác giả trong file bài; không có thời gian tạo gốc." });
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return source.truncated ? "Nguồn Javis lớn hơn 8 MB: đang nhập phần log gần nhất. Các sự kiện đã lưu trong lịch sử web vẫn được giữ đầy đủ." : null;
  } catch { return "Chưa đọc được log hoặc tác giả từ Javis. Lịch sử đã lưu trên web vẫn hiển thị; bấm Làm mới để thử lại."; }
}
