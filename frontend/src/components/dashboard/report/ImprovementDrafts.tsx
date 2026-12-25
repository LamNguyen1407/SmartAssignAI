"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Collapse, Empty, Input, Skeleton, Space, Tag } from "antd";
import { useState } from "react";
import { toast } from "react-toastify";
import { LlmConsentCard } from "@/components/chat/LlmConsentCard";
import { QueryErrorAlert } from "@/components/dashboard/QueryErrorAlert";
import type { ImprovementDraftView } from "@/interface/report.interface";
import { API_ERROR_MESSAGES, getErrorCode, getErrorMessage } from "@/lib/api-error";
import { formatDateTime } from "@/lib/date";
import { draftStatusLabel } from "@/lib/report-format";
import { consentKeys } from "@/services/consent.service";
import { draftsQueryOptions, outcomeReportQueryOptions, reportKeys } from "@/services/report.keys";
import { createDraft, updateDraft } from "@/services/report.service";

// The server decides (`class_too_small`); this only avoids a request that must fail.
const MIN_STUDENTS = 5;
const MAX_EDITED_LENGTH = 20_000;

// The text comes from a model: it is shown as it is, never as HTML or Markdown.
function DraftText({ children }: { children: string }) {
  return (
    <pre className="m-0 w-full whitespace-pre-wrap wrap-anywhere rounded-lg bg-gray-50 p-3 font-sans">
      {children}
    </pre>
  );
}

const currentText = (draft: ImprovementDraftView) => draft.editedText ?? draft.aiText;

