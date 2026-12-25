import { describe, expect, it } from "vitest";
import { registerSchema } from "./registerForm.interface";

const email = registerSchema.shape.email;

describe("registerSchema.email", () => {
  it.each(["sv.gia@example.invalid", "a_b-c@mail.example.vn", "gia+test@example.invalid"])(
    "accepts %s",
    (value) => {
      expect(email.safeParse(value).success).toBe(true);
    },
  );

  // API (`@IsEmail`) từ chối các địa chỉ này.
  it.each(["a@b_c.com", "a@example.c12", "khong-phai-email"])("refuses %s", (value) => {
    expect(email.safeParse(value).success).toBe(false);
  });
});
