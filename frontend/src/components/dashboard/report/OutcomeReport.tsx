import { Alert, Empty, Progress, Statistic, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import type { OutcomeReportView } from "@/interface/report.interface";
import { formatAttainment } from "@/lib/assessment";
import { DISTRIBUTION_LABELS } from "@/lib/report-format";
import { formatRate } from "./format-rate";

type OutcomeStats = OutcomeReportView["outcomes"][number];
type CourseOutcomeStats = OutcomeReportView["courseOutcomes"][number];
type CriterionStats = OutcomeReportView["criteria"][number];

const OUTCOME_COLUMNS: ColumnsType<OutcomeStats> = [
  { title: "Mã", dataIndex: "code", width: 80 },
  { title: "Mô tả", dataIndex: "description" },
  {
    title: "Mức đạt trung bình",
    dataIndex: "meanAttainment",
    width: 160,
    render: (mean: number | null, { code }) =>
      mean === null ? (
        formatAttainment(mean)
      ) : (
        <Progress
          aria-label={`Mức đạt trung bình của ${code}`}
          percent={mean * 100}
          status="normal"
          format={() => formatAttainment(mean)}
        />
      ),
  },
  { title: "Tỉ lệ đạt", dataIndex: "passRate", width: 90, align: "right", render: formatRate },
  {
    title: "Số bài theo mức đạt",
    children: DISTRIBUTION_LABELS.map((label, index) => ({
      title: label,
      dataIndex: ["distribution", index],
      width: 78,
      align: "right" as const,
    })),
  },
];

const COURSE_OUTCOME_COLUMNS: ColumnsType<CourseOutcomeStats> = [
  { title: "Mã", dataIndex: "code", width: 90 },
  { title: "Mô tả", dataIndex: "description" },
  {
    title: "Mức đạt trung bình",
    dataIndex: "meanAttainment",
    width: 180,
    render: formatAttainment,
  },
  { title: "Tỉ lệ đạt", dataIndex: "passRate", width: 90, align: "right", render: formatRate },
];

const CRITERION_COLUMNS: ColumnsType<CriterionStats> = [
  { title: "Mã", dataIndex: "code", width: 90 },
  { title: "Tiêu chí", dataIndex: "title" },
  { title: "Ngưỡng", dataIndex: "threshold", width: 90, align: "right", render: formatAttainment },
  { title: "Điểm trung bình", dataIndex: "meanScore", width: 150, render: formatAttainment },
  {
    title: "Tỉ lệ không đạt",
    dataIndex: "failRate",
    width: 130,
    align: "right",
    render: formatRate,
  },
  {
    title: "Lỗi thường gặp",
    dataIndex: "topIssues",
    width: 220,
    render: (issues: CriterionStats["topIssues"], { missingCount }) => (
      <div className="flex flex-wrap gap-1">
        {issues.map(({ code, label, count }) => (
          <Tag key={code} className="!whitespace-normal">
            {label} × {count}
          </Tag>
        ))}
        {missingCount > 0 && <Tag color="orange">Thiếu điểm: {missingCount}</Tag>}
      </div>
    ),
  },
];

export function OutcomeReport({ view }: { view: OutcomeReportView }) {
  const { basis, outcomes, courseOutcomes, criteria } = view;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-8">
        <Statistic title="Số bài được tính" value={basis.studentCount} />
        <Statistic title="Bài chờ duyệt" value={basis.pendingCount} />
      </div>
      {basis.includesDrafts && (
        <Alert
          type="warning"
          showIcon
          title="Số liệu đang tính cả bài giảng viên chưa duyệt; điểm của các bài đó còn có thể đổi."
        />
      )}
      {basis.studentCount === 0 ? (
        <Empty description="Chưa có bài nào được duyệt" />
      ) : (
        <>
          <section>
            <Typography.Title level={5}>Chuẩn đầu ra của đề</Typography.Title>
            <Table
              size="small"
              rowKey="code"
              className="tabular-nums"
              columns={OUTCOME_COLUMNS}
              dataSource={outcomes}
              pagination={false}
              scroll={{ x: 860 }}
              locale={{ emptyText: "Đề chưa có chuẩn đầu ra nào." }}
            />
          </section>
          <section>
            <Typography.Title level={5}>Chuẩn đầu ra của môn</Typography.Title>
            <Table
              size="small"
              rowKey="code"
              className="tabular-nums"
              columns={COURSE_OUTCOME_COLUMNS}
              dataSource={courseOutcomes}
              pagination={false}
              scroll={{ x: 640 }}
              locale={{ emptyText: "Chưa có chuẩn đầu ra môn nào được nối." }}
            />
          </section>
          <section>
            <Typography.Title level={5}>Tiêu chí</Typography.Title>
            <Table
              size="small"
              rowKey="code"
              className="tabular-nums"
              columns={CRITERION_COLUMNS}
              dataSource={criteria}
              pagination={false}
              scroll={{ x: 860 }}
              locale={{ emptyText: "Đề chưa có tiêu chí nào." }}
            />
          </section>
        </>
      )}
    </div>
  );
}
