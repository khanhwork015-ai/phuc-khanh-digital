import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { ContentStatus } from "@/db/types";

const execFileAsync = promisify(execFile);

/**
 * Bridge to the approval engine that already runs the content pipeline
 * (`workspace/tools/approval-ui/server.py`). The post files' frontmatter is the
 * source of truth: approving schedules a Javis publish job, requesting an edit
 * cancels that job and hands the revision (with the reason) to the content bot.
 * This web only renders and calls that engine, so both stay in lockstep.
 */

export type BridgePost = {
  file: string;
  code: string;
  fanpage_slug: string;
  fanpage_name: string;
  fanpage_logo: string | null;
  title: string;
  status: string;
  scheduled_at: string;
  feedback: string;
  feedback_history: string;
  reviewed_at: string;
  admin_approved_at: string;
  admin_approved_by: string;
  customer_approved_at: string;
  customer_approved_by: string;
  edit_requested_by_role: string;
  customer_returned_at?: string;
  customer_return_reason?: string;
  publish_at: string;
  publish_job_id: string;
  publish_cancel_pending?: string;
  schedule_error: string;
  post_id: string;
  published_at: string;
  images: string[];
  video?: string;
  video_targets?: string[];
  body: string;
};

export type BridgeAction = "approve" | "request_edit" | "return_post" | "retry_schedule" | "publish_now" | "delete" | "recall";

export type BridgeDecisionResult = {
  ok: boolean;
  scheduledAt?: string;
  mirrorUpdated?: boolean;
  warning?: string;
  message?: string;
  error?: string;
  forbidden?: boolean;
  conflict?: boolean;
};

export type PostContentEdit = {
  title: string;
  caption: string;
  expected: { title: string; caption: string; status: string };
};

export async function updateBridgePost(file: string, edit: PostContentEdit, actor: string): Promise<BridgeDecisionResult> {
  try {
    return await runEngine(["--update-post", file, "--actor-username", actor], 60_000, undefined, true, JSON.stringify(edit)) as BridgeDecisionResult;
  } catch {
    return { ok: false, error: "Chưa xác nhận được cập nhật từ Javis. Tải lại bài để kiểm tra trước khi thử lại." };
  } finally { invalidateBridgeCache(); }
}

const viToStatus: Record<string, ContentStatus> = {
  "Chờ duyệt": "pending_review",
  "Chờ khách duyệt": "pending_client",
  "Đã duyệt": "approved",
  "Sửa lại": "changes_requested",
  "Chờ đăng": "scheduled",
  "Đã đăng": "published",
};

/** Maps the engine's Vietnamese status; `null` means a draft that is not in the review flow yet. */
export function mapBridgeStatus(raw: string): ContentStatus | null {
  return viToStatus[raw] ?? null;
}

export function getApprovalServerPath(): string | null {
  const explicit = process.env.JAVIS_APPROVAL_SERVER?.trim();
  if (explicit) return existsSync(explicit) ? explicit : null;
  const fanpagesDir = process.env.JAVIS_FANPAGES_DIR?.trim();
  if (!fanpagesDir) return null;
  const guess = path.resolve(fanpagesDir, "..", "tools", "approval-ui", "server.py");
  return existsSync(guess) ? guess : null;
}

/** Bundle code with the web release; external server path identifies existing runtime/data only. */
export function getApprovalEngineBinding() {
  const runtimeServer = getApprovalServerPath();
  const server = path.join(process.cwd(), "tools", "approval-ui", "server.py");
  if (!runtimeServer) throw new Error("Không tìm thấy runtime Javis đã cấu hình.");
  if (!existsSync(server)) throw new Error("Bản triển khai web thiếu engine đi kèm. Cần lấy đầy đủ thư mục tools/approval-ui.");
  return { server, runtimeServer: path.resolve(runtimeServer) };
}

function pythonBin(): string {
  return process.env.JAVIS_PYTHON?.trim() || "python";
}

async function webMutationEnv() {
  let token: string | undefined;
  try {
    const { cookies } = await import("next/headers");
    token = (await cookies()).get("pk_session")?.value;
  } catch { /* A browser mutation requires its own cookie. */ }
  if (!token) throw new Error("Thiếu phiên đăng nhập để thao tác engine.");
  return { PK_WEB_SESSION_TOKEN: token, PK_WEB_DB_PATH: path.resolve(process.env.LOCAL_DB_PATH?.trim() || path.join(process.cwd(), "data/phuckhanh.db")) };
}