function DraftEditor({
  assignmentId,
  draft,
}: {
  assignmentId: string;
  draft: ImprovementDraftView;
}) {
  const queryClient = useQueryClient();
  const current = currentText(draft);
  // The text that the typing started from, and what was typed; null means untouched.
  const [base, setBase] = useState(current);
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? current;
  const [showOriginal, setShowOriginal] = useState(false);
  const edited = text.trim();
  // Nothing of the lecturer is at stake, or this is their own text coming back.
  if (base !== current && (typed === null || edited === current.trim())) {
    setBase(current);
    setTyped(null);
  }
  const changedElsewhere = base !== current;

  const save = useMutation({
    // C3 has no revision, so the list is read again first: a colleague may have saved meanwhile.
    mutationFn: async () => {
      const latest = await queryClient.fetchQuery(draftsQueryOptions(assignmentId));
      const stored = latest.find(({ id }) => id === draft.id);
      if (stored && currentText(stored) !== base) return null;
      return updateDraft(assignmentId, draft.id, edited);
    },
    onSuccess: (saved) => {
      if (saved === null) return; // the new list shows the conflict
      toast.success("Đã lưu bản sửa");
      return queryClient.invalidateQueries({ queryKey: reportKeys.drafts(assignmentId) });
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  });

  return (
    <div className="flex flex-col items-start gap-3">
      <span className="text-sm text-gray-500">
        Model {draft.model} · prompt {draft.promptVersion}
      </span>
      <DraftText>{current}</DraftText>
      {draft.editedText !== null && (
        <Button
          size="small"
          aria-expanded={showOriginal}
          onClick={() => setShowOriginal((shown) => !shown)}
        >
          {showOriginal ? "Ẩn bản AI gốc" : "Xem bản AI gốc"}
        </Button>
      )}
      {draft.editedText !== null && showOriginal && <DraftText>{draft.aiText}</DraftText>}
      <Input.TextArea
        aria-label="Bản sửa của giảng viên"
        autoSize={{ minRows: 4, maxRows: 16 }}
        maxLength={MAX_EDITED_LENGTH}
        value={text}
        disabled={save.isPending}
        onChange={(e) => setTyped(e.target.value)}
      />
      {changedElsewhere && (
        <Alert
          type="warning"
          showIcon
          title="Bản nháp đã được sửa ở nơi khác sau khi bạn bắt đầu sửa."
          // Not in `action`: beside the buttons a phone leaves a few letters per line.
          description={
            <Space orientation="vertical">
              “Nạp lại” bỏ chữ bạn vừa gõ và lấy bản mới ở trên. “Giữ bản của tôi” cho phép lưu bản
              này đè lên bản mới.
              <Space wrap>
                <Button size="small" disabled={save.isPending} onClick={() => setTyped(null)}>
                  Nạp lại
                </Button>
                <Button size="small" disabled={save.isPending} onClick={() => setBase(current)}>
                  Giữ bản của tôi
                </Button>
              </Space>
            </Space>
          }
        />
      )}
      <Button
        type="primary"
        loading={save.isPending}
        // An unchanged text must not be labelled as edited by the lecturer.
        disabled={
          edited === "" || edited === current.trim() || changedElsewhere || save.isPending
        }
        onClick={() => save.mutate()}
      >
        Lưu bản sửa
      </Button>
    </div>
  );
}

const consentRequired = (err: unknown) => getErrorCode(err) === "llm_consent_required";

export function ImprovementDrafts({ assignmentId }: { assignmentId: string }) {
  const queryClient = useQueryClient();
  const outcomes = useQuery(outcomeReportQueryOptions(assignmentId, false));
  const drafts = useQuery(draftsQueryOptions(assignmentId));
  const [openKeys, setOpenKeys] = useState<string[]>();

  const create = useMutation({
    mutationFn: () => createDraft(assignmentId),
    onSuccess: (created) => {
      toast.success("Đã tạo nháp gợi ý");
      setOpenKeys([created.id]);
    },
    onError: (err) => {
      if (!consentRequired(err)) toast.error(getErrorMessage(err));
    },
    // On an error too: the server may have stored a draft whose answer was lost, and the button
    // waits for the list so that the next click does not pay for a second one.
    onSettled: () => queryClient.invalidateQueries({ queryKey: reportKeys.drafts(assignmentId) }),
  });

  const renderCreate = () => {
    if (outcomes.isPending) return <Skeleton.Button active />;
    if (outcomes.isError) {
      return <QueryErrorAlert error={outcomes.error} onRetry={() => void outcomes.refetch()} />;
    }
    if (outcomes.data.basis.studentCount < MIN_STUDENTS) {
      return (
        <Alert
          type="info"
          showIcon
          title="Ít hơn 5 bài: số liệu có thể chỉ ra từng sinh viên"
          description={API_ERROR_MESSAGES.class_too_small}
        />
      );
    }
    if (consentRequired(create.error)) {
      return (
        <LlmConsentCard
          onAccepted={() => {
            create.reset();
            void queryClient.invalidateQueries({ queryKey: consentKeys.llm() });
          }}
        />
      );
    }
    return (
      <Button
        type="primary"
        className="self-start"
        loading={create.isPending}
        disabled={create.isPending}
        onClick={() => create.mutate()}
      >
        Tạo nháp gợi ý
      </Button>
    );
  };

  const renderDrafts = () => {
    if (drafts.isPending) return <Skeleton active />;
    // A failed refresh keeps the list: an editor may hold unsaved text.
    if (drafts.isError && !drafts.data) {
      return <QueryErrorAlert error={drafts.error} onRetry={() => void drafts.refetch()} />;
    }
    if (drafts.data.length === 0) return <Empty description="Chưa có nháp nào" />;
    return (
      <Collapse
        // The newest draft comes first and is open until the lecturer chooses.
        activeKey={openKeys ?? [drafts.data[0].id]}
        onChange={setOpenKeys}
        items={drafts.data.map((draft) => ({
          key: draft.id,
          label: (
            <span className="flex flex-wrap items-center gap-2">
              <Tag color={draft.status === "edited" ? "blue" : "orange"} className="!whitespace-normal">
                {draftStatusLabel(draft)}
              </Tag>
              {formatDateTime(draft.createdAt)}
            </span>
          ),
          children: <DraftEditor assignmentId={assignmentId} draft={draft} />,
        }))}
      />
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {renderCreate()}
      {renderDrafts()}
    </div>
  );
}
