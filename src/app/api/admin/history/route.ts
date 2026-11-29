import { NextResponse } from "next/server";
import { z } from "zod";
import { getSqliteDb } from "@/db/sqlite";
import { requireAdminApi } from "@/lib/api-auth";
import { listActivity } from "@/lib/activity-log";
import { importActivitySources } from "@/lib/activity-engine";
import { activityActions } from "@/lib/activity-types";
import { syncFromJavisLocalDir } from "@/lib/javis-fs";

const querySchema = z.object({
  q: z.string().trim().max(160).optional(),
  action: z.string().refine((value) => !value || Object.hasOwn(activityActions, value)).optional(),
  page: z.coerce.number().int().min(0).max(100_000).default(0),
  groupId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

export async function GET(req: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Bộ lọc lịch sử không hợp lệ." }, { status: 400 });
  const db = getSqliteDb();
  let warning: string | null = null;
  if (!parsed.data.groupId && parsed.data.page === 0) {
    await syncFromJavisLocalDir();
    warning = await importActivitySources(db);
  }
  return NextResponse.json({ ok: true, ...listActivity(db, parsed.data), warning }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
