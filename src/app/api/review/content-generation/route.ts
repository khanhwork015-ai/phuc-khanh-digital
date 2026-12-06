import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { requireContentManageApi } from "@/lib/api-auth";
import { canAccessCustomer, canEditCustomer } from "@/lib/fanpage-access";
import { readEngineHistory, queueBridgeContent } from "@/lib/approval-bridge";
import { activeGenerationRequest, GENERATION_RECONCILIATION_DELAY_MS, refreshGenerationRequests } from "@/lib/content-generation";
import { recordActivity } from "@/lib/activity-log";
import type { SessionUser } from "@/lib/auth";

const customerSchema = z.string().trim().min(1).max(160);
const createSchema = z.object({
  requestId: z.string().uuid(), customerId: customerSchema,
  count: z.number().int().min(1).max(30), note: z.string().trim().max(2_000).default(""),
});
const resolveSchema = z.object({
  action: z.literal("resolve_stopped"), requestId: z.string().uuid(), customerId: customerSchema,
  expectedStatus: z.enum(["submitting", "queued"]), expectedJobId: z.string().max(240),
  reason: z.string().trim().min(10).max(1500), acknowledgeStopped: z.literal(true),
}).strict();

function resolveStopped(input: z.infer<typeof resolveSchema>, user: SessionUser) {
  const db = getSqliteDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = db.prepare(`SELECT customer_id AS customerId,status,job_id AS jobId,created_at AS createdAt
      FROM content_generation_requests WHERE id=?`).get(input.requestId) as
      { customerId: string; status: string; jobId: string; createdAt: string } | undefined;
    if (!current || current.customerId !== input.customerId) {
      db.exec("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Không tìm thấy yêu cầu của Brand này." }, { status: 404 });
    }
    const started = Date.parse(current.createdAt);
    if (current.status !== input.expectedStatus || current.jobId !== input.expectedJobId ||
        !Number.isFinite(started) || Date.now() - started < GENERATION_RECONCILIATION_DELAY_MS) {
      db.exec("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Yêu cầu vừa thay đổi hoặc còn đang gửi. Chờ ít nhất 2 phút rồi tải lại tiến độ trước khi đối soát." }, { status: 409 });
    }
    const now = new Date().toISOString();
    const updated = db.prepare(`UPDATE content_generation_requests SET status='failed',resolved_by=?,resolved_at=?,resolution_note=?
      WHERE id=? AND customer_id=? AND status=? AND job_id=?`).run(user.username, now, input.reason,
        input.requestId, input.customerId, input.expectedStatus, input.expectedJobId);
    if (updated.changes !== 1) throw new Error("Yêu cầu vừa thay đổi.");
    const brand = db.prepare("SELECT business_name AS name,javis_client_slug AS slug FROM customers WHERE id=?").get(input.customerId) as
      { name: string; slug: string | null };
    recordActivity(db, { actorName: user.username, actorRole: user.role, action: "generation_resolved",
      brandName: brand.name, brandSlug: brand.slug ?? "", detail: `Yêu cầu ${input.requestId}; job ${current.jobId || '(chưa có mã)'}; ${input.reason}`,
      eventKey: `generation-resolved:${input.requestId}`, occurredAt: now });
    db.exec("COMMIT");
    return NextResponse.json({ ok: true, message: "Đã ghi nhận đối soát và mở khóa đợt mới. Hệ thống không tự hủy hoặc gửi lại việc trên Javis." });
  } catch {
    db.exec("ROLLBACK");
    return NextResponse.json({ ok: false, message: "Chưa lưu được kết quả đối soát. Yêu cầu cũ vẫn được giữ để tránh giao trùng." }, { status: 503 });
  }
}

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
  const search = new URL(req.url).searchParams;
  const customerId = customerSchema.safeParse(search.get("customerId"));
  if (!customerId.success) return NextResponse.json({ ok: false, message: "Thiếu Brand cần theo dõi." }, { status: 400 });
  const requestId = z.string().uuid().optional().safeParse(search.get("requestId") ?? undefined);
  if (!requestId.success) return NextResponse.json({ ok: false, message: "Mã yêu cầu cần theo dõi không hợp lệ." }, { status: 400 });
  const brand = customerFor(auth.user, customerId.data);
  if (!brand) return NextResponse.json({ ok: false, message: "Không tìm thấy Brand được cấp quyền." }, { status: 404 });
  if (!brand.brandSlug) return NextResponse.json({ ok: false, message: "Brand chưa có mã Javis để tạo bài." }, { status: 409 });

  const db = getSqliteDb();
  try {
    const history = await readEngineHistory();
    const counts = refreshGenerationRequests(db, brand.id, brand.brandSlug, history.posts);
    const knownRequest = requestId.data ? db.prepare("SELECT id,status FROM content_generation_requests WHERE id=? AND customer_id=?")
      .get(requestId.data, brand.id) ?? null : null;
    return NextResponse.json({ ok: true, ...counts, activeRequest: activeGenerationRequest(db, brand.id, brand.brandSlug, history.posts),
      knownRequest, canResolve: auth.user.role === "ADMIN" }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: false, message: "Chưa kết nối được Javis để cập nhật tiến độ." }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const auth = await requireContentManageApi();
  if (!auth.ok) return auth.response;
  const body: unknown = await req.json().catch(() => null);
  if (body && typeof body === "object" && "action" in body) {
    if (auth.user.role !== "ADMIN") return NextResponse.json({ ok: false, message: "Chỉ Admin được đối soát yêu cầu tạo bài." }, { status: 403 });
    const resolution = resolveSchema.safeParse(body);
    if (!resolution.success) return NextResponse.json({ ok: false, message: "Cần đúng mã yêu cầu, trạng thái, lý do và xác nhận đã kiểm tra công việc cũ." }, { status: 400 });
    if (!editableCustomerFor(auth.user, resolution.data.customerId)) return NextResponse.json({ ok: false, message: "Không tìm thấy Brand được cấp quyền." }, { status: 404 });
    return resolveStopped(resolution.data, auth.user);
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, retryable: true, message: "Số lượng hoặc ghi chú tạo bài không hợp lệ." }, { status: 400 });
  const input = parsed.data;
  const brand = editableCustomerFor(auth.user, input.customerId);
  if (!brand) return NextResponse.json({ ok: false, retryable: true, message: "Không tìm thấy Brand được cấp quyền." }, { status: 404 });
  if (!brand.brandSlug) return NextResponse.json({ ok: false, retryable: true, message: "Brand chưa có mã Javis để tạo bài." }, { status: 409 });

  const db = getSqliteDb();
  const existing = db.prepare("SELECT customer_id AS customerId, requested_count AS count, note, status FROM content_generation_requests WHERE id = ?")
    .get(input.requestId) as { customerId: string; count: number; note: string; status: string } | undefined;
  if (existing) {
    if (existing.customerId !== input.customerId || existing.count !== input.count || existing.note !== input.note)
      return NextResponse.json({ ok: false, retryable: true, message: "Mã yêu cầu đã được dùng cho nội dung khác." }, { status: 409 });
    if (existing.status === "failed") return NextResponse.json({ ok: false, retryable: true, duplicate: true,
      message: "Yêu cầu này đã được đóng hoặc bị từ chối. Dùng đợt mới nếu cần giao lại việc." }, { status: 409 });
    if (existing.status === "submitting") return NextResponse.json({ ok: false, retryable: false, duplicate: true,
      message: "Yêu cầu đang chờ xác nhận. Đã giữ mã cũ để tránh giao trùng; kiểm tra tiến độ hoặc đối soát với Admin." }, { status: 202 });
    return NextResponse.json({ ok: true, duplicate: true, message: "Yêu cầu này đã được ghi nhận; đang kiểm tra tiến độ." }, { headers: { "Cache-Control": "private, no-store" } });
  }

  let history: Awaited<ReturnType<typeof readEngineHistory>>;
  try { history = await readEngineHistory(); }
  catch { return NextResponse.json({ ok: false, retryable: true, message: "Chưa kết nối được Javis. Yêu cầu chưa được gửi." }, { status: 503 }); }
  const counts = refreshGenerationRequests(db, brand.id, brand.brandSlug, history.posts);

  db.exec("BEGIN IMMEDIATE");
  try {
    const active = db.prepare("SELECT id FROM content_generation_requests WHERE customer_id = ? AND status IN ('submitting', 'queued') LIMIT 1").get(brand.id);
    if (active) {
      db.exec("ROLLBACK");
      return NextResponse.json({ ok: false, retryable: true, message: `Brand đang có ${counts.creating} bài trong yêu cầu trước. Chờ đồng bộ xong rồi hãy gửi đợt mới.` }, { status: 409 });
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
    if (job.outcome === "rejected" && !job.ok) {
      db.prepare("UPDATE content_generation_requests SET status = 'failed',last_error = ? WHERE id = ? AND status='submitting'")
        .run("Bộ lập lịch đã từ chối yêu cầu.", input.requestId);
      return NextResponse.json({ ok: false, retryable: true, message: "Javis đã từ chối yêu cầu. Bạn có thể giao lại một đợt mới." }, { status: 502 });
    }
    if (job.outcome !== "accepted" || !job.ok || !job.id) {
      db.prepare("UPDATE content_generation_requests SET last_error = ? WHERE id = ? AND status='submitting'")
        .run("Chưa xác nhận được kết quả giao việc; cần kiểm tra công việc cũ trước khi gửi lại.", input.requestId);
      return NextResponse.json({ ok: false, retryable: false, message: "Chưa xác nhận được phản hồi từ Javis. Đã giữ mã yêu cầu để tránh giao trùng; tải lại tiến độ hoặc nhờ Admin đối soát." }, { status: 502 });
    }
    const accepted = db.prepare("UPDATE content_generation_requests SET status = 'queued', job_id = ?,last_error = '' WHERE id = ? AND status='submitting'")
      .run(job.id, input.requestId);
    if (accepted.changes !== 1) return NextResponse.json({ ok: false, retryable: false,
      message: "Yêu cầu vừa thay đổi trước khi nhận phản hồi. Kiểm tra công việc trên Javis; không gửi lại tự động." }, { status: 409 });
    return NextResponse.json({ ok: true, message: `Đã giao ${input.count} bài cho Cộng sự Sản xuất Content.` });
  } catch {
    // Keep the request in submitting state: the scheduler may have accepted it before the connection ended.
    return NextResponse.json({ ok: false, retryable: false, message: "Chưa xác nhận được phản hồi từ Javis. Đã giữ mã yêu cầu để tránh giao trùng; tải lại tiến độ hoặc nhờ Admin đối soát." }, { status: 502 });
  }
}
