import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSqliteDb } from "@/db/sqlite";
import { getSessionUser, hashPassword, hashSessionToken, SESSION_COOKIE_NAME, verifyPassword } from "@/lib/auth";
import { selfAccountSchema } from "@/lib/auth-schema";
import { createRateLimiter, getClientIp } from "@/lib/rate-limit";
import { recordActivity } from "@/lib/activity-log";
import type { ActivityRole } from "@/lib/activity-types";

const isLimited = createRateLimiter(15 * 60 * 1000, 10);

/** Người dùng tự đổi mật khẩu hoặc mã PIN của chính mình (không dùng được cho tài khoản khác). */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
  if (isLimited(`${user.id}:${getClientIp(req)}`)) {
    return NextResponse.json({ ok: false, message: "Bạn thử quá nhiều lần. Vui lòng thử lại sau 15 phút." }, { status: 429 });
  }

  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ ok: false, message: "Dữ liệu không hợp lệ." }, { status: 400 });
  }
  const parsed = selfAccountSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ." }, { status: 400 });
  }
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) return NextResponse.json({ ok: false, message: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
  const sessionId = hashSessionToken(token);

  const db = getSqliteDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = db.prepare(`SELECT u.id, u.username, u.role, u.password_hash, u.pin_hash, u.pin_enabled, s.expires_at
      FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.is_active=1 LIMIT 1`).get(sessionId, user.id) as
      { id: string; username: string; role: string; password_hash: string; pin_hash: string | null; pin_enabled: number | null; expires_at: string } | undefined;
    if (!row || Date.parse(row.expires_at) <= Date.now()) {
      db.exec("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
    }
    const now = new Date().toISOString();
    let detail: string;

    if (parsed.data.action === "password") {
      if (!verifyPassword(parsed.data.currentPassword, row.password_hash)) {
        db.exec("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Mật khẩu hiện tại không chính xác." }, { status: 400 });
      }
      if (parsed.data.newPassword === parsed.data.currentPassword) {
        db.exec("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Mật khẩu mới phải khác mật khẩu hiện tại." }, { status: 400 });
      }
      db.prepare("UPDATE users SET password_hash=?, updated_at=? WHERE id=?").run(hashPassword(parsed.data.newPassword), now, row.id);
      // Đăng xuất các thiết bị khác; phiên đang dùng được giữ để người dùng không bị văng ra.
      db.prepare("DELETE FROM sessions WHERE user_id=? AND id<>?").run(row.id, sessionId);
      detail = "Tự đổi mật khẩu (không lưu nội dung mật khẩu).";
    } else {
      if (row.pin_enabled === 0) {
        db.exec("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Mã PIN đang được tắt cho tài khoản này." }, { status: 400 });
      }
      if (!row.pin_hash) {
        db.exec("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Tài khoản chưa có mã PIN. Hãy tạo mã PIN ở màn nhập PIN trước." }, { status: 400 });
      }
      if (!verifyPassword(parsed.data.currentPin, row.pin_hash)) {
        db.exec("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Mã PIN hiện tại không chính xác." }, { status: 400 });
      }
      if (parsed.data.newPin === parsed.data.currentPin) {
        db.exec("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Mã PIN mới phải khác mã PIN hiện tại." }, { status: 400 });
      }
      db.prepare("UPDATE users SET pin_hash=?, updated_at=? WHERE id=?").run(hashPassword(parsed.data.newPin), now, row.id);
      // Thiết bị khác phải nhập lại PIN mới; phiên này vừa nhập đúng PIN cũ nên giữ nguyên.
      db.prepare("UPDATE sessions SET pin_verified_until=NULL WHERE user_id=? AND id<>?").run(row.id, sessionId);
      detail = "Tự đổi mã PIN.";
    }

    recordActivity(db, { actorName: row.username, actorRole: row.role as ActivityRole, action: "account_updated", postTitle: row.username, detail: `Tài khoản: ${row.username}. ${detail}` });
    db.exec("COMMIT");
    return NextResponse.json({ ok: true });
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
  }
}
