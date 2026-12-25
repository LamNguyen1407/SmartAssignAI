import z from "zod";

export const forgotPasswordSchema = z.object({
    email: z.email("Email không hợp lệ").nonempty("Nhập email"),
});

export type ForgotPasswordSchema = z.infer<typeof forgotPasswordSchema>;