async function runEngine(args: string[], timeoutMs = 60_000, scriptOverride?: string, mutation = false, input?: string, studioServiceActor?: string): Promise<unknown> {
  const binding = getApprovalEngineBinding();
  const script = scriptOverride ?? binding.server;
  let stdout = "";
  try {
    const pending = execFileAsync(pythonBin(), ["-X", "utf8", script, ...args], {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, PK_APPROVAL_RUNTIME_SERVER: binding.runtimeServer, PYTHONIOENCODING: "utf-8", PK_STUDIO_SERVICE_ACTOR: "", ...(studioServiceActor ? { PK_STUDIO_SERVICE_ACTOR: studioServiceActor, PK_WEB_SESSION_TOKEN: "", PK_WEB_DB_PATH: path.resolve(process.env.LOCAL_DB_PATH?.trim() || path.join(process.cwd(), "data/phuckhanh.db")) } : mutation ? await webMutationEnv() : {}) },
    });
    pending.child.stdin?.on("error", () => { /* Child exit/JSON reports an unsupported engine or rejected input. */ });
    pending.child.stdin?.end(input);
    const res = await pending;
    stdout = res.stdout;
  } catch (err) {
    // The engine exits 1 when ok=false but still prints JSON on stdout.
    const out = (err as { stdout?: string }).stdout;
    if (!out) throw err;
    stdout = out;
  }
  return JSON.parse(stdout);
}

let cache: { at: number; posts: BridgePost[] } | null = null;

export async function listBridgePosts(fresh = false): Promise<BridgePost[]> {
  if (!fresh && cache && Date.now() - cache.at < 3000) return cache.posts;
  const data = (await runEngine(["--list-posts"], 30_000)) as { ok?: boolean; posts?: BridgePost[] };
  const posts = Array.isArray(data.posts) ? data.posts : [];
  cache = { at: Date.now(), posts };
  return posts;
}

export function invalidateBridgeCache() {
  cache = null;
}

export type EngineHistorySource = {
  ok: boolean;
  truncated?: boolean;
  events: Array<{ eventKey: string; occurredAt: string; actorName: string; action: string; file: string; detail: string }>;
  posts: Array<{ file: string; brandSlug: string; brandName: string; title: string; creator: string; isAi: boolean; createdAt: string; generationRequestId?: string }>;
};

export async function readEngineHistory(after = 0, auditOnly = false): Promise<EngineHistorySource> {
  const server = getApprovalServerPath();
  if (!server) throw new Error("Chưa cấu hình nguồn lịch sử Javis.");
  const result = await runEngine(["--server", getApprovalEngineBinding().server, "--after", String(after), ...(auditOnly ? ["--audit-only"] : [])],
    60_000, path.join(process.cwd(), "tools", "approval-ui", "history_source.py")) as EngineHistorySource;
  if (!result.ok || !Array.isArray(result.events) || !Array.isArray(result.posts)) throw new Error("Không đọc được lịch sử Javis.");
  return result;
}

export async function setBrandAdminApproval(slug: string, enabled: boolean, actorUsername: string): Promise<{ ok: boolean; error?: string; forbidden?: boolean }> {
  try {
    return (await runEngine(
      ["--set-admin-approval", slug, "--enabled", enabled ? "1" : "0", "--actor-role", "admin", "--actor-username", actorUsername],
      30_000,
      undefined,
      true,
    )) as { ok: boolean; error?: string; forbidden?: boolean };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Không đồng bộ được cấu hình với hệ thống duyệt bài." };
  } finally {
    invalidateBridgeCache();
  }
}

export async function decideBridgePost(input: {
  file: string;
  action: BridgeAction;
  actorRole: "admin" | "customer";
  actorUsername: string;
  actorName?: string;
  actorFanpages?: string[];
  feedback?: string;
  needsCustomer?: boolean;
  needsAdmin?: boolean;
}): Promise<BridgeDecisionResult> {
  const args = [
    "--decide",
    input.file,
    "--require-web-session",
    "--action",
    input.action,
    "--actor-role",
    input.actorRole,
    "--actor-username",
    input.actorUsername,
    "--actor-name",
    input.actorName || input.actorUsername,
    "--actor-fanpages",
    (input.actorFanpages ?? []).join(","),
    "--feedback",
    input.feedback ?? "",
  ];
  if (input.needsCustomer !== undefined) args.push("--needs-customer", input.needsCustomer ? "1" : "0");
  if (input.needsAdmin !== undefined) args.push("--needs-admin", input.needsAdmin ? "1" : "0");
  try {
    if (input.action === "delete" || input.action === "recall") {
      const server = getApprovalServerPath();
      if (!server) throw new Error("Không tìm thấy hệ thống duyệt bài Javis.");
      return (await runEngine(
        ["--server", getApprovalEngineBinding().server, "--file", input.file, "--actor-role", input.actorRole, "--actor", input.actorUsername,
          ...(input.action === "recall" ? ["--reason", input.feedback ?? ""] : [])],
        input.action === "recall" ? 120_000 : 60_000,
        path.join(process.cwd(), "tools", "approval-ui", input.action === "recall" ? "recall_post.py" : "delete_post.py"),
        true,
      )) as BridgeDecisionResult;
    }
    const res = (await runEngine(args, 60_000, undefined, true)) as BridgeDecisionResult;
    return res;
  } finally {
    invalidateBridgeCache();
  }
}

