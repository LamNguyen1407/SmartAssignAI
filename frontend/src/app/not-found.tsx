import Link from "next/link";

// Also the answer to a page that the role may not open: the middleware sends it to /403.
export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold">Không mở được trang này</h1>
      <p className="text-muted-foreground">
        Trang không tồn tại hoặc tài khoản của bạn không có quyền xem.
      </p>
      <Link href="/" className="text-primary underline">
        Về trang chủ
      </Link>
    </main>
  );
}
