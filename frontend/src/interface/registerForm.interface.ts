import {z} from 'zod'

export enum Gender {
    MALE = 'male',
    FEMALE = 'female',
    OTHER = 'other'
}

export const registerSchema = z.object({
  name: z
    .string()
    .min(2, "Họ và tên cần ít nhất 2 ký tự")
    .max(50, "Họ và tên dài tối đa 50 ký tự"),
  email: z.string().refine((value) => {
    // Custom validation logic for email
    return /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/.test(value);
  }, "Email không hợp lệ"),
  password: z
        .string()
        .min(8, "Mật khẩu cần ít nhất 8 ký tự")
        .max(20, "Mật khẩu dài tối đa 20 ký tự")
        .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*(),.?":{}|<>]).+$/, "Mật khẩu cần có chữ thường, chữ hoa, chữ số và một trong các ký tự !@#$%^&*(),.?\":{}|<>"),
  username: z
    .string()
    .min(4, "Tên đăng nhập cần ít nhất 4 ký tự")
    .max(20, "Tên đăng nhập dài tối đa 20 ký tự")
    .regex(/^[a-zA-Z0-9_]+$/, "Tên đăng nhập chỉ gồm chữ không dấu, chữ số và dấu gạch dưới"),
  gender: z.enum(Gender, "Chọn giới tính"),
  phoneNumber: z
    .string()
    .optional()
    .refine(
      (val) => !val || /^(\+?\d{7,15})$/.test(val),
      "Số điện thoại gồm 7–15 chữ số, có thể bắt đầu bằng +"
    ),

  // preprocess rõ ràng: chấp nhận string (date input), Date, undefined, null
  dateOfBirth: z
    .union([z.date(), z.string(), z.undefined(), z.null()])
    .optional()
    .transform((val) => {
      if (!val) return undefined;
      if (val instanceof Date) return val;
      if (typeof val === "string") {
        const d = new Date(val);
        return isNaN(d.getTime()) ? undefined : d;
      }
      return undefined;
    })
    .refine((date) => !date || date <= new Date(), "Ngày sinh không được ở tương lai"),

  avatarUrl: z
    .string()
    .refine((value) => /^\S+:\/\/.+/.test(value),"Ảnh đại diện không hợp lệ")
    .optional(),
});

export type RegisterSchema = z.infer<typeof registerSchema>