"use client";

import Link from "next/link";
import { DashboardLayout } from "@/components/dashboard/dashboard-layout";
import { useAuthStore } from "@/stores/useAuthStore";

export default function HomePage() {
  const role = useAuthStore((state) => state.role);
  return (
    <DashboardLayout>
      <h1 className="mb-2 text-3xl font-bold text-gray-900">Trang chủ</h1>
      <p className="text-gray-600">Bạn muốn làm gì?</p>
      <ul className="mt-4 flex flex-col gap-2">
        {(role === "lecture" || role === "admin") && (
          <li>
            <Link href="/dashboard" className="text-primary underline">
              Bảng điều khiển
            </Link>
          </li>
        )}
        <li>
          <Link href="/chat" className="text-primary underline">
            Hỏi đáp về đề bài
          </Link>
        </li>
        <li>
          <Link href="/self-check" className="text-primary underline">
            Tự kiểm tra bài làm
          </Link>
        </li>
      </ul>
    </DashboardLayout>
  );
}
