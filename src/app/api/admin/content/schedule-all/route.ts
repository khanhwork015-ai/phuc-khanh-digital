import { NextResponse } from "next/server";
import { z } from "zod";
import { requireContentManageApi } from "@/lib/api-auth";
import { scheduleContent } from "@/lib/content-scheduling";

const schema = z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(1000) });
export async function POST(req: Request) {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Chọn từ 1 đến 1000 bài hợp lệ để sắp lịch." }, { status: 400 });
  const result = await scheduleContent(parsed.data.ids, auth.user);
  return NextResponse.json(result, { status: result.ok ? 200 : result.status });
}
