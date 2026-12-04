import { NextResponse } from "next/server";
import { z } from "zod";
import { requireContentManageApi } from "@/lib/api-auth";
import { scheduleContent } from "@/lib/content-scheduling";

const schema = z.union([z.object({ auto: z.literal(true) }), z.object({ scheduledAt: z.string().min(10).max(40) })]);
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Thời gian lịch đăng không hợp lệ." }, { status: 400 });
  const { id } = await params;
  const result = await scheduleContent([id], auth.user, "scheduledAt" in parsed.data ? parsed.data.scheduledAt : undefined);
  return NextResponse.json(result.ok ? { ...result, scheduledAt: result.items[0]?.scheduledAt } : result, { status: result.ok ? 200 : result.status });
}
