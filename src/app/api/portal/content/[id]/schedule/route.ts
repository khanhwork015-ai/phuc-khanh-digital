import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionApi } from "@/lib/api-auth";
import { scheduleContent } from "@/lib/content-scheduling";

const schema = z.object({ scheduledAt: z.string().min(10).max(40) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSessionApi();
  if (!auth.ok) return auth.response;
  if (auth.user.role !== "CUSTOMER") {
    return NextResponse.json({ ok: false, message: "Chỉ tài khoản khách hàng sử dụng cổng này." }, { status: 403 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Thời gian lịch đăng không hợp lệ." }, { status: 400 });
  }
  const { id } = await params;
  const result = await scheduleContent([id], auth.user, parsed.data.scheduledAt);
  return NextResponse.json(
    result.ok ? { ...result, scheduledAt: result.items[0]?.scheduledAt } : result,
    { status: result.ok ? 200 : result.status },
  );
}
