import { createHash } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { videoResponse } from "@/lib/video-response";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { requireSessionApi } from "@/lib/api-auth";
import { getJavisFanpagesDir } from "@/lib/javis-fs";
import { getSqliteDb } from "@/db/sqlite";
import { canAccessCustomer } from "@/lib/fanpage-access";

const mimeTypes: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".pdf": "application/pdf",
  ".svg": "image/svg+xml",
};

const rasterPreviewExts = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const previewCacheDir = path.join(os.tmpdir(), "pkd-media-cache");
const realRootCache = new Map<string, string>();

function getRealRoot(fanpagesDir: string): string {
  const cached = realRootCache.get(fanpagesDir);
  if (cached) return cached;
  const resolved = realpathSync(fanpagesDir);
  realRootCache.set(fanpagesDir, resolved);
  return resolved;
}

type MediaVariant = "original" | "preview" | "thumb";

function parseVariant(raw: string | null): MediaVariant {
  if (raw === "preview" || raw === "thumb") return raw;
  return "original";
}

async function getVariantBuffer(
  resolved: string,
  ext: string,
  variant: MediaVariant,
  mtimeMs: number,
  size: number,
): Promise<{ buffer: Buffer; contentType: string }> {
  if (variant === "original" || !rasterPreviewExts.has(ext)) {
    return { buffer: await readFile(resolved), contentType: mimeTypes[ext] ?? "application/octet-stream" };
  }

  const maxWidth = variant === "thumb" ? 160 : 960;
  const cacheKey = createHash("sha1")
    .update(`${resolved}|${Math.trunc(mtimeMs)}|${size}|${variant}`)
    .digest("hex");
  const cacheFile = path.join(previewCacheDir, `${cacheKey}.webp`);

  if (existsSync(cacheFile)) {
    return { buffer: await readFile(cacheFile), contentType: "image/webp" };
  }

  try {
    const buffer = await sharp(resolved)
      .rotate()
      .resize({ width: maxWidth, withoutEnlargement: true })
      .webp({ quality: 80, effort: 4 })
      .toBuffer();
    try {
      mkdirSync(previewCacheDir, { recursive: true });
      writeFileSync(cacheFile, buffer);
    } catch {
      // Ignore disk cache write errors and still serve the resized buffer.
    }
    return { buffer, contentType: "image/webp" };
  } catch {
    return { buffer: await readFile(resolved), contentType: mimeTypes[ext] ?? "application/octet-stream" };
  }
}

export async function GET(req: Request) {
  const auth = await requireSessionApi();
  if (!auth.ok) return auth.response;

  const fanpagesDir = getJavisFanpagesDir();
  if (!fanpagesDir) {
    return NextResponse.json({ ok: false, message: "Chưa cấu hình thư mục Javis." }, { status: 404 });
  }

  const { searchParams } = new URL(req.url);
  const relPath = searchParams.get("path") ?? "";
  const variant = parseVariant(searchParams.get("variant"));
  const hasVersion = Boolean(searchParams.get("v"));
  const root = getRealRoot(fanpagesDir);
  const candidate = path.resolve(root, relPath);
  if (!existsSync(candidate)) return NextResponse.json({ ok: false, message: "Không tìm thấy tệp." }, { status: 404 });
  const resolved = realpathSync(candidate);

  if (!resolved.startsWith(root + path.sep)) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy tệp." }, { status: 404 });
  }
  const slug = path.relative(root, resolved).split(path.sep)[0];
  const customer = getSqliteDb().prepare("SELECT id FROM customers WHERE javis_client_slug = ?").get(slug) as { id: string } | undefined;
  if (!customer || !canAccessCustomer(auth.user, customer.id)) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy tệp." }, { status: 404 });
  }

  const stat = statSync(resolved);
  const ext = path.extname(resolved).toLowerCase();
  if (!stat.isFile() || !Object.hasOwn(mimeTypes, ext)) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy tệp." }, { status: 404 });
  }
  if(ext===".mp4")return videoResponse(req,resolved);
  const etag = `W/"${Math.trunc(stat.mtimeMs)}-${stat.size}-${variant}"`;
  const lastModified = stat.mtime.toUTCString();
  const baseHeaders: Record<string, string> = {
    "Cache-Control": hasVersion
      ? "private, max-age=604800, immutable"
      : "private, max-age=300, must-revalidate",
    ETag: etag,
    "Last-Modified": lastModified,
    Vary: "Cookie",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    "X-Content-Type-Options": "nosniff",
  };

  if (req.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers: baseHeaders });
  }

  const { buffer, contentType } = await getVariantBuffer(resolved, ext, variant, stat.mtimeMs, stat.size);

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Type": contentType,
      "Content-Length": String(buffer.byteLength),
    },
  });
}
