import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireSessionApi } from "@/lib/api-auth";
import {
  customerActions,
  customerCanSee,
  engineTimeToIso,
  listBrandLinks,
  listBridgePosts,
  mapBridgeStatus,
  mediaUrlFor,
} from "@/lib/approval-bridge";
import { brandKitAvatarUrl } from "@/lib/brand-kit-avatar";
import { syncFromJavisLocalDir } from "@/lib/javis-fs";

export async function GET(req: Request) {
  const auth = await requireSessionApi();
  if (!auth.ok) return auth.response;

  if (auth.user.role !== "CUSTOMER") {
    return NextResponse.json({ ok: false, message: "Chỉ tài khoản khách hàng sử dụng cổng này." }, { status: 403 });
  }
  if (auth.user.customerIds.length === 0) {
    return NextResponse.json(
      { ok: false, message: "Tài khoản này chưa được liên kết với hồ sơ khách hàng nào." },
      { status: 404 },
    );
  }

  await syncFromJavisLocalDir();
  const db = getSqliteDb();
  const customers = db.prepare(`SELECT c.id, c.code, c.business_name AS businessName
    FROM customers c JOIN user_fanpage_access a ON a.customer_id = c.id
    WHERE a.user_id = ? ORDER BY c.business_name`).all(auth.user.id) as
    Array<{ id: string; code: string; businessName: string }>;
  const requestedId = new URL(req.url).searchParams.get("customerId");
  const customerId = requestedId || (customers.some((c) => c.id === auth.user.customerId) ? auth.user.customerId : customers[0]?.id);
  if (!customerId || !customers.some((c) => c.id === customerId)) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy Fanpage được gán cho bạn." }, { status: 404 });
  }

  const customer = db
    .prepare(
      `SELECT code, business_name AS businessName, full_name AS fullName, plan,
              contract_status AS contractStatus, fanpage_url AS fanpageUrl
       FROM customers WHERE id = ? LIMIT 1`,
    )
    .get(customerId);

  if (!customer) {
    return NextResponse.json({ ok: false, message: "Không tìm thấy hồ sơ khách hàng." }, { status: 404 });
  }

  const rawAssets = db
    .prepare(
      `SELECT id, title, asset_type AS assetType, file_url AS fileUrl, metadata, updated_at AS updatedAt
       FROM brand_assets WHERE customer_id = ? ORDER BY updated_at DESC`,
    )
    .all(customerId) as Array<{
    id: string;
    title: string;
    assetType: string;
    fileUrl: string | null;
    metadata: string | null;
    updatedAt: string;
  }>;

  const assets = rawAssets.map((a) => {
    let parsedMeta: Record<string, unknown> | null = null;
    try {
      parsedMeta = a.metadata ? (JSON.parse(a.metadata) as Record<string, unknown>) : null;
    } catch {
      parsedMeta = null;
    }
    return { ...a, metadata: parsedMeta };
  });

  const slugRow = db
    .prepare("SELECT javis_client_slug AS slug FROM customers WHERE id = ? LIMIT 1")
    .get(customerId) as { slug: string | null } | undefined;
  const slug = slugRow?.slug ?? "";

  const [allPosts, brandLinks] = await Promise.all([
    listBridgePosts().catch(() => []),
    listBrandLinks().catch(() => null),
  ]);
  const posts = slug ? allPosts.filter((p) => p.fanpage_slug === slug) : [];
  const brandLink = slug ? brandLinks?.brands?.find((b) => b.slug === slug) : undefined;
  const fanpageConnected = brandLinks?.brands?.length ? Boolean(brandLink?.connected) : true;
  const rows = db
    .prepare("SELECT id, javis_item_id AS file FROM content_items WHERE customer_id = ?")
    .all(customerId) as Array<{ id: string; file: string }>;
  const idByFile = new Map(rows.map((r) => [r.file, r.id]));

  const order = ["Chờ duyệt", "Chờ khách duyệt", "Sửa lại", "Đã duyệt", "Chờ đăng", "Đã đăng"];
  const contentItems = posts
    .filter((p) => customerCanSee(p) && idByFile.has(p.file))
    .map((p) => {
      const rawActions = customerActions(p);
      return {
        id: idByFile.get(p.file)!,
        title: p.title,
        caption: p.body,
        mediaUrls: p.images.map(mediaUrlFor),
        status: mapBridgeStatus(p.status) ?? "pending_review",
        rawStatus: p.status,
        customerApproved: Boolean(p.customer_approved_at && p.customer_approved_by),
        clientFeedback: p.customer_returned_at ? p.customer_return_reason || null : p.edit_requested_by_role === "customer" ? p.feedback || null : null,
        customerReturned: Boolean(p.customer_returned_at),
        scheduledAt: engineTimeToIso(p.publish_at || p.scheduled_at),
        publishedAt: engineTimeToIso(p.published_at),
        publishedUrl: p.post_id ? `https://www.facebook.com/${p.post_id}` : null,
        fanpageName: p.fanpage_name,
        logoUrl: brandKitAvatarUrl(db, customerId) ?? (p.fanpage_logo ? mediaUrlFor(p.fanpage_logo) : null),
        actions: fanpageConnected ? rawActions : rawActions.filter((a) => a === "request_edit" || a === "return_post"),
      };
    })
    .sort((a, b) => {
      const sa = posts.find((p) => idByFile.get(p.file) === a.id)?.status ?? "";
      const sb = posts.find((p) => idByFile.get(p.file) === b.id)?.status ?? "";
      return order.indexOf(sa) - order.indexOf(sb) || (b.scheduledAt ?? "").localeCompare(a.scheduledAt ?? "");
    });

  const internalReadyCount = posts.filter((p) => !customerCanSee(p)).length;
  const calendarItems = posts.filter((post) => idByFile.has(post.file)).map((post) => ({
    id:idByFile.get(post.file)!,
    title:post.title,
    mediaUrls:post.images.slice(0,1).map(mediaUrlFor),
    status:mapBridgeStatus(post.status) ?? "pending_review",
    scheduledAt: engineTimeToIso(post.publish_at || post.scheduled_at),
    publishedAt:engineTimeToIso(post.published_at),
    customerName:post.fanpage_name,
    customerApproved:Boolean(post.customer_approved_at && post.customer_approved_by),
    customerReturned:Boolean(post.customer_returned_at),
    feedback:post.customer_returned_at ? post.customer_return_reason || null : null,
    locked:!customerCanSee(post) || post.status === "Sửa lại",
    canSchedule:fanpageConnected && customerCanSee(post) && post.status !== "Sửa lại" && post.status !== "Đã đăng",
  }));

  return NextResponse.json({
    ok: true,
    customer,
    customers,
    selectedCustomerId: customerId,
    fanpageConnected,
    brandAssets: assets,
    contentItems,
    calendarItems,
    internalReadyCount,
  });
}
