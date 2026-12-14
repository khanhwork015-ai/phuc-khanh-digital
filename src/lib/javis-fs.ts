import { existsSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getSqliteDb } from "@/db/sqlite";
import type { ContractStatus } from "@/db/types";
import { customerSourceSyncWarning, drainCustomerSourceSync, pendingCustomerSourceSlugs } from "./customer-source-sync.ts";
import { recordActivity } from "@/lib/activity-log";
import {
  type BridgePost,
  engineTimeToIso,
  listBridgePosts,
  mapBridgeStatus,
  mediaUrlFor, reviewMedia,
} from "@/lib/approval-bridge";
import {
  parseBrandProfileFields,
  parseCustomersMarkdown,
  removeCustomerRowInMarkdown,
  upsertCustomerRowInMarkdown,
} from "@/lib/javis-markdown";

export function getJavisFanpagesDir(): string | null {
  const dir = process.env.JAVIS_FANPAGES_DIR?.trim();
  if (!dir || !existsSync(dir)) return null;
  return path.resolve(dir);
}

function buildCustomerCodeFromSlug(slug: string): string {
  const clean = slug.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return `PKD-${clean || "CLIENT"}`;
}

function isTruncatedCustomerCode(currentCode: string, slug: string): boolean {
  const clean = slug.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (clean.length <= 8) return false;
  const truncatedPrefix = `PKD-${clean.slice(0, 8)}`;
  return currentCode === truncatedPrefix || currentCode.startsWith(`${truncatedPrefix}-`);
}

