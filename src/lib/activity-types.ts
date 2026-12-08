export const activityActions = {
  approve: "duyệt", request_edit: "yêu cầu sửa", return_post: "khách trả bài", schedule: "đặt lịch", retry_schedule: "hẹn đăng lại", publish_now: "đăng ngay",
  delete: "huỷ", recall: "thu hồi", update_content: "sửa trực tiếp", content_created: "tạo", content_detected: "đồng bộ",
  account_created: "tạo tài khoản", permissions_changed: "đổi phân quyền", account_updated: "cập nhật tài khoản", account_deleted: "xoá tài khoản",
  generation_resolved: "đối soát yêu cầu tạo bài",
} as const;
export type ActivityAction = keyof typeof activityActions;
export type ActivityRole = "ADMIN" | "MODERATOR" | "CUSTOMER" | "DIRECTOR" | "AI" | "SYSTEM" | "INTERNAL" | "UNKNOWN";
export const activityRoleLabels: Record<ActivityRole, string> = {
  ADMIN: "Admin", MODERATOR: "Mod", CUSTOMER: "Khách", DIRECTOR: "Ban lãnh đạo", AI: "AI", SYSTEM: "Hệ thống", INTERNAL: "Nội bộ", UNKNOWN: "Tài khoản",
};
export type ActivityEvent = {
  id: number; actorName: string; actorRole: ActivityRole; action: ActivityAction;
  brandSlug: string; brandName: string; postFile: string; postTitle: string; detail: string;
  occurredAt: string | null; recordedAt: string; timePrecision: "exact" | "date" | "unknown"; source: string;
};
export type ActivityGroup = {
  id: string; actorName: string; actorRole: ActivityRole; action: ActivityAction;
  brandSlug: string; brandName: string; day: string; eventCount: number; postCount: number;
  latestAt: string; earliestAt: string;
};
