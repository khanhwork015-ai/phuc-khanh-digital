import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireDashboardReadApi } from "@/lib/api-auth";
import { syncFromJavisLocalDir } from "@/lib/javis-fs";
import { canAccessCustomer } from "@/lib/fanpage-access";

type CustomerRow = {
  id: string;
  code: string;
  javisClientSlug: string | null;
  pageId: string | null;
  businessName: string;
  contractStatus: string;
  requireCustomerApproval: number;
  requireAdminApproval: number;
};

type ContentCountRow = {
  customerId: string;
  status: string;
  total: number;
};

type AccountCountRow = {
  customerId: string;
  total: number;
};

export async function GET() {
  const auth = await requireDashboardReadApi();
  if (!auth.ok) return auth.response;

  const javisSync = await syncFromJavisLocalDir();
  const db = getSqliteDb();

  const customers = db
    .prepare(
      `SELECT
        id,
        code,
        javis_client_slug AS javisClientSlug,
        page_id AS pageId,
        business_name AS businessName,
        contract_status AS contractStatus,
        require_customer_approval AS requireCustomerApproval,
        require_admin_approval AS requireAdminApproval
       FROM customers
       ORDER BY business_name ASC`,
    )
    .all() as CustomerRow[];

  const contentRows = db
    .prepare(
      `SELECT customer_id AS customerId, status, count(*) AS total
       FROM content_items
       GROUP BY customer_id, status`,
    )
    .all() as ContentCountRow[];

  const accountRows = db
    .prepare(
      `SELECT a.customer_id AS customerId, count(*) AS total
       FROM user_fanpage_access a JOIN users u ON u.id = a.user_id
       WHERE u.role = 'CUSTOMER' AND u.is_active = 1 GROUP BY a.customer_id`,
    )
    .all() as AccountCountRow[];

  const countsMap = new Map<string, Record<string, number>>();
  for (const row of contentRows) {
    const entry = countsMap.get(row.customerId) ?? {
      pending_review: 0,
      pending_client: 0,
      approved: 0,
      changes_requested: 0,
      scheduled: 0,
      published: 0,
      total: 0,
    };
    entry[row.status] = (entry[row.status] ?? 0) + row.total;
    entry.total += row.total;
    countsMap.set(row.customerId, entry);
  }

  const accountMap = new Map<string, number>();
  for (const row of accountRows) {
    accountMap.set(row.customerId, row.total);
  }

  const fanpages = customers.filter((c) => canAccessCustomer(auth.user, c.id)).map((c) => {
    const counts = countsMap.get(c.id) ?? {
      pending_review: 0,
      pending_client: 0,
      approved: 0,
      changes_requested: 0,
      scheduled: 0,
      published: 0,
      total: 0,
    };
    const accountCount = accountMap.get(c.id) ?? 0;
    const requireCustomerApproval = Boolean(c.requireCustomerApproval) && accountCount > 0;
    const requireAdminApproval = Boolean(c.requireAdminApproval) || !requireCustomerApproval;
    return {
      ...c,
      accountCount,
      requireCustomerApproval,
      requireAdminApproval,
      counts,
    };
  });

  return NextResponse.json({ ok: true, javisSync: auth.user.role === "MODERATOR" ? undefined : javisSync, fanpages });
}
