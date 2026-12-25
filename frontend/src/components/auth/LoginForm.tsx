"use client";

import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Alert, AlertDescription } from "../ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { loginSchema, LoginSchema } from "@/interface/loginForm.interface";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LoginUser } from "@/services/auth.service";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";
import Link from "next/link";
import { DELETION_RESULTS } from "@/const/erasure-notice";
import { getErrorMessage, getErrorStatus } from "@/lib/api-error";
import { forgetDeletion, readDeletion } from "@/lib/account-deletion";
import { useAuthStore } from "@/stores/useAuthStore";
import { useChatDraftStore } from "@/stores/useChatDraftStore";
import { useChatStreamStore } from "@/stores/useChatStreamStore";

export default function LoginForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const checkAuth = useAuthStore((state) => state.checkAuth);
  const [deletion] = useState(readDeletion);
  const resultRef = useRef<HTMLDivElement>(null);

  // Below the fold on a phone: the focus scrolls to it.
  useEffect(() => resultRef.current?.focus(), []);

  // The account before is gone from this tab only once its pages are: wiping under a mounted
  // page makes it load its data again.
  useEffect(() => {
    useChatStreamStore.getState().reset();
    useChatDraftStore.getState().clearDraft();
    useAuthStore.getState().logout();
    queryClient.clear();
    return forgetDeletion;
  }, [queryClient]);

  const { mutate: loginMutation, isPending: isLoginPending } = useMutation({
    mutationFn: async (data: LoginSchema) => {
      return await LoginUser(data);
    },
    onSuccess: async (data) => {
      // An expired session never went through the logout, which also does this (D57).
      queryClient.clear();
      const role = data.data.data.role;
      await checkAuth(); // the next page needs the name and the role
      toast.success("Đăng nhập thành công");
      if (role === 'admin') {
        router.push('/dashboard');
      } else router.push('/chat')
    },
    onError: (err) => {
      toast.error(
        getErrorStatus(err) === 400
          ? "Sai tên đăng nhập, email hoặc mật khẩu"
          : getErrorMessage(err),
      );
    },
  })

  const { register, handleSubmit, formState: { errors } } = useForm<LoginSchema>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (data: LoginSchema) => {
    // console.log("Submitting login form with data:", data);
    await loginMutation(data);
  };

  return (
    <Card className="bg-white/80 backdrop-blur-sm shadow-2xl rounded-2xl p-8 border border-gray-100">
      <CardHeader>
        <CardTitle className="text-2xl font-semibold text-center text-gray-900">
          Đăng nhập
        </CardTitle>
        <CardDescription className="text-center text-gray-600">
          Dùng tên đăng nhập hoặc email
        </CardDescription>
      </CardHeader>
      <CardContent>
        {deletion && (
          <Alert ref={resultRef} role="status" tabIndex={-1} className="mb-5 outline-none">
            <AlertDescription>{DELETION_RESULTS[deletion]}</AlertDescription>
          </Alert>
        )}
        <form className="space-y-5" onSubmit={handleSubmit(onSubmit)}>
          <div className="space-y-1">
            <Label htmlFor="identifier">Tên đăng nhập hoặc email</Label>
            <Input id="identifier" {...register("identifier")} placeholder="Nhập tên đăng nhập hoặc email" />
            {errors.identifier && (
              <p className="text-sm text-red-500">{errors.identifier.message}</p>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="password">Mật khẩu</Label>
            <Input id="password" {...register("password")} type="password" placeholder="Nhập mật khẩu" />
            {errors.password && (
              <p className="text-sm text-red-500">{errors.password.message}</p>
            )}
          </div>
          <button
            type="submit"
            disabled={isLoginPending}
            className="w-full bg-blue-500 text-white py-2 rounded-lg hover:bg-blue-600 transition cursor-pointer"
          >
            Đăng nhập
          </button>
          <Link href="/forgot-password" className="text-sm w-full flex justify-center items-center text-gray-800 hover:underline">
            Quên mật khẩu?
          </Link>
        </form>
      </CardContent>
    </Card>
  );
}
