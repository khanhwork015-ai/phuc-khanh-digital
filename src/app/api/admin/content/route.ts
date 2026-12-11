import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireDashboardReadApi } from "@/lib/api-auth";
import { adminActions, listBrandLinks, listBridgePosts, mediaUrlFor } from "@/lib/approval-bridge";
import { syncFromJavisLocalDir } from "@/lib/javis-fs";
import { brandKitAvatarUrl } from "@/lib/brand-kit-avatar";
import { canAccessCustomer, canEditCustomer } from "@/lib/fanpage-access";

export async function GET() {
  const auth = await requireDashboardReadApi();
  if (!auth.ok) return auth.response;

  const syncResult = await syncFromJavisLocalDir();
  const db = getSqliteDb();
  const [bridgePosts, brandLinks] = await Promise.all([
    listBridgePosts().catch(() => []),
    listBrandLinks().catch(() => null),
  ]);
  const posts = new Map(bridgePosts.map((p) => [p.file, p]));
  const brandConnectedMap = new Map<string, boolean>();
  for (const brand of brandLinks?.brands ?? []) {
    brandConnectedMap.set(brand.slug, Boolean(brand.connected));
  }

  const rows = db
    .prepare(
      `SELECT ci.id, ci.customer_id AS customerId, ci.javis_item_id AS file, ci.title, ci.caption, ci.media_urls AS mediaUrlsJson,
              ci.status, ci.scheduled_at AS scheduledAt, ci.published_at AS publishedAt, ci.updated_at AS updatedAt,
              c.business_name AS customerName, c.javis_client_slug AS customerSlug
       FROM content_items ci
       INNER JOIN customers c ON ci.customer_id = c.id`,
    )
    .all() as Array<{
    id: string;
    customerId: string;
    file: string;
    title: string;
    caption: string;
    mediaUrlsJson: string;
    status: string;
    scheduledAt: string | null;
    publishedAt: string | null;
    updatedAt: string;
    customerName: string;
    customerSlug: string | null;
  }>;

  const isAdmin = auth.user.role === "ADMIN";
  const isModerator = auth.user.role === "MODERATOR";
  const order = ["pending_review", "changes_requested", "approved", "pending_client", "scheduled", "published"];
  const items = rows
    .filter((r) => canAccessCustomer(auth.user, r.customerId))
    .map((r) => {
      const post = posts.get(r.file);
      const slug = post?.fanpage_slug || r.customerSlug || "";
      const fanpageConnected =
        brandConnectedMap.size > 0 ? Boolean(brandConnectedMap.get(slug)) : true;
      return {
        id: r.id,
        customerId: r.customerId,
        code: post?.code ?? r.file,
        title: r.title,
        caption: r.caption,
        mediaUrls: JSON.parse(r.mediaUrlsJson || "[]") as string[],
        status: r.status,
        rawStatus: post?.status ?? "",
        customerApproved: Boolean(post?.customer_approved_at && post?.customer_approved_by),
        scheduledAt: r.scheduledAt,
        publishedAt: r.publishedAt,
        customerName: post?.fanpage_name || r.customerName,
        customerSlug: r.customerSlug,
        fanpageConnected,
        logoUrl: brandKitAvatarUrl(db, r.customerId) ?? (post?.fanpage_logo ? mediaUrlFor(post.fanpage_logo) : null),
        feedback: post?.feedback ?? "",
        feedbackHistory: post?.feedback_history ?? "",
        scheduleError: post?.schedule_error ?? "",
        editRequestedByRole: post?.edit_requested_by_role ?? "",
        customerReturned: Boolean(post?.customer_returned_at),
        customerReturnReason: post?.customer_return_reason ?? "",
        postId: post?.post_id ?? "",
        editable: canEditCustomer(auth.user, r.customerId),
        actions: canEditCustomer(auth.user, r.customerId) && post
          ? adminActions(post).filter((action) => isAdmin || (action !== "delete" && action !== "recall")) : [],
      };
    })
    .sort(
      (a, b) =>
        order.indexOf(a.status) - order.indexOf(b.status) ||
        (a.scheduledAt ?? "9999").localeCompare(b.scheduledAt ?? "9999"),
    );

  return NextResponse.json({ ok: true, syncResult: isModerator ? { enabled: syncResult.enabled, contentSynced: items.length } : syncResult, items });
}
