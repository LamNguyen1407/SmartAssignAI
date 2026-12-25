"use client";

import { Alert, Button, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import Link from "next/link";
import type { UseQueryResult } from "@tanstack/react-query";
import { ASSIGNMENT_STATUS_LABELS } from "@/const/assignment-labels";
import type { AssignmentStatus, AssignmentView } from "@/interface/assignment.interface";

const STATUS_COLORS: Record<AssignmentStatus, string> = {
  draft: "default",
  open: "green",
  archived: "orange",
};

const columns: ColumnsType<AssignmentView> = [
  {
    title: "Tiêu đề",
    dataIndex: "title",
    render: (title: string, row) => (
      <Link href={`/dashboard/assignment/${row.id}`}>{title}</Link>
    ),
  },
  { title: "Môn học", dataIndex: "courseName" },
  { title: "Học kỳ", dataIndex: "semester", width: 100 },
  { title: "Bài số", dataIndex: "index", width: 80, align: "center" },
  {
    title: "Trạng thái",
    dataIndex: "status",
    width: 130,
    render: (status: AssignmentStatus) => (
      <Tag color={STATUS_COLORS[status]}>{ASSIGNMENT_STATUS_LABELS[status]}</Tag>
    ),
  },
  {
    title: "Đề bài",
    dataIndex: "currentSpecId",
    width: 130,
    render: (id: string | null) => (id ? "Đã có đề" : "Chưa có đề"),
  },
];

export function AssignmentTable({
  query,
}: {
  query: Pick<
    UseQueryResult<AssignmentView[]>,
    "data" | "isLoading" | "isError" | "refetch"
  >;
}) {
  if (query.isError) {
    return (
      <Alert
        type="error"
        showIcon
        message="Không tải được danh sách bài tập lớn."
        action={
          <Button size="small" onClick={() => void query.refetch()}>
            Thử lại
          </Button>
        }
      />
    );
  }
  return (
    <Table<AssignmentView>
      rowKey="id"
      columns={columns}
      dataSource={query.data ?? []}
      loading={query.isLoading}
      pagination={false}
      scroll={{ x: 760 }}
      locale={{
        emptyText: "Chưa có bài tập lớn nào. Bấm “Tạo bài tập lớn” để bắt đầu.",
      }}
    />
  );
}
