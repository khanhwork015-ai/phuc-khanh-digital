import { z } from "zod";
import { userRoles } from "@/db/types";

export const loginSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Vui lòng nhập tên đăng nhập (tối thiểu 3 ký tự).")
    .max(50, "Tên đăng nhập không vượt quá 50 ký tự."),
  password: z
    .string()
    .min(6, "Vui lòng nhập mật khẩu (tối thiểu 6 ký tự).")
    .max(128, "Mật khẩu không vượt quá 128 ký tự."),
});

export const createAccountSchema = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .min(3, "Tên đăng nhập tối thiểu 3 ký tự.")
      .max(50, "Tên đăng nhập tối đa 50 ký tự.")
      .regex(/^[a-z0-9._-]+$/, "Tên đăng nhập chỉ chứa chữ, số, dấu chấm, gạch dưới hoặc gạch ngang."),
    password: z
      .string()
      .min(8, "Mật khẩu tối thiểu 8 ký tự.")
      .max(128, "Mật khẩu tối đa 128 ký tự."),
    role: z.enum(userRoles).default("CUSTOMER"),
    customerId: z.string().uuid("Khách hàng liên kết không hợp lệ.").optional().or(z.literal("")),
    customerIds: z.array(z.string().uuid("Fanpage được gán không hợp lệ.")).max(300).optional(),
  })
  .refine((data) => data.role !== "CUSTOMER" || (data.customerIds ? data.customerIds.length > 0 : Boolean(data.customerId)), {
    message: "Tài khoản Khách hàng cần được gán ít nhất một Fanpage.",
    path: ["customerIds"],
  });

export const updateAccountSchema = z
  .object({
    isActive: z.boolean().optional(),
    role: z.enum(userRoles).optional(),
    customerIds: z.array(z.string().uuid("Fanpage được gán không hợp lệ.")).max(300).optional(),
    resetPin: z.boolean().optional(),
    pinEnabled: z.boolean().optional(),
    currentPassword: z.string().min(1, "Vui lòng nhập mật khẩu hiện tại.").optional(),
    newPassword: z
      .string()
      .min(8, "Mật khẩu mới tối thiểu 8 ký tự.")
      .max(128, "Mật khẩu mới tối đa 128 ký tự.")
      .optional(),
  })
  .refine((data) => !data.newPassword || Boolean(data.currentPassword), {
    message: "Vui lòng nhập mật khẩu hiện tại để xác nhận đổi mật khẩu.",
    path: ["currentPassword"],
  });

export const pinActionSchema = z.object({
  pin: z.string().regex(/^\d{4}$/, "Mã PIN phải gồm đúng 4 chữ số."),
  confirmPin: z.string().regex(/^\d{4}$/, "Mã PIN xác nhận phải gồm đúng 4 chữ số.").optional(),
});

export const selfAccountSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("password"),
    currentPassword: z.string().min(1, "Vui lòng nhập mật khẩu hiện tại.").max(128),
    newPassword: z.string().min(8, "Mật khẩu mới tối thiểu 8 ký tự.").max(128, "Mật khẩu mới tối đa 128 ký tự."),
  }),
  z.object({
    action: z.literal("pin"),
    currentPin: z.string().regex(/^\d{4}$/, "Mã PIN hiện tại phải gồm đúng 4 chữ số."),
    newPin: z.string().regex(/^\d{4}$/, "Mã PIN mới phải gồm đúng 4 chữ số."),
  }),
]);
