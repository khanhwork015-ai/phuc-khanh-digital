import type { DatabaseSync } from "node:sqlite";

/** Avatar chọn trong Brand Kit (bản đang dùng, nếu chưa có thì bản mới nhất). Trả về id ảnh hoặc null. */
export function brandKitAvatarId(db: DatabaseSync, customerId: string): string | null {
  try {
  const p = db.prepare("SELECT active_revision AS a, revision AS r FROM studio_profiles WHERE customer_id=?").get(customerId) as { a: number | null; r: number } | undefined;
  if (!p) return null;
  const row = db.prepare("SELECT data FROM studio_profile_versions WHERE customer_id=? AND revision=?").get(customerId, p.a ?? p.r) as { data: string } | undefined;
  if (!row) return null;
  try {
    const assets = (JSON.parse(row.data).assets ?? []) as Array<{ id: string; role: string }>;
    for (const role of ["avatar", "logo_light", "logo_dark"]) {
      const hit = assets.find((a) => a.role === role);
      if (hit) return hit.id;
    }
  } catch {}
  return null;
  } catch { return null; }
}

export function brandKitAvatarUrl(db: DatabaseSync, customerId: string): string | null {
  const id = brandKitAvatarId(db, customerId);
  return id ? `/api/brand-avatar?customerId=${encodeURIComponent(customerId)}&v=${encodeURIComponent(id)}` : null;
}