/** Statuses a customer may see, same rule as the old approval-ui. */
export function customerCanSee(post: BridgePost): boolean {
  if (["Chờ duyệt", "Chờ khách duyệt", "Đã duyệt", "Chờ đăng", "Đã đăng"].includes(post.status)) return true;
  return post.status === "Sửa lại" && post.edit_requested_by_role === "customer";
}

export function adminActions(post: Pick<BridgePost, "status">): BridgeAction[] {
  const acts: BridgeAction[] = [];
  if (post.status === "Chờ duyệt") acts.push("delete", "approve");
  if (["Chờ khách duyệt", "Đã duyệt", "Chờ đăng", "Đã đăng"].includes(post.status)) acts.push("recall");
  if (post.status === "Đã duyệt") acts.push("retry_schedule");
  if (["Chờ duyệt", "Chờ khách duyệt", "Đã duyệt", "Chờ đăng"].includes(post.status)) acts.push("request_edit");
  return acts;
}

export function customerActions(
  post: Pick<BridgePost, "status"> & Partial<Pick<BridgePost, "customer_approved_at" | "customer_approved_by" | "customer_returned_at">>,
): BridgeAction[] {
  const acts: BridgeAction[] = [];
  const customerDone = Boolean(post.customer_approved_at && post.customer_approved_by);
  if (!post.customer_returned_at && (post.status === "Chờ khách duyệt" || (post.status === "Chờ duyệt" && !customerDone))) acts.push("approve");
  if (["Chờ duyệt", "Chờ khách duyệt", "Đã duyệt", "Chờ đăng"].includes(post.status)) acts.push("request_edit");
  if (["Chờ duyệt", "Chờ khách duyệt", "Đã duyệt", "Chờ đăng"].includes(post.status) && !post.customer_returned_at) acts.push("return_post");
  return acts;
}

export function reviewMedia(post:{images:string[];video?:string;video_targets?:string[]}){
  if(post.video)return [mediaUrlFor(post.video)+"&video="+(post.video_targets||[]).join(",")];
  return post.images.map(mediaUrlFor);
}
export function mediaUrlFor(rel: string): string {
  const base = `/api/local-media?path=${encodeURIComponent(rel)}`;
  try {
    const dir = process.env.JAVIS_FANPAGES_DIR?.trim();
    if (!dir) return base;
    const stat = statSync(path.resolve(dir, rel));
    return `${base}&v=${Math.trunc(stat.mtimeMs)}`;
  } catch {
    return base;
  }
}

/** The engine stores Vietnam wall time, independently of the web server's timezone. */
export function engineTimeToIso(raw: string): string | null {
  if (!raw || raw === "-") return null;
  const value = raw.trim().replace(" ", "T");
  const d = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}+07:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export type BrandChecklist = { logo: boolean; brand_kit: boolean; forbidden_words: boolean; posts: number };

export type BrandLink = {
  slug: string;
  name: string;
  logo_url: string | null;
  page_id: string;
  page_name: string;
  connected: boolean;
  known_page: boolean;
  checklist: BrandChecklist;
};

export type MetaPage = { id: string; name: string; linked_slug: string };

export type BrandLinksResult = {
  ok: boolean;
  brands: BrandLink[];
  pages: MetaPage[];
  synced_at: string;
  error?: string;
};

export type BrandLinkActionResult = { ok: boolean; message?: string; error?: string; held_posts?: number; forbidden?: boolean };

/** Brands plus the Meta Fanpages the engine knows about (the engine holds no Meta token). */
export async function listBrandLinks(): Promise<BrandLinksResult> {
  return (await runEngine(["--brand-links"], 30_000)) as BrandLinksResult;
}

export async function linkBrandToPage(slug: string, pageId: string, actor: string): Promise<BrandLinkActionResult> {
  return (await runEngine(["--link-brand", slug, "--page-id", pageId, "--actor-username", actor], 30_000, undefined, true)) as BrandLinkActionResult;
}

export async function unlinkBrandFromPage(slug: string, actor: string): Promise<BrandLinkActionResult> {
  return (await runEngine(["--unlink-brand", slug, "--actor-username", actor], 30_000, undefined, true)) as BrandLinkActionResult;
}

