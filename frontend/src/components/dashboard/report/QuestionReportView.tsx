"use client";

import { useQuery } from "@tanstack/react-query";
import { Button, Empty, Result, Skeleton, Statistic, Table } from "antd";
import type { ColumnsType } from "antd/es/table";
import type { SectionStats } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { questionReportQueryOptions } from "@/services/report.keys";
import { formatRate } from "./format-rate";

type Row = SectionStats & { key: string; label: string };

const columns: ColumnsType<Row> = [
  { title: "Mục của đề", dataIndex: "label" },
  { title: "Câu hỏi", dataIndex: "questions", width: 110, align: "right" },
  { title: "Câu chuyển", dataIndex: "escalations", width: 120, align: "right" },
  { title: "Đã đánh giá", dataIndex: "rated", width: 120, align: "right" },
  { title: "Bị đánh dấu sai", dataIndex: "wrong", width: 140, align: "right" },
  {
    title: "Tỉ lệ sai",
    dataIndex: "wrongRate",
    width: 110,
    align: "right",
    render: (rate: number | null) => formatRate(rate),
  },
];

export function QuestionReportView({ assignmentId }: { assignmentId: string }) {
  const report = useQuery(questionReportQueryOptions(assignmentId));

  if (report.isPending) return <Skeleton active />;
  if (report.isError) {
    return (
      <Result
        status="error"
        title={getErrorMessage(report.error)}
        extra={<Button onClick={() => void report.refetch()}>Thử lại</Button>}
      />
    );
  }
  const { totals, sections, unsectioned } = report.data;
  if (totals.questions === 0) return <Empty description="Chưa có câu hỏi nào cho bài này" />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-8">
        <Statistic title="Câu hỏi" value={totals.questions} />
        <Statistic title="Câu chuyển giảng viên" value={totals.escalations} />
        <Statistic title="Tỉ lệ bị đánh dấu sai" value={formatRate(totals.wrongRate)} />
        <Statistic title="Trả lời bằng FAQ" value={totals.answeredByFaq} />
        <Statistic title="Yêu cầu xin code" value={totals.declinedCode} />
      </div>
      <Table<Row>
        rowKey="key"
        className="tabular-nums"
        columns={columns}
        // The server sorts the sections (3.9 before 3.10).
        dataSource={[...sections, { ...unsectioned, key: "unsectioned", label: "Không gắn mục" }]}
        pagination={false}
        scroll={{ x: 800 }}
      />
    </div>
  );
}
