export const contentRequestStatuses = ["new", "received", "needs_info", "in_progress", "completed"] as const;
export type ContentRequestStatus = typeof contentRequestStatuses[number];
export const contentRequestStatusLabels: Record<ContentRequestStatus, string> = {
  new: "Đã gửi", received: "Đã tiếp nhận", needs_info: "Cần bổ sung thông tin", in_progress: "Đang thực hiện", completed: "Hoàn tất",
};
export type ContentRequestMessage = {
  id: number; actorUsername: string; actorRole: string; message: string; createdAt: string;
};
export type ContentRequest = {
  id: string; code: string; customerId: string; brandName: string; customerName: string;
  requesterUsername: string; content: string; requestedFor: string; references: string;
  status: ContentRequestStatus; version: number; createdAt: string; updatedAt: string;
  messages: ContentRequestMessage[];
  editable?: boolean;
  internalNote?: string; assignedTo?: string | null; assigneeUsername?: string | null;
  notification?: { status: string; attempts: number; lastError: string; sentAt: string | null };
};
export type ContentRequestCounts = Record<ContentRequestStatus, number>;
export type ContentRequestList = { requests: ContentRequest[]; total: number; page: number; pageSize: number; counts: ContentRequestCounts };
export type ContentRequestAssignee = { id: string; username: string; role: string; customerIds: string[] };
export type ContentRequestSummary = {
  from: string; to: string; received: number; completed: number; backlog: ContentRequestCounts;
  brands: Array<{ customerId: string; brandName: string; received: number; completed: number; backlog: number }>;
};
