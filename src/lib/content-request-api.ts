import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ContentRequestError } from "./content-requests.ts";

export function contentRequestApiError(error: unknown) {
  if (error instanceof ContentRequestError) return NextResponse.json({ ok: false, message: error.message }, { status: error.status });
  if (error instanceof ZodError) return NextResponse.json({ ok: false, message: error.issues[0]?.message ?? "Dữ liệu không hợp lệ." }, { status: 400 });
  console.error("[content-requests] Không hoàn tất thao tác:", error instanceof Error ? error.name : "UnknownError");
  return NextResponse.json({ ok: false, message: "Chưa xử lý được yêu cầu. Vui lòng tải lại và thử lại." }, { status: 500 });
}
export async function readContentRequestBody(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new ContentRequestError("Thiếu dữ liệu gửi lên.");
  const chunks: Uint8Array[] = []; let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 24000) { await reader.cancel(); throw new ContentRequestError("Dữ liệu gửi lên quá lớn.", 413); }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new ContentRequestError("Dữ liệu không hợp lệ."); }
}
