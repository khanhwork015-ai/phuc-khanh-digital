"use client";

import { Fragment, useMemo, type ReactNode } from "react";

type FrontmatterItem = { key: string; label: string; value: string };

const metaLabels: Record<string, string> = {
  page_name: "Tên trang",
  slug: "Mã nhận diện",
  status: "Trạng thái",
  updated: "Cập nhật",
  created: "Ngày tạo",
  dashboard_revision: "Phiên bản Dashboard",
  data_origin: "Nguồn dữ liệu",
  type: "Loại hồ sơ",
};

function parseFrontmatter(raw: string): { meta: FrontmatterItem[]; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return { meta: [], body: normalized };
  const end = normalized.indexOf("\n---", 4);
  if (end === -1) return { meta: [], body: normalized };
  const header = normalized.slice(4, end);
  const body = normalized.slice(end + 4).replace(/^\n+/, "");
  const meta: FrontmatterItem[] = [];
  for (const line of header.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!value || value === "[]") continue;
    meta.push({ key, label: metaLabels[key] || key, value });
  }
  return { meta, body };
}

function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let k = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(<strong key={k++} className="font-semibold text-fg">{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code key={k++} className="rounded bg-elevated px-1.5 py-0.5 font-mono text-xs text-accent">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("[")) {
      const mid = token.indexOf("](");
      const label = token.slice(1, mid);
      const href = token.slice(mid + 2, -1);
      if (/^https?:\/\//i.test(href)) {
        parts.push(
          <a key={k++} href={href} target="_blank" rel="noreferrer" className="underline decoration-accent/60 underline-offset-2 hover:text-accent">
            {label}
          </a>,
        );
      } else {
        parts.push(<span key={k++} className="font-medium text-fg">{label}</span>);
      }
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

function isTableRow(line: string): boolean {
  const t = line.trim();
  return t.startsWith("|") && t.endsWith("|") && t.length > 2;
}

function isTableDivider(line: string): boolean {
  return /^\|[\s:-]+(\|[\s:-]+)+\|$/.test(line.trim());
}

function splitTableRow(line: string): string[] {
  return line.trim().slice(1, -1).split("|").map((cell) => cell.trim());
}

export function BrandSourceViewer({ source }: { source: string }) {
  const { meta, body } = useMemo(() => parseFrontmatter(source), [source]);

  const blocks = useMemo(() => {
    const lines = body.split("\n");
    const out: ReactNode[] = [];
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      if (/^---+$/.test(trimmed)) {
        out.push(<hr key={key++} className="border-line" />);
        i++;
        continue;
      }

      if (trimmed.startsWith("### ")) {
        out.push(
          <h4 key={key++} className="pt-2 text-sm font-semibold text-fg">
            {renderInline(trimmed.slice(4))}
          </h4>,
        );
        i++;
        continue;
      }

      if (trimmed.startsWith("## ")) {
        out.push(
          <h3 key={key++} className="border-b border-line pb-1.5 pt-3 text-base font-semibold text-fg">
            {renderInline(trimmed.slice(3))}
          </h3>,
        );
        i++;
        continue;
      }

      if (trimmed.startsWith("# ")) {
        out.push(
          <h2 key={key++} className="text-lg font-semibold text-fg">
            {renderInline(trimmed.slice(2))}
          </h2>,
        );
        i++;
        continue;
      }

      if (trimmed.startsWith(">")) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        out.push(
          <blockquote key={key++} className="rounded-r-xl border-l-2 border-accent bg-elevated/60 px-3.5 py-2.5 text-sm leading-relaxed text-fg-2">
            {quoteLines.map((q, idx) => (
              <Fragment key={idx}>
                {idx > 0 && <br />}
                {renderInline(q)}
              </Fragment>
            ))}
          </blockquote>,
        );
        continue;
      }

      if (isTableRow(line) && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
        const headers = splitTableRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && isTableRow(lines[i])) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        out.push(
          <div key={key++} className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-elevated text-xs uppercase text-fg-2">
                <tr>
                  {headers.map((h, idx) => (
                    <th key={idx} className="border-b border-line px-3 py-2 font-semibold">{renderInline(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-elevated/40">
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className="px-3 py-2 align-top text-fg-2">{renderInline(row[cIdx] || "")}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      if (/^[-*]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
          i++;
        }
        out.push(
          <ul key={key++} className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-fg-2">
            {items.map((item, idx) => (
              <li key={idx}>{renderInline(item)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      if (/^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
          i++;
        }
        out.push(
          <ol key={key++} className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-fg-2">
            {items.map((item, idx) => (
              <li key={idx}>{renderInline(item)}</li>
            ))}
          </ol>,
        );
        continue;
      }

      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,3}\s|>|[-*]\s|\d+\.\s|---+$)/.test(lines[i].trim()) &&
        !(isTableRow(lines[i]) && i + 1 < lines.length && isTableDivider(lines[i + 1]))
      ) {
        paraLines.push(lines[i].trim());
        i++;
      }
      out.push(
        <p key={key++} className="text-sm leading-relaxed text-fg-2">
          {renderInline(paraLines.join(" "))}
        </p>,
      );
    }

    return out;
  }, [body]);

  return (
    <div className="space-y-4">
      {meta.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {meta.map((item) => (
            <span
              key={item.key}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-elevated px-2.5 py-1 text-xs text-fg-2"
            >
              <span className="text-fg-3">{item.label}:</span>
              <span className="font-medium text-fg">{item.value}</span>
            </span>
          ))}
        </div>
      )}
      <div className="max-h-[28rem] space-y-3 overflow-y-auto rounded-xl border border-line bg-canvas/60 p-4">
        {blocks}
      </div>
      <details className="text-xs text-fg-3">
        <summary className="cursor-pointer hover:text-fg-2">Xem mã nguồn gốc (.md)</summary>
        <pre className="mt-2 max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-canvas p-3 font-mono text-xs text-fg-2">
          {source}
        </pre>
      </details>
    </div>
  );
}
