import { NextResponse } from "next/server";
import { getSqliteDb } from "@/db/sqlite";
import { requireCustomerManageApi } from "@/lib/api-auth";
import { listCrmAgents } from "@/lib/crm-agents";

export async function GET() {
  const auth = await requireCustomerManageApi();
  if (!auth.ok) return auth.response;
  return NextResponse.json({ ok: true, agents: listCrmAgents(getSqliteDb()) });
}
