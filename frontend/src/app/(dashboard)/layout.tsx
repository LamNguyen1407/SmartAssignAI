"use client"

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import SliderLayout from "@/components/dashboard/DashboardLayout";
import { useAuthStore } from "@/stores/useAuthStore";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    // The middleware sends a student away only when it can read the access token.
    const isStudent = useAuthStore((state) => state.role === "user");

    useEffect(() => {
        if (isStudent) router.replace("/403");
    }, [isStudent, router]);

    if (isStudent) return null;

    return (
        <SliderLayout>
            {children}
        </SliderLayout>
    );
};