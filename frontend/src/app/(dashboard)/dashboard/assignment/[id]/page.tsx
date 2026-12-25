"use client";

import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Card, Descriptions, Skeleton, Tag, Typography } from "antd";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { AssignmentActions } from "@/components/dashboard/assignment/AssignmentActions";
import { SpecPreviewDrawer, type ConfirmNotice } from "@/components/dashboard/assignment/SpecPreviewDrawer";
import { SpecUpload } from "@/components/dashboard/assignment/SpecUpload";
import {
  SpecVersionTable,
  specVersionsRefetchInterval,
} from "@/components/dashboard/assignment/SpecVersionTable";
import { WRAPPED_TITLE } from "@/components/dashboard/card-header";
import { CheckConfigForm } from "@/components/dashboard/self-check/CheckConfigForm";
import { StarterUpload } from "@/components/dashboard/self-check/StarterUpload";
import { TestGroupTable } from "@/components/dashboard/self-check/TestGroupTable";
import { ASSIGNMENT_STATUS_LABELS } from "@/const/assignment-labels";
import { getErrorMessage } from "@/lib/api-error";
import { assignmentQueryOptions, specVersionsQueryOptions } from "@/services/assignment.keys";
import { checkConfigQueryOptions } from "@/services/checkConfig.keys";
import { useAuthStore } from "@/stores/useAuthStore";

const CONFIRM_NOTICES: Record<ConfirmNotice, string> = {
  reopen:
    "Bài tập đang không mở. Khi bài mở, sinh viên từng hỏi đáp về bài sẽ được báo về bản đề này, nếu nó khác bản dùng ở lần mở trước.",
  summary: "Thông báo đã gửi trước đây không nhận tóm tắt mới.",
};

export default function AssignmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [confirmNotice, setConfirmNotice] = useState<ConfirmNotice | null>(null);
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

  const checkConfig = useQuery({ ...checkConfigQueryOptions(id), enabled: canManage });

  if (assignment.isPending) return <Skeleton active />;
  if (assignment.isError && !assignment.data) {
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
  // From here on: data first, a failed refresh must not unmount the forms and lose what was typed.
  const a = assignment.data;
  // The opening sent what was waiting, so archiving the assignment later must not bring this back.
  if (a.status === "open" && confirmNotice === "reopen") setConfirmNotice(null);

  let selfCheck;
  if (checkConfig.data) {
    selfCheck = <CheckConfigForm assignmentId={id} config={checkConfig.data} />;
  } else if (checkConfig.isError) {
    selfCheck = (
      <Alert
        type="error"
        showIcon
        title={getErrorMessage(checkConfig.error)}
        action={
          <Button size="small" onClick={() => void checkConfig.refetch()}>
            Thử lại
          </Button>
        }
      />
    );
  } else {
    selfCheck = <Skeleton active />;
  }

  return (
    <div className="flex flex-col gap-4">
      <Link href="/dashboard/assignment">← Danh sách bài tập lớn</Link>
      <Card
        classNames={WRAPPED_TITLE}
        title={<Typography.Title level={4} className="!m-0">{a.title}</Typography.Title>}
      >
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
          <Card title="Đánh giá theo chuẩn đầu ra">
            <nav className="flex flex-wrap gap-x-6 gap-y-2">
              <Link href={`/dashboard/assignment/${id}/outcomes`}>Chuẩn đầu ra</Link>
              <Link href={`/dashboard/assignment/${id}/criteria`}>Tiêu chí</Link>
              <Link href={`/dashboard/assignment/${id}/assessments`}>Bài nộp đánh giá</Link>
            </nav>
          </Card>

          <Card title="Tải đề lên">
            <SpecUpload assignmentId={id} />
          </Card>

          <Card title="Các phiên bản đề">
            {confirmNotice && (
              <Alert
                className="!mb-4"
                type="warning"
                showIcon
                title={CONFIRM_NOTICES[confirmNotice]}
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
            onConfirmed={(notice) =>
              // A new version still waits for the opening after it is confirmed again.
              setConfirmNotice((waiting) => (waiting === "reopen" ? waiting : notice))
            }
            onClose={() => setPreviewId(null)}
          />

          <Card title="Tự kiểm tra">{selfCheck}</Card>

          {/* While the configuration loads or fails, the card above says so. */}
          {checkConfig.data && (
            <Card title="Bộ khởi đầu">
              <StarterUpload assignmentId={id} starter={checkConfig.data.starter} />
            </Card>
          )}

          <Card title="Nhóm test">
            <TestGroupTable assignmentId={id} />
          </Card>
        </>
      )}
    </div>
  );
}
