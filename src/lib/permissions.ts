import type { UserRole } from "../db/types.ts";

export const roleLabels: Record<UserRole, string> = {
  ADMIN: "Admin (Toàn quyền)",
  DIRECTOR: "Ban lãnh đạo (Xem toàn bộ, thao tác Brand được cấp)",
  MODERATOR: "Mod (Xem toàn bộ, thao tác Brand được cấp)",
  CUSTOMER: "Khách hàng",
};

export function isDashboardRole(role: UserRole): boolean {
  return role === "ADMIN" || role === "DIRECTOR" || role === "MODERATOR";
}

export function canReadOverview(role: UserRole): boolean {
  return role === "ADMIN" || role === "DIRECTOR";
}

export function canManageContent(role: UserRole): boolean {
  return role === "ADMIN" || role === "DIRECTOR" || role === "MODERATOR";
}

export function canManageBrandAssets(role: UserRole): boolean {
  return role === "ADMIN" || role === "DIRECTOR" || role === "MODERATOR";
}

export function canManageLeads(role: UserRole): boolean {
  return role === "ADMIN" || role === "MODERATOR";
}

export function canManageCustomers(role: UserRole): boolean {
  return role === "ADMIN" || role === "MODERATOR";
}

export function canManageAccounts(role: UserRole): boolean {
  return role === "ADMIN";
}
