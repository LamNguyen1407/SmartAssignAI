"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Alert, Button, Checkbox, Segmented, Skeleton, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { BulkUploadModal } from "@/components/dashboard/assessment/BulkUploadModal";
import { QueryErrorAlert } from "@/components/dashboard/QueryErrorAlert";
import { SOURCE_LABELS } from "@/const/assessment-labels";
import { formatDateTime } from "@/lib/date";
import { queueRefetchInterval, toQueueRow, type QueueRow } from "@/lib/queue";
import { assessmentListQueryOptions } from "@/services/submission.keys";

// The most that the server returns for one list (H4).
const LIMIT = 500;

const metColor = (met: boolean | null) => (met === null ? "default" : met ? "green" : "red");

const COLUMNS: ColumnsType<QueueRow> = [
  {
    title: "Tên",
    dataIndex: "name",
    render: (name: string, { assessmentId }) =>
      assessmentId ? <Link href={`/dashboard/assessment/${assessmentId}`}>{name}</Link> : name,
  },
  { title: "Nguồn", dataIndex: "source", width: 110 },
  { title: "Thời điểm", dataIndex: "createdAt", width: 150, render: formatDateTime },
  {
    title: "Bài được tính",
    dataIndex: "isLatest",
    width: 120,
    render: (isLatest: boolean) => (isLatest ? "Có" : "Không"),
  },
  {
    title: "Chấm",
    dataIndex: "grading",
    width: 200,
    render: (grading: string, { problem }) =>
      problem ? (
        <>
          <Tag color="red">{grading}</Tag>
          <div className="mt-1 text-xs text-gray-500">{problem}</div>
        </>
      ) : (
        grading
      ),
  },
  {
    title: "Duyệt",
    dataIndex: "review",
    width: 120,
    render: (review: string | null) => review ?? "—",
  },
  {
    title: "Mức đạt",
    dataIndex: "outcomes",
    render: (outcomes: QueueRow["outcomes"]) =>
      outcomes.length === 0 ? (
        "—"
      ) : (
        <div className="flex flex-wrap gap-1">
          {outcomes.map(({ code, text, met }) => (
            <Tag key={code} color={metColor(met)}>
              {`${code}: ${text}`}
            </Tag>
          ))}
        </div>
      ),
  },
];

function AssessmentQueue() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [uploadOpen, setUploadOpen] = useState(false);

  const asked = searchParams.get("source");
  const source = asked === "student" || asked === "bulk" ? asked : undefined;
  const latestOnly = searchParams.get("latestOnly") === "true";
  const setFilter = (name: "source" | "latestOnly", value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value === null) next.delete(name);
    else next.set(name, value);
    router.replace(`?${next}`, { scroll: false });
  };

  const submissions = useQuery({
    ...assessmentListQueryOptions(id, { source, latestOnly, limit: LIMIT }),
    refetchInterval: (query) => queueRefetchInterval(query.state.data),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="flex flex-col gap-4">
      <Link href={`/dashboard/assignment/${id}`}>← Bài tập lớn</Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Typography.Title level={3} className="!m-0">
          Bài nộp đánh giá
        </Typography.Title>
        <Button type="primary" onClick={() => setUploadOpen(true)}>
          Tải bài cả lớp lên
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Segmented
          aria-label="Nguồn bài"
          value={source ?? "all"}
          options={[
            { value: "all", label: "Tất cả" },
            { value: "student", label: SOURCE_LABELS.student },
            { value: "bulk", label: SOURCE_LABELS.bulk },
          ]}
          onChange={(value) => setFilter("source", value === "all" ? null : value)}
        />
        <Checkbox
          checked={latestOnly}
          onChange={(e) => setFilter("latestOnly", e.target.checked ? "true" : null)}
        >
          Chỉ bài được tính
        </Checkbox>
      </div>
      {submissions.isError && (
        <QueryErrorAlert error={submissions.error} onRetry={() => void submissions.refetch()} />
      )}
      {submissions.data?.length === LIMIT && (
        <Alert type="info" showIcon title={`Danh sách chỉ hiện tối đa ${LIMIT} bài; hãy lọc bớt để xem đủ.`} />
      )}
      {!submissions.isLoadingError && (
        <Table
          rowKey="id"
          columns={COLUMNS}
          dataSource={(submissions.data ?? []).map(toQueueRow)}
          loading={submissions.isPending || submissions.isPlaceholderData}
          pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
          scroll={{ x: 1000 }}
          locale={{ emptyText: submissions.isPending ? null : "Chưa có bài nộp đánh giá nào." }}
        />
      )}
      <BulkUploadModal
        assignmentId={id}
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
      />
    </div>
  );
}

export default function AssessmentQueuePage() {
  return (
    // useSearchParams needs a boundary for the static build.
    <Suspense fallback={<Skeleton active />}>
      <AssessmentQueue />
    </Suspense>
  );
}
