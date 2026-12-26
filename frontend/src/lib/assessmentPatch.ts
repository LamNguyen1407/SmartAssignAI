import { STATIC_RULE_LABELS } from "@/const/assessment-labels";
import type {
  AssessmentCriterionView,
  AssessmentGroup,
  AssessmentPatch,
  AssessmentSuggestion,
  AssessmentView,
  CriterionPatch,
  EvidenceRef,
  ReviewLevel,
  SuggestionPatch,
} from "@/interface/assessment.interface";

// What the lecturer sets on a criterion; null keeps the value of the automatic grading.
export interface CriterionDraft {
  lecturerScore: number | null;
  lecturerLevel: ReviewLevel | null;
  lecturerComment: string | null;
  aiCommentFlag: "wrong" | null;
}

export type SuggestionDraft = Pick<AssessmentSuggestion, "lecturerText" | "hidden">;

export type CriterionDrafts = Record<string, CriterionDraft>;
export type SuggestionDrafts = Record<number, SuggestionDraft>;

// The saved values, where every draft starts.
export const criterionDraft = (criterion: AssessmentCriterionView): CriterionDraft => ({
  lecturerScore: criterion.lecturerScore,
  lecturerLevel: criterion.lecturerLevel,
  lecturerComment: criterion.lecturerComment,
  aiCommentFlag: criterion.aiCommentFlag,
});

// An empty text field means "no text of the lecturer".
const cleanText = (text: string | null) => text?.trim() || null;

function criterionPatch(saved: AssessmentCriterionView, draft: CriterionDraft): CriterionPatch {
  const comment = cleanText(draft.lecturerComment);
  const byLevel = saved.evidence === "review";
  return {
    code: saved.code,
    ...(byLevel &&
      draft.lecturerLevel !== saved.lecturerLevel && { lecturerLevel: draft.lecturerLevel }),
    ...(!byLevel &&
      draft.lecturerScore !== saved.lecturerScore && { lecturerScore: draft.lecturerScore }),
    ...(comment !== cleanText(saved.lecturerComment) && { lecturerComment: comment }),
    ...(draft.aiCommentFlag !== saved.aiCommentFlag && { aiCommentFlag: draft.aiCommentFlag }),
  };
}

function suggestionPatch(
  index: number,
  saved: AssessmentSuggestion,
  draft: SuggestionDraft,
): SuggestionPatch {
  const text = cleanText(draft.lecturerText);
  return {
    index,
    ...(text !== cleanText(saved.lecturerText) && { lecturerText: text }),
    ...(draft.hidden !== saved.hidden && { hidden: draft.hidden }),
  };
}

// Only what differs from `view`; null when nothing does.
export function buildAssessmentPatch(
  view: AssessmentView,
  drafts: CriterionDrafts,
  suggestionDrafts: SuggestionDrafts,
): AssessmentPatch | null {
  // The first key only says which item it is.
  const changed = (patch: CriterionPatch | SuggestionPatch) => Object.keys(patch).length > 1;
  const criteria = view.criteria
    .filter((c) => c.code in drafts)
    .map((c) => criterionPatch(c, drafts[c.code]))
    .filter(changed);
  const suggestions = view.suggestions
    .flatMap((s, i) => (i in suggestionDrafts ? [suggestionPatch(i, s, suggestionDrafts[i])] : []))
    .filter(changed);
  if (criteria.length === 0 && suggestions.length === 0) return null;
  return {
    revision: view.revision,
    ...(criteria.length > 0 && { criteria }),
    ...(suggestions.length > 0 && { suggestions }),
  };
}

// The parts of `patch` that `reloaded` does not have. A save whose answer was lost is stored,
// though the next one gets a 409.
export function unsavedAfterReload(
  patch: AssessmentPatch,
  reloaded: AssessmentView,
): { criteria: CriterionPatch[]; suggestions: SuggestionPatch[] } {
  const differs = (sent: object, saved: object | undefined) => {
    const current = new Map(Object.entries(saved ?? {}));
    return Object.entries(sent).some(([field, value]) => current.get(field) !== value);
  };
  return {
    criteria: (patch.criteria ?? []).filter((c) =>
      differs(
        c,
        reloaded.criteria.find(({ code }) => code === c.code),
      ),
    ),
    suggestions: (patch.suggestions ?? []).filter(({ index, ...fields }) =>
      differs(fields, reloaded.suggestions[index]),
    ),
  };
}

// After a 409 `assessment_conflict`: a draft stays when the saved values it started from
// are still the same, so nobody's change is overwritten unseen.
export function mergeDraftsAfterReload(
  opened: AssessmentView,
  reloaded: AssessmentView,
  drafts: CriterionDrafts,
): CriterionDrafts {
  const saved = (view: AssessmentView, code: string) => {
    const criterion = view.criteria.find((c) => c.code === code);
    return criterion && JSON.stringify(criterionDraft(criterion));
  };
  return Object.fromEntries(
    Object.entries(drafts).filter(([code]) => saved(opened, code) === saved(reloaded, code)),
  );
}

export function mergeSuggestionDraftsAfterReload(
  opened: AssessmentView,
  reloaded: AssessmentView,
  drafts: SuggestionDrafts,
): SuggestionDrafts {
  return Object.fromEntries(
    Object.entries(drafts).filter(([index]) => {
      const before = opened.suggestions[Number(index)];
      const after = reloaded.suggestions[Number(index)];
      return before?.lecturerText === after?.lecturerText && before?.hidden === after?.hidden;
    }),
  );
}

export function reviewActions({ status, source }: AssessmentView): {
  canEdit: boolean;
  canReview: boolean;
  canRelease: boolean;
  canWithdraw: boolean;
  releaseHint: string | null;
} {
  let releaseHint: string | null = null;
  if (status === "draft") releaseHint = "Cần đánh dấu đã duyệt trước";
  else if (status === "reviewed" && source === "bulk") {
    releaseHint = "Bài tải lên cả lớp chỉ dùng cho báo cáo lớp";
  }
  return {
    canEdit: status !== "released",
    canReview: status === "draft",
    canRelease: status === "reviewed" && source === "student",
    canWithdraw: status === "released",
    releaseHint,
  };
}

export interface MissingEvidence {
  code: string;
  title: string;
  details: string[];
}

// What was not measured but counts as not met: a rule that could not be checked, a test
// that did not run because the whole job ran out of time.
function unmeasured(ref: EvidenceRef, groups: AssessmentGroup[]): string[] {
  if (ref.kind === "static_rule" && ref.ok === null) {
    return [[STATIC_RULE_LABELS[ref.rule], ref.detail].filter(Boolean).join(": ")];
  }
  if (ref.kind !== "test_group") return [];
  const group = groups.find((g) => g.groupId === ref.groupId);
  if (!group) return [];
  const notRun =
    group.skippedReason === "job_time_limit"
      ? group.total
      : group.cases.filter((c) => c.verdict === "not_run").length;
  return notRun > 0
    ? [`${group.name}: ${notRun}/${group.total} test chưa chạy vì cả lượt đã hết giờ`]
    : [];
}

// Criteria without a score, and criteria that the lecturer has not scored although a part
// of their evidence was not measured.
export function missingEvidence(view: AssessmentView): MissingEvidence[] {
  return view.criteria.flatMap((c) => {
    const details =
      c.lecturerScore === null
        ? c.evidenceRefs.flatMap((ref) => unmeasured(ref, view.evidence.tests.groups))
        : [];
    return c.effectiveScore === null || details.length > 0
      ? [{ code: c.code, title: c.title, details }]
      : [];
  });
}
