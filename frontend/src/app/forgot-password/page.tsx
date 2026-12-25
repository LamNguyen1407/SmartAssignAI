"use client";

import { useState } from "react";
import { AuthField } from "@/components/auth/AuthField";
import { Button } from "@/components/ui/button";
import { useForm } from "react-hook-form";
import { forgotPasswordSchema, ForgotPasswordSchema } from "@/interface/forgotPasswordForm.interface";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { getErrorMessage } from "@/lib/api-error";
import { forgotPassword } from "@/services/auth.service";

const ForgotPassword = () => {

  const {register, handleSubmit, formState: { errors } } = useForm<ForgotPasswordSchema>({
    resolver: zodResolver(forgotPasswordSchema)
  })

  const {mutate: forgotPasswordMutation, isPending: isForgotPasswordPending} = useMutation({
    mutationFn: async (data: ForgotPasswordSchema) => {
        return await forgotPassword(data);
    },
    onSuccess: () => {
        toast.success("Nếu email này đã đăng ký, liên kết đặt lại mật khẩu đã được gửi tới đó")
    },
    onError: (err) => {
        toast.error(getErrorMessage(err))
    }
  })
  const onSubmit = async (data: ForgotPasswordSchema) => {
    await forgotPasswordMutation(data);
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md rounded-2xl border bg-white p-8 shadow">
        
        <h1 className="text-2xl font-semibold mb-6 text-center">
          Quên mật khẩu
        </h1>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
          <AuthField
            id="email"
            label="Email"
            error={errors.email?.message}
            type="email"
            autoComplete="email"
            placeholder="your@email.com"
            required
            {...register("email")}
          />

          <Button disabled={isForgotPasswordPending} type="submit" className={`w-full cursor-pointer`}>
            {isForgotPasswordPending ? "Đang gửi…" : "Gửi liên kết đặt lại"}
          </Button>
        </form>

      </div>
    </main>
  );
};

export default ForgotPassword;
