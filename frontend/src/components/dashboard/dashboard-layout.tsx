"use client"

import type React from "react"
import { usePathname } from "next/navigation"
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import { Home, MessageSquare, Sparkles, Menu, LogOut } from "lucide-react"
import Link from "next/link"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "react-toastify"
import { getErrorMessage } from "@/lib/api-error"
import { LogoutUser } from "@/services/auth.service"
import { useAuthStore } from "@/stores/useAuthStore"
import { useRouter } from "next/navigation"

const navigation = [
  { name: "Trang chủ", href: "/", icon: Home },
  { name: "Hỏi đáp đề bài", href: "/chat", icon: MessageSquare },
]

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const name = useAuthStore((state) => state.name)
  const router = useRouter();
  const queryClient = useQueryClient();

  const {mutate: LogoutMutation, isPending: isLogoutPending} = useMutation({
    mutationFn: async () => {
      await LogoutUser();
      queryClient.clear(); // the next account in this tab must not see this data
      router.push("/login")
    },
    onSuccess: () => {
      toast.success("Đăng xuất thành công")
    },
    onError: (err) => { toast.error(getErrorMessage(err)) },
  })

  return (
    <SidebarProvider>
      <div className="min-h-screen flex w-full bg-gray-50">
        <Sidebar className="border-r border-gray-200 bg-white">
          <SidebarHeader className="border-b border-gray-200 p-6">
            <div className="flex items-center space-x-2">
              <div className="p-2 bg-blue-100 rounded-lg">
                <Sparkles className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900">SmartAssignAI</h2>
                <p className="text-sm text-gray-600">Hỗ trợ bài tập lớn</p>
              </div>
            </div>
          </SidebarHeader>
          <SidebarContent className="p-4">
            <SidebarMenu>
              {navigation.map((item) => {
                const isActive =
                  pathname === item.href || (item.href !== "/" && pathname.startsWith(item.href))
                return (
                  <SidebarMenuItem key={item.name}>
                    <SidebarMenuButton asChild>
                      <Link
                        href={item.href}
                        aria-current={isActive ? "page" : undefined}
                        className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
                          isActive
                            ? "bg-blue-100 text-blue-700 font-medium"
                            : "text-gray-700 hover:bg-blue-50 hover:text-blue-700"
                        }`}
                      >
                        <item.icon className="h-5 w-5" />
                        <span>{item.name}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarContent>
        </Sidebar>

        <div className="flex-1 flex flex-col">
          <header className="bg-white border-b border-gray-200 px-6 py-4">
            <div className="flex items-center justify-between">
              <SidebarTrigger>
                <Button variant="ghost" size="sm">
                  <Menu className="h-4 w-4" />
                </Button>
              </SidebarTrigger>
              <div className="flex items-center space-x-4">
                <div className="text-sm text-gray-600">
                  Xin chào, <span className="font-medium text-gray-900">{name}</span>
                </div>
                <Button disabled={isLogoutPending} className="cursor-pointer" variant="outline" size="sm" onClick={() => LogoutMutation()}>
                  <LogOut className="h-4 w-4 mr-1" />
                  Đăng xuất
                </Button>
              </div>
            </div>
          </header>

          <main className="flex-1 p-6">{children}</main>
        </div>
      </div>
    </SidebarProvider>
  )
}
