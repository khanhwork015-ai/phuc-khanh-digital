import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireSessionApi } from "@/lib/api-auth";
import { getJavisFanpagesDir } from "@/lib/javis-fs";
import { getSqliteDb } from "@/db/sqlite";
import { canAccessCustomer } from "@/lib/fanpage-access";

const mimeTypes: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".pdf": "application/pdf",
  ".svg": "image/svg+xml",
};

export async function GET(req: Request) {
  const auth = await requireSessionApi();
  if (!auth.ok) return auth.response;

  const fanpagesDir = getJavisFanpagesDir();
  if (!fanpagesDir) {
    return NextResponse.json({ ok: false, message: "Chưa cấu hình thư mục Javis." }, { status: 404 });
  }

  const { searchParams } = new URL(req.url);
  const relPath = searchParams.get("path") ?? "";
  const root = realpathSync(fanpagesDir);
  const candidate = path.resolve(root, relPath);
  if (!existsSync(candidate)) return NextResponse.json({ ok: false, message: "Không tìm thấy tệp." }, { status: 404 });
  const resolved = realpathSync(candidate);

  if (!resolved.startsWith(root + path.sep)) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy tệp." }, { status: 404 });
  }
  const slug = path.relative(root, resolved).split(path.sep)[0];
  const customer = getSqliteDb().prepare("SELECT id FROM customers WHERE javis_client_slug = ?").get(slug) as { id: string } | undefined;
  if (!customer || !canAccessCustomer(auth.user, customer.id)) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy tệp." }, { status: 404 });
  }

  const ext = path.extname(resolved).toLowerCase();
  const contentType = mimeTypes[ext] ?? "application/octet-stream";
  const buffer = readFileSync(resolved);

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
