"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import Link from "next/link";
import { LoadError } from "@/components/LoadError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { OwnAssessmentItem, SubmissionListItem } from "@/interface/submission.interface";
import { assessmentStatusLabel } from "@/lib/assessment";
import { formatDateTime } from "@/lib/date";
import { myAssessmentsQueryOptions, ownAssessmentsQueryOptions } from "@/services/submission.keys";

type AssessmentItem = SubmissionListItem & Partial<Pick<OwnAssessmentItem, "assignmentTitle">>;

// `status` and `stage` are constants for the submitter until the release (D54), so
// only the assessment status is shown.
function AssessmentRow({ item }: { item: AssessmentItem }) {
  return (
    <li className="flex flex-wrap items-center gap-2 border-t py-3 text-sm first:border-t-0">
      {item.assignmentTitle && (
        <span className="w-full min-w-0 font-medium break-words">{item.assignmentTitle}</span>
      )}
      <time dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time>
      <Badge variant={item.assessmentStatus === "released" ? "secondary" : "outline"}>
        {assessmentStatusLabel(item.assessmentStatus ?? "pending")}
      </Badge>
      {item.isLatest && <Badge>Bài được tính</Badge>}
      {item.assessmentStatus === "released" && (
        <Button asChild size="sm" variant="outline" className="ml-auto">
          <Link href={`/submission/${item.id}`}>Xem báo cáo</Link>
        </Button>
      )}
    </li>
  );
}

// No polling: the status changes only when the lecturer releases the report.
function AssessmentListCard({ list }: { list: UseQueryResult<AssessmentItem[]> }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Bài đã nộp để đánh giá</h2>
        </CardTitle>
        <CardAction>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={list.isFetching}
            onClick={() => void list.refetch()}
          >
            Làm mới
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {list.isPending && <Skeleton className="h-20 w-full" />}
        {list.isError && <LoadError error={list.error} onRetry={() => void list.refetch()} />}
        {list.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">Bạn chưa nộp bài nào ở chế độ đánh giá</p>
        )}
        {list.data && list.data.length > 0 && (
          <ul aria-label="Bài đã nộp để đánh giá">
            {list.data.map((item) => (
              <AssessmentRow key={item.id} item={item} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function MyAssessmentList({ assignmentId }: { assignmentId: string }) {
  return <AssessmentListCard list={useQuery(myAssessmentsQueryOptions(assignmentId))} />;
}

// Across all assignments: a report may be released after its assignment was archived.
export function OwnAssessmentList() {
  return <AssessmentListCard list={useQuery(ownAssessmentsQueryOptions())} />;
}
