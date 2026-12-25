"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Button, Card, Result, Skeleton, Switch, Tabs, Typography } from "antd";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { WRAPPED_TITLE } from "@/components/dashboard/card-header";
import { BridgeTable } from "@/components/dashboard/report/BridgeTable";
import { ImprovementDrafts } from "@/components/dashboard/report/ImprovementDrafts";
import { DraftsIncludedAlert, OutcomeReport } from "@/components/dashboard/report/OutcomeReport";
import { QuestionReportView } from "@/components/dashboard/report/QuestionReportView";
import { getErrorMessage, getErrorStatus } from "@/lib/api-error";
import { bridgeReportQueryOptions, outcomeReportQueryOptions } from "@/services/report.keys";

interface BasisProps {
  assignmentId: string;
  includeDraft: boolean;
  onIncludeDraftChange: (includeDraft: boolean) => void;
}

// A report whose numbers depend on which submissions count.
function BasisReport<T>({
  title,
  report,
  includeDraft,
  onIncludeDraftChange,
  children,
}: Omit<BasisProps, "assignmentId"> & {
  title: string;
  report: UseQueryResult<T>;
  children: (view: T) => ReactNode;
}) {
  return (
    <Card
      classNames={WRAPPED_TITLE}
      title={<Typography.Title level={4} className="!m-0">{title}</Typography.Title>}
    >
      <div className="flex flex-col gap-6">
        <label className="flex w-fit cursor-pointer items-center gap-2">
          <Switch checked={includeDraft} onChange={onIncludeDraftChange} />
          Tính cả bài chưa duyệt
        </label>
        {report.isPending ? (
          <Skeleton active />
        ) : report.isError ? (
          <Result
            status="error"
            title={getErrorMessage(report.error)}
            // Asking again does not give the right to see it.
            extra={
              getErrorStatus(report.error) !== 403 && (
                <Button onClick={() => void report.refetch()}>Thử lại</Button>
              )
            }
          />
        ) : (
          children(report.data)
        )}
      </div>
    </Card>
  );
}

function OutcomesTab({ assignmentId, ...basis }: BasisProps) {
  const report = useQuery(outcomeReportQueryOptions(assignmentId, basis.includeDraft));
  return (
    <BasisReport title="Mức đạt chuẩn đầu ra của lớp" report={report} {...basis}>
      {(view) => <OutcomeReport view={view} />}
    </BasisReport>
  );
}

function BridgeTab({ assignmentId, ...basis }: BasisProps) {
  const report = useQuery(bridgeReportQueryOptions(assignmentId, basis.includeDraft));
  return (
    <BasisReport title="Câu hỏi và kết quả chấm theo mục của đề" report={report} {...basis}>
      {(view) => (
        <>
          {basis.includeDraft && <DraftsIncludedAlert />}
          <BridgeTable view={view} />
        </>
      )}
    </BasisReport>
  );
}

export default function ReportsPage() {
  const { id } = useParams<{ id: string }>();
  const [includeDraft, setIncludeDraft] = useState(false);
  const basis: BasisProps = {
    assignmentId: id,
    includeDraft,
    onIncludeDraftChange: setIncludeDraft,
  };
  return (
    <div className="flex flex-col gap-4">
      <Link href={`/dashboard/assignment/${id}`}>← Bài tập lớn</Link>
      {/* A tab loads its report when it is first opened. */}
      <Tabs
        items={[
          {
            key: "questions",
            label: "Câu hỏi theo mục",
            children: (
              <Card
                title={<Typography.Title level={4} className="!m-0">Thống kê câu hỏi theo mục</Typography.Title>}
              >
                <QuestionReportView assignmentId={id} />
              </Card>
            ),
          },
          { key: "outcomes", label: "Chuẩn đầu ra", children: <OutcomesTab {...basis} /> },
          { key: "bridge", label: "Nối hai giai đoạn", children: <BridgeTab {...basis} /> },
          {
            key: "drafts",
            label: "Nháp gợi ý",
            children: (
              <Card
                title={<Typography.Title level={4} className="!m-0">Nháp gợi ý cải tiến đề</Typography.Title>}
              >
                <ImprovementDrafts assignmentId={id} />
              </Card>
            ),
          },
        ]}
      />
    </div>
  );
}
