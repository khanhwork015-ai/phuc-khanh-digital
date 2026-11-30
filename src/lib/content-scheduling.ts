import { getSqliteDb } from "@/db/sqlite";
import type { SessionUser } from "@/lib/auth";
import { canAccessCustomer } from "@/lib/fanpage-access";
import { getApprovalServerPath, setBridgeSchedule, setBridgeSchedules } from "@/lib/approval-bridge";
import { recordActivity } from "@/lib/activity-log";
import { formatVietnamSchedule, parseVietnamSchedule, pickAutoSlot } from "@/lib/auto-schedule";
import { scheduleError } from "@/lib/publish-policy";

type Row = { id: string; title: string; customerId: string; file: string; status: string; brandName: string; brandSlug: string | null };
type Item = { id: string; scheduledAt: string };
type Result = { ok: true; items: Item[]; message: string } | { ok: false; status: number; message: string };
const eligible = ["pending_review", "pending_client", "approved"];

/** The canonical engine owns file locking; SQLite-only mode owns one immediate transaction. */
export async function scheduleContent(ids: string[], actor: SessionUser, manual?: string): Promise<Result> {
  const db = getSqliteDb();
  const unique = [...new Set(ids)];
  function loadRows(): Row[] {
    return unique.map((id) => {
      const row = db.prepare(`SELECT ci.id, ci.title, ci.customer_id AS customerId, ci.javis_item_id AS file, ci.status,
        c.business_name AS brandName, c.javis_client_slug AS brandSlug FROM content_items ci JOIN customers c ON c.id = ci.customer_id WHERE ci.id = ?`).get(id) as Row | undefined;
      if (!row || !canAccessCustomer(actor, row.customerId)) throw Object.assign(new Error("Không tìm thấy bài viết được cấp quyền."), { status: 404 });
      if (!eligible.includes(row.status)) throw Object.assign(new Error("Chỉ sắp lịch cho bài chờ duyệt hoặc đã duyệt nhưng chưa hẹn đăng. Tải lại danh sách."), { status: 409 });
      return row;
    });
  }
  function save(rows: Row[], items: Item[], writeDates = true) {
    const now = new Date().toISOString();
    for (const item of items) {
      const row = rows.find((entry) => entry.id === item.id)!;
      if (writeDates) db.prepare("UPDATE content_items SET scheduled_at = ?, updated_at = ? WHERE id = ?").run(item.scheduledAt, now, item.id);
      recordActivity(db, { actorName: actor.username, actorRole: actor.role, action: "schedule", brandSlug: row.brandSlug ?? "", brandName: row.brandName,
        postFile: row.file, postTitle: row.title, detail: `${manual ? "Đặt lịch thủ công" : unique.length > 1 ? "Tự sắp lịch tất cả" : "Tự sắp lịch"}: ${formatVietnamSchedule(new Date(item.scheduledAt))} · tối thiểu 4 giờ/Fanpage` });
    }
  }
  let inTransaction = false;
  try {
    const rows = loadRows();
    if (manual && !Number.isFinite(parseVietnamSchedule(manual).getTime())) return { ok: false, status: 400, message: "Định dạng ngày giờ không hợp lệ." };
    const engine = getApprovalServerPath();
    if (!engine && (process.env.JAVIS_APPROVAL_SERVER?.trim() || process.env.JAVIS_FANPAGES_DIR?.trim())) {
      return { ok: false, status: 503, message: "Không tìm thấy engine đã cấu hình. Không lưu lịch tạm để tránh bị đồng bộ đè lại." };
    }
    let items: Item[];
    if (engine) {
      if (manual) {
        const date = parseVietnamSchedule(manual);
        const error = scheduleError(Number.isFinite(date.getTime()) ? date.toISOString() : null);
        if (error) return { ok: false, status: 409, message: error };
        const result = await setBridgeSchedule(rows[0].file, formatVietnamSchedule(date), actor.username);
        if (!result.ok) return { ok: false, status: 409, message: result.error || "Không đổi được lịch nguồn." };
        if (!result.mirrorUpdated) throw new Error("Engine chưa đồng bộ lịch về web. Cần cập nhật đúng phiên bản engine.");
        if (!result.scheduledAt || scheduleError(result.scheduledAt)) throw new Error("Engine chưa trả lịch hợp lệ. Cần cập nhật engine cùng phiên bản web.");
        items = [{ id: rows[0].id, scheduledAt: new Date(result.scheduledAt).toISOString() }];
      } else {
        // Single and bulk use the exact same planner, including canonical published timestamps.
        const result = unique.length === 1
          ? await setBridgeSchedule(rows[0].file, "auto", actor.username).then((one) => ({ ...one, items: one.scheduledAt ? [{ file: rows[0].file, scheduledAt: one.scheduledAt }] : [] }))
          : await setBridgeSchedules(rows.map((row) => row.file), actor.username);
        if (!result.ok) return { ok: false, status: 409, message: result.error || "Không sắp được lịch nguồn." };
        if (!result.mirrorUpdated) throw new Error("Engine chưa đồng bộ lịch về web. Cần cập nhật đúng phiên bản engine.");
        items = rows.map((row) => {
          const found = result.items?.find((item) => item.file === row.file);
          if (!found || scheduleError(found.scheduledAt)) throw new Error("Engine chưa trả đủ lịch hợp lệ. Tải lại danh sách và cập nhật engine cùng phiên bản web.");
          return { id: row.id, scheduledAt: new Date(found.scheduledAt).toISOString() };
        });
      }
      db.exec("BEGIN IMMEDIATE"); inTransaction = true;
      save(rows, items, false);
    } else {
      db.exec("BEGIN IMMEDIATE"); inTransaction = true;
      const current = loadRows();
      const occupied = new Map<string, string[]>();
      for (const row of current) {
        if (occupied.has(row.customerId)) continue;
        const anchors = db.prepare(`SELECT id, status, CASE WHEN status = 'published' THEN published_at ELSE scheduled_at END AS time
          FROM content_items WHERE customer_id = ? AND status IN ('pending_review','pending_client','approved','scheduled','published')`)
          .all(row.customerId) as Array<{ id: string; status: string; time: string | null }>;
        const times: string[] = [];
        for (const anchor of anchors) {
          if (unique.includes(anchor.id)) continue;
          if (!anchor.time) {
            if (["published", "scheduled"].includes(anchor.status)) throw new Error("Có bài đã/chờ đăng thiếu giờ hợp lệ. Cần đối soát trước khi xếp lịch.");
            continue;
          }
          if (!Number.isFinite(Date.parse(anchor.time))) throw new Error("Có lịch/giờ đăng thực tế không hợp lệ. Cần đối soát.");
          times.push(anchor.time);
        }
        occupied.set(row.customerId, times);
      }
      items = current.map((row) => {
        const times = occupied.get(row.customerId)!;
        const candidate = manual ? parseVietnamSchedule(manual).toISOString() : pickAutoSlot(times);
        const error = scheduleError(candidate, times);
        if (error) throw new Error(error);
        times.push(candidate);
        return { id: row.id, scheduledAt: candidate };
      });
      save(current, items);
    }
    db.exec("COMMIT"); inTransaction = false;
    return { ok: true, items, message: items.length === 1 ? `Đã đặt lịch ${formatVietnamSchedule(new Date(items[0].scheduledAt))} (giờ Việt Nam).` : `Đã sắp lịch ${items.length} bài, cách ít nhất 4 giờ trên từng Fanpage. Chưa duyệt hoặc đăng bài.` };
  } catch (error) {
    if (inTransaction) db.exec("ROLLBACK");
    const failure = error as Error & { status?: number };
    return { ok: false, status: failure.status ?? 409, message: failure.message || "Không sắp được lịch. Tải lại danh sách để kiểm tra." };
  }
}
