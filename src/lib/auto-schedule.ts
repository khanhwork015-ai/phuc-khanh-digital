import { readFileSync } from "node:fs";
import path from "node:path";
import { MIN_POST_GAP_MS } from "./publish-policy.ts";

const windows = JSON.parse(readFileSync(path.join(process.cwd(), "tools/approval-ui/posting-windows.json"), "utf8").replace(/^\uFEFF/, "")) as {
  defaultHours: string[]; leadMinutes: number; horizonDays: number;
};

export function formatVietnamSchedule(date: Date): string {
  return new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 16).replace("T", " ");
}

export function parseVietnamSchedule(value: string): Date {
  return new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value.replace(" ", "T")}+07:00`);
}

export function pickAutoSlot(occupied: string[], now = Date.now()): string {
  const earliest = now + windows.leadMinutes * 60000;
  const day = new Date(earliest + 7 * 3600000).toISOString().slice(0, 10);
  const times = occupied.map(Date.parse);
  if (times.some((time) => !Number.isFinite(time))) throw new Error("Có lịch/giờ đăng thực tế không hợp lệ. Cần đối soát trước khi sắp lịch.");
  for (let offset = 0; offset < windows.horizonDays; offset++) {
    const date = new Date(Date.parse(`${day}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
    for (const hour of windows.defaultHours) {
      const candidate = Date.parse(`${date}T${hour}:00+07:00`);
      if (candidate >= earliest && times.every((time) => Math.abs(candidate - time) >= MIN_POST_GAP_MS)) return new Date(candidate).toISOString();
    }
  }
  throw new Error("Không còn khung giờ an toàn trong 180 ngày. Không tự ép lịch trùng.");
}
