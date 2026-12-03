import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { requireContentManageApi, requireDashboardReadApi } from "@/lib/api-auth";
import { canAccessCustomer, canEditCustomer } from "@/lib/fanpage-access";
import { getCycles, getCycleAvailablePosts, saveCycle, ensureRecurringCycle } from "@/lib/publishing-cycles";
import { recordActivity } from "@/lib/activity-log";
import { applyCycle, replaceCyclePost, moveCyclePost, moveCycleSlot } from "@/lib/cycle-actions";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), customerId: z.string().min(1), id: z.string().optional(), startsOn: date, endsOn: date, months: z.number().int().min(1).max(120).optional(), forever: z.boolean().optional(), targetCount: z.number().int().min(1).max(120), version: z.number().int().optional() }),
  z.object({ action: z.literal("apply"), customerId: z.string().min(1), id: z.string().min(1) }),
  z.object({ action: z.literal("replace"), customerId: z.string().min(1), id: z.string().min(1), slotId: z.string().min(1), contentItemId: z.string().min(1), version: z.number().int().min(1) }),
  z.object({ action: z.literal("move"), customerId: z.string().min(1), id: z.string().min(1), slotId: z.string().min(1).optional(), contentItemId: z.string().min(1).optional(), scheduledAt: z.string().min(10).max(40), version: z.number().int().min(1) }).refine((value) => Boolean(value.contentItemId || value.slotId), { message: "Thiếu chỗ hoặc bài cần đổi lịch." }),
]);
export async function GET(req: Request) {
  const auth = await requireDashboardReadApi(); if (!auth.ok) return auth.response;
  const customerId = new URL(req.url).searchParams.get("customerId") ?? "";
  if (!customerId || !canAccessCustomer(auth.user, customerId)) return NextResponse.json({ ok: false, message: "Không tìm thấy Brand được cấp quyền." }, { status: 404 });
  ensureRecurringCycle(getSqliteDb(), customerId);
  const db = getSqliteDb();
  return NextResponse.json({ ok: true, cycles: getCycles(db, customerId), availablePosts: getCycleAvailablePosts(db, customerId) }, { headers: { "Cache-Control": "private, no-store" } });
}
export async function POST(req: Request) {
  const auth = await requireContentManageApi(); if (!auth.ok) return auth.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Thông tin chu kỳ không hợp lệ." }, { status: 400 });
  const input = parsed.data, db = getSqliteDb();
  if (!canEditCustomer(auth.user, input.customerId) || !db.prepare("SELECT id FROM customers WHERE id = ?").get(input.customerId)) return NextResponse.json({ ok: false, message: "Không tìm thấy Brand được cấp quyền chỉnh sửa." }, { status: 404 });
  try {
    if (input.action === "save") {
      const cycle = saveCycle(db, input);
      const brand = db.prepare("SELECT business_name AS name, javis_client_slug AS slug FROM customers WHERE id = ?").get(input.customerId) as { name: string; slug: string | null };
      recordActivity(db, { actorName: auth.user.username, actorRole: auth.user.role, action: "schedule", brandName: brand.name, brandSlug: brand.slug ?? "", postTitle: "Kế hoạch chu kỳ", detail: `${input.id ? "Cập nhật" : "Tạo"} chu kỳ ${cycle.startsOn}–${cycle.endsOn}${input.forever ? " · Vĩnh viễn, chỉ tiêu mỗi tháng" : ""}, chỉ tiêu ${input.targetCount} bài; chưa tự duyệt/đăng.` });
      return NextResponse.json({ ok: true, cycle, availablePosts: getCycleAvailablePosts(db, input.customerId), message: "Đã lưu kế hoạch và giữ chỗ cho toàn chu kỳ. Bấm Sắp đều trong chu kỳ để gắn bài." });
    }
    if (input.action === "replace") return NextResponse.json(await replaceCyclePost(db, input.customerId, input.id, input.slotId, input.contentItemId, input.version, auth.user));
    if (input.action === "move") {
      if (input.contentItemId) return NextResponse.json(await moveCyclePost(db, input.customerId, input.contentItemId, input.scheduledAt, auth.user, input.version, input.id));
      return NextResponse.json(await moveCycleSlot(db, input.customerId, input.slotId!, input.scheduledAt, auth.user, input.version, input.id));
    }
    return NextResponse.json(await applyCycle(db, input.customerId, input.id, auth.user));
  } catch (error) { return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "Không xử lý được chu kỳ." }, { status: 409 }); }
}
