import { NextResponse } from "next/server";
import { requireContentManageApi } from "@/lib/api-auth";
export async function POST() {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;
  return NextResponse.json({ ok: false, message: "Đã chuyển sang kế hoạch chu kỳ theo từng Brand. Chọn một Brand và dùng Sắp đều trong chu kỳ." }, { status: 409 });
}
