import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { z } from "zod";
import type { UserRole } from "../db/types.ts";
import { canEditCustomer } from "./fanpage-access.ts";
import { contentRequestStatuses, type ContentRequest, type ContentRequestCounts, type ContentRequestList, type ContentRequestSummary } from "./content-request-types.ts";

export class ContentRequestError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export type RequestActor = { id: string; username: string; role: UserRole; customerIds: string[] };
export function vietnamDay(now = Date.now()) { return new Date(now + 7 * 3600_000).toISOString().slice(0, 10); }
function validDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
const referenceSchema = z.string().trim().max(1000, "Tài liệu tham khảo tối đa 1.000 ký tự.").default("").refine((value) => {
  const links = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return links.length <= 5 && links.every((link) => { try { return ["https:", "http:"].includes(new URL(link).protocol); } catch { return false; } });
}, "Nhập tối đa 5 liên kết http/https, mỗi liên kết một dòng.");
const createSchema = z.object({
  customerId: z.string().min(1).max(100), submissionKey: z.uuid(),
  content: z.string().trim().min(10, "Bạn mô tả mong muốn ít nhất 10 ký tự nhé.").max(3000, "Nội dung tối đa 3.000 ký tự."),
  requestedFor: z.string().default("").refine((value) => !value || (validDay(value) && value >= vietnamDay()), "Ngày mong muốn phải hợp lệ và từ hôm nay trở đi."),
  references: referenceSchema,
}).strict();
const updateSchema = z.object({
  version: z.number().int().positive(), status: z.enum(contentRequestStatuses).optional(),
  assignedTo: z.string().max(100).nullable().optional(), internalNote: z.string().trim().max(3000).optional(),
  reply: z.string().trim().max(2000).optional(),
}).strict();
const replySchema = z.object({ version: z.number().int().positive(), message: z.string().trim().min(3, "Thông tin bổ sung tối thiểu 3 ký tự.").max(2000) }).strict();

