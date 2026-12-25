"use client"
import { FieldError, errorProps } from '@/components/auth/AuthField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { IResetPassword, resetPasswordSchema, ResetPasswordSchema } from '@/interface/resetPassword.interface';
import { getErrorMessage, getErrorStatus } from '@/lib/api-error';
import { resetPassword } from '@/services/auth.service';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Eye, EyeClosed } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation'
import React, { useState } from 'react'
import { useForm } from 'react-hook-form';
import { toast } from 'react-toastify';

const INVALID_LINK = "Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn";

const ResetPassword = () => {
    const params = useSearchParams();
    const token = params.get('token');

    const router = useRouter();


    const [seePassword, setSeePassword] = useState<boolean>(false);


    const {register, handleSubmit, formState: { errors }} = useForm<ResetPasswordSchema>({
        resolver: zodResolver(resetPasswordSchema)
    })

    const {mutate: resetPasswordMutation, isPending: isResetPasswordPending} = useMutation({
        mutationFn: async (data: IResetPassword) => {
            await resetPassword(data);
        },
        onSuccess: () => {
            toast.success("Đã đặt lại mật khẩu");
            router.push("/login");
        },
        onError: (err) => {
            toast.error(getErrorStatus(err) === 400 ? INVALID_LINK : getErrorMessage(err));
        }
    })

    const onSubmit = async (formData: ResetPasswordSchema) => {
        if (!token) {
            toast.error(INVALID_LINK);
            return;
        }
        await resetPasswordMutation({ token, password: formData.password});
    }


  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md rounded-2xl border bg-white p-8 shadow">

        <h1 className="text-2xl font-semibold mb-6 text-center">
          Đặt lại mật khẩu
        </h1>

        {!token ? (
          <p className="text-red-500 text-center">{INVALID_LINK}</p>
        ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">

            <div className="space-y-2">
              <Label htmlFor="password">Mật khẩu mới</Label>
              <div className="relative">
                <Input
                id="password"
                type={seePassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Nhập mật khẩu mới"
                required
                {...register("password")}
                {...errorProps("password", errors.password?.message)}
                className="pr-10" // chừa chỗ cho icon
                />
                <button
                  type="button"
                  aria-label={seePassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer rounded-sm text-gray-500 hover:text-black focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  onClick={() => setSeePassword((prev) => !prev)}
                >
                  {seePassword ? <Eye /> : <EyeClosed />}
                </button>

              </div>
            </div>
            <FieldError id="password" error={errors.password?.message} />

            <Button  disabled={isResetPasswordPending} type="submit" className="w-full cursor-pointer">
              {isResetPasswordPending ? "Đang đặt lại…" : "Đặt lại mật khẩu"}
            </Button>
          </form>
        )}

      </div>
    </main>
  );
}

export default ResetPassword