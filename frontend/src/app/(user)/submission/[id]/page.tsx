"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { StudentReportView } from "@/components/assessment/StudentReportView";
import { LoadError } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { SubmissionView } from "@/interface/submission.interface";
import { RECEIVED_MESSAGE } from "@/lib/assessmentSubmit";
import { isRefused, submissionQueryOptions } from "@/services/submission.keys";

function SubmissionContent({
  submission,
  refreshing,
  onRefresh,
}: {
  submission: SubmissionView;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  if (submission.mode === "self_check") {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-4 text-sm">
          <p>Đây là một lần tự kiểm tra nên không có báo cáo đánh giá.</p>
          <Button asChild size="sm" variant="outline">
            <Link href="/self-check">Mở trang tự kiểm tra</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }
  return (
    <>
      <Link
        href={`/assignment/${submission.assignmentId}/assessment`}
        className="self-start text-sm text-primary underline"
      >
        Các bài đã nộp để đánh giá
      </Link>
      {submission.report ? (
        <StudentReportView
          submissionId={submission.id}
          files={submission.files}
          report={submission.report}
        />
      ) : (
        <Card>
          <CardContent className="flex flex-col items-start gap-4 text-sm">
            <p>{RECEIVED_MESSAGE}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={refreshing}
              onClick={onRefresh}
            >
              Làm mới
            </Button>
          </CardContent>
        </Card>
      )}
    </>
  );
}

export default function SubmissionPage() {
  const { id } = useParams<{ id: string }>();
  // No polling: before the release the submitter's `status` is always `queued` (D54).
  const submission = useQuery(submissionQueryOptions(id));
  return (
    <div className="h-[calc(100vh-80px)] overflow-y-auto p-3 lg:p-5">
      <div className="mx-auto flex max-w-4xl flex-col gap-4">
        <h1 className="text-xl font-semibold">Báo cáo đánh giá</h1>
        {submission.isPending && <Skeleton className="h-60 w-full" />}
        {submission.isError && (
          <LoadError error={submission.error} onRetry={() => void submission.refetch()} />
        )}
        {/* A refused refresh takes the report away, for example after another account
            signed in from a second tab; a network error does not. */}
        {submission.data && !isRefused(submission.error) && (
          <SubmissionContent
            submission={submission.data}
            refreshing={submission.isFetching}
            onRefresh={() => void submission.refetch()}
          />
        )}
      </div>
    </div>
  );
}
