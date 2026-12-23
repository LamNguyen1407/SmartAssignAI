"use client"

import Link from "next/link"
import { JobStatsCard } from "@/components/dashboard/JobStatsCard"
import { useAuthStore } from "@/stores/useAuthStore"

const DashboardPage = () => {
  const role = useAuthStore((s) => s.role)

  if (role === "admin") return <JobStatsCard />
  return (
    <p>
      Vào <Link href="/dashboard/assignment" className="text-blue-600 underline">Bài tập lớn</Link> để
      quản lý đề, cấu hình tự kiểm tra và nhóm test.
    </p>
  )
}

export default DashboardPage
