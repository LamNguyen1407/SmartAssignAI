"use client";

import { UploadOutlined } from "@ant-design/icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Checkbox, Modal, Table, Upload } from "antd";
import { isAxiosError } from "axios";
import { useState } from "react";
import { BULK_SKIP_LABELS } from "@/const/assessment-labels";
import type { BulkSkipReason, BulkUploadResult } from "@/interface/assessment.interface";
import { getErrorMessage } from "@/lib/api-error";
import { uploadClassZip } from "@/services/assessment.service";
import { submissionKeys } from "@/services/submission.keys";

const CLASS_ZIP_MAX_BYTES = 20 * 1024 * 1024;
const TOO_LARGE = "Tệp zip tối đa 20 MB";

// Quick feedback only; the server reads the archive and decides.
function validateClassZip(file: File): string | null {
  if (!file.name.toLowerCase().endsWith(".zip")) return "Chỉ nhận tệp .zip.";
  return file.size > CLASS_ZIP_MAX_BYTES ? TOO_LARGE : null;
}

function uploadErrorText(err: unknown): string {
  if (isAxiosError(err)) {
    const status = err.response?.status;
    if (status === undefined || status >= 500) {
      return "Tải lên bị gián đoạn, một số bài có thể đã được tạo. Tải lại cùng tệp để tiếp tục, bài đã có sẽ không tạo lại.";
    }
    // The shared sentence of a 413 names the limit of the spec file.
    if (status === 413) return TOO_LARGE;
  }
  return getErrorMessage(err);
}

function UploadResult({ result }: { result: BulkUploadResult }) {
  return (
    <div className="flex flex-col gap-3">
      <Alert
        type={result.skipped.length > 0 ? "warning" : "success"}
        showIcon
        title={`Đã tạo ${result.created} bài mới, dùng lại ${result.reused} bài đã có.`}
        description={
          result.skipped.length > 0
            ? `${result.skipped.length} thư mục bị bỏ qua; sửa rồi tải lại cả tệp, bài đã có sẽ không tạo lại.`
            : undefined
        }
      />
      {result.skipped.length > 0 && (
        <Table
          size="small"
          // Long labels come shortened, so two folders can look the same.
          dataSource={result.skipped.map((row, key) => ({ ...row, key }))}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          scroll={{ x: 400 }}
          columns={[
            { title: "Thư mục", dataIndex: "label", className: "break-all" },
            {
              title: "Lý do",
              dataIndex: "reason",
              render: (reason: BulkSkipReason) => BULK_SKIP_LABELS[reason] ?? "Không rõ lý do",
            },
          ]}
        />
      )}
    </div>
  );
}

export function BulkUploadModal({
  assignmentId,
  open,
  onClose,
}: {
  assignmentId: string;
  open: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [llmReviewAllowed, setLlmReviewAllowed] = useState(false);

  const upload = useMutation({
    mutationFn: (zip: File) => uploadClassZip(assignmentId, zip, llmReviewAllowed),
    // Also after an error: part of the class may have been created.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: submissionKeys.list(assignmentId) }),
  });
  const error = problem ?? (upload.isError ? uploadErrorText(upload.error) : null);

  const pick = (next: File | null) => {
    setFile(next);
    setProblem(null);
    upload.reset();
  };

  return (
    <Modal
      title="Tải bài cả lớp lên"
      open={open}
      onCancel={() => {
        if (!upload.isPending) onClose();
      }}
      afterClose={() => {
        pick(null);
        setLlmReviewAllowed(false);
      }}
      footer={
        upload.isSuccess ? (
          <Button type="primary" onClick={onClose}>
            Xong
          </Button>
        ) : (
          <>
            <Button disabled={upload.isPending} onClick={onClose}>
              Huỷ
            </Button>
            <Button
              type="primary"
              disabled={!file}
              loading={upload.isPending}
              onClick={() => {
                if (file) upload.mutate(file);
              }}
            >
              Tải lên
            </Button>
          </>
        )
      }
    >
      {upload.isSuccess ? (
        <UploadResult result={upload.data} />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="m-0 text-gray-500">
            Một tệp .zip, tối đa 20 MB. Mỗi bài nằm trong một thư mục riêng ở gốc tệp zip; tên thư
            mục là tên hiển thị của bài. Bài tải lên cả lớp chỉ dùng cho báo cáo lớp, không công bố
            cho sinh viên.
          </p>
          <p className="m-0 text-gray-500">
            Nén các thư mục bài nộp, không nén thư mục bọc ngoài chúng. Tên tệp và thư mục không
            được có {"\\"}, : hay ký tự điều khiển.
          </p>
          <Upload
            accept=".zip"
            maxCount={1}
            disabled={upload.isPending}
            fileList={file ? [{ uid: "class-zip", name: file.name }] : []}
            beforeUpload={(next) => {
              const wrong = validateClassZip(next);
              pick(wrong ? null : next);
              setProblem(wrong);
              return false;
            }}
            onRemove={() => pick(null)}
          >
            <Button icon={<UploadOutlined />}>Chọn tệp</Button>
          </Upload>
          <div>
            <Checkbox
              checked={llmReviewAllowed}
              disabled={upload.isPending}
              onChange={(e) => setLlmReviewAllowed(e.target.checked)}
            >
              Tôi xác nhận có quyền cho mô hình ngôn ngữ đọc các bài này
            </Checkbox>
            <p className="m-0 mt-1 text-sm text-gray-500">
              Nếu không chọn thì hệ thống chỉ kiểm tra quy định, biên dịch, chạy test và phân tích
              tĩnh; các tiêu chí đọc code sẽ chưa có điểm.
            </p>
          </div>
          {error && <Alert type="error" showIcon title={error} />}
        </div>
      )}
    </Modal>
  );
}
