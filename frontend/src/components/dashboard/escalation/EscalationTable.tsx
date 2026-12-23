"use client";

import { Button, Space, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import { AnswerMarkdown, UserMarkdown } from "@/components/chat/AnswerMarkdown";
import type { AnswerStatus } from "@/interface/chat.interface";
import type {
  EscalationLecturerView,
  EscalationReason,
  EscalationStatus,
} from "@/interface/lecturerLoop.interface";

export const ESCALATION_STATUS_LABELS: Record<EscalationStatus, string> = {
  open: "Chờ trả lời",
  answered: "Đã trả lời",
  closed: "Đã đóng",
};

const STATUS_COLORS: Record<EscalationStatus, string> = {
  open: "orange",
  answered: "green",
  closed: "default",
};

const REASON_LABELS: Record<EscalationReason, string> = {
  not_in_spec: "Đề không trả lời được",
  low_confidence: "Bot không chắc chắn",
  student_flagged: "Sinh viên tự chuyển",
};

const BOT_STATUS_LABELS: Record<AnswerStatus, string> = {
  answered: "Trả lời theo đề",
  general: "Kiến thức chung",
  not_in_spec: "Đề không quy định",
  declined_code: "Không viết code",
  out_of_scope: "Ngoài phạm vi",
  low_confidence: "Trích dẫn chưa khớp",
};

const dateFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  dateStyle: "short",
  timeStyle: "short",
});

export function EscalationTable({
  items,
  loading,
  onAnswer,
  onLink,
  onClose,
}: {
  items: EscalationLecturerView[];
  loading: boolean;
  onAnswer: (e: EscalationLecturerView) => void;
  onLink: (e: EscalationLecturerView) => void;
  onClose: (e: EscalationLecturerView) => void;
}) {
  const columns: ColumnsType<EscalationLecturerView> = [
    { title: "Bài tập lớn", dataIndex: "assignmentTitle", width: 180 },
    {
      title: "Câu hỏi",
      dataIndex: "question",
      render: (question: string) => (
        <span className="break-words whitespace-pre-wrap">{question}</span>
      ),
    },
    {
      title: "Bot trả lời",
      dataIndex: "botStatus",
      width: 150,
      render: (status: string) => (BOT_STATUS_LABELS as Record<string, string>)[status] ?? "—",
    },
    {
      title: "Lý do",
      dataIndex: "reason",
      width: 160,
      render: (reason: EscalationReason) => REASON_LABELS[reason],
    },
    {
      title: "Trạng thái",
      dataIndex: "status",
      width: 120,
      render: (status: EscalationStatus) => (
        <Tag color={STATUS_COLORS[status]}>{ESCALATION_STATUS_LABELS[status]}</Tag>
      ),
    },
    {
      title: "Thời gian",
      dataIndex: "createdAt",
      width: 140,
      render: (at: string) => <time dateTime={at}>{dateFormat.format(new Date(at))}</time>,
    },
    {
      title: "",
      key: "actions",
      width: 140,
      render: (_: unknown, e) =>
        e.status === "open" && (
          <Space orientation="vertical">
            <Button size="small" type="primary" onClick={() => onAnswer(e)}>
              Trả lời
            </Button>
            <Button size="small" onClick={() => onLink(e)}>
              Gắn FAQ có sẵn
            </Button>
            <Button size="small" onClick={() => onClose(e)}>
              Đóng
            </Button>
          </Space>
        ),
    },
  ];

  return (
    <Table<EscalationLecturerView>
      rowKey="id"
      columns={columns}
      dataSource={items}
      loading={loading}
      pagination={{ pageSize: 20, hideOnSinglePage: true }}
      scroll={{ x: 1000 }}
      expandable={{
        expandedRowRender: (e) => (
          <div className="flex flex-col gap-3">
            <div>
              <p className="m-0 font-medium">Câu trả lời của bot</p>
              <AnswerMarkdown text={e.botAnswer} citations={[]} onCite={() => {}} />
            </div>
            {e.resolutionNote && (
              <div>
                <p className="m-0 font-medium">Ghi chú khi đóng</p>
                <UserMarkdown text={e.resolutionNote} />
              </div>
            )}
          </div>
        ),
      }}
      locale={{ emptyText: loading ? null : "Không có câu hỏi nào ở trạng thái này." }}
    />
  );
}
