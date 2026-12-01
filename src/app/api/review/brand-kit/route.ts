import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireSessionApi } from "@/lib/api-auth";
import { canAccessCustomer, canEditCustomer } from "@/lib/fanpage-access";

export async function GET(req: Request) {
  const auth = await requireSessionApi();
  if (!auth.ok) return auth.response;
  const query = new URL(req.url).searchParams;
  const db = getSqliteDb();
  if (!query.has("customerId") && !query.has("customerSlug")) {
    const customers = (db.prepare("SELECT id, code, business_name AS businessName, javis_client_slug AS slug FROM customers ORDER BY business_name").all() as
      Array<{ id: string; code: string; businessName: string; slug: string | null }>).filter((row) => canAccessCustomer(auth.user, row.id)).map((row) => ({ ...row, editable: canEditCustomer(auth.user, row.id) }));
    return NextResponse.json({ ok: true, customers }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const customer = db.prepare(`SELECT id, code, business_name AS businessName FROM customers
    WHERE ${query.has("customerId") ? "id" : "javis_client_slug"} = ? LIMIT 1`)
    .get(query.get("customerId") ?? query.get("customerSlug") ?? "") as { id: string; code: string; businessName: string } | undefined;
  if (!customer || !canAccessCustomer(auth.user, customer.id)) return NextResponse.json({ ok: false, message: "Không tìm thấy Brand Kit được cấp quyền." }, { status: 404 });
  const assets = db.prepare(`SELECT title, asset_type AS assetType, file_url AS fileUrl, metadata
    FROM brand_assets WHERE customer_id = ? ORDER BY updated_at DESC`).all(customer.id).map((row) => {
    let metadata = null;
    try { metadata = row.metadata ? JSON.parse(String(row.metadata)) : null; } catch { /* Older assets can have no structured metadata. */ }
    return { ...row, metadata };
  });
  return NextResponse.json({ ok: true, customer, editable: canEditCustomer(auth.user, customer.id), assets }, { headers: { "Cache-Control": "private, no-store" } });
}
