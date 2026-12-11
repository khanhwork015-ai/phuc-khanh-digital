import type { ContentStatus, ContractStatus } from "../db/types.ts";

export type ParsedJavisCustomer = {
  slug: string;
  businessName: string;
  pageId: string;
  contractStatus: ContractStatus;
  contractSummary: string;
  owner: string;
  notes: string;
};

export type ParsedJavisContent = {
  fanpageName: string;
  itemCode: string;
  title: string;
  status: ContentStatus;
  rawStatus: string;
  scheduledText: string;
  notes: string;
};

const viToStatusMap: Record<string, ContentStatus> = {
  "chờ duyệt": "pending_review",
  "chờ khách duyệt": "pending_client",
  "đã duyệt": "approved",
  "cần sửa": "changes_requested",
  "yêu cầu sửa": "changes_requested",
  "chờ đăng": "scheduled",
  "đã đăng": "published",
};

const statusToViMap: Record<ContentStatus, string> = {
  pending_review: "Chờ duyệt",
  pending_client: "Chờ khách duyệt",
  approved: "Đã duyệt",
  changes_requested: "Cần sửa",
  scheduled: "Chờ đăng",
  published: "Đã đăng",
};

function stripBackticks(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("`") && trimmed.endsWith("`") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function splitMarkdownRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|")) return [];
  const inner = trimmed.endsWith("|") ? trimmed.slice(1, -1) : trimmed.slice(1);
  return inner.split("|").map((cell) => cell.trim());
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

export function parseCustomersMarkdown(markdown: string): ParsedJavisCustomer[] {
  const results: ParsedJavisCustomer[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const cells = splitMarkdownRow(line);
    if (cells.length < 8 || isSeparatorRow(cells)) continue;
    if (cells[0].toLowerCase() === "stt") continue;

    const slug = stripBackticks(cells[1]);
    const businessName = cells[2].trim();
    if (!slug || !businessName) continue;

    const rawStatus = stripBackticks(cells[4]).toLowerCase();
    const contractStatus: ContractStatus =
      rawStatus === "onboarding" || rawStatus === "active" || rawStatus === "paused" || rawStatus === "completed"
        ? rawStatus
        : "active";

    results.push({
      slug,
      businessName,
      pageId: stripBackticks(cells[3]),
      contractStatus,
      contractSummary: cells[5].trim(),
      owner: stripBackticks(cells[6]),
      notes: cells[7].trim() === "-" ? "" : cells[7].trim(),
    });
  }
  return results;
}

export function parseApprovalQueueMarkdown(markdown: string): ParsedJavisContent[] {
  const results: ParsedJavisContent[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const cells = splitMarkdownRow(line);
    if (cells.length < 7 || isSeparatorRow(cells)) continue;
    if (cells[0].toLowerCase() === "stt") continue;

    const fanpageName = cells[1].trim();
    const itemCode = stripBackticks(cells[2]);
    const title = cells[3].trim();
    if (!itemCode || !title) continue;

    const rawStatus = stripBackticks(cells[4]);
    const status = viToStatusMap[rawStatus.toLowerCase()] ?? "pending_review";

    results.push({
      fanpageName,
      itemCode,
      title,
      status,
      rawStatus,
      scheduledText: cells[5].trim(),
      notes: cells[6].trim() === "-" ? "" : cells[6].trim(),
    });
  }
  return results;
}

export function updateApprovalRowInMarkdown(
  markdown: string,
  itemCode: string,
  nextStatus: ContentStatus,
  feedback?: string | null,
): { updated: boolean; content: string } {
  const nextViStatus = statusToViMap[nextStatus];
  let updated = false;

  const lines = markdown.split(/\r?\n/).map((line) => {
    const cells = splitMarkdownRow(line);
    if (cells.length < 7 || isSeparatorRow(cells) || cells[0].toLowerCase() === "stt") {
      return line;
    }
    const rowCode = stripBackticks(cells[2]);
    if (rowCode !== itemCode) return line;

    updated = true;
    cells[4] = `\`${nextViStatus}\``;
    if (feedback && feedback.trim()) {
      cells[6] = feedback.trim().replace(/\|/g, "/");
    }
    return `| ${cells.join(" | ")} |`;
  });

  return { updated, content: lines.join("\n") };
}

export function upsertCustomerRowInMarkdown(
  markdown: string,
  customer: {
    slug: string;
    businessName: string;
    pageId?: string | null;
    contractStatus: ContractStatus;
    contractSummary?: string | null;
    owner?: string | null;
    notes?: string | null;
  },
): { updated: boolean; content: string } {
  let found = false;
  let maxStt = 0;

  const lines = markdown.split(/\r?\n/);
  const nextLines = lines.map((line) => {
    const cells = splitMarkdownRow(line);
    if (cells.length < 8 || isSeparatorRow(cells) || cells[0].toLowerCase() === "stt") {
      return line;
    }
    const sttNum = Number.parseInt(cells[0], 10);
    if (!Number.isNaN(sttNum) && sttNum > maxStt) maxStt = sttNum;

    if (stripBackticks(cells[1]) !== customer.slug) return line;

    found = true;
    cells[2] = customer.businessName.replace(/\|/g, "/");
    if (customer.pageId !== undefined) {
      cells[3] = customer.pageId ? `\`${customer.pageId}\`` : "-";
    }
    cells[4] = `\`${customer.contractStatus}\``;
    if (customer.contractSummary) {
      cells[5] = customer.contractSummary.replace(/\|/g, "/");
    }
    if (customer.notes !== undefined) {
      cells[7] = customer.notes?.trim() ? customer.notes.trim().replace(/\|/g, "/") : "-";
    }
    return `| ${cells.join(" | ")} |`;
  });

  if (!found) {
    const newRow = `| ${maxStt + 1} | \`${customer.slug}\` | ${customer.businessName.replace(/\|/g, "/")} | ${
      customer.pageId ? `\`${customer.pageId}\`` : "-"
    } | \`${customer.contractStatus}\` | ${(customer.contractSummary || "-").replace(/\|/g, "/")} | \`${
      customer.owner || "web-dashboard"
    }\` | ${(customer.notes || "-").replace(/\|/g, "/")} |`;
    if (nextLines.length > 0 && nextLines[nextLines.length - 1] === "") {
      nextLines.splice(nextLines.length - 1, 0, newRow);
    } else {
      nextLines.push(newRow);
    }
  }

  return { updated: true, content: nextLines.join("\n") };
}

