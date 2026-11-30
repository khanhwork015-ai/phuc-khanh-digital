export function formatVietnamSchedule(date: Date): string {
  return new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 16).replace("T", " ");
}

export function parseVietnamSchedule(value: string): Date {
  return new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value.replace(" ", "T")}+07:00`);
}
