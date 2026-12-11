import { readFileSync } from "node:fs";
import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireSessionApi } from "@/lib/api-auth";
import { canAccessCustomer } from "@/lib/fanpage-access";
import { brandKitAvatarId } from "@/lib/brand-kit-avatar";
import { studioMediaFile } from "@/lib/studio-files";

export async function GET(req: Request) {
  const auth = await requireSessionApi();
  if (!auth.ok) return auth.response;
  const customerId = new URL(req.url).searchParams.get("customerId") || "";
  if (!customerId || !canAccessCustomer(auth.user, customerId)) return new NextResponse(null, { status: 404 });
  try {
    const db = getSqliteDb();
    const id = brandKitAvatarId(db, customerId);
    const media = id ? (db.prepare("SELECT * FROM studio_media WHERE id=? AND customer_id=?").get(id, customerId) as { storage_name: string; mime: string } | undefined) : undefined;
    if (!media || !media.mime.startsWith("image/")) return new NextResponse(null, { status: 404 });
    const bytes = readFileSync(studioMediaFile(media));
    return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": media.mime, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" } });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
