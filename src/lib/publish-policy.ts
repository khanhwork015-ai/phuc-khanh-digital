export const MIN_POST_GAP_HOURS = 4;
export const MIN_POST_GAP_MS = MIN_POST_GAP_HOURS * 60 * 60 * 1000;
export function scheduleError(value: string | null, otherDates: string[] = [], now = Date.now()): string | null {
  const time = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(time) || time <= now + 2 * 60 * 1000)
    return "Lịch đăng đã qua, còn dưới 2 phút hoặc chưa hợp lệ. Hãy sắp lại lịch tương lai trước khi duyệt.";
  if (otherDates.some((other) => Math.abs(Date.parse(other) - time) < MIN_POST_GAP_MS))
    return "Mỗi Fanpage phải cách nhau ít nhất 4 giờ, tính cả bài đã đăng. Hãy chọn lịch khác.";
  return null;
}
