"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Card, Tag, Tooltip, Typography } from "antd";
import { useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import Swal from "sweetalert2";
import { SOURCE_LABELS } from "@/const/assessment-labels";
import type { AssessmentView } from "@/interface/assessment.interface";
import { getErrorCode, getErrorMessage } from "@/lib/api-error";
import { assessmentStatusLabel, formatAttainment } from "@/lib/assessment";
import {
  buildAssessmentPatch,
  criterionDraft,
  mergeDraftsAfterReload,
  mergeSuggestionDraftsAfterReload,
  missingEvidence,
  reviewActions,
  unsavedAfterReload,
  type CriterionDrafts,
  type MissingEvidence,
  type SuggestionDrafts,
} from "@/lib/assessmentPatch";
import { formatDateTime } from "@/lib/date";
import { assessmentKeys, assessmentQueryOptions } from "@/services/assessment.keys";
import {
  patchAssessment,
  releaseAssessment,
  reviewAssessment,
  withdrawAssessment,
} from "@/services/assessment.service";
import { submissionKeys } from "@/services/submission.keys";
import { CodeDrawer, type CodeTarget } from "./CodeDrawer";
import { CriterionReviewCard } from "./CriterionReviewCard";
import { OutcomeTable } from "./OutcomeTable";
import { ReviewNotices } from "./ReviewNotices";
import { SuggestionsEditor } from "./SuggestionsEditor";

const STATUS_COLORS = { draft: "default", reviewed: "blue", released: "green" } as const;
const SAVE_FIRST = "Lưu thay đổi trước";

// The page shows an old state: someone else edited, released or withdrew meanwhile.
const OUTDATED_CODES = new Set([
  "assessment_conflict",
  "assessment_released",
  "assessment_not_released",
  "assessment_not_reviewed",
]);

// The titles and details are not ours, so the dialogs get text, never HTML.
async function confirmed(title: string, text: string, confirmButtonText: string) {
  const answer = await Swal.fire({
    title,
    text,
    icon: "warning",
    showCancelButton: true,
    cancelButtonText: "Huỷ",
    focusCancel: true, // a second Enter must not answer the question
    confirmButtonText,
    customClass: { htmlContainer: "whitespace-pre-line" },
  });
  return answer.isConfirmed;
}

function releaseText(missing: MissingEvidence[]): string {
  const question = "Sinh viên sẽ thấy báo cáo. Muốn sửa sau đó thì phải rút lại.";
  if (missing.length === 0) return question;
  const lines = missing.map(({ code, title, details }) =>
    [`• ${code} · ${title}`, ...details.map((d) => `   ${d}`)].join("\n"),
  );
  return `${question}\n\nCác tiêu chí sau chưa đủ bằng chứng:\n${lines.join("\n")}`;
}

// `done`: the action worked; the button that was pressed is now disabled or gone.
interface Notice {
  title: string;
  description?: string;
  done?: boolean;
}

// `view` is the version the page opened with. The panel then keeps the version its
// drafts started from and replaces it only with the answer of an action or, after a
// 409, with a merged reload: a newer version taken in silently would let a save undo
// someone else's change.
export function AssessmentReviewPanel({ view: opened }: { view: AssessmentView }) {
  const queryClient = useQueryClient();
  const [view, setView] = useState(opened);
  const [drafts, setDrafts] = useState<CriterionDrafts>({});
  const [suggestionDrafts, setSuggestionDrafts] = useState<SuggestionDrafts>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  // Texts of the lecturer that a conflict took out of the form, until they say it can go.
  const [dropped, setDropped] = useState<{ where: string; text: string }[]>([]);
  const statusRef = useRef<HTMLDivElement>(null);
  const [code, setCode] = useState<CodeTarget | null>(null);
  const saving = useRef(false); // blocks a second save before the disabled state renders

  const patch = buildAssessmentPatch(view, drafts, suggestionDrafts);
  const actions = reviewActions(view);
  const missing = missingEvidence(view);

  // The pressed button lost the focus. "Lưu" is at the other end of the page: only a
  // conflict, which may have taken typed text away, is worth scrolling to.
  useEffect(() => {
    if (notice) statusRef.current?.focus({ preventScroll: notice.done });
  }, [notice]);

  // The box of dropped texts holds their only copy.
  const hasUnsaved = patch !== null || dropped.length > 0;
  useEffect(() => {
    if (!hasUnsaved) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [hasUnsaved]);

  // "Đã lưu" is no longer true once something else is edited.
  const shownNotice = notice?.done && patch ? null : notice;

  const show = (next: AssessmentView) => {
    setView(next);
    queryClient.setQueryData(assessmentKeys.detail(next.id), next);
  };

  const reloadAndMerge = async (reason: string) => {
    const latest = await queryClient.fetchQuery({
      ...assessmentQueryOptions(view.id),
      staleTime: 0,
    });
    const kept = mergeDraftsAfterReload(view, latest, drafts);
    const keptSuggestions = mergeSuggestionDraftsAfterReload(view, latest, suggestionDrafts);
    const unsaved = patch && unsavedAfterReload(patch, latest);
    const lost = [
      ...(unsaved?.criteria ?? [])
        .filter((c) => !(c.code in kept))
        .map((c) => ({
          where: c.code,
          text: c.lecturerComment,
          saved: latest.criteria.find(({ code }) => code === c.code)?.lecturerComment,
        })),
      ...(unsaved?.suggestions ?? [])
        .filter((s) => !(s.index in keptSuggestions))
        .map((s) => ({
          where: `gợi ý ${s.index + 1}`,
          text: s.lecturerText,
          saved: latest.suggestions[s.index]?.lecturerText,
        })),
    ];
    const lostTexts = lost.flatMap(({ where, text, saved }) =>
      text && text !== saved ? [{ where, text }] : [],
    );
    const unsavedInReleased =
      latest.status === "released" &&
      buildAssessmentPatch(latest, kept, keptSuggestions) !== null;
    const description = [
      lost.length > 0 &&
        `Phần bạn đang sửa ở ${lost.map(({ where }) => where).join(", ")} đã bị bỏ vì giá trị ở đó vừa đổi. Các chỗ khác còn nguyên.`,
      unsavedInReleased &&
        "Phần bạn đang sửa chưa được lưu và không có trong báo cáo đã công bố.",
    ]
      .filter(Boolean)
      .join(" ");
    setDrafts(kept);
    setSuggestionDrafts(keptSuggestions);
    setDropped((all) => [...all, ...lostTexts]);
    show(latest);
    const alreadySaved = unsaved?.criteria.length === 0 && unsaved.suggestions.length === 0;
    setNotice({
      title: alreadySaved ? "Phần bạn sửa đã được lưu, trang đã tải lại bản mới nhất" : reason,
      description: description || undefined,
    });
  };

  const act = useMutation({
    mutationFn: (request: () => Promise<AssessmentView>) => request(),
    onMutate: () => setNotice(null),
    onSuccess: (next) => {
      show(next);
      void queryClient.invalidateQueries({ queryKey: submissionKeys.list(next.assignmentId) });
    },
    onError: async (err) => {
      if (!OUTDATED_CODES.has(getErrorCode(err) ?? "")) {
        toast.error(getErrorMessage(err));
        return;
      }
      try {
        await reloadAndMerge(getErrorMessage(err));
      } catch (reloadError) {
        toast.error(getErrorMessage(reloadError));
      }
    },
    onSettled: () => {
      saving.current = false;
    },
  });

  const save = () => {
    if (!patch || saving.current) return;
    saving.current = true;
    act.mutate(() => patchAssessment(view.id, patch), {
      onSuccess: (saved) => {
        setDrafts({});
        setSuggestionDrafts({});
        setNotice({
          title: "Đã lưu",
          description:
            view.status === "reviewed" && saved.status === "draft"
              ? "Bản đánh giá trở về nháp, cần duyệt lại"
              : undefined,
          done: true,
        });
      },
    });
  };
  const change = (request: () => Promise<AssessmentView>, title: string) =>
    act.mutate(request, { onSuccess: () => setNotice({ title, done: true }) });
  const release = async () => {
    if (await confirmed("Công bố báo cáo?", releaseText(missing), "Công bố báo cáo")) {
      change(() => releaseAssessment(view.id, view.revision), "Đã công bố");
    }
  };
  const withdraw = async () => {
    const text = "Sinh viên sẽ không còn thấy báo cáo cho tới khi bạn công bố lại.";
    if (await confirmed("Rút lại công bố?", text, "Rút lại")) {
      change(() => withdrawAssessment(view.id, view.revision), "Đã rút lại");
    }
  };

  const busy = act.isPending;
  const disabled = !actions.canEdit || busy;
  const hint = patch && actions.canEdit ? SAVE_FIRST : actions.releaseHint;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-2">
            <Typography.Title level={3} className="!m-0 break-words">
              {view.studentLabel ?? "Không có tên"}
            </Typography.Title>
            <div className="flex flex-wrap items-center gap-2">
              <Tag color={STATUS_COLORS[view.status]}>{assessmentStatusLabel(view.status)}</Tag>
              <span className="text-gray-500">Nguồn: {SOURCE_LABELS[view.source]}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-gray-500">Tệp đã nộp:</span>
              {view.files.map(({ name }) => (
                <Button
                  key={name}
                  type="link"
                  className="!h-auto !p-0 break-all !whitespace-normal"
                  onClick={() => setCode({ file: name })}
                >
                  {name}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!actions.canReview || patch !== null || busy}
                onClick={() =>
                  change(() => reviewAssessment(view.id, view.revision), "Đã duyệt")
                }
              >
                Đánh dấu đã duyệt
              </Button>
              <Tooltip title={hint}>
                {/* A disabled button gives the tooltip no pointer events. */}
                <span>
                  <Button
                    type="primary"
                    disabled={!actions.canRelease || patch !== null || busy}
                    onClick={() => void release()}
                  >
                    Công bố
                  </Button>
                </span>
              </Tooltip>
              {actions.canWithdraw && (
                <Button danger disabled={busy} onClick={() => void withdraw()}>
                  Rút lại công bố
                </Button>
              )}
            </div>
            {hint && <span className="text-sm text-gray-500">{hint}</span>}
          </div>
        </div>
      </Card>

      <div
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className="rounded-lg outline-none empty:hidden scroll-mt-24 focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        {shownNotice && (
          <Alert
            type={shownNotice.done && !shownNotice.description ? "success" : "warning"}
            showIcon
            title={shownNotice.title}
            description={shownNotice.description}
          />
        )}
      </div>
      {dropped.length > 0 && (
        <Alert
          type="warning"
          showIcon
          title="Chữ của bạn chưa được lưu. Chép lại phần còn cần."
          description={
            <div className="flex flex-col items-start gap-2">
              {dropped.map(({ where, text }, i) => (
                <div key={i} className="w-full">
                  <p className="m-0">Phần bạn đã viết ở {where}:</p>
                  <pre className="m-0 max-h-60 overflow-auto font-sans wrap-anywhere whitespace-pre-wrap">
                    {text}
                  </pre>
                </div>
              ))}
              <Button size="small" onClick={() => setDropped([])}>
                Bỏ chữ này
              </Button>
            </div>
          }
        />
      )}
      <ReviewNotices view={view} />

      <Card
        title="Mức đạt chuẩn đầu ra"
        extra={`Ngưỡng ${formatAttainment(view.outcomeThreshold)}`}
      >
        <OutcomeTable outcomes={view.outcomes} />
        {patch && (
          <p className="m-0 mt-2 text-sm text-gray-500">Mức đạt được tính lại sau khi lưu.</p>
        )}
      </Card>

      {view.criteria.map((criterion) => (
        <CriterionReviewCard
          key={criterion.code}
          criterion={criterion}
          evidence={view.evidence}
          files={view.files}
          missing={missing.find((m) => m.code === criterion.code)}
          draft={drafts[criterion.code] ?? criterionDraft(criterion)}
          disabled={disabled}
          onChange={(draft) => setDrafts((all) => ({ ...all, [criterion.code]: draft }))}
          onOpenCode={setCode}
        />
      ))}

      <Card title="Gợi ý cải thiện">
        <SuggestionsEditor
          suggestions={view.suggestions}
          drafts={suggestionDrafts}
          disabled={disabled}
          onChange={(index, draft) => setSuggestionDrafts((all) => ({ ...all, [index]: draft }))}
        />
      </Card>

      {view.releases.length > 0 && (
        <section aria-label="Các lần công bố">
          <Card title="Các lần công bố">
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {view.releases.map(({ number, releasedAt, withdrawnAt }) => (
                <li key={number} className="flex flex-wrap gap-x-4">
                  <span className="font-medium">Lần {number}</span>
                  <span>Công bố: {formatDateTime(releasedAt)}</span>
                  <span>
                    {withdrawnAt ? `Rút lại: ${formatDateTime(withdrawnAt)}` : "Chưa rút lại"}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      {actions.canEdit && (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-3 rounded-t-lg border border-gray-200 bg-white p-3">
          <span className="text-sm text-gray-500">
            {patch ? "Có thay đổi chưa lưu" : "Không có thay đổi"}
          </span>
          <Button type="primary" disabled={!patch || busy} loading={busy && !!patch} onClick={save}>
            Lưu
          </Button>
        </div>
      )}

      <CodeDrawer view={view} target={code} onClose={() => setCode(null)} />
    </div>
  );
}
