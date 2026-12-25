"use client";

import { InboxOutlined, LoadingOutlined } from "@ant-design/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Radio, Space, Spin, Upload } from "antd";
import { useState } from "react";
import { LlmConsentCard } from "@/components/chat/LlmConsentCard";
import { ApiError, API_ERROR_MESSAGES, getErrorMessage } from "@/lib/api-error";
import { assignmentKeys } from "@/services/assignment.keys";
import { uploadSpecVersion } from "@/services/assignment.service";
import { consentKeys, llmConsentQueryOptions } from "@/services/consent.service";

export const SPEC_UPLOAD_NOTICE_VI =
  "Nội dung đề được gửi tới Google Gemini (gói miễn phí) để lập chỉ mục và trả lời sinh viên; Google có thể dùng dữ liệu gói miễn phí để cải thiện sản phẩm. Không tải đề có thông tin cá nhân hoặc tài liệu bạn không có quyền chia sẻ.";

const MAX_BYTES = 10_485_760; // G13: 10 MiB
const ALLOWED = [".pdf", ".docx", ".md", ".txt"];

// G13: quick feedback only; the server still decides (415/413).
export function validateSpecFile(file: File): string | null {
  const name = file.name.toLowerCase();
  if (!ALLOWED.some((ext) => name.endsWith(ext))) {
    return "Chỉ nhận tệp PDF, DOCX, MD hoặc TXT.";
  }
  if (file.size > MAX_BYTES) return "Tệp lớn hơn 10 MB; hãy rút gọn hoặc tách tệp.";
  return null;
}

function consentRequired(err: unknown): boolean {
  return (
    (err instanceof ApiError && err.code === "llm_consent_required") ||
    getErrorMessage(err) === API_ERROR_MESSAGES.llm_consent_required
  );
}

export function SpecUpload({ assignmentId }: { assignmentId: string }) {
  const queryClient = useQueryClient();
  const consent = useQuery(llmConsentQueryOptions());
  const [language, setLanguage] = useState<"vi" | "en">("vi");
  const [error, setError] = useState<string | null>(null);

  const upload = useMutation({
    mutationFn: (file: File) => uploadSpecVersion(assignmentId, file, language),
    onSuccess: () => {
      setError(null);
      return queryClient.invalidateQueries({ queryKey: assignmentKeys.specVersions(assignmentId) });
    },
    onError: (err) => {
      if (consentRequired(err)) {
        void queryClient.invalidateQueries({ queryKey: consentKeys.llm() });
      }
      setError(getErrorMessage(err));
    },
  });

  let body;
  if (consent.isPending) {
    body = null;
  } else if (consent.isError) {
    body = (
      <Alert
        type="error"
        showIcon
        message={getErrorMessage(consent.error)}
        action={
          <Button size="small" onClick={() => void consent.refetch()}>
            Thử lại
          </Button>
        }
      />
    );
  } else if (consent.data.consentedAt === null) {
    body = (
      <LlmConsentCard
        onAccepted={() => void queryClient.invalidateQueries({ queryKey: consentKeys.llm() })}
      />
    );
  } else {
    body = (
      <Space direction="vertical" className="w-full">
        <Radio.Group value={language} onChange={(e) => setLanguage(e.target.value)}>
          <Radio value="vi">Tiếng Việt</Radio>
          <Radio value="en">English</Radio>
        </Radio.Group>
        <Upload.Dragger
          accept={ALLOWED.join(",")}
          multiple={false}
          showUploadList={false}
          disabled={upload.isPending}
          beforeUpload={(file) => {
            upload.reset(); // the message about the file before
            const problem = validateSpecFile(file);
            if (problem) {
              setError(problem);
              return Upload.LIST_IGNORE;
            }
            return true;
          }}
          customRequest={({ file, onSuccess, onError }) => {
            upload.mutate(file as File, {
              onSuccess: (data) => onSuccess?.(data),
              onError: (err) => onError?.(err as Error),
            });
          }}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined />
          </p>
          <p className="ant-upload-text">Chọn tệp đề</p>
          <p className="ant-upload-hint">PDF, DOCX, MD hoặc TXT, tối đa 10 MB.</p>
        </Upload.Dragger>
        <div role="status" className="text-sm">
          {upload.isPending && (
            <Space>
              <Spin size="small" indicator={<LoadingOutlined spin />} />
              Đang tải lên…
            </Space>
          )}
          {upload.isSuccess && (
            <span className="text-green-700">
              Đã tải lên “{upload.variables.name}”. Trạng thái nạp đề hiện ở bảng bên dưới.
            </span>
          )}
        </div>
      </Space>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Alert type="info" showIcon message={SPEC_UPLOAD_NOTICE_VI} />
      <p className="m-0 text-sm text-gray-500">
        Mỗi phiên bản chỉ có một file chính; bản dịch chưa được hỗ trợ.
      </p>
      {error && <Alert type="error" showIcon message={error} />}
      {body}
    </div>
  );
}
