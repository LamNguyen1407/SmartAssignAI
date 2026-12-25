import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function ForbiddenPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-xl font-semibold">Bạn không có quyền xem trang này</h1>
      <p className="text-muted-foreground">Trang này chỉ dành cho giảng viên và quản trị viên.</p>
      <Button asChild>
        <Link href="/chat">Về trang hỏi đáp</Link>
      </Button>
    </main>
  );
}
