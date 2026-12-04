import { NextResponse } from "next/server";
import { requireContentManageApi } from "@/lib/api-auth";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { canEditCustomer } from "@/lib/fanpage-access";
import { scheduleContent } from "@/lib/content-scheduling";
import { syncFromJavisLocalDir } from "@/lib/javis-fs";

export async function POST(req: Request) {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;
  const parsed = z.object({ customerId:z.string().uuid() }).strict().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok:false, message:"Chọn một Brand để tự xếp lịch." }, { status:400 });
  const customerId = parsed.data.customerId;
  if (!canEditCustomer(auth.user, customerId) || !getSqliteDb().prepare("SELECT 1 FROM customers WHERE id=?").get(customerId))
    return NextResponse.json({ ok:false, message:"Không tìm thấy Brand được cấp quyền." }, { status:404 });
  await syncFromJavisLocalDir();
  const rows = getSqliteDb().prepare(`SELECT id FROM content_items WHERE customer_id=? AND status IN ('pending_review','pending_client','changes_requested','approved','scheduled') ORDER BY coalesce(scheduled_at,'9999'),id`).all(customerId) as Array<{ id:string }>;
  const result = await scheduleContent(rows.map((row) => row.id),auth.user);
  return NextResponse.json(result, { status:result.ok ? 200 : result.status });
}
