import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ContentRequest, ContentRequestSummary } from "./content-request-types.ts";
import { contentRequestSummary, getContentRequest } from "./content-requests.ts";

type DiscordPayload = { allowed_mentions: { parse: string[] }; embeds: Array<{ title: string; description: string; url?: string; fields?: Array<{ name: string; value: string; inline?: boolean }>; timestamp?: string }> };
type NotificationOptions = { requestsWebhook?: string; reportsWebhook?: string; dashboardUrl?: string; fetcher?: typeof fetch };
const dashboardOrigin = () => process.env.DASHBOARD_PUBLIC_URL || "https://dashboard.phuckhanh.digital";
export function contentRequestDashboardUrl(id?: string, base = dashboardOrigin()) {
  const url = new URL("/dashboard/content-requests", base);
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("Địa chỉ dashboard không hợp lệ.");
  if (id) url.searchParams.set("id", id);
  return url.toString();
}
export function buildRequestNotification(request: ContentRequest, base = dashboardOrigin(), supplement?: string): DiscordPayload {
  return { allowed_mentions: { parse: [] }, embeds: [{
    title: (supplement ? "Khách bổ sung thông tin · " : "Yêu cầu nội dung mới · ") + request.code,
    description: supplement || request.content, url: contentRequestDashboardUrl(request.id, base), timestamp: request.createdAt,
    fields: [
      { name: "Brand", value: request.brandName.slice(0, 150) || "Chưa có tên", inline: true },
      { name: "Khách hàng", value: request.customerName.slice(0, 150) || "Chưa có tên", inline: true },
      { name: "Tài khoản gửi", value: request.requesterUsername.slice(0, 100), inline: true },
      { name: "Thời gian mong muốn", value: request.requestedFor || "Chưa chỉ định", inline: true },
      ...(request.references && !supplement ? [{ name: "Tài liệu tham khảo", value: request.references }] : []),
    ],
  }] };
}
export function contentRequestReportText(summary: ContentRequestSummary, base = dashboardOrigin()) {
  const active = summary.brands.filter((brand) => brand.received || brand.completed || brand.backlog);
  return [
    "Tổng hợp yêu cầu nội dung từ khách (" + summary.from + " → " + summary.to + ", giờ Việt Nam)",
    "Nhận mới: " + summary.received + " · Hoàn tất trong kỳ: " + summary.completed,
    "Tồn hiện tại: chưa tiếp nhận " + summary.backlog.new + " · đã tiếp nhận " + summary.backlog.received +
      " · cần bổ sung " + summary.backlog.needs_info + " · đang thực hiện " + summary.backlog.in_progress,
    ...active.slice(0, 20).map((brand) => brand.brandName.slice(0, 80) + ": nhận mới " + brand.received + ", hoàn tất " + brand.completed + ", còn xử lý " + brand.backlog),
    ...(active.length > 20 ? ["Và " + (active.length - 20) + " Brand khác; xem dashboard."] : []),
    "Chi tiết từng yêu cầu ở #yêu-cầu-mới-từ-khách và " + contentRequestDashboardUrl(undefined, base),
  ].join("\n");
}
export function queueContentRequestReport(db: DatabaseSync, period: { from?: string; to?: string }) {
  const summary = contentRequestSummary(db, period), eventKey = "report:" + summary.from + ":" + summary.to;
  const result = db.prepare("INSERT OR IGNORE INTO content_request_notifications(event_key,kind,payload,available_at) VALUES(?,'report',?,?)")
    .run(eventKey, JSON.stringify(summary), new Date().toISOString());
  return { summary, queued: result.changes > 0, eventKey };
}
function validWebhook(raw: string) {
  try { const url = new URL(raw); return url.protocol === "https:" && ["discord.com", "discordapp.com", "canary.discord.com", "ptb.discord.com"].includes(url.hostname) && /^\/api(?:\/v\d+)?\/webhooks\/\d+\/[^/]+$/.test(url.pathname) && !url.search && !url.hash; }
  catch { return false; }
}
type NotificationRow = { id: number; kind: "request" | "report"; requestId: string | null; payload: string; attempts: number };
export async function dispatchContentRequestNotifications(db: DatabaseSync, options: NotificationOptions = {}) {
  const requestsWebhook = options.requestsWebhook ?? process.env.DISCORD_CONTENT_REQUESTS_WEBHOOK_URL ?? "";
  const reportsWebhook = options.reportsWebhook ?? process.env.DISCORD_WORK_REPORT_WEBHOOK_URL ?? "";
  const fetcher = options.fetcher ?? fetch, base = options.dashboardUrl ?? dashboardOrigin();
  const requestHash = createHash("sha256").update(requestsWebhook).digest("hex"), reportHash = createHash("sha256").update(reportsWebhook).digest("hex");
  const now = new Date().toISOString(), lock = randomUUID();
  const separateChannels = !requestsWebhook || requestsWebhook !== reportsWebhook;
  const requestConfigured = Boolean(requestsWebhook && validWebhook(requestsWebhook) && separateChannels);
  const reportConfigured = Boolean(reportsWebhook && validWebhook(reportsWebhook) && separateChannels);
  let waitingForConfiguration = 0;
  for (const [kind, configured, webhook] of [["request", requestConfigured, requestsWebhook], ["report", reportConfigured, reportsWebhook]] as const) {
    if (configured) continue;
    waitingForConfiguration += (db.prepare("SELECT count(*) AS n FROM content_request_notifications WHERE kind = ? AND status != 'sent'").get(kind) as { n: number }).n;
    db.prepare("UPDATE content_request_notifications SET status = 'pending', lock_token = NULL, locked_until = NULL, last_error = ? WHERE kind = ? AND (status = 'pending' OR (status = 'sending' AND locked_until <= ?))")
      .run(!webhook ? "Chưa cấu hình webhook cho kênh này." : "Webhook không hợp lệ hoặc hai kênh đang dùng chung webhook.", kind, now);
  }
  const due = db.prepare(`SELECT id, kind FROM content_request_notifications WHERE
    ((status = 'pending' AND available_at <= ?) OR (status = 'sending' AND locked_until <= ?))
    AND ((kind = 'request' AND ? = 1) OR (kind = 'report' AND ? = 1))
    AND (failed_webhook_hash = '' OR failed_webhook_hash != CASE kind WHEN 'request' THEN ? ELSE ? END) ORDER BY id LIMIT 5`)
    .all(now, now, Number(requestConfigured), Number(reportConfigured), requestHash, reportHash) as Array<{ id: number; kind: string }>;
  let sent = 0, failed = 0;
  for (const item of due) {
    const webhook = item.kind === "request" ? requestsWebhook : reportsWebhook;
    const row = db.prepare(`UPDATE content_request_notifications SET status = 'sending', lock_token = ?, locked_until = ?, attempts = attempts + 1
      WHERE id = ? AND ((status = 'pending' AND available_at <= ?) OR (status = 'sending' AND locked_until <= ?))
      RETURNING id, kind, request_id AS requestId, payload, attempts`)
      .get(lock, new Date(Date.now() + 120000).toISOString(), item.id, now, now) as NotificationRow | undefined;
    if (!row) continue;
    let retryMs = Math.min(3600_000, 30000 * 2 ** Math.min(row.attempts - 1, 7));
    let blockedWebhookHash = "", rateLimited = false;
    try {
      let payload: DiscordPayload;
      if (row.kind === "request") {
        const request = getContentRequest(db, { id: "", username: "", role: "ADMIN", customerIds: [] }, row.requestId ?? "");
        if (!request) throw new Error("Yêu cầu không còn tồn tại.");
        const supplement = row.payload ? (JSON.parse(row.payload) as { supplement?: string }).supplement : undefined;
        payload = buildRequestNotification(request, base, supplement);
      } else {
        const summary = JSON.parse(row.payload) as ContentRequestSummary;
        payload = { allowed_mentions: { parse: [] }, embeds: [{ title: "Tổng hợp yêu cầu từ khách", description: contentRequestReportText(summary, base), url: contentRequestDashboardUrl(undefined, base) }] };
      }
      const executionUrl = new URL(webhook); executionUrl.searchParams.set("wait", "true");
      const response = await fetcher(executionUrl.toString(), { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(8000), redirect: "error" });
      if (!response.ok) {
        if (response.status === 429) {
          rateLimited = true;
          const data = await response.json().catch(() => ({})) as { retry_after?: number };
          const seconds = Number(data.retry_after || response.headers.get("retry-after") || 30);
          if (Number.isFinite(seconds) && seconds > 0) retryMs = Math.max(retryMs, Math.min(86400_000, seconds * 1000));
        }
        if ([401, 403, 404].includes(response.status)) {
          blockedWebhookHash = row.kind === "request" ? requestHash : reportHash;
          throw new Error("Webhook bị từ chối (HTTP " + response.status + "). Cập nhật cấu hình kênh để thử lại.");
        }
        throw new Error("Discord trả HTTP " + response.status + ". Sẽ tự thử lại.");
      }
      const receipt = await response.json().catch(() => null) as { id?: string } | null;
      if (!receipt?.id || typeof receipt.id !== "string") throw new Error("Discord chưa xác nhận message ID.");
      db.prepare("UPDATE content_request_notifications SET status = 'sent', sent_at = ?, lock_token = NULL, locked_until = NULL, last_error = '', failed_webhook_hash = '' WHERE id = ? AND lock_token = ?")
        .run(new Date().toISOString(), row.id, lock);
      sent++;
    } catch (error) {
      // Never persist network error messages: some fetch implementations include the secret webhook URL.
      const message = error instanceof Error && (error.message.startsWith("Discord trả HTTP") || error.message.startsWith("Webhook bị từ chối")) ? error.message : "Không gửi được thông báo Discord. Sẽ tự thử lại.";
      db.prepare("UPDATE content_request_notifications SET status = 'pending', available_at = ?, lock_token = NULL, locked_until = NULL, last_error = ?, failed_webhook_hash = ? WHERE id = ? AND lock_token = ?")
        .run(new Date(Date.now() + retryMs).toISOString(), message, blockedWebhookHash, row.id, lock);
      failed++;
      if (rateLimited) break;
    }
  }
  return { sent, failed, waitingForConfiguration };
}
