import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { requireContentManageApi } from "@/lib/api-auth";
import { canAccessCustomer } from "@/lib/fanpage-access";
import { setBridgeSchedule } from "@/lib/approval-bridge";
import { getJavisFanpagesDir } from "@/lib/javis-fs";
import { scheduleError } from "@/lib/publish-policy";
import { recordActivity } from "@/lib/activity-log";

const scheduleSchema = z.union([
  z.object({ auto: z.literal(true) }),
  z.object({ scheduledAt: z.string().min(10).max(40) }),
]);

function formatLocalSchedule(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

function slotKey(d: Date): string {
  return formatLocalSchedule(d);
}

function pickNextAutoSlot(existingDates: string[]): Date {
  const taken = new Set(
    existingDates
      .map((iso) => new Date(iso))
      .filter((d) => !Number.isNaN(d.getTime()))
      .map(slotKey),
  );

  const minTime = Date.now() + 2 * 60 * 60 * 1000;
  const cursor = new Date();
  cursor.setSeconds(0, 0);

  for (let dayOffset = 0; dayOffset < 60; dayOffset++) {
    for (const hour of [14, 20]) {
      const candidate = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + dayOffset, hour, 0, 0, 0);
      if (candidate.getTime() < minTime) continue;
      if (!taken.has(slotKey(candidate)) && !scheduleError(candidate.toISOString(), existingDates)) return candidate;
    }
  }
  return new Date(minTime);
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Dữ liệu không hợp lệ." }, { status: 400 });
  }

  const parsed = scheduleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Thời gian lịch đăng không hợp lệ." }, { status: 400 });
  }

  const db = getSqliteDb();
  const existing = db
    .prepare(`SELECT ci.id, ci.title, ci.customer_id AS customerId, ci.javis_item_id AS file, ci.status,
      c.business_name AS brandName, c.javis_client_slug AS brandSlug FROM content_items ci
      JOIN customers c ON c.id = ci.customer_id WHERE ci.id = ? LIMIT 1`)
    .get(id) as { id: string; title: string; customerId: string; file: string; status: string; brandName: string; brandSlug: string | null } | undefined;

  if (!existing || !canAccessCustomer(auth.user, existing.customerId)) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy bài viết." }, { status: 404 });
  }
  if (!["pending_review", "pending_client", "approved"].includes(existing.status)) {
    return NextResponse.json({ ok: false, message: "Chỉ được đặt lịch cho bài chờ duyệt hoặc đã duyệt nhưng chưa hẹn đăng." }, { status: 409 });
  }

  const rows = db.prepare(`SELECT CASE WHEN status = 'published' THEN published_at ELSE scheduled_at END AS scheduledAt
    FROM content_items WHERE customer_id = ? AND id != ? AND status IN ('pending_review','pending_client','approved','scheduled','published')`)
    .all(existing.customerId, existing.id) as Array<{ scheduledAt: string | null }>;
  if (rows.some((r) => !r.scheduledAt)) {
    // Missing timestamps on old published items must be reconciled, not guessed.
    const unknown = db.prepare("SELECT id FROM content_items WHERE customer_id = ? AND status = 'published' AND published_at IS NULL LIMIT 1").get(existing.customerId);
    if (unknown) return NextResponse.json({ ok: false, message: "Có bài đã đăng thiếu giờ thực tế. Cần đối soát trước khi xếp lịch." }, { status: 409 });
  }
  const otherDates = rows.flatMap((row) => row.scheduledAt ? [row.scheduledAt] : []);
  let targetDate: Date;
  if ("auto" in parsed.data) {
    targetDate = pickNextAutoSlot(otherDates);
  } else {
    const value = parsed.data.scheduledAt;
    const parsedDate = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}+07:00`);
    if (Number.isNaN(parsedDate.getTime())) {
      return NextResponse.json({ ok: false, message: "Định dạng ngày giờ không hợp lệ." }, { status: 400 });
    }
    targetDate = parsedDate;
  }

  const error = scheduleError(targetDate.toISOString(), otherDates);
  if (error) return NextResponse.json({ ok: false, message: error }, { status: 409 });

  let localText = formatLocalSchedule(targetDate);
  let isoText = targetDate.toISOString();
  const now = new Date().toISOString();

  const fanpagesDir = getJavisFanpagesDir();
  if (fanpagesDir) {
    const result = await setBridgeSchedule(existing.file, "auto" in parsed.data ? "auto" : localText, auth.user.username);
    if (!result.ok) return NextResponse.json({ ok: false, message: result.error || "Không đổi được lịch nguồn." }, { status: 409 });
    if (result.scheduledAt) {
      targetDate = new Date(result.scheduledAt);
      isoText = targetDate.toISOString();
      localText = formatLocalSchedule(targetDate);
    }
  }

  db.prepare("UPDATE content_items SET scheduled_at = ?, updated_at = ? WHERE id = ?").run(isoText, now, existing.id);
  recordActivity(db, { actorName: auth.user.username, actorRole: auth.user.role, action: "schedule",
    brandSlug: existing.brandSlug ?? "", brandName: existing.brandName, postFile: existing.file, postTitle: existing.title,
    detail: `${"auto" in parsed.data ? "Tự sắp lịch" : "Đặt lịch thủ công"}: ${localText}` });

  return NextResponse.json({
    ok: true,
    scheduledAt: isoText,
    message: `Đã hẹn lịch đăng lúc ${localText}.`,
  });
}
