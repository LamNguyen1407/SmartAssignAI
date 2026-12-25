"use client";

import { LoadingOutlined } from "@ant-design/icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Modal, Space, Spin, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import { INGEST_STATUS_LABELS } from "@/const/assignment-labels";
import { describeIngestCode, isRetryableIngestError } from "@/const/ingest-codes";
import type { IngestStatus, SpecVersionView } from "@/interface/assignment.interface";
import { getErrorMessage } from "@/lib/api-error";
import { assignmentKeys } from "@/services/assignment.keys";
import { deleteSpecVersion, retrySpecVersion } from "@/services/assignment.service";

const STATUS_COLORS: Record<IngestStatus, string> = {
  queued: "default",
  running: "processing",
  ready: "green",
  failed: "red",
};

// G12: poll every 2 s while a version is still being ingested.
export function specVersionsRefetchInterval(
  data: SpecVersionView[] | undefined,
): number | false {
  return data?.some((v) => v.ingestStatus === "queued" || v.ingestStatus === "running")
    ? 2000
    : false;
}

export function SpecVersionTable({
  assignmentId,
  versions,
  loading,
  onPreview,
}: {
  assignmentId: string;
  versions: SpecVersionView[];
  loading: boolean;
  onPreview: (documentId: string) => void;
}) {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: assignmentKeys.specVersions(assignmentId) });

  const retry = useMutation({
    mutationFn: (documentId: string) => retrySpecVersion(assignmentId, documentId),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (documentId: string) => deleteSpecVersion(assignmentId, documentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: assignmentKeys.detail(assignmentId) });
      return refresh();
    },
  });

  const confirmDelete = (v: SpecVersionView) =>
    Modal.confirm({
      title: `Xoá phiên bản ${v.version}?`,
      content: `Tệp “${v.filename}” sẽ bị xoá và không thể khôi phục.`,
      okText: "Xoá",
      okButtonProps: { danger: true },
      cancelText: "Huỷ",
      onOk: () => remove.mutateAsync(v.documentId),
    });

  const columns: ColumnsType<SpecVersionView> = [
    {
      title: "Phiên bản",
      dataIndex: "version",
      width: 140,
      render: (version: number, v) => (
        <Space>
          {version}
          {v.isCurrent && <Tag color="blue">Đang dùng</Tag>}
        </Space>
      ),
    },
    { title: "Tên tệp", dataIndex: "filename" },
    {
      title: "Định dạng",
      dataIndex: "format",
      width: 100,
      render: (f: string) => f.toUpperCase(),
    },
    {
      title: "Nạp",
      dataIndex: "ingestStatus",
      render: (status: IngestStatus, v) => (
        <div className="flex flex-col gap-1">
          <Space>
            <Tag color={STATUS_COLORS[status]}>{INGEST_STATUS_LABELS[status]}</Tag>
            {(status === "queued" || status === "running") && (
              <Spin size="small" indicator={<LoadingOutlined spin />} />
            )}
          </Space>
          {v.ingestWarnings.map((w) => (
            <span key={w.code} className="text-xs text-amber-600">
              {describeIngestCode("warning", w.code)}
              {w.count !== null && w.count > 1 ? ` (${w.count})` : ""}
            </span>
          ))}
          {v.ingestError && (
            <span className="text-xs text-red-600">
              {describeIngestCode("error", v.ingestError.code)}
            </span>
          )}
        </div>
      ),
    },
    {
      title: "",
      key: "actions",
      width: 260,
      render: (_: unknown, v) => (
        <Space>
          {v.ingestStatus === "ready" && (
            <Button size="small" onClick={() => onPreview(v.documentId)}>
              Xem trước
            </Button>
          )}
          {v.ingestStatus === "failed" &&
            v.ingestError &&
            isRetryableIngestError(v.ingestError.code) && (
              <Button
                size="small"
                loading={retry.isPending && retry.variables === v.documentId}
                onClick={() => retry.mutate(v.documentId)}
              >
                Thử lại
              </Button>
            )}
          <Button size="small" danger disabled={v.isCurrent} onClick={() => confirmDelete(v)}>
            Xoá
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {(retry.isError || remove.isError) && (
        <Alert type="error" showIcon message={getErrorMessage(retry.error ?? remove.error)} />
      )}
      <Table
        rowKey="documentId"
        columns={columns}
        dataSource={versions}
        loading={loading}
        pagination={false}
        scroll={{ x: 860 }}
        // antd shows emptyText under the spinner when dataSource is [], so hide it while loading.
        locale={{
          emptyText: loading ? null : "Chưa có phiên bản đề nào. Tải tệp đề lên để bắt đầu.",
        }}
      />
    </div>
  );
}