export function removeCustomerRowInMarkdown(
  markdown: string,
  slug: string,
): { removed: boolean; content: string } {
  let removed = false;
  const lines = markdown.split(/\r?\n/).filter((line) => {
    const cells = splitMarkdownRow(line);
    if (cells.length < 8 || isSeparatorRow(cells) || cells[0].toLowerCase() === "stt") {
      return true;
    }
    if (stripBackticks(cells[1]) === slug) {
      removed = true;
      return false;
    }
    return true;
  });
  return { removed, content: lines.join("\n") };
}

function cleanMarkdownLine(line: string): string {
  return line
    .replace(/^\s*[-*+>#]+\s*/, "")
    .replace(/\*\*/g, "")
    .replace(/__/g, "")
    .replace(/`/g, "")
    .trim();
}

function pickMarkdownField(text: string, patterns: RegExp[], headingPatterns?: RegExp[]): string | null {
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const cells = trimmed
        .split("|")
        .slice(1, -1)
        .map((c) => cleanMarkdownLine(c));
      if (cells.length >= 2 && !/^[-:\s]+$/.test(cells[0])) {
        const keyCell = `${cells[0]}: ${cells.slice(1).join(" ")}`;
        for (const pat of patterns) {
          const m = keyCell.match(pat);
          if (m?.[1]) {
            const val = m[1].trim();
            if (val && val !== "-") return val;
          }
        }
      }
    }

    const clean = cleanMarkdownLine(rawLine);
    for (const pat of patterns) {
      const m = clean.match(pat);
      if (m?.[1]) {
        const val = m[1].trim();
        if (val && val !== "-") return val;
      }
    }
  }

  if (headingPatterns && headingPatterns.length > 0) {
    let collecting = false;
    const collected: string[] = [];

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      const isHeading = /^#{1,6}\s+/.test(trimmed);
      if (isHeading) {
        if (collecting) break;
        const headingText = cleanMarkdownLine(trimmed).replace(/[:：]\s*$/, "");
        if (headingPatterns.some((hp) => hp.test(headingText))) {
          collecting = true;
        }
        continue;
      }

      if (collecting) {
        const clean = cleanMarkdownLine(trimmed);
        if (!clean) {
          if (collected.length > 0) break;
          continue;
        }
        if (clean !== "-") collected.push(clean);
      }
    }

    if (collected.length > 0) {
      return collected.join(", ");
    }
  }

  return null;
}

export function parseFrontmatterMap(text: string): { meta: Record<string, string | string[]>; body: string } {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: text };
  const meta: Record<string, string | string[]> = {};
  const lines = match[1].split(/\r?\n/);
  let currentListKey = "";
  for (const raw of lines) {
    const listItem = raw.match(/^\s*-\s+(.*)$/);
    if (listItem && currentListKey) {
      const val = listItem[1].trim().replace(/^["']|["']$/g, "");
      if (val) {
        const existing = meta[currentListKey];
        if (Array.isArray(existing)) existing.push(val);
        else meta[currentListKey] = [val];
      }
      continue;
    }
    const kv = raw.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (!kv) {
      currentListKey = "";
      continue;
    }
    const key = kv[1].trim();
    const rawVal = kv[2].trim();
    if (!rawVal) {
      meta[key] = [];
      currentListKey = key;
    } else if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
      currentListKey = "";
      try {
        const parsed = JSON.parse(rawVal);
        if (Array.isArray(parsed)) {
          meta[key] = parsed.map((v) => String(v).trim()).filter(Boolean);
          continue;
        }
      } catch { /* fallback below */ }
      meta[key] = rawVal
        .slice(1, -1)
        .split(",")
        .map((v) => v.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    } else {
      currentListKey = "";
      meta[key] = rawVal.replace(/^["']|["']$/g, "");
    }
  }
  return { meta, body: match[2] };
}

function collectBulletField(text: string, labelPatterns: RegExp[]): string | null {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const bulletIndent = raw.match(/^(\s*)(?:[-*]|\d+\.)\s+/)?.[1]?.length ?? -1;
    const clean = cleanMarkdownLine(raw).replace(/^\d+\.\s+/, "");
    for (const pat of labelPatterns) {
      const m = clean.match(pat);
      if (!m) continue;
      const inline = (m[1] ?? "").trim();
      const items: string[] = [];
      if (inline && inline !== "-") items.push(inline);
      for (let j = i + 1; j < lines.length; j += 1) {
        const nextRaw = lines[j];
        const trimmed = nextRaw.trim();
        if (!trimmed) {
          if (items.length > 0) break;
          continue;
        }
        if (/^#{1,6}\s+/.test(trimmed) || /^---+$/.test(trimmed)) break;
        const nextIndent = nextRaw.match(/^(\s*)(?:[-*]|\d+\.)\s+/)?.[1]?.length ?? -1;
        if (bulletIndent >= 0 && nextIndent >= 0 && nextIndent <= bulletIndent) break;
        if (bulletIndent < 0 && nextIndent < 0) break;
        const nextClean = cleanMarkdownLine(nextRaw);
        if (nextClean && nextClean !== "-") items.push(nextClean);
      }
      if (items.length > 0) return items.join("\n");
    }
  }
  return null;
}

export function parseBrandProfileFields(text: string | null | undefined) {
  if (!text) {
    return {
      hotline: null,
      address: null,
      pronouns: null,
      tone: null,
      style: null,
      avoidWords: [] as string[],
      pricingLines: [] as Array<{ name: string; price: string }>,
    };
  }
  const { meta, body } = parseFrontmatterMap(text);
  const fmForbidden = Array.isArray(meta.forbidden_words) ? meta.forbidden_words : [];
  const avoidRaw =
    pickMarkdownField(
      body,
      [/^(?:các\s+)?(?:từ cần tránh|từ ngữ cần tránh|ngôn từ cần tránh|từ cấm|tránh dùng|không dùng|forbidden(?:\s+words)?)(?:\s*&[^:：]*)?\s*[:：]\s*(.+)$/i],
      [/^(?:các\s+)?(?:từ cần tránh|từ ngữ cần tránh|ngôn từ cần tránh|từ cấm|tránh dùng|forbidden(?:\s+words)?)$/i],
    ) ??
    collectBulletField(body, [
      /^(?:các\s+)?(?:từ cần tránh|từ ngữ cần tránh|ngôn từ cần tránh|từ cấm|tránh dùng|không dùng|forbidden(?:\s+words)?)(?:\s*&[^:：]*)?\s*[:：]\s*(.*)$/i,
    ]);
  const bodyAvoid = avoidRaw
    ? avoidRaw
        .split(/[\n,;]+/)
        .map((w) => w.trim())
        .filter(Boolean)
    : [];
  const avoidWords = Array.from(new Set([...fmForbidden, ...bodyAvoid]));

  const rawHotline = pickMarkdownField(body, [
    /^(?:hotline|sđt|điện thoại|số điện thoại)(?:\s*(?:\/\s*zalo|công khai|liên hệ))?\s*[:：]\s*(.+)$/i,
  ]);
  const hotline =
    rawHotline && !/chưa cập nhật|chưa có|liên hệ trực tiếp|không niêm yết|0{8,}/i.test(rawHotline)
      ? rawHotline
      : null;

  return {
    hotline,
    address: pickMarkdownField(body, [/^(?:địa chỉ|address)\s*[:：]\s*(.+)$/i]),
    pronouns: pickMarkdownField(
      body,
      [/^(?:các\s+)?(?:quy tắc xưng hô|xưng hô đang dùng(?:\s+trên\s+fanpage)?|xưng hô|cách xưng hô|đại từ xưng hô|tự xưng)(?:\s*\([^)]*\))?\s*[:：]\s*(.+)$/i],
      [/^(?:các\s+)?(?:quy tắc xưng hô|xưng hô|cách xưng hô|đại từ xưng hô|tự xưng)$/i],
    ),
    tone: pickMarkdownField(
      body,
      [/^(?:giọng hiện hành(?:\s+[^:：(]+)?|giọng văn|giọng điệu(?:\s+(?:phù hợp|đề xuất))?|văn phong|tính cách nội dung|tone(?:\s+of\s+voice)?)(?:\s*\([^)]*\))?\s*[:：]\s*(.+)$/i],
      [/^(?:giọng hiện hành|giọng văn|giọng điệu|văn phong|tính cách nội dung|tone(?:\s+of\s+voice)?)$/i],
    ),
    style: pickMarkdownField(
      body,
      [/^(?:phong cách|style|visual)(?:\s*\([^)]*\))?\s*[:：]\s*(.+)$/i],
      [/^(?:phong cách|style|visual)$/i],
    ),
    avoidWords,
    pricingLines: [] as Array<{ name: string; price: string }>,
  };
}

export function extractFacebookUrls(text: string | null | undefined): string[] {
  if (!text) return [];
  const urls: string[] = [];
  const seen = new Set<string>();
  const matches = text.match(/https?:\/\/(?:www\.|m\.|mbasic\.)?(?:facebook\.com|fb\.com)\/[^\s`"'<>)\]]+/gi) ?? [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;]+$/, "");
    if (!seen.has(cleaned) && !/developers\.facebook\.com|\/posts\/|substory_index=/i.test(cleaned)) {
      seen.add(cleaned);
      urls.push(cleaned);
    }
  }
  return urls;
}

export function parseStudioBrandKit(brandKitText: string | null | undefined, ketNoiText?: string | null | undefined) {
  const fields = parseBrandProfileFields(brandKitText);
  const bkFm = brandKitText ? parseFrontmatterMap(brandKitText) : { meta: {}, body: "" };
  const knFm = ketNoiText ? parseFrontmatterMap(ketNoiText) : { meta: {}, body: "" };

  const fanpageUrlsFromKn = extractFacebookUrls(
    collectBulletField(knFm.body, [/^(?:link\s+fanpage(?:\s+công khai)?|fanpage\s+url)\s*[:：]\s*(.*)$/i]) ?? knFm.body,
  );
  const fanpageUrlsFromBk = extractFacebookUrls(
    collectBulletField(bkFm.body, [/^(?:link\s+fanpage(?:\s+công khai)?|page\s+id\s*&\s*link|fanpage)\s*[:：]\s*(.*)$/i]) ?? "",
  );
  const fanpageUrls = Array.from(new Set([...fanpageUrlsFromKn, ...fanpageUrlsFromBk]));

  const products =
    collectBulletField(bkFm.body, [
      /^(?:sản phẩm\s*\/\s*dịch vụ(?:\s+chính|\s+chủ lực)?|sản phẩm\s+chủ lực|dịch vụ\s+chủ lực(?:\s*&\s*quy trình phục vụ)?|ngành hàng(?:\s*&\s*\d+\s*lĩnh vực chính)?)(?:\s*\([^)]*\))?\s*[:：]\s*(.*)$/i,
    ]) ??
    pickMarkdownField(bkFm.body, [
      /^(?:ngành hàng|sản phẩm|dịch vụ)\s*[:：]\s*(.+)$/i,
    ]);

  let minImages: string | null = null;
  const minImgMatch = bkFm.body.match(/(?:ít nhất|tối thiểu)\s+(\d{1,2})\s+ảnh/i);
  if (minImgMatch) {
    const n = Number(minImgMatch[1]);
    if (n >= 1 && n <= 10) minImages = String(n);
  }

  const rawAttach = String(knFm.meta.default_attach_logo || "").trim().toLowerCase();
  const logoRules: "" | "always" | "ask" | "never" =
    rawAttach === "always" || rawAttach === "ask" || rawAttach === "never" ? rawAttach : "";

  const cleanAssetRef = (v: unknown) => (typeof v === "string" ? v.trim().replace(/^`|`$/g, "") : "");
  const logoFiles = {
    avatar: cleanAssetRef(knFm.meta.avatar_file),
    logo_light: cleanAssetRef(knFm.meta.logo_light_bg) || cleanAssetRef(knFm.meta.logo_file_light_bg),
    logo_dark: cleanAssetRef(knFm.meta.logo_dark_bg),
    logo_fallback: cleanAssetRef(knFm.meta.logo_file),
  };

  return {
    ...fields,
    fanpageUrls,
    products,
    minImages,
    logoRules,
    logoFiles,
    pageName: typeof bkFm.meta.page_name === "string" ? bkFm.meta.page_name : null,
  };
}

export function updatePostFrontmatterSchedule(markdown: string, localSchedule: string): string {
  const match = markdown.match(/^(---\r?\n)([\s\S]*?)(\r?\n---)/);
  if (!match) return markdown;
  const newline = match[1].includes("\r\n") ? "\r\n" : "\n";
  const lines = match[2].split(/\r?\n/);
  let hasScheduledAt = false;
  const updated = lines.map((line) => {
    if (/^scheduled_at\s*:/.test(line)) {
      hasScheduledAt = true;
      return `scheduled_at: ${localSchedule}`;
    }
    if (/^publish_at\s*:/.test(line) && line.split(":").slice(1).join(":").trim()) {
      return `publish_at: ${localSchedule}`;
    }
    return line;
  });
  if (!hasScheduledAt) {
    updated.push(`scheduled_at: ${localSchedule}`);
  }
  return `${match[1]}${updated.join(newline)}${match[3]}${markdown.slice(match[0].length)}`;
}
