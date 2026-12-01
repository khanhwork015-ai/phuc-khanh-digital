import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createContentRequest, migrateContentRequests } from "./content-requests.ts";
import { buildRequestNotification, dispatchContentRequestNotifications, queueContentRequestReport } from "./content-request-notifications.ts";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE customers(id TEXT PRIMARY KEY, business_name TEXT, full_name TEXT);
    CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT); CREATE TABLE user_fanpage_access(user_id TEXT,customer_id TEXT);
    INSERT INTO customers VALUES('a','Brand A','Khách A'); INSERT INTO users VALUES('client','client');
    INSERT INTO user_fanpage_access VALUES('client','a');`);
  migrateContentRequests(db);
  const request = createContentRequest(db, { id: "client", username: "client", role: "CUSTOMER", customerIds: ["a"] }, {
    customerId: "a", submissionKey: crypto.randomUUID(), content: "@everyone " + "Nội dung khách muốn giữ nguyên. ".repeat(50), references: "https://example.com/", requestedFor: "",
  }).request;
  return { db, request };
}
const requestsWebhook = "https://discord.com/api/webhooks/111111111111111111/requests-token";
const reportsWebhook = "https://discord.com/api/webhooks/222222222222222222/report-token";

test("Chi tiết chỉ gửi webhook yêu cầu, tắt mentions và không mất nội dung khi thiếu webhook", async () => {
  const { db, request } = fixture();
  try {
    let calls = 0;
    const captured: Array<{ url: string; payload: { allowed_mentions: unknown; embeds: Array<{ description: string; url: string }> } }> = [];
    const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
      calls++;
      const payload = JSON.parse(String(init?.body));
      captured.push({ url: String(url), payload });
      return Response.json({ id: "333333333333333333" });
    };
    await dispatchContentRequestNotifications(db, { requestsWebhook: "", reportsWebhook, fetcher });
    assert.equal(calls, 0);
    assert.equal((db.prepare("SELECT status FROM content_request_notifications").get() as { status: string }).status, "pending");
    db.exec("UPDATE content_request_notifications SET available_at = '2000-01-01'");
    await dispatchContentRequestNotifications(db, { requestsWebhook, reportsWebhook, dashboardUrl: "https://dashboard.example.com", fetcher });
    assert.equal(calls, 1);
    assert.equal(captured[0].url, requestsWebhook + "?wait=true");
    assert.deepEqual(captured[0].payload.allowed_mentions, { parse: [] });
    assert.equal(captured[0].payload.embeds[0].description, request.content);
    assert.equal(captured[0].payload.embeds[0].url, "https://dashboard.example.com/dashboard/content-requests?id=" + request.id);
    assert.equal((db.prepare("SELECT status FROM content_request_notifications").get() as { status: string }).status, "sent");
    await dispatchContentRequestNotifications(db, { requestsWebhook, fetcher });
    assert.equal(calls, 1);
  } finally { db.close(); }
});

test("Discord lỗi giữ hàng đợi; lock ngăn hai dispatcher gửi cùng một sự kiện", async () => {
  const { db } = fixture();
  try {
    await dispatchContentRequestNotifications(db, { requestsWebhook, fetcher: async () => new Response("error", { status: 500 }) });
    const failed = db.prepare("SELECT status, attempts, last_error AS error FROM content_request_notifications").get() as { status: string; attempts: number; error: string };
    assert.equal(failed.status, "pending"); assert.equal(failed.attempts, 1); assert.match(failed.error, /500/);
    db.exec("UPDATE content_request_notifications SET available_at = '2000-01-01'");
    let release!: () => void, started!: () => void, calls = 0;
    const signal = new Promise<void>((resolve) => { started = resolve; });
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const fetcher = async () => { calls++; started(); await pending; return Response.json({ id: "333333333333333333" }); };
    const first = dispatchContentRequestNotifications(db, { requestsWebhook, fetcher });
    await signal;
    await dispatchContentRequestNotifications(db, { requestsWebhook, fetcher });
    assert.equal(calls, 1); release(); await first;
    assert.equal((db.prepare("SELECT status FROM content_request_notifications").get() as { status: string }).status, "sent");
  } finally { db.close(); }
});

test("Báo cáo gửi kênh báo cáo, có tổng hợp và không chứa chi tiết hay gửi lặp cùng kỳ", async () => {
  const { db, request } = fixture();
  try {
    db.exec("UPDATE content_request_notifications SET status = 'sent'");
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    queueContentRequestReport(db, { from: today, to: today });
    queueContentRequestReport(db, { from: today, to: today });
    let calls = 0;
    let capturedUrl = "", capturedPayload = "";
    await dispatchContentRequestNotifications(db, { requestsWebhook, reportsWebhook, fetcher: async (url, init) => {
      calls++; capturedUrl = String(url); capturedPayload = String(init?.body);
      return Response.json({ id: "333333333333333333" });
    } });
    assert.equal(calls, 1);
    assert.equal(capturedUrl, reportsWebhook + "?wait=true");
    assert.match(capturedPayload, /Brand A/); assert.match(capturedPayload, /Nhận mới: 1/);
    assert.equal(capturedPayload.includes(request.content), false);
    assert.equal((db.prepare("SELECT status FROM content_request_notifications WHERE kind='report'").get() as { status: string }).status, "sent");
    assert.deepEqual(buildRequestNotification(request).allowed_mentions, { parse: [] });
  } finally { db.close(); }
});

test("429 có retry-after lỗi vẫn giữ sự kiện để thử lại và lock cũ được phục hồi", async () => {
  const { db } = fixture();
  try {
    await dispatchContentRequestNotifications(db, { requestsWebhook, fetcher: async () => new Response(JSON.stringify({ retry_after: "bad" }), { status: 429 }) });
    const failed = db.prepare("SELECT status, available_at AS at FROM content_request_notifications").get() as { status: string; at: string };
    assert.equal(failed.status, "pending"); assert.ok(Number.isFinite(Date.parse(failed.at)));
    db.exec("UPDATE content_request_notifications SET status='sending', locked_until='2000-01-01', lock_token='old'");
    let calls = 0;
    await dispatchContentRequestNotifications(db, { requestsWebhook, fetcher: async () => { calls++; return Response.json({ id: "333333333333333333" }); } });
    assert.equal(calls, 1);
    assert.equal((db.prepare("SELECT status FROM content_request_notifications").get() as { status: string }).status, "sent");
  } finally { db.close(); }
});

test("Webhook bị thu hồi được giữ lại chờ cấu hình mới, không lặp HTTP 404; chỉ xác nhận sent khi có message ID", async () => {
  const { db } = fixture();
  try {
    let calls = 0;
    const fetcher = async () => { calls++; return new Response("not found", { status: 404 }); };
    await dispatchContentRequestNotifications(db, { requestsWebhook, fetcher });
    db.exec("UPDATE content_request_notifications SET available_at='2000-01-01'");
    await dispatchContentRequestNotifications(db, { requestsWebhook, fetcher });
    assert.equal(calls, 1);
    const replacement = "https://discord.com/api/webhooks/444444444444444444/replacement-token";
    await dispatchContentRequestNotifications(db, { requestsWebhook: replacement, fetcher: async () => new Response(null, { status: 204 }) });
    assert.equal((db.prepare("SELECT status FROM content_request_notifications").get() as { status: string }).status, "pending");
    db.exec("UPDATE content_request_notifications SET available_at='2000-01-01'");
    await dispatchContentRequestNotifications(db, { requestsWebhook: replacement, fetcher: async () => Response.json({ id: "333333333333333333" }) });
    assert.equal((db.prepare("SELECT status FROM content_request_notifications").get() as { status: string }).status, "sent");
  } finally { db.close(); }
});

test("Hàng đợi yêu cầu chưa có webhook không chặn phần tổng hợp ở kênh báo cáo đã cấu hình", async () => {
  const { db } = fixture();
  try {
    for (let i = 0; i < 6; i++) createContentRequest(db, { id: "client", username: "client", role: "CUSTOMER", customerIds: ["a"] }, {
      customerId: "a", submissionKey: crypto.randomUUID(), content: "Yêu cầu mới chưa có webhook để chuyển Discord " + i,
    });
    queueContentRequestReport(db, {});
    const captured: string[] = [];
    await dispatchContentRequestNotifications(db, { requestsWebhook: "", reportsWebhook, fetcher: async (url) => {
      captured.push(String(url)); return Response.json({ id: "333333333333333333" });
    } });
    assert.deepEqual(captured, [reportsWebhook + "?wait=true"]);
    assert.equal((db.prepare("SELECT status FROM content_request_notifications WHERE kind='report'").get() as { status: string }).status, "sent");
  } finally { db.close(); }
});
