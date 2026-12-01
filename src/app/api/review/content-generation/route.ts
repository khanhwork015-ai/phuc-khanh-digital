import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { requireContentManageApi } from "@/lib/api-auth";
import { canAccessCustomer, canEditCustomer } from "@/lib/fanpage-access";
import { readEngineHistory, queueBridgeContent } from "@/lib/approval-bridge";
import { refreshGenerationRequests } from "@/lib/content-generation";
import type { SessionUser } from "@/lib/auth";

const customerSchema = z.string().trim().min(1).max(160);
const createSchema = z.object({
  requestId: z.string().uuid(), customerId: customerSchema,
  count: z.number().int().min(1).max(30), note: z.string().trim().max(2_000).default(""),
});

function customerFor(user: SessionUser, customerId: string) {
  const db = getSqliteDb();
  if (!canAccessCustomer(user, customerId)) return null;
  const customer = db.prepare("SELECT id, business_name AS brandName, javis_client_slug AS brandSlug FROM customers WHERE id = ? LIMIT 1")
    .get(customerId) as { id: string; brandName: string; brandSlug: string | null } | undefined;
  return customer ?? null;
}

function editableCustomerFor(user: SessionUser, customerId: string) {
  if (!canEditCustomer(user, customerId)) return null;
  const db = getSqliteDb();
  return db.prepare("SELECT id, business_name AS brandName, javis_client_slug AS brandSlug FROM customers WHERE id = ? LIMIT 1")
    .get(customerId) as { id: string; brandName: string; brandSlug: string | null } | undefined ?? null;
}

export async function GET(req: Request) {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;
  const customerId = customerSchema.safeParse(new URL(req.url).searchParams.get("customerId"));
  if (!customerId.success) return NextResponse.json({ ok: false, message: "Thiếu Brand cần theo dõi." }, { status: 400 });
  const brand = customerFor(auth.user, customerId.data);
  if (!brand) return NextResponse.json({ ok: false, message: "Không tìm thấy Brand được cấp quyền." }, { status: 404 });
  if (!brand.brandSlug) return NextResponse.json({ ok: false, message: "Brand chưa có mã Javis để tạo bài." }, { status: 409 });

  const db = getSqliteDb();
  try {
    const history = await readEngineHistory();
    const counts = refreshGenerationRequests(db, brand.id, brand.brandSlug, history.posts);
    return NextResponse.json({ ok: true, ...counts }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: false, message: "Chưa kết nối được Javis để cập nhật tiến độ." }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Số lượng hoặc ghi chú tạo bài không hợp lệ." }, { status: 400 });
  const input = parsed.data;
  const brand = editableCustomerFor(auth.user, input.customerId);
  if (!brand) return NextResponse.json({ ok: false, message: "Không tìm thấy Brand được cấp quyền." }, { status: 404 });
  if (!brand.brandSlug) return NextResponse.json({ ok: false, message: "Brand chưa có mã Javis để tạo bài." }, { status: 409 });

  const db = getSqliteDb();
  const existing = db.prepare("SELECT customer_id AS customerId, requested_count AS count, note, status FROM content_generation_requests WHERE id = ?")
    .get(input.requestId) as { customerId: string; count: number; note: string; status: string } | undefined;
  if (existing) {
    if (existing.customerId !== input.customerId || existing.count !== input.count || existing.note !== input.note)
      return NextResponse.json({ ok: false, message: "Mã yêu cầu đã được dùng cho nội dung khác." }, { status: 409 });
    return NextResponse.json({ ok: true, duplicate: true, message: "Yêu cầu này đã được ghi nhận; đang kiểm tra tiến độ." }, { headers: { "Cache-Control": "private, no-store" } });
  }

  let history: Awaited<ReturnType<typeof readEngineHistory>>;
  try { history = await readEngineHistory(); }
  catch { return NextResponse.json({ ok: false, message: "Chưa kết nối được Javis. Yêu cầu chưa được gửi." }, { status: 503 }); }
  const counts = refreshGenerationRequests(db, brand.id, brand.brandSlug, history.posts);

  db.exec("BEGIN IMMEDIATE");
  try {
    const active = db.prepare("SELECT id FROM content_generation_requests WHERE customer_id = ? AND status IN ('submitting', 'queued') LIMIT 1").get(brand.id);
    if (active) {
      db.exec("ROLLBACK");
      return NextResponse.json({ ok: false, message: `Brand đang có ${counts.creating} bài trong yêu cầu trước. Chờ đồng bộ xong rồi hãy gửi đợt mới.` }, { status: 409 });
    }
    db.prepare(`INSERT INTO content_generation_requests
      (id, customer_id, requested_by, requested_count, note, status, baseline_files, created_at)
      VALUES (?, ?, ?, ?, ?, 'submitting', ?, ?)`)
      .run(input.requestId, brand.id, auth.user.username, input.count, input.note,
        JSON.stringify(history.posts.filter((post) => post.brandSlug === brand.brandSlug).map((post) => post.file)), new Date().toISOString());
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  try {
    const job = await queueBridgeContent({ ...input, brandSlug: brand.brandSlug, brandName: brand.brandName });
    if (!job.ok || !job.id) {
      db.prepare("UPDATE content_generation_requests SET status = 'failed' WHERE id = ?").run(input.requestId);
      return NextResponse.json({ ok: false, retryable: true, message: job.error ?? "Javis chưa xác nhận việc giao bài." }, { status: 502 });
    }
    db.prepare("UPDATE content_generation_requests SET status = 'queued', job_id = ? WHERE id = ?").run(job.id, input.requestId);
    return NextResponse.json({ ok: true, message: `Đã giao ${input.count} bài cho Cộng sự Sản xuất Content.` });
  } catch {
    // Keep the request in submitting state: the scheduler may have accepted it before the connection ended.
    return NextResponse.json({ ok: false, message: "Chưa xác nhận được phản hồi từ Javis. Đã giữ mã yêu cầu để tránh giao trùng; tải lại tiến độ trước khi thử lại." }, { status: 502 });
  }
}
