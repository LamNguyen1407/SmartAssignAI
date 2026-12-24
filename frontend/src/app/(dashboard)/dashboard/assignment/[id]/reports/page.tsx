"use client";

import { Card, Typography } from "antd";
import Link from "next/link";
import { useParams } from "next/navigation";
import { QuestionReportView } from "@/components/dashboard/report/QuestionReportView";

export default function ReportsPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <div className="flex flex-col gap-4">
      <Link href={`/dashboard/assignment/${id}`}>← Bài tập lớn</Link>
      <Card
        title={<Typography.Title level={4} className="!m-0">Thống kê câu hỏi theo mục</Typography.Title>}
      >
        <QuestionReportView assignmentId={id} />
      </Card>
    </div>
  );
}
