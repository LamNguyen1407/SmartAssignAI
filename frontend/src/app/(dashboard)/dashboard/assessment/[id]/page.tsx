"use client";

import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "antd";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AssessmentReviewPanel } from "@/components/dashboard/assessment/AssessmentReviewPanel";
import { QueryErrorAlert } from "@/components/dashboard/QueryErrorAlert";
import { assessmentQueryOptions } from "@/services/assessment.keys";

export default function AssessmentPage() {
  const { id } = useParams<{ id: string }>();
  // The panel works on the version it opened with, so refreshing behind it is useless,
  // and it must not open on an old cached one.
  const assessment = useQuery({
    ...assessmentQueryOptions(id),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  if (assessment.data && assessment.isFetchedAfterMount) {
    return (
      <div className="flex flex-col gap-4">
        <Link href={`/dashboard/assignment/${assessment.data.assignmentId}/assessments`}>
          ← Bài nộp đánh giá
        </Link>
        <AssessmentReviewPanel key={assessment.data.id} view={assessment.data} />
      </div>
    );
  }
  if (assessment.isError) {
    return <QueryErrorAlert error={assessment.error} onRetry={() => void assessment.refetch()} />;
  }
  return <Skeleton active />;
}
