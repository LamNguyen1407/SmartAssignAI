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
  // Submissions with evidence for this outcome: the mean and the rate are about these only.
  { title: "Số bài", dataIndex: "submissionCount", width: 80, align: "right" },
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
  { title: "Số bài", dataIndex: "submissionCount", width: 80, align: "right" },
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
  {
    title: "Ngưỡng hiện tại",
    dataIndex: "threshold",
    width: 130,
    align: "right",
    render: formatAttainment,
  },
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
          <Tag key={code} className="!whitespace-normal wrap-anywhere">
            {label} × {count}
          </Tag>
        ))}
        {missingCount > 0 && <Tag color="orange">Thiếu điểm: {missingCount}</Tag>}
      </div>
    ),
  },
];

export function DraftsIncludedAlert() {
  return (
    <Alert
      type="warning"
      showIcon
      title="Số liệu đang tính cả bài giảng viên chưa duyệt; điểm của các bài đó còn có thể đổi."
    />
  );
}

export function OutcomeReport({ view }: { view: OutcomeReportView }) {
  const { basis, outcomes, courseOutcomes, criteria } = view;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-8">
        <Statistic title="Số sinh viên được tính" value={basis.studentCount} />
        <Statistic
          title={basis.includesDrafts ? "Bài chưa chấm xong" : "Bài chờ duyệt"}
          value={basis.pendingCount}
        />
      </div>
      <p className="m-0 text-gray-500">
        Sinh viên vừa tự nộp vừa có bài trong tệp nộp cả lớp được tính hai lần, vì hệ thống không nối
        được hai bài đó với nhau.
      </p>
      {basis.studentCount === 0 ? (
        <Empty
          description={`Chưa có bài nào được ${basis.includesDrafts ? "chấm xong" : "duyệt"}`}
        />
      ) : (
        <>
          {basis.includesDrafts && <DraftsIncludedAlert />}
          <section>
            <Typography.Title level={5}>Chuẩn đầu ra của đề</Typography.Title>
            <Table
              size="small"
              rowKey="code"
              className="tabular-nums"
              columns={OUTCOME_COLUMNS}
              dataSource={outcomes}
              pagination={false}
              scroll={{ x: 940 }}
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
              scroll={{ x: 720 }}
              locale={{ emptyText: "Chưa có chuẩn đầu ra môn nào được nối." }}
            />
          </section>
          <section>
            <Typography.Title level={5}>Tiêu chí</Typography.Title>
            <p className="text-sm text-gray-500">
              Đạt hay không đạt tính theo ngưỡng đã lưu lúc chấm từng bài, có thể khác ngưỡng hiện
              tại.
            </p>
            <Table
              size="small"
              rowKey="code"
              className="tabular-nums"
              columns={CRITERION_COLUMNS}
              dataSource={criteria}
              pagination={false}
              scroll={{ x: 940 }}
              locale={{ emptyText: "Đề chưa có tiêu chí nào." }}
            />
          </section>
        </>
      )}
    </div>
  );
}
