import type { DatabaseSync } from "node:sqlite";
import type { SessionUser } from "@/lib/auth";
import { applyBridgeCycle, getApprovalServerPath, swapBridgeCyclePost, moveBridgeCyclePost } from "@/lib/approval-bridge";
import { getCycles, getCycleAvailablePosts, planCyclePostMove, moveCyclePostSqlite, moveEmptyCycleSlotSqlite } from "@/lib/publishing-cycles";
import { canEditCustomer } from "@/lib/fanpage-access";
import { formatVietnamSchedule, parseVietnamSchedule } from "@/lib/auto-schedule";
import { recordActivity } from "@/lib/activity-log";
import { scheduleError } from "@/lib/publish-policy";

export async function moveCyclePost(db: DatabaseSync, customerId: string, contentItemId: string, time: string, actor: SessionUser, version?: number, cycleId?: string) {
  if (!canEditCustomer(actor, customerId)) throw new Error("Không tìm thấy Brand được cấp quyền chỉnh sửa.");
  const date = parseVietnamSchedule(time);
  if (!Number.isFinite(date.getTime())) throw new Error("Định dạng ngày giờ không hợp lệ.");
  const scheduledAt = date.toISOString();
  let move = planCyclePostMove(db, customerId, contentItemId, scheduledAt, version);
  if (cycleId && move.cycleId !== cycleId) throw new Error("Bài không thuộc kế hoạch này. Tải lại trước khi đổi lịch.");
  const engine = getApprovalServerPath();
  if (!engine && (process.env.JAVIS_APPROVAL_SERVER?.trim() || process.env.JAVIS_FANPAGES_DIR?.trim())) throw new Error("Không tìm thấy runtime Javis đã cấu hình. Không lưu lịch vào bản sao.");
  if (engine) {
    const result = await moveBridgeCyclePost({ contentItemId, scheduledAt, version: move.version, actor: actor.username });
    if (!result.ok || !result.mirrorUpdated) throw new Error(result.error || "Chưa xác nhận được lịch mới. Tải lại kế hoạch trước khi thử lại.");
  } else move = moveCyclePostSqlite(db, customerId, contentItemId, scheduledAt, move.version);
  if (!move.unchanged) {
    const brand = db.prepare("SELECT business_name AS name,javis_client_slug AS slug FROM customers WHERE id=?").get(customerId) as { name: string; slug: string | null };
    for (const item of move.items) {
      const post = db.prepare("SELECT title,javis_item_id AS file FROM content_items WHERE id=? AND customer_id=?").get(item.id, customerId) as { title: string; file: string };
      recordActivity(db, { actorName: actor.username, actorRole: actor.role, action: "schedule", brandName: brand.name, brandSlug: brand.slug ?? "", postTitle: post.title, postFile: post.file,
        detail: `${move.items.length === 2 ? "Hoán đổi lịch trong chu kỳ" : "Đổi lịch trong chu kỳ"}: ${formatVietnamSchedule(new Date(item.scheduledAt))}` });
    }
  }
  return { ok: true as const, items: move.items, cycle: getCycles(db, customerId).find((cycle) => cycle.id === move.cycleId)!, availablePosts: getCycleAvailablePosts(db, customerId),
    message: move.unchanged ? "Lịch đã đúng với chỗ hiện tại." : move.items.length === 2 ? "Đã hoán đổi lịch của hai bài trong kế hoạch. Giữ nguyên trạng thái duyệt." : `Đã đổi lịch sang ${formatVietnamSchedule(date)} (giờ Việt Nam).` };
}

