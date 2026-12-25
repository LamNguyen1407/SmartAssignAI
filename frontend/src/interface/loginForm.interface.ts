import { z } from "zod";

export const loginSchema = z.object({
  identifier: z
    .string()
    .nonempty("Nhập tên đăng nhập hoặc email"),
  password: z
    .string()
    .nonempty("Nhập mật khẩu")
});

export type LoginSchema = z.infer<typeof loginSchema>;
