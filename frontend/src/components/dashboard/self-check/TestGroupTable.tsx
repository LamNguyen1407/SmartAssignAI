"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Modal, Space, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useState } from "react";
import type {
  TestGroupCompare,
  TestGroupKind,
  TestGroupView,
} from "@/interface/testGroup.interface";
import { getErrorMessage } from "@/lib/api-error";
import { testGroupKeys, testGroupsQueryOptions } from "@/services/testGroup.keys";
import { deleteTestGroup } from "@/services/testGroup.service";
import { TestGroupFileModal } from "./TestGroupFileModal";
import { COMPARE_LABELS, KIND_LABELS, TestGroupFormModal } from "./TestGroupFormModal";

export function TestGroupTable({ assignmentId }: { assignmentId: string }) {
  const queryClient = useQueryClient();
  const groups = useQuery(testGroupsQueryOptions(assignmentId));
  const [error, setError] = useState<string | null>(null);
  // Kept after closing until the closing animation ends.
  const [formTarget, setFormTarget] = useState<{ group: TestGroupView | null } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [fileTarget, setFileTarget] = useState<TestGroupView | null>(null);
  const [fileOpen, setFileOpen] = useState(false);
  const openForm = (group: TestGroupView | null) => {
    setError(null);
    setFormTarget({ group });
    setFormOpen(true);
  };
  const openFile = (group: TestGroupView) => {
    setError(null);
    setFileTarget(group);
    setFileOpen(true);
  };

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: testGroupKeys.list(assignmentId) });
  const remove = useMutation({
    mutationFn: (groupId: string) => deleteTestGroup(assignmentId, groupId),
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (err) => {
      setError(getErrorMessage(err));
      // The group may be gone already.
      void refresh();
    },
  });
  const busy = remove.isPending;

  const confirmDelete = (group: TestGroupView) =>
    Modal.confirm({
      title: `Xoá nhóm “${group.name}”?`,
      content:
        group.visibility === "hidden"
          ? "Các bài nộp đánh giá sau sẽ không chạy nhóm test này."
          : "Các lượt tự kiểm tra sau sẽ không chạy nhóm test này.",
      okText: "Xoá",
      okButtonProps: { danger: true },
      cancelText: "Huỷ",
      // Not returned: the dialog closes and the table shows progress and errors.
      onOk: () => {
        remove.mutate(group.id);
      },
    });

  const columns: ColumnsType<TestGroupView> = [
    {
      title: "Tên",
      dataIndex: "name",
      render: (name: string, group) => (
        <div className="flex flex-col items-start gap-1">
          <span>{name}</span>
          {group.visibility === "hidden" && <Tag color="purple">Ẩn, sinh viên không thấy</Tag>}
        </div>
      ),
    },
    {
      title: "Loại",
      dataIndex: "kind",
      render: (kind: TestGroupKind) => KIND_LABELS[kind],
    },
    {
      title: "Cách so",
      dataIndex: "compare",
      render: (compare: TestGroupCompare) => COMPARE_LABELS[compare],
    },
    {
      title: "Lệnh đang áp dụng",
      dataIndex: "effectiveCompileCommand",
      render: (command: string | null) =>
        command ? <code className="text-xs break-words">{command}</code> : "Chưa có",
    },
    {
      title: "Số case",
      dataIndex: "caseNames",
      width: 70,
      render: (names: string[]) => names.length,
    },
    { title: "Tệp", dataIndex: "filename" },
    {
      title: "",
      key: "actions",
      width: 110,
      render: (_: unknown, group) => (
        <Space orientation="vertical">
          <Button size="small" disabled={busy} onClick={() => openForm(group)}>
            Sửa
          </Button>
          <Button size="small" disabled={busy} onClick={() => openFile(group)}>
            Thay tệp
          </Button>
          <Button
            size="small"
            danger
            disabled={busy}
            loading={remove.isPending && remove.variables === group.id}
            onClick={() => confirmDelete(group)}
          >
            Xoá
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button type="primary" onClick={() => openForm(null)}>
          Thêm nhóm test
        </Button>
      </div>
      {error && <Alert type="error" showIcon title={error} />}
      {groups.isError && (
        <Alert
          type="error"
          showIcon
          title={getErrorMessage(groups.error)}
          action={
            <Button size="small" onClick={() => void groups.refetch()}>
              Thử lại
            </Button>
          }
        />
      )}
      {!groups.isLoadingError && (
        <Table
          rowKey="id"
          columns={columns}
          dataSource={groups.data ?? []}
          loading={groups.isPending}
          pagination={false}
          scroll={{ x: 860 }}
          expandable={{
            expandedRowRender: (group) => (
              <div className="flex flex-wrap gap-1">
                {group.caseNames.map((name) => (
                  <Tag key={name}>{name}</Tag>
                ))}
              </div>
            ),
          }}
          locale={{
            // antd shows emptyText under the spinner when dataSource is [], so hide it while loading.
            emptyText: groups.isPending ? null : "Chưa có nhóm test nào.",
            expand: "Xem tên case",
            collapse: "Ẩn tên case",
          }}
        />
      )}
      {fileTarget && (
        <TestGroupFileModal
          key={fileTarget.id}
          assignmentId={assignmentId}
          group={fileTarget}
          open={fileOpen}
          onClose={() => setFileOpen(false)}
          afterClose={() => setFileTarget(null)}
        />
      )}
      {formTarget && (
        <TestGroupFormModal
          key={formTarget.group?.id ?? "new"}
          assignmentId={assignmentId}
          group={formTarget.group}
          open={formOpen}
          onClose={() => setFormOpen(false)}
          afterClose={() => setFormTarget(null)}
        />
      )}
    </div>
  );
}
