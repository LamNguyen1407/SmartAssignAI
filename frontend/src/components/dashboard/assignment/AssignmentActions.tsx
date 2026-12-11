"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Space } from "antd";
import type { AssignmentStatus, AssignmentView } from "@/interface/assignment.interface";
import { getErrorMessage } from "@/lib/api-error";
import { assignmentKeys } from "@/services/assignment.keys";
import { updateAssignment } from "@/services/assignment.service";

export function AssignmentActions({ assignment }: { assignment: AssignmentView }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (status: AssignmentStatus) => updateAssignment(assignment.id, { status }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: assignmentKeys.all }),
  });
  const noSpec = assignment.currentSpecId === null;

  return (
    <div className="flex flex-col gap-2">
      <Space>
        <Button
          type="primary"
          disabled={noSpec || assignment.status === "open" || change.isPending}
          onClick={() => change.mutate("open")}
        >
          Mở cho sinh viên
        </Button>
        <Button
          disabled={assignment.status === "archived" || change.isPending}
          onClick={() => change.mutate("archived")}
        >
          Lưu trữ
        </Button>
      </Space>
      {noSpec && (
        <span className="text-sm text-gray-500">Cần xác nhận một phiên bản đề trước khi mở.</span>
      )}
      {change.isError && <Alert type="error" showIcon message={getErrorMessage(change.error)} />}
    </div>
  );
}
