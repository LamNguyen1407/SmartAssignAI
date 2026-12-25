"use client";

import { useQuery } from "@tanstack/react-query";
import { Card, Skeleton, Typography } from "antd";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AssignmentOutcomesForm } from "@/components/dashboard/assessment/AssignmentOutcomesForm";
import { CourseOutcomesForm } from "@/components/dashboard/assessment/CourseOutcomesForm";
import { WRAPPED_TITLE } from "@/components/dashboard/card-header";
import { QueryErrorAlert } from "@/components/dashboard/QueryErrorAlert";
import {
  assignmentOutcomesQueryOptions,
  courseOutcomesQueryOptions,
} from "@/services/assessment.keys";
import { assignmentQueryOptions } from "@/services/assignment.keys";

export default function AssignmentOutcomesPage() {
  const { id } = useParams<{ id: string }>();
  const assignment = useQuery(assignmentQueryOptions(id));
  const courseId = assignment.data?.courseId;
  const course = useQuery({
    ...courseOutcomesQueryOptions(courseId ?? ""),
    enabled: courseId !== undefined,
  });
  const outcomes = useQuery(assignmentOutcomesQueryOptions(id));

  // A form keeps the revision it was opened with, so it must not open on an old
  // cached version. Data first: a failed refresh must not unmount what was typed.
  let courseCard = <Skeleton active />;
  if (course.data && course.isFetchedAfterMount) {
    courseCard = <CourseOutcomesForm course={course.data} />;
  } else if (assignment.isError && !assignment.data) {
    courseCard = (
      <QueryErrorAlert error={assignment.error} onRetry={() => void assignment.refetch()} />
    );
  } else if (course.isError) {
    courseCard = <QueryErrorAlert error={course.error} onRetry={() => void course.refetch()} />;
  }

  let assignmentCard = <Skeleton active />;
  if (outcomes.data && outcomes.isFetchedAfterMount) {
    assignmentCard = (
      <AssignmentOutcomesForm
        assignmentId={id}
        view={outcomes.data}
        courseOutcomes={course.data?.outcomes ?? []}
      />
    );
  } else if (outcomes.isError) {
    assignmentCard = (
      <QueryErrorAlert error={outcomes.error} onRetry={() => void outcomes.refetch()} />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Link href={`/dashboard/assignment/${id}`}>← {assignment.data?.title ?? "Bài tập lớn"}</Link>
      <Typography.Title level={3} className="!m-0">
        Chuẩn đầu ra
      </Typography.Title>
      <p className="m-0 text-gray-500">
        Thay đổi ở đây chỉ áp dụng cho bài nộp sau đó; bài đã nộp giữ cấu hình lúc nộp.
      </p>
      <Card
        classNames={WRAPPED_TITLE}
        title={`Chuẩn đầu ra môn${assignment.data ? ` ${assignment.data.courseName}` : ""}`}
      >
        {courseCard}
      </Card>
      <Card title="Chuẩn đầu ra của đề">{assignmentCard}</Card>
    </div>
  );
}
