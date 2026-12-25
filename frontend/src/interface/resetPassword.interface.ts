import z from "zod";


export interface IResetPassword {
    token: string;
    password: string;
}

export const resetPasswordSchema = z.object({
    password: z
        .string()
        .min(8, "Mật khẩu cần ít nhất 8 ký tự")
        .max(20, "Mật khẩu dài tối đa 20 ký tự")
        .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*(),.?":{}|<>]).+$/, "Mật khẩu cần có chữ thường, chữ hoa, chữ số và một trong các ký tự !@#$%^&*(),.?\":{}|<>"),
});

export type ResetPasswordSchema = z.infer<typeof resetPasswordSchema>;