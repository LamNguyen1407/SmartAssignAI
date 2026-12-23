"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { AssessmentSubmitPanel } from "@/components/assessment/AssessmentSubmitPanel";

export default function AssessmentSubmitPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <div className="h-[calc(100vh-80px)] overflow-y-auto p-3 lg:p-5">
      <div className="mx-auto flex max-w-4xl flex-col gap-4">
        <Link href="/self-check" className="self-start text-sm text-primary underline">
          Về trang tự kiểm tra
        </Link>
        <h1 className="text-xl font-semibold">Nộp bài để đánh giá</h1>
        <AssessmentSubmitPanel assignmentId={id} />
      </div>
    </div>
  );
}
