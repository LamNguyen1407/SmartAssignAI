"use client";

import { UploadOutlined } from "@ant-design/icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Modal, Upload } from "antd";
import { useState } from "react";
import type { TestGroupView } from "@/interface/testGroup.interface";
import { getErrorMessage } from "@/lib/api-error";
import { testGroupKeys } from "@/services/testGroup.keys";
import { replaceTestGroupFile } from "@/services/testGroup.service";
import { validateZipFile } from "./StarterUpload";
import { TestGroupZipGuide } from "./ZipGuide";

export function TestGroupFileModal({
  assignmentId,
  group,
  open,
  onClose,
  afterClose,
}: {
  assignmentId: string;
  group: TestGroupView;
  open: boolean;
  onClose: () => void;
  afterClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: testGroupKeys.list(assignmentId) });

  const replace = useMutation({
    mutationFn: (file: File) => replaceTestGroupFile(assignmentId, group.id, file),
    onMutate: () => setError(null),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
    onError: (err) => {
      setError(getErrorMessage(err));
      // The group may be gone already.
      void refresh();
    },
  });

  return (
    <Modal
      title={`Thay tệp của nhóm “${group.name}”`}
      open={open}
      onCancel={() => {
        if (!replace.isPending) onClose();
      }}
      afterClose={afterClose}
      footer={
        <Button disabled={replace.isPending} onClick={onClose}>
          Huỷ
        </Button>
      }
    >
      <TestGroupZipGuide kind={group.kind} />
      <p>
        Tệp đang dùng: <span className="break-all">{group.filename}</span>
      </p>
      <Upload
        accept=".zip"
        showUploadList={false}
        disabled={replace.isPending}
        beforeUpload={(file) => {
          const problem = validateZipFile(file);
          if (problem) setError(problem);
          else replace.mutate(file);
          return Upload.LIST_IGNORE;
        }}
      >
        <Button icon={<UploadOutlined />} loading={replace.isPending}>
          Chọn tệp mới và tải lên
        </Button>
      </Upload>
      {error && <Alert className="!mt-3" type="error" showIcon title={error} />}
    </Modal>
  );
}