export async function moveCycleSlot(db: DatabaseSync, customerId: string, slotId: string, time: string, actor: SessionUser, version?: number, cycleId?: string) {
  if (!canEditCustomer(actor, customerId)) throw new Error("Không tìm thấy Brand được cấp quyền chỉnh sửa.");
  const date = parseVietnamSchedule(time);
  if (!Number.isFinite(date.getTime())) throw new Error("Định dạng ngày giờ không hợp lệ.");
  const scheduledAt = date.toISOString();
  const slot = db.prepare("SELECT content_item_id AS contentItemId, cycle_id AS cycleId FROM publishing_slots WHERE id = ?").get(slotId) as { contentItemId: string | null; cycleId: string } | undefined;
  if (!slot) throw new Error("Không tìm thấy chỗ trong kế hoạch của Brand này. Tải lại kế hoạch.");
  if (cycleId && slot.cycleId !== cycleId) throw new Error("Chỗ này không thuộc kế hoạch đang chọn. Tải lại trước khi đổi lịch.");
  if (slot.contentItemId) return moveCyclePost(db, customerId, slot.contentItemId, time, actor, version, cycleId);
  const move = moveEmptyCycleSlotSqlite(db, customerId, slotId, scheduledAt, version);
  if (!move.unchanged) {
    const brand = db.prepare("SELECT business_name AS name, javis_client_slug AS slug FROM customers WHERE id = ?").get(customerId) as { name: string; slug: string | null };
    recordActivity(db, {
      actorName: actor.username, actorRole: actor.role, action: "schedule", brandName: brand.name, brandSlug: brand.slug ?? "",
      postTitle: `Chỗ trống #${move.position + 1}`,
      detail: `Đổi giờ chỗ trống trong chu kỳ: ${formatVietnamSchedule(date)}`,
    });
  }
  return {
    ok: true as const,
    items: [] as Array<{ id: string; scheduledAt: string }>,
    cycle: getCycles(db, customerId).find((cycle) => cycle.id === move.cycleId)!,
    availablePosts: getCycleAvailablePosts(db, customerId),
    message: move.unchanged ? "Lịch đã đúng với chỗ hiện tại." : `Đã đổi lịch chỗ trống sang ${formatVietnamSchedule(date)} (giờ Việt Nam).`,
  };
}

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
      const preapproval = rows.filter((row) => ["pending_review", "pending_client", "changes_requested"].includes(row.status) && (row.scheduledAt || row.slotId));
      for (const row of preapproval) {
        if (row.slotId) db.prepare("UPDATE publishing_slots SET content_item_id=NULL WHERE id=?").run(row.slotId);
        db.prepare("UPDATE content_items SET scheduled_at=NULL,updated_at=? WHERE id=?").run(new Date().toISOString(), row.id);
      }
      const candidates = rows.filter((row) => row.status === "approved" &&
        !(row.slotId && Date.parse(row.slotTime!) > now + 2 * 60000 && row.scheduledAt && Date.parse(row.scheduledAt) > now + 2 * 60000));
      for (const row of candidates) if (row.slotId) db.prepare("UPDATE publishing_slots SET content_item_id = NULL WHERE id = ?").run(row.slotId);
      const slots = db.prepare("SELECT id, scheduled_at AS time FROM publishing_slots WHERE cycle_id = ? AND content_item_id IS NULL ORDER BY scheduled_at,position")
        .all(cycleId) as Array<{ id: string; time: string }>;
      const occupied = [...anchors.filter((time): time is string => Boolean(time)), ...current.slots.filter((slot) => slot.contentItemId && !candidates.some((row) => row.id === slot.contentItemId) && !preapproval.some((row) => row.id === slot.contentItemId)).map((slot) => slot.scheduledAt)];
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
  return { ok: true, cycle: updated, availablePosts: getCycleAvailablePosts(db, customerId), message: `Đã gắn/sắp lại ${changed} bài của Brand. Giữ ${updated.targetCount - updated.assigned} chỗ chưa có nội dung.${unassigned ? ` Còn ${unassigned} bài dự phòng vì thiếu chỗ tương lai; hãy điều chỉnh hoặc chọn chu kỳ kế tiếp.` : ""}${expiredQueued ? ` ${expiredQueued} lịch Chờ đăng quá hạn đã huỷ; cần đủ dấu duyệt và hẹn đăng lại theo lịch mới.` : ""} Không tự duyệt bài.`, unassigned };
}

