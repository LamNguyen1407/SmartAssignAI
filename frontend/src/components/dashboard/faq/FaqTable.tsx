"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Empty, Modal, Space, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import { UserMarkdown } from "@/components/chat/AnswerMarkdown";
import { INGEST_STATUS_LABELS } from "@/const/assignment-labels";
import type { FaqView } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { faqKeys } from "@/services/faq.keys";
import { retireFaq } from "@/services/faq.service";
import { ingestStatusText } from "./ingest-status-text";

const INGEST_COLORS: Record<FaqView["ingestStatus"], string> = {
  queued: "default",
  running: "processing",
  ready: "green",
  failed: "red",
};

export function FaqTable({
  items,
  loading,
  onAdd,
  onEdit,
}: {
  items: FaqView[];
  loading: boolean;
  onAdd: () => void;
  onEdit: (faq: FaqView) => void;
}) {
  const queryClient = useQueryClient();
  const retire = useMutation({
    mutationFn: (id: string) => retireFaq(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: faqKeys.all }),
  });

  const confirmRetire = (faq: FaqView) =>
    Modal.confirm({
      title: `Rút mục ${faq.ref}?`,
      content:
        "Bot sẽ không dùng mục này cho câu hỏi mới và không thể khôi phục mục đã rút. Câu trả lời cũ đã trích dẫn mục này vẫn giữ nguyên.",
      okText: "Rút mục này",
      okButtonProps: { danger: true },
      cancelText: "Huỷ",
      onOk: () => retire.mutate(faq.id),
    });

  const columns: ColumnsType<FaqView> = [
    { title: "Mã", dataIndex: "ref", width: 60 },
    {
      title: "Câu hỏi · Câu trả lời",
      dataIndex: "question",
      render: (question: string, f) => (
        <div className="flex flex-col gap-1">
          <span className="break-words">{question}</span>
          <span className="line-clamp-2 break-words text-gray-500">{f.answer}</span>
        </div>
      ),
    },
    { title: "Từ phiên bản đề", dataIndex: "appliesFromVersion", width: 100, align: "center" },
    {
      title: "Trạng thái · Bot",
      key: "state",
      width: 230,
      render: (_: unknown, f) => (
        <div className="flex flex-col items-start gap-1">
          <div className="flex flex-wrap gap-1">
            {f.status === "published" ? <Tag color="green">Đang dùng</Tag> : <Tag>Đã rút</Tag>}
            {f.status === "published" && (
              <Tag color={INGEST_COLORS[f.ingestStatus]}>{INGEST_STATUS_LABELS[f.ingestStatus]}</Tag>
            )}
          </div>
          <span className="text-xs">{ingestStatusText(f)}</span>
        </div>
      ),
    },
    {
      title: "",
      key: "actions",
      width: 120,
      render: (_: unknown, f) =>
        f.status === "published" && (
          <Space>
            <Button size="small" onClick={() => onEdit(f)}>
              Sửa
            </Button>
            <Button
              size="small"
              danger
              loading={retire.isPending && retire.variables === f.id}
              onClick={() => confirmRetire(f)}
            >
              Rút
            </Button>
          </Space>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {retire.isError && <Alert type="error" showIcon title={getErrorMessage(retire.error)} />}
      <Table<FaqView>
        rowKey="id"
        columns={columns}
        dataSource={items}
        loading={loading}
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        // A 1280 px screen leaves 866 px; wider, and the actions are out of sight.
        scroll={{ x: 760 }}
        expandable={{
          expandedRowRender: (f) => (
            // w-0: wide code scrolls inside and does not widen the table.
            <div className="w-0 min-w-full">
              <UserMarkdown text={f.answer} />
            </div>
          ),
        }}
        locale={{
          emptyText: loading ? null : (
            <Empty description="Bài này chưa có mục FAQ nào.">
              <Button type="primary" onClick={onAdd}>
                Thêm FAQ
              </Button>
            </Empty>
          ),
        }}
      />
    </div>
  );
}
