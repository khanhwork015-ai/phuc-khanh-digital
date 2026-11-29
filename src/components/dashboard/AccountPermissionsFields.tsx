"use client";

import { SelectDropdown } from "@/components/ui/SelectDropdown";
import { userRoles, type UserRole } from "@/db/types";
import { roleLabels } from "@/lib/permissions";

export type FanpageOption = { id: string; code: string; businessName: string };

export function AccountPermissionsFields({ role, onRoleChange, customerIds, onCustomersChange, customers }: {
  role: UserRole;
  onRoleChange: (role: UserRole) => void;
  customerIds: string[];
  onCustomersChange: (ids: string[]) => void;
  customers: FanpageOption[];
}) {
  const scoped = role === "CUSTOMER" || role === "MODERATOR";
  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1 text-xs font-medium text-fg-2">Vai trò *</p>
        <SelectDropdown ariaLabel="Vai trò tài khoản" value={role} onChange={(value) => onRoleChange(value as UserRole)}
          options={userRoles.map((value) => ({ value, label: roleLabels[value] }))} />
      </div>
      {scoped ? (
        <fieldset className="rounded-xl border border-line p-3">
          <legend className="px-1 text-xs font-semibold text-fg">Fanpage được gán ({customerIds.length}){role === "CUSTOMER" ? " *" : ""}</legend>
          <p className="mb-2 text-xs text-fg-3">{role === "CUSTOMER" ? "Chọn một hoặc nhiều Fanpage khách được xem và duyệt." : "Mod chỉ xem và duyệt bài của các Fanpage được chọn. Bỏ chọn hết để thu hồi quyền duyệt."}</p>
          <div className="max-h-48 space-y-1 overflow-y-auto overscroll-contain">
            {customers.length === 0 && <p className="py-2 text-xs text-fg-3">Chưa có Fanpage. Hãy thêm khách hàng trước.</p>}
            {customers.map((page) => (
              <label key={page.id} className="flex min-h-10 cursor-pointer items-start gap-2 rounded-lg px-2 py-2 hover:bg-elevated">
                <input type="checkbox" checked={customerIds.includes(page.id)}
                  onChange={(event) => onCustomersChange(event.target.checked ? [...customerIds, page.id] : customerIds.filter((id) => id !== page.id))}
                  className="mt-0.5 size-4 shrink-0 accent-accent" />
                <span className="min-w-0 break-words text-xs text-fg">{page.code} · {page.businessName}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : <p className="text-xs text-fg-3">{role === "ADMIN" ? "Admin có toàn quyền trên tất cả Fanpage và có thể cấp quyền tài khoản." : "Ban lãnh đạo được xem toàn bộ, không có quyền duyệt hoặc quản lý tài khoản."}</p>}
    </div>
  );
}
