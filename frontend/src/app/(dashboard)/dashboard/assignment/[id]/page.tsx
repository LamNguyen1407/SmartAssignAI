"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Card, Descriptions, Skeleton, Tag, Typography } from "antd";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { AssignmentActions } from "@/components/dashboard/assignment/AssignmentActions";
import { SpecPreviewDrawer } from "@/components/dashboard/assignment/SpecPreviewDrawer";
import { SpecUpload } from "@/components/dashboard/assignment/SpecUpload";
import {
  SpecVersionTable,
  specVersionsRefetchInterval,
} from "@/components/dashboard/assignment/SpecVersionTable";
import { ASSIGNMENT_STATUS_LABELS } from "@/const/assignment-labels";
import { getErrorMessage } from "@/lib/api-error";
import { assignmentQueryOptions, specVersionsQueryOptions } from "@/services/assignment.keys";
import { useAuthStore } from "@/stores/useAuthStore";

export default function AssignmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [noticeWaits, setNoticeWaits] = useState(false);
  const userId: unknown = useAuthStore((s) => s.user);
  const role = useAuthStore((s) => s.role);

  const assignment = useQuery(assignmentQueryOptions(id));
  // Lecturers also see other lecturers' open assignments, but the write routes
  // (AssignmentManageGuard) allow only a lecturer of the assignment or an admin.
  const canManage =
    role === "admin" ||
    (typeof userId === "string" && (assignment.data?.lecturerIds.includes(userId) ?? false));
  const versions = useQuery({
    ...specVersionsQueryOptions(id),
    enabled: canManage,
    refetchInterval: (query) => specVersionsRefetchInterval(query.state.data),
  });

  if (assignment.isPending) return <Skeleton active />;
  if (assignment.isError) {
    return (
      <Alert
        type="error"
        showIcon
        message={getErrorMessage(assignment.error)}
        action={
          <Button size="small" onClick={() => void assignment.refetch()}>
            Thử lại
          </Button>
        }
      />
    );
  }
  const a = assignment.data;

  return (
    <div className="flex flex-col gap-4">
      <Link href="/dashboard/assignment">← Danh sách bài tập lớn</Link>
      <Card title={<Typography.Title level={4} className="!m-0">{a.title}</Typography.Title>}>
        <Descriptions column={2} size="small">
          <Descriptions.Item label="Môn học">{a.courseName}</Descriptions.Item>
          <Descriptions.Item label="Học kỳ">{a.semester}</Descriptions.Item>
          <Descriptions.Item label="Bài số">{a.index}</Descriptions.Item>
          <Descriptions.Item label="Trạng thái">
            <Tag>{ASSIGNMENT_STATUS_LABELS[a.status]}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="Đề đang dùng">
            {a.currentSpec ? `phiên bản ${a.currentSpec.version} · ${a.currentSpec.filename}` : "Chưa có"}
          </Descriptions.Item>
        </Descriptions>
        {canManage ? (
          <>
            <AssignmentActions assignment={a} />
            <div className="mt-4 flex gap-4">
              <Link href={`/dashboard/assignment/${id}/faq`}>FAQ</Link>
              <Link href={`/dashboard/assignment/${id}/reports`}>Thống kê câu hỏi</Link>
            </div>
          </>
        ) : (
          <Alert
            type="info"
            showIcon
            message="Bạn chỉ xem được bài tập lớn này; chỉ giảng viên phụ trách hoặc quản trị viên mới sửa được."
          />
        )}
      </Card>

      {canManage && (
        <>
          <Card title="Tải đề lên">
            <SpecUpload assignmentId={id} />
          </Card>

          <Card title="Các phiên bản đề">
            {noticeWaits && a.status !== "open" && (
              <Alert
                className="!mb-4"
                type="warning"
                showIcon
                title="Bài tập đang không mở nên sinh viên chưa được báo về bản đề này. Sau khi mở bài tập, hãy xác nhận lại tóm tắt để gửi thông báo."
              />
            )}
            {versions.isError ? (
              <Alert
                type="error"
                showIcon
                message={getErrorMessage(versions.error)}
                action={
                  <Button size="small" onClick={() => void versions.refetch()}>
                    Thử lại
                  </Button>
                }
              />
            ) : (
              <SpecVersionTable
                assignmentId={id}
                versions={versions.data ?? []}
                loading={versions.isPending}
                onPreview={setPreviewId}
              />
            )}
          </Card>

          <SpecPreviewDrawer
            assignmentId={id}
            currentSpecId={a.currentSpecId}
            documentId={previewId}
            onConfirmed={setNoticeWaits}
            onClose={() => setPreviewId(null)}
          />
        </>
      )}
    </div>
  );
}
