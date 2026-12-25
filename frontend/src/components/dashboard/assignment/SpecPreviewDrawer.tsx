"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Descriptions, Drawer, List, Modal, Select, Spin } from "antd";
import { useState } from "react";
import { describeIngestCode } from "@/const/ingest-codes";
import type { SpecVersionDetail } from "@/interface/assignment.interface";
import { getErrorMessage } from "@/lib/api-error";
import { charCount } from "@/lib/text-length";
import {
  assignmentKeys,
  specDiffQueryOptions,
  specVersionQueryOptions,
} from "@/services/assignment.keys";
import { confirmSpecVersion, withdrawChangeSummary } from "@/services/assignment.service";
import { CHANGE_SUMMARY_MAX, SpecVersionDiff } from "./SpecVersionDiff";

// K7: the response's protectedIdentifiers when not empty, else the suggestions.
function initialIdentifiers(d: SpecVersionDetail): string[] {
  return d.protectedIdentifiers.length > 0
    ? d.protectedIdentifiers
    : (d.ingestSummary?.suggestedProtectedIdentifiers ?? []);
}

// What the lecturer should know after confirming:
// `reopen`: the assignment is not open, and students are told when it opens (C12);
// `summary`: only the summary of the current version changed, and sent notices do not get it (C11).
export type ConfirmNotice = "reopen" | "summary";

function PreviewBody({
  assignmentId,
  currentSpecId,
  detail,
  onConfirmed,
  onClose,
}: {
  assignmentId: string;
  currentSpecId: string | null;
  detail: SpecVersionDetail;
  onConfirmed: (notice: ConfirmNotice | null) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [identifiers, setIdentifiers] = useState(() => initialIdentifiers(detail));
  const summary = detail.ingestSummary;
  // null: not edited, so the draft of the diff stands.
  const [editedChanges, setEditedChanges] = useState<string | null>(null);
  const diff = useQuery(specDiffQueryOptions(assignmentId, detail.documentId));
  const changes = editedChanges ?? diff.data?.changeSummary?.text ?? "";
  // Only what the lecturer can see in the box is confirmed.
  const hasChangesBox = diff.data?.state === "ready" || diff.data?.state === "unavailable";
  const changeSummary = hasChangesBox ? changes.trim() : "";

  // Nobody is told about the first spec of an assignment, so no notice can wait for it.
  const isFirstSpec =
    currentSpecId === null || (detail.isCurrent && diff.data?.state === "none");

  const confirm = useMutation({
    mutationFn: () =>
      changeSummary
        ? confirmSpecVersion(assignmentId, detail.documentId, identifiers, changeSummary)
        : confirmSpecVersion(assignmentId, detail.documentId, identifiers),
    onSuccess: async (assignment) => {
      if (isFirstSpec) onConfirmed(null);
      else if (detail.isCurrent) onConfirmed(changeSummary ? "summary" : null);
      else onConfirmed(assignment.status === "open" ? null : "reopen");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: assignmentKeys.all }),
      ]);
      onClose();
    },
  });

  const withdraw = useMutation({
    mutationFn: () => withdrawChangeSummary(assignmentId, detail.documentId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: assignmentKeys.all });
      // Shows the withdrawn text as the draft again, unless something else was typed.
      setEditedChanges((typed) => (typed?.trim() ? typed : null));
    },
  });
  const confirmWithdraw = () =>
    Modal.confirm({
      title: "Rút tóm tắt đã gửi?",
      content: "Sinh viên sẽ không còn thấy tóm tắt này, kể cả trong thông báo đã nhận. Tóm tắt bạn xác nhận sau đó không được đưa vào các thông báo này.",
      okText: "Rút tóm tắt",
      okButtonProps: { danger: true },
      cancelText: "Huỷ",
      onOk: () => withdraw.mutate(),
    });

  return (
    <div className="flex flex-col gap-4">
      <Descriptions column={1} size="small">
        <Descriptions.Item label="Tệp">{detail.filename}</Descriptions.Item>
        {summary && (
          <Descriptions.Item label="Độ dài đề">
            {summary.specTokens} token (ước lượng)
          </Descriptions.Item>
        )}
      </Descriptions>

      {detail.ingestWarnings.map((w) => (
        <Alert key={w.code} type="warning" showIcon message={describeIngestCode("warning", w.code)} />
      ))}

      {summary && (
        <List
          size="small"
          header="Dàn ý đã nhận diện"
          bordered
          dataSource={summary.outline}
          renderItem={(o) => (
            <List.Item>
              <span className="mr-3 font-mono text-xs text-gray-500">{o.ref}</span>
              <span>
                {o.sectionPath.join(" › ") || "(không có tiêu đề)"}
                {o.page != null ? ` — trang ${o.page}` : ""}
              </span>
            </List.Item>
          )}
        />
      )}

      <div className="flex flex-col gap-1">
        <label htmlFor="protected-identifiers" className="text-sm font-medium">
          Định danh được bảo vệ (trợ lý không viết code thay cho các tên này)
        </label>
        <Select
          id="protected-identifiers"
          mode="tags"
          value={identifiers}
          onChange={setIdentifiers}
          tokenSeparators={[",", " "]}
          open={false}
          placeholder="Nhập tên hàm hoặc lớp rồi Enter"
        />
      </div>

      <SpecVersionDiff
        assignmentId={assignmentId}
        documentId={detail.documentId}
        value={changes}
        onChange={setEditedChanges}
        onWithdraw={confirmWithdraw}
        withdrawDisabled={confirm.isPending}
        withdrawing={withdraw.isPending}
      />

      {withdraw.isError && (
        <Alert type="error" showIcon message={getErrorMessage(withdraw.error)} />
      )}
      {confirm.isError && <Alert type="error" showIcon message={getErrorMessage(confirm.error)} />}

      <Button
        type="primary"
        loading={confirm.isPending}
        disabled={
          detail.ingestStatus !== "ready" ||
          charCount(changeSummary) > CHANGE_SUMMARY_MAX ||
          withdraw.isPending
        }
        onClick={() => confirm.mutate()}
      >
        Xác nhận phiên bản này
      </Button>
    </div>
  );
}

export function SpecPreviewDrawer({
  assignmentId,
  currentSpecId,
  documentId,
  onConfirmed,
  onClose,
}: {
  assignmentId: string;
  currentSpecId: string | null;
  documentId: string | null;
  onConfirmed: (notice: ConfirmNotice | null) => void;
  onClose: () => void;
}) {
  const detail = useQuery({
    ...specVersionQueryOptions(assignmentId, documentId ?? ""),
    enabled: documentId !== null,
  });

  return (
    <Drawer open={documentId !== null} onClose={onClose} width={560} title="Xem trước phiên bản đề">
      {detail.isPending && <Spin />}
      {detail.isError && !detail.data && (
        <Alert
          type="error"
          showIcon
          message={getErrorMessage(detail.error)}
          action={
            <Button size="small" onClick={() => void detail.refetch()}>
              Thử lại
            </Button>
          }
        />
      )}
      {/* Also after a failed refresh: the box may hold typed text. */}
      {detail.data && (
        // key: a different version re-seeds the identifier box
        <PreviewBody
          key={detail.data.documentId}
          assignmentId={assignmentId}
          currentSpecId={currentSpecId}
          detail={detail.data}
          onConfirmed={onConfirmed}
          onClose={onClose}
        />
      )}
    </Drawer>
  );
}
