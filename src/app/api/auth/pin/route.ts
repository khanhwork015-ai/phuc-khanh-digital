import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSqliteDb } from "@/db/sqlite";
import { getSessionUser, hashPassword, hashSessionToken, SESSION_COOKIE_NAME, verifyPassword } from "@/lib/auth";
import { pinActionSchema } from "@/lib/auth-schema";
import { createRateLimiter, getClientIp } from "@/lib/rate-limit";
import { newPinDeadline } from "@/lib/pin-session";

const isPinRateLimited = createRateLimiter(15 * 60 * 1000, 10);

export async function POST(req: Request) {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return NextResponse.json({ ok: false, message: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
  }

  const rateKey = `${sessionUser.id}:${getClientIp(req)}`;
  if (isPinRateLimited(rateKey)) {
    return NextResponse.json(
      { ok: false, message: "Bạn nhập sai mã PIN quá nhiều lần. Vui lòng thử lại sau 15 phút." },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Dữ liệu không hợp lệ." }, { status: 400 });
  }

  const parsed = pinActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: parsed.error.issues[0]?.message ?? "Mã PIN phải gồm đúng 4 chữ số." },
      { status: 400 },
    );
  }

  const db = getSqliteDb();
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) return NextResponse.json({ ok: false, message: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = db
      .prepare(`SELECT u.id, u.pin_hash, u.pin_enabled, s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id
        WHERE s.id=? AND u.id=? AND u.is_active=1 LIMIT 1`)
      .get(hashSessionToken(token), sessionUser.id) as { id: string; pin_hash: string | null; pin_enabled: number | null; expires_at: string } | undefined;

    const pinVerifiedUntil = row && newPinDeadline(row.expires_at);
    if (!row || !pinVerifiedUntil) return NextResponse.json({ ok: false, message: "Phiên đăng nhập đã hết hạn." }, { status: 401 });

    if (row.pin_enabled === 0) {
      // Admin đã tắt PIN trong lúc người dùng còn đứng ở màn nhập: mở khoá thay vì báo sai PIN.
      // Không ghi hay kiểm tra PIN nào; PIN cũ (nếu có) được giữ nguyên.
      return NextResponse.json({ ok: true, hasPin: false, pinVerifiedUntil: row.expires_at });
    }

    if (!row.pin_hash) {
      if (!parsed.data.confirmPin || parsed.data.confirmPin !== parsed.data.pin) {
        return NextResponse.json(
          { ok: false, message: "Mã PIN xác nhận không khớp." },
          { status: 400 },
        );
      }

      const now = new Date().toISOString();
      db.prepare("UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ?").run(
        hashPassword(parsed.data.pin),
        now,
        row.id,
      );

    } else if (!verifyPassword(parsed.data.pin, row.pin_hash)) {
      return NextResponse.json({ ok: false, message: "Mã PIN không chính xác." }, { status: 401 });
    }

    db.prepare("UPDATE sessions SET pin_verified_until=? WHERE id=? AND user_id=?")
      .run(pinVerifiedUntil, hashSessionToken(token), row.id);
    db.exec("COMMIT");
    return NextResponse.json({ ok: true, hasPin: true, pinVerifiedUntil });
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
  }
}
