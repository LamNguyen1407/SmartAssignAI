import { describe, expect, it } from "vitest";
import type { AssessmentCriterionView, AssessmentView } from "@/interface/assessment.interface";
import { readJsonFixture } from "@/test/fixtures";
import {
  buildAssessmentPatch,
  criterionDraft,
  mergeDraftsAfterReload,
  mergeSuggestionDraftsAfterReload,
  missingEvidence,
  reviewActions,
  unsavedAfterReload,
  type CriterionDraft,
} from "./assessmentPatch";

const view = readJsonFixture<AssessmentView>("assessment-view-draft.json");

// The view with the changes of some criteria, by code.
function withCriteria(
  changes: Record<string, Partial<AssessmentCriterionView>>,
  rest: Partial<AssessmentView> = {},
): AssessmentView {
  return {
    ...view,
    ...rest,
    criteria: view.criteria.map((c) => ({ ...c, ...changes[c.code] })),
  };
}
function draft(code: string, change: Partial<CriterionDraft>, from = view): CriterionDraft {
  const criterion = from.criteria.find((c) => c.code === code);
  if (!criterion) throw new Error(`No criterion ${code} in the fixture`);
  return { ...criterionDraft(criterion), ...change };
}

describe("unsavedAfterReload", () => {
  const [suggestion] = view.suggestions;
  const patch = { revision: 0, suggestions: [{ index: 0, lecturerText: "Của tôi", hidden: true }] };

  it.each([
    ["stored", { lecturerText: "Của tôi", hidden: true }, 0],
    ["stored in part", { lecturerText: "Của tôi", hidden: false }, 1],
    ["not stored", {}, 1],
  ])("looks for the sent suggestions in the new version: %s", (_, stored, left) => {
    const reloaded = { ...view, suggestions: [{ ...suggestion, ...stored }] };
    expect(unsavedAfterReload(patch, reloaded).suggestions).toHaveLength(left);
  });
});

describe("buildAssessmentPatch", () => {
  it("gives null when nothing differs", () => {
    expect(buildAssessmentPatch(view, {}, {})).toBeNull();
    expect(
      buildAssessmentPatch(
        view,
        { T1: draft("T1", {}), R1: draft("R1", { lecturerComment: "  " }) },
        { 0: { lecturerText: "", hidden: false } },
      ),
    ).toBeNull();
  });

  it("sends only the changed criterion, with the revision", () => {
    expect(
      buildAssessmentPatch(
        { ...view, revision: 4 },
        { T1: draft("T1", { lecturerScore: 0.5 }), S1: draft("S1", {}) },
        {},
      ),
    ).toEqual({ revision: 4, criteria: [{ code: "T1", lecturerScore: 0.5 }] });
  });

  it("sends the level of a review criterion, never a score, and the reverse", () => {
    expect(
      buildAssessmentPatch(view, { R1: draft("R1", { lecturerLevel: 3, lecturerScore: 1 }) }, {}),
    ).toEqual({ revision: 0, criteria: [{ code: "R1", lecturerLevel: 3 }] });
    expect(buildAssessmentPatch(view, { T1: draft("T1", { lecturerLevel: 3 }) }, {})).toBeNull();
  });

  it("sends 0 as a score and a level", () => {
    expect(
      buildAssessmentPatch(
        view,
        { R1: draft("R1", { lecturerLevel: 0 }), T1: draft("T1", { lecturerScore: 0 }) },
        {},
      )?.criteria,
    ).toEqual([
      { code: "R1", lecturerLevel: 0 },
      { code: "T1", lecturerScore: 0 },
    ]);
  });

  it("takes a saved value back with null", () => {
    const saved = withCriteria({ T1: { lecturerScore: 0.5, lecturerComment: "Cũ" } });
    expect(
      buildAssessmentPatch(
        saved,
        { T1: draft("T1", { lecturerScore: null, lecturerComment: "" }, saved) },
        {},
      ),
    ).toEqual({
      revision: 0,
      criteria: [{ code: "T1", lecturerScore: null, lecturerComment: null }],
    });
  });

  it("hides and rewrites a suggestion", () => {
    expect(buildAssessmentPatch(view, {}, { 0: { lecturerText: null, hidden: true } })).toEqual({
      revision: 0,
      suggestions: [{ index: 0, hidden: true }],
    });
    expect(
      buildAssessmentPatch(view, {}, { 0: { lecturerText: "Câu mới", hidden: false } }),
    ).toEqual({ revision: 0, suggestions: [{ index: 0, lecturerText: "Câu mới" }] });
  });
});

