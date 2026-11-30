import type { DatabaseSync } from "node:sqlite";
import type { SessionUser } from "@/lib/auth";
import { applyBridgeCycle, getApprovalServerPath } from "@/lib/approval-bridge";
import { getCycles } from "@/lib/publishing-cycles";
import { recordActivity } from "@/lib/activity-log";
import { scheduleError } from "@/lib/publish-policy";

export async function applyCycle(db: DatabaseSync, customerId: string, cycleId: string, actor: SessionUser) {
  const cycle = getCycles(db, customerId).find((item) => item.id === cycleId);
  if (!cycle) throw new Error("Không tìm thấy chu kỳ của Brand.");
  if (Date.parse(`${cycle.endsOn}T23:59:59.999+07:00`) < Date.now()) throw new Error("Chu kỳ đã kết thúc. Tạo hoặc chọn chu kỳ kế tiếp; không dồn bù vào quá khứ.");
  let changed = 0, unassigned = 0, expiredQueued = 0;
  let changedFiles: string[] = [];
  const engine = getApprovalServerPath();
  if (!engine && (process.env.JAVIS_APPROVAL_SERVER?.trim() || process.env.JAVIS_FANPAGES_DIR?.trim())) throw new Error("Không tìm thấy runtime Javis đã cấu hình. Không lưu lịch vào bản sao.");
  if (engine) {
    const result = await applyBridgeCycle(cycleId, actor.username);
    if (!result.ok || !result.mirrorUpdated) throw new Error(result.error || "Chưa xác nhận được kết quả sắp chu kỳ. Tải lại để kiểm tra.");
    changedFiles = result.items?.map((item) => item.file) ?? [];
    changed = result.changed ?? 0; unassigned = result.unassigned ?? 0; expiredQueued = result.expiredQueued ?? 0;
  } else {
    db.exec("BEGIN IMMEDIATE");
    try {
      const current = getCycles(db, customerId).find((item) => item.id === cycleId)!;
      const now = Date.now(), lead = now + 2 * 3600000;
      const rows = db.prepare(`SELECT p.id, p.status, p.scheduled_at AS scheduledAt, p.published_at AS publishedAt,
        s.id AS slotId, s.cycle_id AS linkedCycle, s.scheduled_at AS slotTime
        FROM content_items p LEFT JOIN publishing_slots s ON s.content_item_id = p.id WHERE p.customer_id = ? ORDER BY coalesce(p.scheduled_at,'9999'),p.id`).all(customerId) as
        Array<{ id: string; status: string; scheduledAt: string | null; publishedAt: string | null; slotId: string | null; linkedCycle: string | null; slotTime: string | null }>;
      if (rows.some((row) => row.status === "scheduled" && (!row.scheduledAt || Date.parse(row.scheduledAt) <= now))) throw new Error("Bài Chờ đăng quá hạn cần engine xác nhận huỷ job cũ trước khi xếp lại.");
      const anchors = rows.filter((row) => ["published", "scheduled"].includes(row.status)).map((row) => row.status === "published" ? row.publishedAt : row.scheduledAt);
      if (anchors.some((time) => !time || !Number.isFinite(Date.parse(time)))) throw new Error("Có bài đã/chờ đăng thiếu giờ thực tế hợp lệ.");
      const candidates = rows.filter((row) => ["pending_review", "pending_client", "approved"].includes(row.status) &&
        !(row.slotId && Date.parse(row.slotTime!) > now + 2 * 60000 && row.scheduledAt && Date.parse(row.scheduledAt) > now + 2 * 60000));
      for (const row of candidates) if (row.slotId) db.prepare("UPDATE publishing_slots SET content_item_id = NULL WHERE id = ?").run(row.slotId);
      const slots = db.prepare("SELECT id, scheduled_at AS time FROM publishing_slots WHERE cycle_id = ? AND content_item_id IS NULL ORDER BY scheduled_at,position")
        .all(cycleId) as Array<{ id: string; time: string }>;
      const occupied = [...anchors.filter((time): time is string => Boolean(time)), ...current.slots.filter((slot) => slot.contentItemId && !candidates.some((row) => row.id === slot.contentItemId)).map((slot) => slot.scheduledAt)];
      for (const row of candidates) {
        const slot = slots.find((item) => Date.parse(item.time) >= lead && !scheduleError(item.time, occupied));
        if (!slot) {
          db.prepare("UPDATE content_items SET scheduled_at = NULL WHERE id = ?").run(row.id); unassigned++; continue;
        }
        db.prepare("UPDATE publishing_slots SET content_item_id = ? WHERE id = ?").run(row.id, slot.id);
        db.prepare("UPDATE content_items SET scheduled_at = ?, updated_at = ? WHERE id = ?").run(slot.time, new Date().toISOString(), row.id);
        const source = db.prepare("SELECT javis_item_id AS file FROM content_items WHERE id = ?").get(row.id) as { file: string };
        changedFiles.push(source.file);
        occupied.push(slot.time); slots.splice(slots.indexOf(slot), 1); changed++;
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  const brand = db.prepare("SELECT business_name AS name, javis_client_slug AS slug FROM customers WHERE id = ?").get(customerId) as { name: string; slug: string | null };
  for (const file of changedFiles) {
    const post = db.prepare("SELECT title, scheduled_at AS time FROM content_items WHERE javis_item_id = ?").get(file) as { title: string; time: string };
    recordActivity(db, { actorName: actor.username, actorRole: actor.role, action: "schedule", brandSlug: brand.slug ?? "", brandName: brand.name,
      postFile: file, postTitle: post.title, detail: `Sắp đều chu kỳ ${cycle.startsOn}–${cycle.endsOn}: ${post.time}` });
  }
  const updated = getCycles(db, customerId).find((item) => item.id === cycleId)!;
  return { ok: true, cycle: updated, message: `Đã gắn/sắp lại ${changed} bài của Brand. Giữ ${updated.targetCount - updated.assigned} chỗ chưa có nội dung.${unassigned ? ` Còn ${unassigned} bài dự phòng vì thiếu chỗ tương lai; hãy điều chỉnh hoặc chọn chu kỳ kế tiếp.` : ""}${expiredQueued ? ` ${expiredQueued} lịch Chờ đăng quá hạn đã huỷ; cần đủ dấu duyệt và hẹn đăng lại theo lịch mới.` : ""} Không tự duyệt bài.`, unassigned };
}
