"use client";

import { InboxOutlined, LoadingOutlined } from "@ant-design/icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Modal, Space, Spin, Upload } from "antd";
import { useState } from "react";
import type { StarterView } from "@/interface/checkConfig.interface";
import { getErrorMessage } from "@/lib/api-error";
import { checkConfigKeys } from "@/services/checkConfig.keys";
import { deleteStarter, uploadStarter } from "@/services/checkConfig.service";
import { ZipCommonRules } from "./ZipGuide";

export const ZIP_MAX_BYTES = 10_485_760;

// Quick feedback only; the server reads the archive and decides.
export function validateZipFile(file: File): string | null {
  if (!file.name.toLowerCase().endsWith(".zip")) return "Chỉ nhận tệp .zip.";
  if (file.size > ZIP_MAX_BYTES) return "Tệp lớn hơn 10 MB; hãy bỏ bớt nội dung rồi nén lại.";
  return null;
}

const kilobytes = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

export function StarterUpload({
  assignmentId,
  starter,
}: {
  assignmentId: string;
  starter: StarterView | null;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: checkConfigKeys.detail(assignmentId) });

  const upload = useMutation({
    mutationFn: (file: File) => uploadStarter(assignmentId, file),
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (err) => {
      setError(getErrorMessage(err));
      // Someone else's newer kit, or this one when only the answer was lost.
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteStarter(assignmentId),
    onMutate: () => {
      setError(null);
      upload.reset(); // its success message no longer applies
    },
    onSuccess: refresh,
    onError: (err) => setError(getErrorMessage(err)),
  });

  const confirmRemove = () =>
    Modal.confirm({
      title: "Gỡ bộ khởi đầu?",
      content: "Các lượt tự kiểm tra sau sẽ không còn các tệp khung này.",
      okText: "Gỡ",
      okButtonProps: { danger: true },
      cancelText: "Huỷ",
      // Not returned: the dialog closes and the card shows progress and errors.
      onOk: () => {
        remove.mutate();
      },
    });

  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-sm text-gray-500">
        Các tệp khung phát cho sinh viên; tệp sinh viên nộp được đặt chồng lên khi biên dịch.
      </p>
      <div className="text-sm text-gray-500">
        <p className="m-0 font-medium">Hướng dẫn về tệp zip</p>
        <ul className="m-0 list-disc pl-5">
          <li>Bộ khởi đầu có tối đa 200 tệp.</li>
          <ZipCommonRules />
        </ul>
      </div>
      {starter ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="min-w-0">
            <span className="font-medium break-all">{starter.filename}</span>
            <span className="text-gray-500">
              {` · phiên bản ${starter.version} · ${kilobytes.format(starter.size / 1024)} KB`}
            </span>
          </span>
          <Button
            size="small"
            danger
            loading={remove.isPending}
            disabled={upload.isPending}
            onClick={confirmRemove}
          >
            Gỡ
          </Button>
        </div>
      ) : (
        <p className="m-0">Chưa có bộ khởi đầu.</p>
      )}
      {error && <Alert type="error" showIcon title={error} />}
      <Upload.Dragger
        accept=".zip"
        multiple={false}
        showUploadList={false}
        disabled={upload.isPending || remove.isPending}
        beforeUpload={(file) => {
          const problem = validateZipFile(file);
          if (problem) {
            setError(problem);
            upload.reset();
            return Upload.LIST_IGNORE;
          }
          return true;
        }}
        customRequest={({ file, onSuccess, onError }) => {
          upload.mutate(file as File, {
            onSuccess: (data) => onSuccess?.(data),
            onError: (err) => onError?.(err),
          });
        }}
      >
        <p className="ant-upload-drag-icon">
          <InboxOutlined />
        </p>
        <p className="ant-upload-text">
          {starter ? "Chọn tệp zip để thay bộ khởi đầu" : "Chọn tệp zip của bộ khởi đầu"}
        </p>
        <p className="ant-upload-hint">Một tệp .zip, tối đa 10 MB.</p>
      </Upload.Dragger>
      <div role="status" className="text-sm">
        {upload.isPending && (
          <Space>
            <Spin size="small" indicator={<LoadingOutlined spin />} />
            Đang tải lên…
          </Space>
        )}
        {upload.isSuccess && (
          <span className="text-green-700">Đã tải lên “{upload.variables.name}”.</span>
        )}
      </div>
    </div>
  );
}
