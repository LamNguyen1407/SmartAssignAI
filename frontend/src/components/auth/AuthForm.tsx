"use client"

import { Sparkles } from "lucide-react"
import Link from "next/link"

export enum AuthFormType {
  LOGIN = "login",
  REGISTER = "register",
}
const AuthForm = ({ children, type }: { children: React.ReactNode, type: AuthFormType }) => {
  return (
    <main className="min-h-screen flex items-center justify-center bg-fancy p-8">
      <div className="max-w-6xl w-full grid md:grid-cols-2 gap-12 items-center">
        <div className="space-y-6 text-center md:text-left">
          <div className="inline-flex items-center gap-2 bg-blue-100 text-blue-700 px-4 py-2 rounded-full font-medium">
            <Sparkles className="h-4 w-4" />
            SmartAssignAI
          </div>
          <h1 className="text-4xl md:text-5xl font-bold text-gray-900 leading-tight text-balance">
            Nền tảng hỗ trợ bài tập lớn
          </h1>
          <p className="text-gray-600 text-lg">
            Hỏi đáp về đề bài có trích dẫn, tự kiểm tra bài làm và nhận đánh giá theo chuẩn đầu ra.
          </p>
          <ul className="text-gray-700 space-y-2 text-left mx-auto md:mx-0">
            <li>✅ Hỏi đáp dựa trên đề bài của môn học</li>
            <li>✅ Tự kiểm tra bài làm trước khi nộp</li>
            <li>✅ Xem báo cáo sau khi giảng viên duyệt</li>
          </ul>
          {
            type === AuthFormType.REGISTER ? (
              <p className="text-gray-500 text-sm">
                Đã có tài khoản?{" "}
                <Link
                  href="/login"
                  className="text-blue-600 hover:text-blue-700 font-medium underline"
                >
                  Đăng nhập
                </Link>
              </p>
            ) : (
              <p className="text-gray-500 text-sm">
                Chưa có tài khoản?{" "}
                <Link
                  href="/register"
                  className="text-blue-600 hover:text-blue-700 font-medium underline"
                >
                  Đăng ký
                </Link>
              </p>
            )
          }
        </div>
        {children}
      </div>
    </main>
  )
}

export default AuthForm