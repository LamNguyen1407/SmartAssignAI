import { Statistic, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import type { BridgeReportView } from "@/interface/report.interface";
import { formatCount, toBridgeRows, type BridgeRow } from "@/lib/report-format";
import { formatRate } from "./format-rate";

const COLUMNS: ColumnsType<BridgeRow> = [
  { title: "Mục", dataIndex: "section", width: 80 },
  { title: "Tiêu đề", dataIndex: "title", render: (title: string | null) => title ?? "—" },
  { title: "Câu hỏi", dataIndex: "questionCount", width: 100, align: "right" },
  { title: "Câu chuyển", dataIndex: "escalationCount", width: 120, align: "right" },
  {
    title: "Tỉ lệ phản hồi sai",
    dataIndex: "wrongFeedbackRate",
    width: 150,
    align: "right",
    render: formatRate,
  },
  {
    title: "Tiêu chí",
    dataIndex: "criteria",
    width: 200,
    render: (criteria: BridgeRow["criteria"]) => (
      <div className="flex flex-wrap gap-1">
        {criteria.map(({ code, title, failRate }) => (
          <Tag key={code} title={title}>
            {code}: {formatRate(failRate)}
            {failRate !== null && " không đạt"}
          </Tag>
        ))}
      </div>
    ),
  },
];

export function BridgeTable({ view }: { view: BridgeReportView }) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Statistic title="Yêu cầu xin code" value={formatCount(view.codeRequestCount)} />
        <span className="text-sm text-gray-500">chỉ số tổng, không theo sinh viên</span>
      </div>
      <Table
        size="small"
        rowKey="key"
        className="tabular-nums"
        columns={COLUMNS}
        // The server sorts the sections (3.9 before 3.10).
        dataSource={toBridgeRows(view)}
        pagination={false}
        scroll={{ x: 860 }}
        locale={{ emptyText: "Chưa có câu hỏi hay tiêu chí nào gắn với mục của đề." }}
      />
    </div>
  );
}