describe("merging the drafts after a conflict", () => {
  it("drops the draft of what someone else changed and keeps the others", () => {
    const drafts = {
      T1: draft("T1", { lecturerScore: 0.2 }),
      S1: draft("S1", { lecturerComment: "Đang gõ" }),
    };
    const reloaded = withCriteria({ T1: { lecturerComment: "Của người khác" } }, { revision: 1 });
    expect(mergeDraftsAfterReload(view, reloaded, drafts)).toEqual({ S1: drafts.S1 });
  });

  it("does the same for the suggestions", () => {
    const drafts = { 0: { lecturerText: "Đang gõ", hidden: false } };
    expect(mergeSuggestionDraftsAfterReload(view, { ...view, revision: 1 }, drafts)).toEqual(
      drafts,
    );
    const reloaded = { ...view, suggestions: [{ ...view.suggestions[0], hidden: true }] };
    expect(mergeSuggestionDraftsAfterReload(view, reloaded, drafts)).toEqual({});
  });
});

describe("reviewActions", () => {
  it.each<[string, Partial<AssessmentView>, ReturnType<typeof reviewActions>]>([
    [
      "draft",
      { status: "draft" },
      {
        canEdit: true,
        canReview: true,
        canRelease: false,
        canWithdraw: false,
        releaseHint: "Cần đánh dấu đã duyệt trước",
      },
    ],
    [
      "reviewed",
      { status: "reviewed" },
      {
        canEdit: true,
        canReview: false,
        canRelease: true,
        canWithdraw: false,
        releaseHint: null,
      },
    ],
    [
      "reviewed, class upload",
      { status: "reviewed", source: "bulk" },
      {
        canEdit: true,
        canReview: false,
        canRelease: false,
        canWithdraw: false,
        releaseHint: "Bài tải lên cả lớp chỉ dùng cho báo cáo lớp",
      },
    ],
    [
      "released",
      { status: "released" },
      {
        canEdit: false,
        canReview: false,
        canRelease: false,
        canWithdraw: true,
        releaseHint: null,
      },
    ],
  ])("%s", (_, change, expected) => {
    expect(reviewActions({ ...view, ...change })).toEqual(expected);
  });
});

describe("missingEvidence", () => {
  const unreadable = {
    kind: "static_rule",
    rule: "cppcheck_no_errors",
    ok: null,
    detail: "cppcheck không đọc được bài",
  } as const;

  it("is empty when every criterion has its evidence", () => {
    expect(missingEvidence(view)).toEqual([]);
  });

  it("names criteria without a score and static rules that were not checked", () => {
    const partly = withCriteria({
      R1: { score: null, effectiveScore: null },
      S1: { evidenceRefs: [unreadable, { ...unreadable, rule: "max_cyclomatic", ok: true }] },
    });
    expect(missingEvidence(partly)).toEqual([
      { code: "R1", title: "Phân rã hàm", details: [] },
      {
        code: "S1",
        title: "Không lỗi phân tích tĩnh, hàm không quá phức tạp",
        details: ["cppcheck không báo lỗi mức error: cppcheck không đọc được bài"],
      },
    ]);
  });

  it("names test groups with cases that did not run, until the lecturer scored them", () => {
    const [group, ...others] = view.evidence.tests.groups;
    const criterion = view.criteria.find((c) =>
      c.evidenceRefs.some((ref) => ref.kind === "test_group" && ref.groupId === group.groupId),
    )!;
    const cut = (change: Partial<typeof group>, lecturerScore: number | null = null) =>
      missingEvidence(
        withCriteria(
          { [criterion.code]: { lecturerScore } },
          {
            evidence: {
              ...view.evidence,
              tests: { ...view.evidence.tests, groups: [{ ...group, ...change }, ...others] },
            },
          },
        ),
      );
    const skipped: Partial<typeof group> = {
      status: "skipped",
      skippedReason: "job_time_limit",
      cases: [],
    };
    const partly: Partial<typeof group> = { total: 3, cases: [{ ...group.cases[0], verdict: "not_run" }] };

    const named = (details: string[]) => [
      { code: criterion.code, title: criterion.title, details },
    ];
    expect(cut({ ...skipped, total: 3 })).toEqual(
      named([`${group.name}: 3/3 test chưa chạy vì cả lượt đã hết giờ`]),
    );
    expect(cut(partly)).toEqual(
      named([`${group.name}: 1/3 test chưa chạy vì cả lượt đã hết giờ`]),
    );
    expect(cut(partly, 1)).toEqual([]);
    expect(cut({ ...skipped, skippedReason: "compile_failed" })).toEqual([]);
  });

  it("leaves out a static criterion that the lecturer scored", () => {
    expect(
      missingEvidence(withCriteria({ S1: { evidenceRefs: [unreadable], lecturerScore: 0 } })),
    ).toEqual([]);
  });
});