export async function replaceCyclePost(db: DatabaseSync, customerId: string, cycleId: string, slotId: string, contentItemId: string, version: number, actor: SessionUser) {
  const cycle = getCycles(db, customerId).find((item) => item.id === cycleId);
  if (!cycle) throw new Error("Không tìm thấy chu kỳ của Brand.");
  if (cycle.version !== version) throw new Error("Kế hoạch vừa thay đổi. Tải lại trước khi đổi bài.");
  const slot = cycle.slots.find((item) => item.id === slotId);
  if (!slot) throw new Error("Không tìm thấy chỗ trong kế hoạch này.");
  if (slot.contentItemId === contentItemId) throw new Error("Bài này đã nằm ở chỗ đó.");
  if (slot.status === "published") throw new Error("Bài đã đăng không thể đổi khỏi kế hoạch.");
  const replacement = db.prepare(`SELECT id, title, status FROM content_items WHERE id = ? AND customer_id = ?`).get(contentItemId, customerId) as
    { id: string; title: string; status: string } | undefined;
  if (!replacement) throw new Error("Không tìm thấy bài dự bị trong Brand này. Tải lại danh sách bài.");
  if (replacement.status !== "approved") throw new Error("Chỉ chọn được bài đã duyệt để xếp lịch đăng.");
  if (db.prepare("SELECT 1 FROM publishing_slots WHERE content_item_id = ? LIMIT 1").get(contentItemId)) throw new Error("Bài này đã được gắn vào một chỗ khác.");
  const currentItem = slot.contentItemId ? db.prepare("SELECT id, title, status FROM content_items WHERE id = ? AND customer_id = ?").get(slot.contentItemId, customerId) as
    { id: string; title: string; status: string } | undefined : undefined;
  if (currentItem?.status === "published") throw new Error("Bài đã đăng không thể đổi khỏi kế hoạch.");
  const engine = getApprovalServerPath();
  if (!engine && (process.env.JAVIS_APPROVAL_SERVER?.trim() || process.env.JAVIS_FANPAGES_DIR?.trim())) throw new Error("Không tìm thấy runtime Javis đã cấu hình. Không đổi bài trong bản sao.");
  if (!engine && currentItem?.status === "scheduled") throw new Error("Cần kết nối Javis để huỷ lịch đang chờ đăng an toàn.");
  if (engine) {
    const result = await swapBridgeCyclePost({ cycleId, slotId, contentItemId, version, actor: actor.username });
    if (!result.ok || !result.mirrorUpdated) throw new Error(result.error || "Chưa xác nhận được kết quả đổi bài. Tải lại để kiểm tra.");
  } else {
    const now = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      const currentCycle = getCycles(db, customerId).find((item) => item.id === cycleId);
      const currentSlot = currentCycle?.slots.find((item) => item.id === slotId);
      if (!currentCycle || currentCycle.version !== version || !currentSlot) throw new Error("Kế hoạch vừa thay đổi. Tải lại trước khi đổi bài.");
      if (currentSlot.status === "published") throw new Error("Bài đã đăng không thể đổi khỏi kế hoạch.");
      if (currentSlot.contentItemId) db.prepare("UPDATE content_items SET scheduled_at = NULL, updated_at = ? WHERE id = ?").run(now, currentSlot.contentItemId);
      const updated = db.prepare("UPDATE publishing_slots SET content_item_id = ? WHERE id = ? AND cycle_id = ? AND content_item_id IS ?")
        .run(contentItemId, slotId, cycleId, currentSlot.contentItemId);
      if (updated.changes !== 1) throw new Error("Chỗ trong kế hoạch vừa được thay đổi. Tải lại trước khi thử lại.");
      db.prepare("UPDATE content_items SET scheduled_at = ?, updated_at = ? WHERE id = ? AND customer_id = ?")
        .run(currentSlot.scheduledAt, now, contentItemId, customerId);
      const versionUpdate = db.prepare("UPDATE publishing_cycles SET version = version + 1, updated_at = ? WHERE id = ? AND version = ?")
        .run(now, cycleId, version);
      if (versionUpdate.changes !== 1) throw new Error("Kế hoạch vừa thay đổi. Tải lại trước khi đổi bài.");
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  const brand = db.prepare("SELECT business_name AS name, javis_client_slug AS slug FROM customers WHERE id = ?").get(customerId) as { name: string; slug: string | null };
  const oldTitle = currentItem?.title ?? "Chỗ trống";
  recordActivity(db, { actorName: actor.username, actorRole: actor.role, action: "schedule", brandName: brand.name, brandSlug: brand.slug ?? "",
    postTitle: replacement.title, detail: `Đổi bài trong chu kỳ ${cycle.startsOn}–${cycle.endsOn}, chỗ ${slot.position + 1}: ${oldTitle} → ${replacement.title}.` });
  const updatedCycle = getCycles(db, customerId).find((item) => item.id === cycleId)!;
  const availablePosts = getCycleAvailablePosts(db, customerId);
  return { ok: true, cycle: updatedCycle, availablePosts, message: `Đã đổi bài cho chỗ ${slot.position + 1}. Bài cũ đã trở thành bài dự bị; không tự duyệt hoặc đăng.` };
}