export function migrateContentRequests(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS content_requests (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
    customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL, requester_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    submission_key TEXT NOT NULL, brand_name TEXT NOT NULL, customer_name TEXT NOT NULL, requester_username TEXT NOT NULL,
    content TEXT NOT NULL, requested_for TEXT NOT NULL DEFAULT '', reference_links TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','received','needs_info','in_progress','completed')),
    assigned_to TEXT REFERENCES users(id) ON DELETE SET NULL, internal_note TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT,
    UNIQUE(requester_id, submission_key));
    CREATE INDEX IF NOT EXISTS content_requests_customer ON content_requests(customer_id, sequence DESC);
    CREATE INDEX IF NOT EXISTS content_requests_requester ON content_requests(requester_id, sequence DESC);
    CREATE INDEX IF NOT EXISTS content_requests_status ON content_requests(status, created_at);
    CREATE TABLE IF NOT EXISTS content_request_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL REFERENCES content_requests(id) ON DELETE CASCADE,
      actor_username TEXT NOT NULL, actor_role TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS content_request_messages_request ON content_request_messages(request_id, id);
    CREATE TABLE IF NOT EXISTS content_request_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, event_key TEXT NOT NULL UNIQUE,
      request_id TEXT REFERENCES content_requests(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('request','report')), payload TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent')),
      attempts INTEGER NOT NULL DEFAULT 0, available_at TEXT NOT NULL, lock_token TEXT, locked_until TEXT,
      last_error TEXT NOT NULL DEFAULT '', sent_at TEXT, failed_webhook_hash TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS content_request_notifications_pending ON content_request_notifications(status, available_at);`);
  const columns = db.prepare("PRAGMA table_info(content_request_notifications)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "failed_webhook_hash")) db.exec("ALTER TABLE content_request_notifications ADD COLUMN failed_webhook_hash TEXT NOT NULL DEFAULT ''");
}

function scope(actor: RequestActor) {
  if (actor.role === "ADMIN" || actor.role === "DIRECTOR") return { sql: "1=1", args: [] as SQLInputValue[] };
  const assigned = "EXISTS (SELECT 1 FROM user_fanpage_access a WHERE a.user_id = ? AND a.customer_id = r.customer_id)";
  return actor.role === "CUSTOMER" ? { sql: "r.requester_id = ? AND " + assigned, args: [actor.id, actor.id] as SQLInputValue[] }
    : { sql: assigned, args: [actor.id] as SQLInputValue[] };
}
type RequestRow = { number: number; requesterId: string | null; completedAt: string | null } & Omit<ContentRequest, "code" | "messages" | "notification">;
const selectRequest = `SELECT r.id, r.sequence AS number, r.customer_id AS customerId, r.requester_id AS requesterId,
  r.brand_name AS brandName, r.customer_name AS customerName, r.requester_username AS requesterUsername,
  r.content, r.requested_for AS requestedFor, r.reference_links AS "references", r.status, r.version,
  r.assigned_to AS assignedTo, u.username AS assigneeUsername, r.internal_note AS internalNote,
  r.created_at AS createdAt, r.updated_at AS updatedAt, r.completed_at AS completedAt
  FROM content_requests r LEFT JOIN users u ON u.id = r.assigned_to`;
function present(row: RequestRow, actor: RequestActor): ContentRequest {
  return { id: row.id, customerId: row.customerId ?? "", brandName: row.brandName, customerName: row.customerName,
    requesterUsername: row.requesterUsername, content: row.content, requestedFor: row.requestedFor, references: row.references,
    status: row.status, version: row.version, createdAt: row.createdAt, updatedAt: row.updatedAt,
    code: "YC-" + String(row.number).padStart(4, "0"), messages: [],
    ...(actor.role === "CUSTOMER" ? {} : { editable: canEditCustomer(actor, row.customerId ?? ""), internalNote: row.internalNote, assignedTo: row.assignedTo, assigneeUsername: row.assigneeUsername }) };
}
export function getContentRequest(db: DatabaseSync, actor: RequestActor, id: string): ContentRequest | null {
  const access = scope(actor);
  const row = db.prepare(selectRequest + " WHERE r.id = ? AND " + access.sql).get(id, ...access.args) as RequestRow | undefined;
  if (!row) return null;
  const result = present(row, actor);
  result.messages = db.prepare(`SELECT id, actor_username AS actorUsername, actor_role AS actorRole, message, created_at AS createdAt
    FROM content_request_messages WHERE request_id = ? ORDER BY id`).all(id) as ContentRequest["messages"];
  if (actor.role !== "CUSTOMER") result.notification = db.prepare(`SELECT status, attempts, last_error AS lastError, sent_at AS sentAt
    FROM content_request_notifications WHERE request_id = ? AND kind = 'request'`).get(id) as ContentRequest["notification"];
  return result;
}
function counts(db: DatabaseSync, actor: RequestActor): ContentRequestCounts {
  const access = scope(actor), result: ContentRequestCounts = { new: 0, received: 0, needs_info: 0, in_progress: 0, completed: 0 };
  const rows = db.prepare("SELECT r.status, count(*) AS n FROM content_requests r WHERE " + access.sql + " GROUP BY r.status").all(...access.args) as Array<{ status: keyof ContentRequestCounts; n: number }>;
  for (const row of rows) result[row.status] = row.n;
  return result;
}
export function listContentRequests(db: DatabaseSync, actor: RequestActor, options: { page?: number; status?: string; q?: string; customerId?: string; countOnly?: boolean } = {}): ContentRequestList {
  const access = scope(actor), clauses = [access.sql], args = access.args;
  const page = options.page ?? 0;
  if (!Number.isInteger(page) || page < 0 || page > 10000) throw new ContentRequestError("Trang không hợp lệ.");
  if (options.status) {
    if (!contentRequestStatuses.includes(options.status as ContentRequest["status"])) throw new ContentRequestError("Trạng thái không hợp lệ.");
    clauses.push("r.status = ?"); args.push(options.status);
  }
  if (options.customerId) { clauses.push("r.customer_id = ?"); args.push(options.customerId); }
  if (options.q) {
    if (options.q.length > 200) throw new ContentRequestError("Từ khóa tối đa 200 ký tự.");
    clauses.push("(r.brand_name LIKE ? OR r.requester_username LIKE ? OR r.content LIKE ? OR ('YC-' || printf('%04d',r.sequence)) LIKE ?)");
    args.push(...Array<SQLInputValue>(4).fill("%" + options.q + "%"));
  }
  const where = " WHERE " + clauses.join(" AND ");
  const total = (db.prepare("SELECT count(*) AS n FROM content_requests r" + where).get(...args) as { n: number }).n;
  const rows = options.countOnly ? [] : db.prepare(selectRequest + where + " ORDER BY r.sequence DESC LIMIT 20 OFFSET ?").all(...args, page * 20) as unknown as RequestRow[];
  return { requests: rows.map((row) => present(row, actor)), total, page, pageSize: 20, counts: counts(db, actor) };
}
export function createContentRequest(db: DatabaseSync, actor: RequestActor, raw: unknown) {
  if (!["CUSTOMER", "ADMIN", "DIRECTOR", "MODERATOR"].includes(actor.role))
    throw new ContentRequestError("Bạn không có quyền gửi yêu cầu nội dung.", 403);
  const input = createSchema.parse(raw);
  if (actor.role !== "CUSTOMER" && !canEditCustomer(actor, input.customerId))
    throw new ContentRequestError("Bạn chưa được cấp quyền gửi yêu cầu cho Brand này.", 403);
  const customer = (actor.role === "CUSTOMER"
    ? db.prepare(`SELECT c.business_name AS name, c.full_name AS customerName FROM customers c
        JOIN user_fanpage_access a ON a.customer_id = c.id WHERE c.id = ? AND a.user_id = ?`).get(input.customerId, actor.id)
    : db.prepare(`SELECT business_name AS name, full_name AS customerName FROM customers WHERE id = ?`).get(input.customerId)) as { name: string; customerName: string } | undefined;
  if (!customer) throw new ContentRequestError(actor.role === "CUSTOMER" ? "Không tìm thấy Brand được gán cho bạn." : "Không tìm thấy Brand.", 404);
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = db.prepare("SELECT id, customer_id, content, requested_for, reference_links FROM content_requests WHERE requester_id = ? AND submission_key = ?")
      .get(actor.id, input.submissionKey) as { id: string; customer_id: string; content: string; requested_for: string; reference_links: string } | undefined;
    if (existing) {
      if (existing.customer_id !== input.customerId || existing.content !== input.content || existing.requested_for !== input.requestedFor || existing.reference_links !== input.references)
        throw new ContentRequestError("Khóa gửi này đã dùng cho yêu cầu khác. Tải lại biểu mẫu trước khi gửi.", 409);
      db.exec("COMMIT");
      return { request: getContentRequest(db, actor, existing.id)!, created: false };
    }
    const recent = (db.prepare("SELECT count(*) AS n FROM content_requests WHERE requester_id = ? AND created_at > ?")
      .get(actor.id, new Date(Date.now() - 10 * 60000).toISOString()) as { n: number }).n;
    if (recent >= 10) throw new ContentRequestError("Bạn đã gửi nhiều yêu cầu. Vui lòng thử lại sau ít phút.", 429);
    const id = randomUUID(), now = new Date().toISOString();
    db.prepare(`INSERT INTO content_requests(id, customer_id, requester_id, submission_key, brand_name, customer_name,
      requester_username, content, requested_for, reference_links, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, input.customerId, actor.id, input.submissionKey, customer.name, customer.customerName || customer.name,
        actor.username, input.content, input.requestedFor, input.references, now, now);
    db.prepare("INSERT INTO content_request_notifications(event_key,request_id,kind,available_at) VALUES(?,?,'request',?)").run("request:" + id, id, now);
    db.exec("COMMIT");
    return { request: getContentRequest(db, actor, id)!, created: true };
  } catch (error) { if (db.isTransaction) db.exec("ROLLBACK"); throw error; }
}
export function contentRequestAssignees(db: DatabaseSync, actor: RequestActor) {
  if (actor.role === "CUSTOMER") throw new ContentRequestError("Không có quyền xem nhân sự.", 403);
  return (db.prepare(`SELECT u.id, u.username, u.role FROM users u WHERE u.is_active = 1 AND u.role IN ('ADMIN','MODERATOR','DIRECTOR')
    AND (u.role = 'ADMIN' OR EXISTS (SELECT 1 FROM user_fanpage_access a WHERE a.user_id = u.id
      AND ( ? IN ('ADMIN','DIRECTOR') OR EXISTS (SELECT 1 FROM user_fanpage_access own WHERE own.user_id = ? AND own.customer_id = a.customer_id))))
    ORDER BY u.username`).all(actor.role, actor.id) as Array<{ id: string; username: string; role: string }>).map((user) => ({ ...user,
      customerIds: (db.prepare("SELECT customer_id AS id FROM user_fanpage_access WHERE user_id = ?").all(user.id) as Array<{ id: string }>).map((row) => row.id)
        .filter((id) => actor.role !== "MODERATOR" || actor.customerIds.includes(id)),
    }));
}
export function updateContentRequest(db: DatabaseSync, actor: RequestActor, id: string, raw: unknown) {
  if (actor.role !== "ADMIN" && actor.role !== "MODERATOR" && actor.role !== "DIRECTOR") throw new ContentRequestError("Bạn không có quyền xử lý yêu cầu.", 403);
  const input = updateSchema.parse(raw);
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = getContentRequest(db, actor, id);
    if (!current) throw new ContentRequestError("Không tìm thấy yêu cầu.", 404);
    if (!canEditCustomer(actor, current.customerId)) throw new ContentRequestError("Bạn chưa được cấp quyền xử lý Brand này.", 403);
    if (current.version !== input.version) throw new ContentRequestError("Yêu cầu vừa thay đổi. Vui lòng tải lại trước khi lưu.", 409);
    const status = input.status ?? current.status, assignedTo = input.assignedTo === undefined ? current.assignedTo : input.assignedTo;
    if (assignedTo && !db.prepare(`SELECT 1 FROM users u WHERE u.id = ? AND u.is_active = 1 AND (u.role = 'ADMIN' OR
      (u.role IN ('MODERATOR','DIRECTOR') AND EXISTS(SELECT 1 FROM user_fanpage_access a WHERE a.user_id = u.id AND a.customer_id = ?)))`).get(assignedTo, current.customerId))
      throw new ContentRequestError("Người phụ trách phải có quyền xử lý Brand này.");
    if (status !== current.status && (status === "needs_info" || status === "completed") && (!input.reply || input.reply.length < 3))
      throw new ContentRequestError("Hãy nhập phản hồi cho khách khi cần bổ sung hoặc hoàn tất.");
    const now = new Date().toISOString();
    db.prepare(`UPDATE content_requests SET status = ?, assigned_to = ?, internal_note = ?, version = version + 1, updated_at = ?, completed_at = ? WHERE id = ?`)
      .run(status, assignedTo ?? null, input.internalNote ?? current.internalNote ?? "", now,
        status === "completed" ? current.status === "completed" ? (db.prepare("SELECT completed_at AS at FROM content_requests WHERE id = ?").get(id) as { at: string }).at : now : null, id);
    if (input.reply) db.prepare("INSERT INTO content_request_messages(request_id,actor_username,actor_role,message,created_at) VALUES(?,?,?,?,?)").run(id, actor.username, actor.role, input.reply, now);
    db.exec("COMMIT");
    return getContentRequest(db, actor, id)!;
  } catch (error) { if (db.isTransaction) db.exec("ROLLBACK"); throw error; }
}
export function replyToContentRequest(db: DatabaseSync, actor: RequestActor, id: string, raw: unknown) {
  if (actor.role !== "CUSTOMER") throw new ContentRequestError("Chỉ khách hàng được bổ sung thông tin ở cổng này.", 403);
  const input = replySchema.parse(raw);
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = getContentRequest(db, actor, id);
    if (!current) throw new ContentRequestError("Không tìm thấy yêu cầu.", 404);
    if (current.version !== input.version) throw new ContentRequestError("Yêu cầu vừa thay đổi. Vui lòng tải lại trước khi gửi.", 409);
    if (current.status === "completed") throw new ContentRequestError("Yêu cầu đã hoàn tất. Bạn có thể gửi yêu cầu mới.", 409);
    const recent = (db.prepare("SELECT count(*) AS n FROM content_request_messages WHERE request_id = ? AND actor_role = 'CUSTOMER' AND created_at > ?")
      .get(id, new Date(Date.now() - 10 * 60000).toISOString()) as { n: number }).n;
    if (recent >= 10) throw new ContentRequestError("Bạn đã gửi nhiều thông tin bổ sung. Vui lòng thử lại sau ít phút.", 429);
    const now = new Date().toISOString();
    db.prepare("INSERT INTO content_request_messages(request_id,actor_username,actor_role,message,created_at) VALUES(?,?,?,?,?)").run(id, actor.username, actor.role, input.message, now);
    db.prepare("UPDATE content_requests SET status = ?, version = version + 1, updated_at = ? WHERE id = ?").run(current.status === "needs_info" ? "received" : current.status, now, id);
    db.prepare("INSERT INTO content_request_notifications(event_key,request_id,kind,payload,available_at) VALUES(?,?,'request',?,?)")
      .run("supplement:" + id + ":" + (current.version + 1), id, JSON.stringify({ supplement: input.message }), now);
    db.exec("COMMIT");
    return getContentRequest(db, actor, id)!;
  } catch (error) { if (db.isTransaction) db.exec("ROLLBACK"); throw error; }
}
export function contentRequestSummary(db: DatabaseSync, options: { from?: string; to?: string } = {}): ContentRequestSummary {
  const from = options.from ?? vietnamDay(), to = options.to ?? from;
  if (!validDay(from) || !validDay(to) || from > to || Date.parse(to) - Date.parse(from) > 366 * 86400000) throw new ContentRequestError("Khoảng ngày không hợp lệ (tối đa 366 ngày).");
  const start = new Date(from + "T00:00:00+07:00").toISOString(), end = new Date(Date.parse(to + "T00:00:00+07:00") + 86400000).toISOString();
  const brands = db.prepare(`SELECT coalesce(customer_id,'') AS customerId, brand_name AS brandName,
    sum(created_at >= ? AND created_at < ?) AS received,
    sum(completed_at >= ? AND completed_at < ?) AS completed,
    sum(status != 'completed') AS backlog FROM content_requests GROUP BY customer_id, brand_name ORDER BY brand_name`)
    .all(start, end, start, end) as ContentRequestSummary["brands"];
  const backlog = counts(db, { id: "", username: "", role: "ADMIN", customerIds: [] });
  backlog.completed = 0;
  return { from, to, received: brands.reduce((sum, brand) => sum + brand.received, 0), completed: brands.reduce((sum, brand) => sum + (brand.completed ?? 0), 0),
    backlog, brands: brands.map((brand) => ({ ...brand, completed: brand.completed ?? 0 })) };
}