export async function syncFromJavisLocalDir(): Promise<{
  enabled: boolean;
  customersSynced: number;
  contentSynced: number;
  error?: string;
  syncWarning?: string;
}> {
  const fanpagesDir = getJavisFanpagesDir();
  if (!fanpagesDir) {
    return { enabled: false, customersSynced: 0, contentSynced: 0 };
  }

  const db = getSqliteDb();
  flushCustomerSourceChanges(db);
  const now = new Date().toISOString();
  let customersSynced = 0;
  let contentSynced = 0;

  const customersFile = path.join(fanpagesDir, "_khach-hang.md");
  const nameToSlug = new Map<string, string>();
  const slugToCustomerId = new Map<string, string>();

  db.exec("BEGIN IMMEDIATE");
  try {
    const pendingSlugs = pendingCustomerSourceSlugs(db);
    if (existsSync(customersFile)) {
    const parsedCustomers = parseCustomersMarkdown(readFileSync(customersFile, "utf8"));
    for (const item of parsedCustomers) {
      // Pending SQL changes win until the source receipt is durable. This also
      // keeps an unsuccessful source deletion from recreating the customer.
      if (pendingSlugs.has(item.slug)) continue;
      nameToSlug.set(item.businessName.toLowerCase(), item.slug);
      const existing = db
        .prepare("SELECT id, code FROM customers WHERE javis_client_slug = ? LIMIT 1")
        .get(item.slug) as { id: string; code: string } | undefined;

      const combinedNotes = [item.contractSummary, item.notes].filter(Boolean).join(" · ");
      const expectedCode = buildCustomerCodeFromSlug(item.slug);

      if (existing) {
        let nextCode = existing.code;
        if (isTruncatedCustomerCode(existing.code, item.slug)) {
          const conflict = db
            .prepare("SELECT id FROM customers WHERE code = ? AND id != ? LIMIT 1")
            .get(expectedCode, existing.id);
          if (!conflict) {
            nextCode = expectedCode;
          }
        }
        db.prepare(
          `UPDATE customers
           SET code = ?, business_name = ?, page_id = ?, contract_status = ?, notes = ?, updated_at = ?
           WHERE id = ?`,
        ).run(nextCode, item.businessName, item.pageId || null, item.contractStatus, combinedNotes || null, now, existing.id);
        slugToCustomerId.set(item.slug, existing.id);
      } else {
        const id = crypto.randomUUID();
        const codeConflict = db.prepare("SELECT id FROM customers WHERE code = ? LIMIT 1").get(expectedCode);
        const code = codeConflict ? `${expectedCode}-${Date.now().toString(36).slice(-4).toUpperCase()}` : expectedCode;
        db.prepare(
          `INSERT INTO customers
           (id, code, javis_client_slug, page_id, full_name, business_name, phone, plan, source, contract_status, monthly_fee, notes, require_customer_approval, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'standard', 'offline_contract', ?, 0, ?, 1, ?, ?)`,
        ).run(
          id,
          code,
          item.slug,
          item.pageId || null,
          item.businessName,
          item.businessName,
          "Chưa cập nhật",
          item.contractStatus,
          combinedNotes || null,
          now,
          now,
        );
        slugToCustomerId.set(item.slug, id);
      }
      customersSynced++;
    }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const allDbCustomers = db
    .prepare("SELECT id, javis_client_slug, business_name FROM customers")
    .all() as Array<{ id: string; javis_client_slug: string | null; business_name: string }>;

  for (const row of allDbCustomers) {
    if (row.javis_client_slug) {
      slugToCustomerId.set(row.javis_client_slug, row.id);
      nameToSlug.set(row.business_name.toLowerCase(), row.javis_client_slug);
    }
  }

  // Posts: the frontmatter of each `bai-nhap/*.md` is the source of truth (read via the approval engine).
  let posts: BridgePost[] = [];
  try {
    posts = await listBridgePosts();
  } catch (err) {
    console.error("[javis-fs] list posts failed:", err);
    return { enabled: true, customersSynced, contentSynced, error: "Không đọc được danh sách bài từ Javis." };
  }
  const logoBySlug = new Map<string, string>();
  const seen = new Set<string>();
  for (const post of posts) {
    if (post.fanpage_logo && !logoBySlug.has(post.fanpage_slug)) {
      logoBySlug.set(post.fanpage_slug, post.fanpage_logo);
    }
    const status = mapBridgeStatus(post.status);
    const customerId = slugToCustomerId.get(post.fanpage_slug);
    if (!status || !customerId) continue;
    seen.add(post.file);
    recordActivity(db, { eventKey: `post-detected:${post.file}`, actorName: "Javis", actorRole: "SYSTEM",
      action: "content_detected", brandSlug: post.fanpage_slug, brandName: post.fanpage_name,
      postFile: post.file, postTitle: post.title, detail: "Lần đầu ghi nhận bài trong lịch sử web; không phải thời gian tạo bài gốc." });

    const mediaUrlsJson = JSON.stringify(reviewMedia(post));
    const scheduledAt = engineTimeToIso(post.publish_at || post.scheduled_at);
    const publishedAt = engineTimeToIso(post.published_at);
    const feedback = post.schedule_error || post.feedback || null;

    const existingItem = db
      .prepare("SELECT id FROM content_items WHERE javis_item_id = ? LIMIT 1")
      .get(post.file) as { id: string } | undefined;

    if (existingItem) {
      db.prepare(
        `UPDATE content_items
         SET customer_id = ?, title = ?, caption = ?, media_urls = ?, media_type = ?, status = ?, client_feedback = ?,
             scheduled_at = ?, published_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(customerId, post.title, post.body, mediaUrlsJson, post.video ? "video" : post.images.length ? "image" : "text", status, feedback, scheduledAt, publishedAt, now, existingItem.id);
    } else {
      db.prepare(
        `INSERT INTO content_items
         (id, customer_id, javis_item_id, title, caption, media_type, media_urls, status, client_feedback, scheduled_at, published_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        crypto.randomUUID(),
        customerId,
        post.file,
        post.title,
        post.body,
        post.video ? "video" : post.images.length ? "image" : "text",
        mediaUrlsJson,
        status,
        feedback,
        scheduledAt,
        publishedAt,
        now,
      );
    }
    contentSynced++;
  }

  // Drop rows whose post file is gone (or rows from the old `_cho-duyet.md` keying by code).
  const allRows = db.prepare("SELECT id, javis_item_id FROM content_items").all() as Array<{ id: string; javis_item_id: string }>;
  for (const row of allRows) {
    if (!seen.has(row.javis_item_id)) db.prepare("DELETE FROM content_items WHERE id = ?").run(row.id);
  }

  syncBrandAssetsFromJavis(db, fanpagesDir, slugToCustomerId, logoBySlug, now);

  return { enabled: true, customersSynced, contentSynced, syncWarning: customerSourceSyncWarning(db) };
}

const BRAND_KEYWORDS = [
  "brand",
  "nhan-dien",
  "logo",
  "guideline",
  "palette",
  "mau",
  "font",
  "ho-so",
  "tu-cam",
  "tu-can-tranh",
  "forbidden",
  "xung-ho",
  "giong-van",
  "tone",
  "quy-tac",
  "rules",
];
const POST_SUBDIRS = new Set([
  "posts",
  "bai-viet",
  "bai-nhap",
  "da-lam-sach",
  "da-dang",
  "cho-duyet",
  "cho-khach-duyet",
  "scheduled",
  "published",
]);

export function extractHexColors(text: string | null | undefined): string[] {
  if (!text) return [];
  const matches = text.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) ?? [];
  const unique = new Set<string>();
  for (const m of matches) {
    unique.add(m.toUpperCase());
    if (unique.size >= 12) break;
  }
  return Array.from(unique);
}

export { parseBrandProfileFields };

function syncBrandAssetsFromJavis(
  db: ReturnType<typeof getSqliteDb>,
  fanpagesDir: string,
  slugToCustomerId: Map<string, string>,
  logoBySlug: Map<string, string>,
  now: string,
) {
  const existingJavisAssets = db
    .prepare("SELECT id, metadata FROM brand_assets")
    .all() as Array<{ id: string; metadata: string | null }>;
  for (const row of existingJavisAssets) {
    if (!row.metadata) continue;
    try {
      const meta = JSON.parse(row.metadata) as { source?: string; relativePath?: string };
      const top = meta.relativePath?.split("/")[0]?.toLowerCase() ?? "";
      if (meta.source === "javis" && POST_SUBDIRS.has(top)) {
        db.prepare("DELETE FROM brand_assets WHERE id = ?").run(row.id);
      }
    } catch {
      continue;
    }
  }

  for (const [slug, customerId] of slugToCustomerId.entries()) {
    const bridgeLogo = logoBySlug.get(slug);
    if (bridgeLogo) {
      const logoUrl = mediaUrlFor(bridgeLogo);
      const existingLogo = db
        .prepare("SELECT id FROM brand_assets WHERE customer_id = ? AND file_url = ? LIMIT 1")
        .get(customerId, logoUrl) as { id: string } | undefined;
      if (!existingLogo) {
        db.prepare(
          "INSERT INTO brand_assets (id, customer_id, title, asset_type, file_url, metadata, updated_at) VALUES (?, ?, ?, 'image', ?, ?, ?)",
        ).run(
          crypto.randomUUID(),
          customerId,
          `Logo Fanpage (${slug})`,
          logoUrl,
          JSON.stringify({ source: "javis", relativePath: bridgeLogo }),
          now,
        );
      }
    }

    const clientDir = path.join(fanpagesDir, slug);
    if (!existsSync(clientDir)) continue;

    try {
      const entries = readdirSync(clientDir, { withFileTypes: true, recursive: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const fullPath = path.join(entry.parentPath, entry.name);
        const relFromClient = path.relative(clientDir, fullPath).replace(/\\/g, "/");
        const topSegment = relFromClient.split("/")[0]?.toLowerCase() ?? "";
        if (POST_SUBDIRS.has(topSegment)) continue;

        const lowerPath = relFromClient.toLowerCase();
        const isBrandFile = BRAND_KEYWORDS.some((kw) => lowerPath.includes(kw));
        if (!isBrandFile) continue;

        const ext = path.extname(entry.name).toLowerCase();
        if (![".md", ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".svg"].includes(ext)) continue;

        const relFromFanpages = path.relative(fanpagesDir, fullPath).replace(/\\/g, "/");
        const fileUrl = `/api/local-media?path=${encodeURIComponent(relFromFanpages)}`;
        const title = entry.name.replace(ext, "").replace(/[-_]+/g, " ").trim() || entry.name;
        const assetType = ext === ".pdf" ? "pdf" : ext === ".md" ? "guideline" : "image";
        const contentText = ext === ".md" ? readFileSync(fullPath, "utf8").slice(0, 24000) : null;
        const colors = extractHexColors(contentText);
        const profileFields = parseBrandProfileFields(contentText);
        const metadataJson = JSON.stringify({
          source: "javis",
          relativePath: relFromClient,
          content: contentText,
          colors,
          ...profileFields,
        });

        const existing = db
          .prepare("SELECT id, metadata FROM brand_assets WHERE customer_id = ? AND file_url = ? LIMIT 1")
          .get(customerId, fileUrl) as { id: string; metadata: string | null } | undefined;

        if (existing) {
          let prevMeta: Record<string, unknown> = {};
          try {
            prevMeta = existing.metadata ? (JSON.parse(existing.metadata) as Record<string, unknown>) : {};
          } catch {
            prevMeta = {};
          }
          const mergedMetadataJson = JSON.stringify({
            source: "javis",
            relativePath: relFromClient,
            content: contentText,
            colors: colors.length > 0 ? colors : ((prevMeta.colors as string[] | undefined) ?? []),
            hotline: profileFields.hotline ?? (prevMeta.hotline as string | null | undefined) ?? null,
            address: profileFields.address ?? (prevMeta.address as string | null | undefined) ?? null,
            pronouns: profileFields.pronouns ?? (prevMeta.pronouns as string | null | undefined) ?? null,
            tone: profileFields.tone ?? (prevMeta.tone as string | null | undefined) ?? null,
            style: profileFields.style ?? (prevMeta.style as string | null | undefined) ?? null,
            avoidWords:
              profileFields.avoidWords.length > 0
                ? profileFields.avoidWords
                : ((prevMeta.avoidWords as string[] | undefined) ?? []),
            pricingLines:
              profileFields.pricingLines.length > 0
                ? profileFields.pricingLines
                : ((prevMeta.pricingLines as Array<{ name: string; price: string }> | undefined) ?? []),
          });
          db.prepare("UPDATE brand_assets SET title = ?, asset_type = ?, metadata = ?, updated_at = ? WHERE id = ?").run(
            title,
            assetType,
            mergedMetadataJson,
            now,
            existing.id,
          );
        } else {
          db.prepare(
            "INSERT INTO brand_assets (id, customer_id, title, asset_type, file_url, metadata, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          ).run(crypto.randomUUID(), customerId, title, assetType, fileUrl, metadataJson, now);
        }
      }
    } catch {
      continue;
    }
  }
}

export function upsertCustomerToJavisMarkdown(customer: {
  slug: string;
  businessName: string;
  pageId?: string | null;
  contractStatus: ContractStatus;
  contractSummary?: string | null;
  notes?: string | null;
}): boolean {
  const fanpagesDir = getJavisFanpagesDir();
  if (!fanpagesDir) return false;

  const customersFile = path.join(fanpagesDir, "_khach-hang.md");
  if (!existsSync(customersFile)) return false;

  const raw = readFileSync(customersFile, "utf8");
  const result = upsertCustomerRowInMarkdown(raw, customer);
  if (result.updated) {
    replaceCustomerRegistry(customersFile, result.content);
  }
  return result.updated;
}

export function removeCustomerFromJavisMarkdown(slug: string): boolean {
  const fanpagesDir = getJavisFanpagesDir();
  if (!fanpagesDir) return false;

  const customersFile = path.join(fanpagesDir, "_khach-hang.md");
  if (!existsSync(customersFile)) return false;

  const raw = readFileSync(customersFile, "utf8");
  const result = removeCustomerRowInMarkdown(raw, slug);
  if (result.removed) {
    replaceCustomerRegistry(customersFile, result.content);
  }
  // An already-absent row is a successful replay of the same removal intent.
  return true;
}

function replaceCustomerRegistry(filename: string, contents: string) {
  const temporary = filename + ".web-sync-" + crypto.randomUUID() + ".tmp";
  try {
    writeFileSync(temporary, contents, { encoding: "utf8", flag: "wx" });
    renameSync(temporary, filename);
  } finally {
    try { unlinkSync(temporary); } catch { /* Own temporary may already have been renamed. */ }
  }
}

export function flushCustomerSourceChanges(db = getSqliteDb()) {
  return drainCustomerSourceSync(db, (change) => change.action === "upsert"
    ? upsertCustomerToJavisMarkdown(change.customer) : removeCustomerFromJavisMarkdown(change.slug));
}
