import { Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import type { OutcomeRow } from "@/interface/assessment.interface";
import { formatAttainment } from "@/lib/assessment";

const LEVEL_LABELS: Record<OutcomeRow["level"], string> = { assignment: "Đề", course: "Môn" };

const COLUMNS: ColumnsType<OutcomeRow> = [
  {
    title: "Cấp",
    dataIndex: "level",
    width: 70,
    render: (level: OutcomeRow["level"]) => LEVEL_LABELS[level],
  },
  { title: "Mã", dataIndex: "code", width: 100 },
  { title: "Mô tả", dataIndex: "description" },
  { title: "Mức đạt", dataIndex: "attainment", width: 160, render: formatAttainment },
  {
    title: "Kết quả",
    dataIndex: "met",
    width: 110,
    render: (met: boolean | null) =>
      met === null ? "—" : <Tag color={met ? "green" : "red"}>{met ? "Đạt" : "Chưa đạt"}</Tag>,
  },
];

export function OutcomeTable({ outcomes }: { outcomes: OutcomeRow[] }) {
  return (
    <Table
      size="small"
      rowKey={(row) => `${row.level}:${row.code}`}
      columns={COLUMNS}
      dataSource={outcomes}
      pagination={false}
      scroll={{ x: 680 }}
      locale={{ emptyText: "Đề chưa có chuẩn đầu ra nào." }}
    />
  );
}
