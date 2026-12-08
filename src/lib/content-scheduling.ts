import { getSqliteDb } from "@/db/sqlite";
import type { SessionUser } from "@/lib/auth";
import { canAccessCustomer, canEditCustomer } from "@/lib/fanpage-access";
import { getApprovalServerPath, setBridgeSchedule, setBridgeSchedules } from "@/lib/approval-bridge";
import { recordActivity } from "@/lib/activity-log";
import { formatVietnamSchedule, parseVietnamSchedule, planAutomaticSchedules, type ScheduleCadence } from "@/lib/auto-schedule";
import { scheduleError } from "@/lib/publish-policy";

type Row = { id: string; title: string; customerId: string; file: string; status: string; scheduledAt: string | null; brandName: string; brandSlug: string | null };
type Item = { id: string; scheduledAt: string };
type Result = { ok: true; items: Item[]; message: string } | { ok: false; status: number; message: string };
const eligible = ["pending_review", "pending_client", "changes_requested", "approved", "scheduled"];

/** Canonical source changes and the SQLite mirror are serialized by the publishing lock. */
export async function scheduleContent(ids: string[], actor: SessionUser, manual?: string): Promise<Result> {
  if ((manual && ids.length !== 1) || ids.length > 1000) return { ok:false, status:400, message:"Chọn một bài để lưu lịch riêng hoặc một Brand để tự xếp lịch." };
  const db = getSqliteDb();
  const unique = [...new Set(ids)];
  function loadRows(): Row[] {
    return unique.map((id) => {
      const row = db.prepare(`SELECT ci.id, ci.title, ci.customer_id AS customerId, ci.javis_item_id AS file, ci.status, ci.scheduled_at AS scheduledAt,
        c.business_name AS brandName, c.javis_client_slug AS brandSlug FROM content_items ci JOIN customers c ON c.id = ci.customer_id WHERE ci.id = ?`).get(id) as Row | undefined;
      const isCustomer = actor.role === "CUSTOMER";
      const allowed = row && (isCustomer ? Boolean(manual) && canAccessCustomer(actor, row.customerId) : canEditCustomer(actor, row.customerId));
      if (!allowed) throw Object.assign(new Error("Không tìm thấy bài viết được cấp quyền."), { status:404 });
      if (!eligible.includes(row.status)) throw new Error("Bài đã đăng không thể đổi lịch.");
      if (isCustomer && row.status === "changes_requested") throw new Error("Bài đang chờ sửa lại, chưa thể đổi lịch.");
      return row;
    }).filter((row) => manual || !row.scheduledAt || !Number.isFinite(Date.parse(row.scheduledAt)) || Date.parse(row.scheduledAt) <= Date.now() + 2 * 60000);
  }
  function record(rows: Row[], items: Item[]) {
    for (const item of items) {
      const row = rows.find((entry) => entry.id === item.id)!;
      recordActivity(db, { actorName:actor.username, actorRole:actor.role, action:"schedule", brandSlug:row.brandSlug ?? "", brandName:row.brandName,
        postFile:row.file, postTitle:row.title, detail:`${manual ? "Lưu lịch riêng" : "Tự xếp lịch"}: ${formatVietnamSchedule(new Date(item.scheduledAt))} · tối thiểu 4 giờ/Fanpage` });
    }
  }
  let inTransaction = false;
  try {
    const rows = loadRows();
    if (!rows.length) return { ok:true, items:[], message:"Các bài đã có lịch tương lai. Không cần xếp lại." };
    if (new Set(rows.map((row) => row.customerId)).size !== 1) return { ok:false, status:400, message:"Chỉ tự xếp lịch cho một Brand mỗi lần." };
    const date = manual ? parseVietnamSchedule(manual) : null;
    if (date && !Number.isFinite(date.getTime())) return { ok:false, status:400, message:"Định dạng ngày giờ không hợp lệ." };
    if (date) {
      const error = scheduleError(date.toISOString());
      if (error) return { ok:false, status:409, message:error };
    }
    const engine = getApprovalServerPath();
    if (!engine && (process.env.JAVIS_APPROVAL_SERVER?.trim() || process.env.JAVIS_FANPAGES_DIR?.trim()))
      return { ok:false, status:503, message:"Không tìm thấy engine đã cấu hình. Không lưu lịch tạm để tránh bị đồng bộ đè lại." };
    let items: Item[];
    let warning: string | undefined;
    if (engine) {
      if (date) {
        const result = await setBridgeSchedule(rows[0].file, formatVietnamSchedule(date), actor.username);
        if (!result.ok) return { ok:false, status:409, message:result.error || "Không đổi được lịch nguồn." };
        if (!result.mirrorUpdated || !result.scheduledAt || scheduleError(result.scheduledAt)) throw new Error("Engine chưa xác nhận lịch hợp lệ đã đồng bộ về web. Tải lại để kiểm tra.");
        warning = result.warning;
        items = [{ id:rows[0].id, scheduledAt:new Date(result.scheduledAt).toISOString() }];
      } else {
        const result = await setBridgeSchedules(rows.map((row) => row.file), actor.username);
        if (!result.ok) return { ok:false, status:409, message:result.error || "Không tự xếp được lịch nguồn." };
        if (!result.mirrorUpdated || !result.items) throw new Error("Engine chưa xác nhận lịch đã đồng bộ về web. Tải lại để kiểm tra.");
        warning = result.warning;
        items = result.items.map((item) => {
          const row = rows.find((entry) => entry.file === item.file);
          if (!row || scheduleError(item.scheduledAt)) throw new Error("Engine trả lịch không hợp lệ. Tải lại trước khi thử lại.");
          return { id:row.id, scheduledAt:new Date(item.scheduledAt).toISOString() };
        });
      }
      db.exec("BEGIN IMMEDIATE"); inTransaction = true;
      record(rows, items);
    } else {
      db.exec("BEGIN IMMEDIATE"); inTransaction = true;
      const current = loadRows();
      if (current.some((row) => row.status === "scheduled")) throw new Error("Cần kết nối engine để xác nhận huỷ job cũ an toàn trước khi đổi lịch bài Chờ đăng.");
      const anchors = db.prepare(`SELECT id,status,CASE WHEN status='published' THEN published_at ELSE scheduled_at END AS time FROM content_items
        WHERE customer_id=? AND status IN ('pending_review','pending_client','changes_requested','approved','scheduled','published')`).all(rows[0].customerId) as Array<{ id:string; status:string; time:string|null }>;
      const occupied: string[] = [];
      for (const anchor of anchors) {
        if (current.some((row) => row.id === anchor.id)) continue;
        if (!anchor.time) {
          if (["published","scheduled"].includes(anchor.status)) throw new Error("Có bài đã/chờ đăng thiếu giờ hợp lệ. Cần đối soát trước khi xếp lịch.");
          continue;
        }
        if (!Number.isFinite(Date.parse(anchor.time))) throw new Error("Có lịch/giờ đăng thực tế không hợp lệ. Cần đối soát.");
        occupied.push(anchor.time);
      }
      const hasCycles = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='publishing_cycles'").get());
      const cycles = hasCycles ? db.prepare("SELECT starts_on AS startsOn,ends_on AS endsOn,target_count AS targetCount,repeat_origin AS repeatOrigin FROM publishing_cycles WHERE customer_id=?").all(rows[0].customerId) as ScheduleCadence[] : [];
      const times = date ? [date.toISOString()] : planAutomaticSchedules(current.length, occupied, cycles);
      items = current.map((row, index) => {
        const scheduledAt = times[index];
        const error = scheduleError(scheduledAt, occupied);
        if (error) throw new Error(error);
        occupied.push(scheduledAt);
        return { id:row.id, scheduledAt };
      });
      const now = new Date().toISOString();
      const hasSlots = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='publishing_slots'").get());
      for (const item of items) {
        db.prepare("UPDATE content_items SET scheduled_at=?,updated_at=? WHERE id=?").run(item.scheduledAt,now,item.id);
        if (hasSlots) {
          db.prepare("UPDATE publishing_cycles SET version=version+1,updated_at=? WHERE id IN (SELECT cycle_id FROM publishing_slots WHERE content_item_id=?)").run(now,item.id);
          db.prepare("UPDATE publishing_slots SET content_item_id=NULL WHERE content_item_id=?").run(item.id);
        }
      }
      record(current, items);
    }
    db.exec("COMMIT"); inTransaction = false;
    const message = manual ? `Đã lưu lịch ${formatVietnamSchedule(new Date(items[0].scheduledAt))} (giờ Việt Nam).` : `Đã xếp lịch ${items.length} bài, giữ các lịch tương lai và cách ít nhất 4 giờ/Fanpage. Chưa duyệt hoặc đăng bài.`;
    return { ok:true, items, message: warning ? `${message} ${warning}` : message };
  } catch (error) {
    if (inTransaction) db.exec("ROLLBACK");
    const failure = error as Error & { status?:number };
    return { ok:false, status:failure.status ?? 409, message:failure.message || "Không sắp được lịch. Tải lại danh sách để kiểm tra." };
  }
}