/** Asks Javis (which holds the Meta connection) to refresh the Fanpage list in the background. */
export async function requestMetaPagesSync(actor: string): Promise<BrandLinkActionResult> {
  return (await runEngine(["--request-meta-sync", "--actor-username", actor], 30_000, undefined, true)) as BrandLinkActionResult;
}

function scheduleEngineError(error: unknown): BridgeDecisionResult {
  const stderr = (error as { stderr?: string }).stderr ?? "";
  return { ok: false, error: stderr.includes("unrecognized arguments")
    ? "Engine chưa hỗ trợ sắp lịch này. Cần cập nhật engine Javis cùng phiên bản web; lịch chưa được lưu."
    : "Không kết nối hoặc chạy được engine sắp lịch. Kiểm tra dịch vụ/cấu hình Javis, rồi tải lại danh sách trước khi thử lại." };
}

/** Change canonical schedule under the same process lock as review and publish workers. */
export async function setBridgeSchedule(file: string, scheduledAt: string, actor: string): Promise<BridgeDecisionResult> {
  try { return await runEngine(["--schedule-policy-version", "2", "--set-schedule", file, "--scheduled-at", scheduledAt, "--actor-username", actor], 60_000, undefined, true) as BridgeDecisionResult; }
  catch (error) { return scheduleEngineError(error); }
  finally { invalidateBridgeCache(); }
}

export type BridgeScheduleBatchResult = BridgeDecisionResult & { items?: Array<{ file: string; scheduledAt: string }> };
export async function setBridgeSchedules(files: string[], actor: string): Promise<BridgeScheduleBatchResult> {
  try { return await runEngine(["--schedule-policy-version", "2", "--set-schedules", "--actor-username", actor], 120_000, undefined, true, JSON.stringify(files)) as BridgeScheduleBatchResult; }
  catch (error) { return scheduleEngineError(error); }
  finally { invalidateBridgeCache(); }
}

export type BridgeCycleResult = BridgeScheduleBatchResult & { assigned?: number; changed?: number; unassigned?: number; expiredQueued?: number };
export async function applyBridgeCycle(id: string, actor: string): Promise<BridgeCycleResult> {
  try { return await runEngine(["--apply-cycle", id, "--actor-username", actor], 120_000, undefined, true) as BridgeCycleResult; }
  catch (error) { return scheduleEngineError(error); }
  finally { invalidateBridgeCache(); }
}

export async function swapBridgeCyclePost(input: { cycleId: string; slotId: string; contentItemId: string; version: number; actor: string }) {
  try {
    return await runEngine(["--swap-cycle-post", input.cycleId, "--actor-username", input.actor], 60_000, undefined, true,
      JSON.stringify({ slotId: input.slotId, contentItemId: input.contentItemId, version: input.version })) as { ok: boolean; mirrorUpdated?: boolean; error?: string };
  } catch { return { ok: false, error: "Không kết nối hoặc đổi được bài qua engine Javis. Tải lại kế hoạch và danh sách bài trước khi thử lại." }; }
  finally { invalidateBridgeCache(); }
}

export async function moveBridgeCyclePost(input: { contentItemId: string; scheduledAt: string; version: number; actor: string }) {
  try {
    return await runEngine(["--move-cycle-post", input.contentItemId, "--actor-username", input.actor], 60_000, undefined, true,
      JSON.stringify({ scheduledAt: input.scheduledAt, version: input.version })) as BridgeDecisionResult;
  } catch (error) { return scheduleEngineError(error); }
  finally { invalidateBridgeCache(); }
}

export type ContentGenerationJob = { ok: boolean; id?: string; error?: string; outcome: "accepted" | "rejected" | "unknown" };
export async function queueBridgeContent(input: { requestId: string; customerId: string; brandSlug: string; brandName: string; count: number; note: string }) {
  const binding = getApprovalEngineBinding();
  return await runEngine(["--server", binding.server, "--runtime-server", binding.runtimeServer], 30_000,
    path.join(process.cwd(), "tools", "approval-ui", "queue_content.py"), true, JSON.stringify(input)) as ContentGenerationJob;
}

export type StudioBridgeResult = {ok:boolean;id?:string;status?:string;result?:unknown;message?:string;file?:string;uncertain?:boolean};
export async function runStudioBridge(input:Record<string,unknown>,serviceActor?:string):Promise<StudioBridgeResult>{
  const binding=getApprovalEngineBinding();
  return await runEngine(["--server",binding.server,"--runtime-server",binding.runtimeServer],60_000,
    path.join(process.cwd(),"tools","approval-ui","studio_bridge.py"),true,JSON.stringify(input),serviceActor) as StudioBridgeResult;
}
