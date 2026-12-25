"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Space, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { toast } from "react-toastify";
import Swal from "sweetalert2";
import { CriterionFormModal } from "@/components/dashboard/assessment/CriterionFormModal";
import { QueryErrorAlert } from "@/components/dashboard/QueryErrorAlert";
import { EVIDENCE_LABELS } from "@/const/assessment-labels";
import type { CriterionEvidence, CriterionView } from "@/interface/criterion.interface";
import { getErrorMessage } from "@/lib/api-error";
import { formatAttainment } from "@/lib/assessment";
import { criteriaQueryOptions, criterionKeys } from "@/services/assessment.keys";
import { deleteCriterion } from "@/services/criterion.service";

export default function CriteriaPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const criteria = useQuery(criteriaQueryOptions(id));
  // Kept after closing until the closing animation ends.
  const [target, setTarget] = useState<{ criterion: CriterionView | null } | null>(null);
  const [open, setOpen] = useState(false);
  const openForm = (criterion: CriterionView | null) => {
    setTarget({ criterion });
    setOpen(true);
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey: criterionKeys.list(id) });
  const remove = useMutation({
    mutationFn: (criterionId: string) => deleteCriterion(criterionId),
    onSuccess: refresh,
    onError: (err) => {
      toast.error(getErrorMessage(err));
      // The criterion may be gone already.
      void refresh();
    },
  });

  const confirmDelete = async (criterion: CriterionView) => {
    const answer = await Swal.fire({
      title: `Xoá tiêu chí ${criterion.code}?`,
      text: "Các bài nộp sau sẽ không được chấm theo tiêu chí này. Bài đã nộp giữ tiêu chí lúc nộp.",
      icon: "warning",
      showCancelButton: true,
      cancelButtonText: "Huỷ",
      focusCancel: true, // a second Enter must not answer the question
      confirmButtonColor: "red",
      confirmButtonText: "Xoá",
    });
    if (answer.isConfirmed) remove.mutate(criterion.id);
  };

  const columns: ColumnsType<CriterionView> = [
    { title: "Mã", dataIndex: "code", width: 80 },
    { title: "Tên", dataIndex: "title" },
    {
      title: "Loại",
      dataIndex: "evidence",
      width: 120,
      render: (evidence: CriterionEvidence) => EVIDENCE_LABELS[evidence],
    },
    {
      title: "Chuẩn đầu ra",
      dataIndex: "outcomeCodes",
      render: (codes: string[]) => (
        <div className="flex flex-wrap gap-1">
          {codes.map((code) => (
            <Tag key={code}>{code}</Tag>
          ))}
        </div>
      ),
    },
    { title: "Trọng số", dataIndex: "weight", width: 80, render: (w?: number) => w ?? 1 },
    {
      title: "Ngưỡng",
      dataIndex: "threshold",
      width: 85,
      render: (t?: number) => formatAttainment(t ?? 0.5),
    },
    {
      title: "Mục đề",
      dataIndex: "specSections",
      width: 100,
      render: (sections?: string[]) => sections?.join(", ") || "—",
    },
    {
      title: "",
      key: "actions",
      width: 130,
      render: (_: unknown, criterion) => (
        <Space>
          <Button size="small" disabled={remove.isPending} onClick={() => openForm(criterion)}>
            Sửa
          </Button>
          <Button
            size="small"
            danger
            disabled={remove.isPending}
            loading={remove.isPending && remove.variables === criterion.id}
            onClick={() => void confirmDelete(criterion)}
          >
            Xoá
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Link href={`/dashboard/assignment/${id}`}>← Bài tập lớn</Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Typography.Title level={3} className="!m-0">
          Tiêu chí đánh giá
        </Typography.Title>
        <Button type="primary" onClick={() => openForm(null)}>
          Thêm tiêu chí
        </Button>
      </div>
      <p className="m-0 text-gray-500">
        Thay đổi ở đây chỉ áp dụng cho bài nộp sau đó; bài đã nộp giữ cấu hình lúc nộp.
      </p>
      {criteria.isError && (
        <QueryErrorAlert error={criteria.error} onRetry={() => void criteria.refetch()} />
      )}
      {!criteria.isLoadingError && (
        <Table
          rowKey="id"
          columns={columns}
          dataSource={criteria.data ?? []}
          loading={criteria.isPending}
          pagination={false}
          scroll={{ x: 900 }}
          locale={{ emptyText: criteria.isPending ? null : "Chưa có tiêu chí nào." }}
        />
      )}
      {target && (
        <CriterionFormModal
          key={target.criterion?.id ?? "new"}
          assignmentId={id}
          criterion={target.criterion}
          open={open}
          onClose={() => setOpen(false)}
          afterClose={() => setTarget(null)}
        />
      )}
    </div>
  );
}
