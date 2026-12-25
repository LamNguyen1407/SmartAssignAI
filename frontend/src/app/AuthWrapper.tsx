"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/api-error";
import { isProtectedPath } from "@/lib/routes";
import { useAuthStore } from "@/stores/useAuthStore";
import { Suspense } from "react";
import ReactQueryProvider from "../providers/ReactQueryProvider";
import { ToastContainer } from "react-toastify";
import Loading from "@/components/loading/Loading";

export default function ClientAuthWrapper({ children }: { children: React.ReactNode }) {
  const { checkAuth, loading, error } = useAuthStore();
  const pathname = usePathname();

  useEffect(() => {
    checkAuth();
  }, []);

  if (loading) return <div>
    <Loading />
  </div>;

  // Without the role every page would treat a lecturer as a student.
  if (error && isProtectedPath(pathname)) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <p role="alert">{getErrorMessage(error)}</p>
        <Button type="button" onClick={() => void checkAuth()}>
          Thử lại
        </Button>
      </main>
    );
  }

  return (
    <>
      <Suspense fallback={<div><Loading /></div>}>
        <ReactQueryProvider>
          {children}
        </ReactQueryProvider>
      </Suspense>
      <ToastContainer position="top-right" />
    </>
  );
}
