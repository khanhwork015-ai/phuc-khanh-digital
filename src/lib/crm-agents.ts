import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

export type CrmAgent = { agent: string; slug: string; name: string; taken: boolean };

function agentsDir(): string | null {
  const root = process.env.JAVIS_FANPAGES_DIR?.trim();
  return root ? path.resolve(root, "..", "..", "agents") : null;
}

function readHeader(file: string): Record<string, string> | null {
  try {
    const st = lstatSync(file);
    if (!st.isFile() || st.size > 512000) return null;
    const header = readFileSync(file, "utf8").match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    if (!header) return null;
    const out: Record<string, string> = {};
    for (const line of header.split(/\r?\n/)) {
      const m = line.match(/^(type|slug|name):\s*(.*)$/);
      if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
    return out;
  } catch { return null; }
}

/** Cộng sự crm-<slug> hợp lệ. Slug Brand luôn sinh từ tên cộng sự nên không thể lệch. */
export function listCrmAgents(db: DatabaseSync): CrmAgent[] {
  const dir = agentsDir();
  if (!dir) return [];
  let files: string[];
  try { if (lstatSync(dir).isSymbolicLink()) return []; files = readdirSync(dir); } catch { return []; }
  const result: CrmAgent[] = [];
  for (const file of files) {
    const m = file.match(/^(crm-([a-z0-9][a-z0-9-]*))\.md$/);
    if (!m) continue;
    const head = readHeader(path.join(dir, file));
    if (!head || head.type !== "agent" || head.slug !== m[1]) continue;
    const taken = Boolean(db.prepare("SELECT 1 FROM customers WHERE javis_client_slug = ? COLLATE NOCASE").get(m[2]));
    result.push({ agent: m[1], slug: m[2], name: head.name || m[1], taken });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name, "vi"));
}

export function isValidCrmSlug(db: DatabaseSync, slug: string): boolean {
  return listCrmAgents(db).some((a) => a.slug === slug);
}
