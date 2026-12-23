"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Card, Table } from "antd";
import type { ColumnsType } from "antd/es/table";
import { getErrorMessage } from "@/lib/api-error";
import { jobStatsQueryOptions, type JobStatsView } from "@/services/jobStats.service";

type JobCount = JobStatsView["counts"][number];

interface JobRow {
  type: string;
  counts: JobCount[];
}

const TYPE_LABELS: Record<string, string> = {
  ingestion: "Nạp tài liệu",
  assessment: "Kiểm tra bài",
};

const STATUS_COLUMNS = [
  { status: "queued", title: "Đang chờ" },
  { status: "running", title: "Đang chạy" },
  { status: "succeeded", title: "Thành công" },
  { status: "failed", title: "Thất bại" },
];

const timeFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });

const columns: ColumnsType<JobRow> = [
  { title: "Loại", dataIndex: "type", render: (type: string) => TYPE_LABELS[type] ?? type },
  ...STATUS_COLUMNS.map(({ status, title }) => ({
    title,
    key: status,
    render: (_: unknown, row: JobRow) => {
      const entry = row.counts.find((c) => c.status === status);
      if (!entry) return 0;
      return (
        <>
          {entry.count}
          {status === "queued" && (
            <div className="text-xs text-gray-500">
              chờ lâu nhất từ {timeFormat.format(new Date(entry.oldestCreatedAt))}
            </div>
          )}
        </>
      );
    },
  })),
];

function toRows(counts: JobCount[]): JobRow[] {
  const types = [...new Set(counts.map((c) => c.type))];
  return types.map((type) => ({ type, counts: counts.filter((c) => c.type === type) }));
}

export function JobStatsCard() {
  const stats = useQuery(jobStatsQueryOptions());

  return (
    <Card
      title="Số job"
      extra={
        <Button size="small" loading={stats.isFetching} onClick={() => void stats.refetch()}>
          Làm mới
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {stats.isError && <Alert type="error" showIcon title={getErrorMessage(stats.error)} />}
        {!stats.isLoadingError && (
          <Table
            rowKey="type"
            columns={columns}
            dataSource={toRows(stats.data?.counts ?? [])}
            loading={stats.isPending}
            pagination={false}
            scroll={{ x: 640 }}
            locale={{ emptyText: stats.isPending ? null : "Chưa có job nào." }}
          />
        )}
      </div>
    </Card>
  );
}
