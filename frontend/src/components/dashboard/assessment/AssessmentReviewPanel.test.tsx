import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigProvider } from "antd";
import { toast } from "react-toastify";
import Swal from "sweetalert2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssessmentCriterionView, AssessmentView } from "@/interface/assessment.interface";
import { API_ERROR_MESSAGES } from "@/lib/api-error";
import * as assessments from "@/services/assessment.service";
import * as submissions from "@/services/submission.service";
import { axiosError } from "@/test/axios-error";
import { readJsonFixture } from "@/test/fixtures";
import { AssessmentReviewPanel } from "./AssessmentReviewPanel";

vi.mock("@/services/assessment.service");
vi.mock("@/services/submission.service");

const view = readJsonFixture<AssessmentView>("assessment-view-draft.json");
const conflict = axiosError(409, { statusCode: 409, code: "assessment_conflict", message: "RAW" });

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

beforeEach(() => {
  vi.spyOn(toast, "error").mockReturnValue("t");
});
afterEach(() => {
  Swal.close();
  vi.resetAllMocks();
});

function renderPanel(v = view) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AssessmentReviewPanel view={v} />
      </ConfigProvider>
    </QueryClientProvider>,
  );
}
const button = (name: string) => screen.getByRole("button", { name });
const card = (code: string) => screen.getByRole("region", { name: new RegExp(`^${code} `) });

// Whether the browser would ask before the page is left.
const leave = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

async function chooseLevel3() {
  fireEvent.mouseDown(screen.getByLabelText("Mức của R1"));
  fireEvent.click(await screen.findByTitle(/^Mức 3: /));
}

describe("AssessmentReviewPanel saving", () => {
  it("sends only the chosen level and the revision", async () => {
    vi.mocked(assessments.patchAssessment).mockResolvedValue(
      withCriteria({ R1: { lecturerLevel: 3, effectiveScore: 1 } }, { revision: 1 }),
    );
    renderPanel();
    expect(button("Lưu")).toBeDisabled();
    await chooseLevel3();
    expect(button("Đánh dấu đã duyệt")).toBeDisabled();
    expect(screen.getByText("Lưu thay đổi trước")).toBeInTheDocument();
    await userEvent.click(button("Lưu"));
    await waitFor(() => expect(assessments.patchAssessment).toHaveBeenCalledTimes(1));
    expect(assessments.patchAssessment).toHaveBeenCalledWith(view.id, {
      revision: 0,
      criteria: [{ code: "R1", lecturerLevel: 3 }],
    });
    // The next action uses the new revision.
    await waitFor(() => expect(button("Đánh dấu đã duyệt")).toBeEnabled());
    vi.mocked(assessments.reviewAssessment).mockResolvedValue({
      ...view,
      status: "reviewed",
      revision: 2,
    });
    await userEvent.click(button("Đánh dấu đã duyệt"));
    await waitFor(() =>
      expect(assessments.reviewAssessment).toHaveBeenCalledWith(view.id, 1),
    );
    await waitFor(() => expect(button("Công bố")).toBeEnabled());
  });

  it.each(["0,8", "0.8"])("saves the score typed as %s", async (typed) => {
    vi.mocked(assessments.patchAssessment).mockResolvedValue({ ...view, revision: 1 });
    renderPanel();
    await userEvent.type(screen.getByLabelText("Điểm của T1 (0–1)"), typed);
    await userEvent.click(button("Lưu"));
    await waitFor(() => expect(assessments.patchAssessment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(assessments.patchAssessment).mock.calls[0][1]).toEqual({
      revision: 0,
      criteria: [{ code: "T1", lecturerScore: 0.8 }],
    });
  });

  it("keeps what was typed where the other lecturer changed nothing", async () => {
    vi.mocked(assessments.patchAssessment).mockRejectedValueOnce(conflict);
    vi.mocked(assessments.fetchAssessment).mockResolvedValue(
      withCriteria({ R1: { lecturerLevel: 1 } }, { revision: 5 }),
    );
    renderPanel();
    await chooseLevel3();
    await userEvent.type(screen.getByLabelText("Nhận xét của S1"), "Đang gõ");
    await userEvent.click(button("Lưu"));
    expect(await screen.findByText(API_ERROR_MESSAGES.assessment_conflict)).toBeInTheDocument();
    expect(screen.getByText(/Phần bạn đang sửa ở R1 đã bị bỏ/)).toBeInTheDocument();
    expect(screen.getByLabelText("Nhận xét của S1")).toHaveValue("Đang gõ");
    expect(assessments.patchAssessment).toHaveBeenCalledTimes(1);

    vi.mocked(assessments.patchAssessment).mockResolvedValue({ ...view, revision: 6 });
    await userEvent.click(button("Lưu"));
    await waitFor(() => expect(assessments.patchAssessment).toHaveBeenCalledTimes(2));
    expect(vi.mocked(assessments.patchAssessment).mock.calls[1][1]).toEqual({
      revision: 5,
      criteria: [{ code: "S1", lecturerComment: "Đang gõ" }],
    });
  });

  it("a dropped comment can be copied from the notice", async () => {
    vi.mocked(assessments.patchAssessment).mockRejectedValueOnce(conflict);
    vi.mocked(assessments.fetchAssessment).mockResolvedValue(
      withCriteria(
        { S1: { lecturerComment: "Của đồng nghiệp" } },
        {
          revision: 5,
          suggestions: [{ ...view.suggestions[0], lecturerText: "Gợi ý của đồng nghiệp" }],
        },
      ),
    );
    renderPanel();
    const focus = vi.spyOn(screen.getByRole("status"), "focus");
    const comment = "Dòng một\n  <b>dòng hai</b>";
    fireEvent.change(screen.getByLabelText("Nhận xét của S1"), { target: { value: comment } });
    fireEvent.change(screen.getByLabelText("Sửa gợi ý 1"), { target: { value: "Gợi ý của tôi" } });
    await userEvent.type(screen.getByLabelText("Nhận xét của T1"), "Còn đây");
    await userEvent.click(button("Lưu"));
    expect(await screen.findByText(/Phần bạn đang sửa ở S1, gợi ý 1 đã bị bỏ/)).toBeInTheDocument();
    const dropped = () => [...document.querySelectorAll("pre")].map((pre) => pre.textContent);
    expect(dropped()).toEqual([comment, "Gợi ý của tôi"]);
    // "Lưu" is far below the notice: the focus scrolls there.
    expect(screen.getByRole("status")).toHaveFocus();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus.mock.calls[0][0]?.preventScroll).toBeFalsy();
    expect(screen.getByLabelText("Nhận xét của S1")).toHaveValue("Của đồng nghiệp");

    // Saving the rest must not take it away before it is copied.
    vi.mocked(assessments.patchAssessment).mockResolvedValue({ ...view, revision: 6 });
    await userEvent.click(button("Lưu"));
    await screen.findByText("Đã lưu");
    expect(dropped()).toEqual([comment, "Gợi ý của tôi"]);
    expect(leave()).toBe(true); // nothing to save, but the box holds the only copy
    await userEvent.click(button("Bỏ chữ này"));
    expect(dropped()).toEqual([]);
    expect(leave()).toBe(false);
  });

  it("a dropped level names the criterion only", async () => {
    vi.mocked(assessments.patchAssessment).mockRejectedValueOnce(conflict);
    vi.mocked(assessments.fetchAssessment).mockResolvedValue(
      withCriteria({ R1: { lecturerLevel: 1 } }, { revision: 5 }),
    );
    renderPanel();
    await chooseLevel3();
    await userEvent.click(button("Lưu"));
    expect(await screen.findByText(/Phần bạn đang sửa ở R1 đã bị bỏ/)).toBeInTheDocument();
    expect(document.querySelector("pre")).toBeNull();
    expect(screen.queryByRole("button", { name: "Bỏ chữ này" })).not.toBeInTheDocument();
  });

  it("does not offer a text that is stored after all", async () => {
    vi.mocked(assessments.patchAssessment).mockRejectedValueOnce(conflict);
    vi.mocked(assessments.fetchAssessment).mockResolvedValue(
      withCriteria({ T1: { lecturerComment: "Đã gõ", lecturerScore: 0.9 } }, { revision: 5 }),
    );
    renderPanel();
    await userEvent.type(screen.getByLabelText("Điểm của T1 (0–1)"), "0.5");
    await userEvent.type(screen.getByLabelText("Nhận xét của T1"), "Đã gõ");
    await userEvent.click(button("Lưu"));
    expect(await screen.findByText(/Phần bạn đang sửa ở T1 đã bị bỏ/)).toBeInTheDocument();
    expect(document.querySelector("pre")).toBeNull();
  });

  const saveAgainAfterALostAnswer = async (stored: AssessmentView) => {
    vi.mocked(assessments.patchAssessment)
      .mockRejectedValueOnce(axiosError(503, {}))
      .mockRejectedValueOnce(conflict);
    vi.mocked(assessments.fetchAssessment).mockResolvedValue(stored);
    renderPanel();
    await chooseLevel3();
    await userEvent.type(screen.getByLabelText("Nhận xét của S1"), "Đã gõ");
    await userEvent.click(button("Lưu"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button("Lưu")).toBeEnabled());
  };
  const stored = withCriteria(
    { R1: { lecturerLevel: 3 }, S1: { lecturerComment: "Đã gõ" } },
    { revision: 1 },
  );

  it("says that the edit is saved when the first answer was lost", async () => {
    await saveAgainAfterALostAnswer(stored);
    await userEvent.click(button("Lưu"));
    expect(
      await screen.findByText("Phần bạn sửa đã được lưu, trang đã tải lại bản mới nhất"),
    ).toBeInTheDocument();
    expect(screen.queryByText(API_ERROR_MESSAGES.assessment_conflict)).not.toBeInTheDocument();
    expect(screen.queryByText(/đã bị bỏ/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Nhận xét của S1")).toHaveValue("Đã gõ");
    expect(button("Lưu")).toBeDisabled();
    expect(button("Đánh dấu đã duyệt")).toBeEnabled();
  });

  it("does not call a stored edit dropped when another edit is still unsaved", async () => {
    await saveAgainAfterALostAnswer(stored);
    await userEvent.type(screen.getByLabelText("Nhận xét của T1"), "Gõ thêm");
    await userEvent.click(button("Lưu"));
    expect(await screen.findByText(API_ERROR_MESSAGES.assessment_conflict)).toBeInTheDocument();
    expect(screen.queryByText(/đã bị bỏ/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Nhận xét của T1")).toHaveValue("Gõ thêm");
  });

  it("does not call an edit dropped that was stored before someone changed the same criterion", async () => {
    await saveAgainAfterALostAnswer(
      withCriteria(
        { R1: { lecturerLevel: 3 }, S1: { lecturerComment: "Đã gõ", aiCommentFlag: "wrong" } },
        { revision: 2 },
      ),
    );
    await userEvent.click(button("Lưu"));
    expect(await screen.findByText(/^Phần bạn sửa đã được lưu/)).toBeInTheDocument();
    expect(screen.queryByText(/đã bị bỏ/)).not.toBeInTheDocument();
  });

  it("sends one request for two clicks at once", async () => {
    vi.mocked(assessments.patchAssessment).mockResolvedValue({ ...view, revision: 1 });
    renderPanel();
    await chooseLevel3();
    act(() => {
      button("Lưu").click();
      button("Lưu").click();
    });
    await waitFor(() => expect(assessments.patchAssessment).toHaveBeenCalled());
    expect(assessments.patchAssessment).toHaveBeenCalledTimes(1);
  });

  it("says that the kept edits are not in a report released meanwhile", async () => {
    vi.mocked(assessments.patchAssessment).mockRejectedValue(
      axiosError(409, { statusCode: 409, code: "assessment_released", message: "RAW" }),
    );
    vi.mocked(assessments.fetchAssessment).mockResolvedValue({
      ...view,
      status: "released",
      revision: 5,
    });
    renderPanel();
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Ẩn gợi ý này với sinh viên" }),
    );
    await userEvent.click(button("Lưu"));
    expect(await screen.findByText(API_ERROR_MESSAGES.assessment_released)).toBeInTheDocument();
    expect(
      screen.getByText(/Phần bạn đang sửa chưa được lưu và không có trong báo cáo đã công bố/),
    ).toBeInTheDocument();
  });

  it("keeps the text when saving fails for another reason", async () => {
    vi.mocked(assessments.patchAssessment).mockRejectedValue(axiosError(503, {}));
    renderPanel();
    await userEvent.type(screen.getByLabelText("Nhận xét của S1"), "Đang gõ");
    await userEvent.click(button("Lưu"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText("Nhận xét của S1")).toHaveValue("Đang gõ");
    expect(button("Lưu")).toBeEnabled();
    expect(assessments.fetchAssessment).not.toHaveBeenCalled();
  });

  it("says that saving a reviewed assessment makes it a draft again", async () => {
    vi.mocked(assessments.patchAssessment).mockResolvedValue({ ...view, revision: 3 });
    renderPanel({ ...view, status: "reviewed", revision: 2 });
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Ẩn gợi ý này với sinh viên" }),
    );
    await userEvent.click(button("Lưu"));
    expect(
      await screen.findByText("Bản đánh giá trở về nháp, cần duyệt lại"),
    ).toBeInTheDocument();
    expect(vi.mocked(assessments.patchAssessment).mock.calls[0][1]).toEqual({
      revision: 2,
      suggestions: [{ index: 0, hidden: true }],
    });
  });
});

describe("AssessmentReviewPanel after an action", () => {
  const reviewed: AssessmentView = { ...view, status: "reviewed" };
  const released: AssessmentView = { ...view, status: "released" };
  const confirm = async () => {
    await screen.findByText(/^Sinh viên sẽ/);
    await userEvent.click(Swal.getConfirmButton() as HTMLElement);
  };

  it.each([
    [
      "Đã lưu",
      view,
      async () => {
        vi.mocked(assessments.patchAssessment).mockResolvedValue({ ...view, revision: 1 });
        await userEvent.type(screen.getByLabelText("Nhận xét của S1"), "Gõ");
        await userEvent.click(button("Lưu"));
      },
    ],
    [
      "Đã duyệt",
      view,
      async () => {
        vi.mocked(assessments.reviewAssessment).mockResolvedValue(reviewed);
        await userEvent.click(button("Đánh dấu đã duyệt"));
      },
    ],
    [
      "Đã công bố",
      reviewed,
      async () => {
        vi.mocked(assessments.releaseAssessment).mockResolvedValue(released);
        await userEvent.click(button("Công bố"));
        await confirm();
      },
    ],
    [
      "Đã rút lại",
      released,
      async () => {
        vi.mocked(assessments.withdrawAssessment).mockResolvedValue(reviewed);
        await userEvent.click(button("Rút lại công bố"));
        await confirm();
      },
    ],
  ])("the new state is announced and focused: %s", async (text, start, act) => {
    renderPanel(start);
    await act();
    // Not by role: the question hides the page until its closing animation, which jsdom never ends.
    const title = await screen.findByText(text, { selector: "[role=status] *" });
    await waitFor(() => expect(title.closest("[role=status]")).toHaveFocus());
  });
});

it("does not say that everything is saved beside new edits", async () => {
  vi.mocked(assessments.patchAssessment).mockResolvedValue({ ...view, revision: 1 });
  renderPanel();
  await userEvent.type(screen.getByLabelText("Nhận xét của S1"), "Gõ");
  await userEvent.click(button("Lưu"));
  await screen.findByText("Đã lưu");
  await userEvent.type(screen.getByLabelText("Nhận xét của T1"), "Gõ tiếp");
  expect(screen.queryByText("Đã lưu")).not.toBeInTheDocument();
});

describe("AssessmentReviewPanel leaving the page", () => {
  it("leaving with unsaved edits asks", async () => {
    vi.mocked(assessments.patchAssessment).mockResolvedValue({ ...view, revision: 1 });
    renderPanel();
    await userEvent.type(screen.getByLabelText("Nhận xét của S1"), "Gõ");
    expect(leave()).toBe(true);
    await userEvent.click(button("Lưu"));
    await screen.findByText("Đã lưu");
    expect(leave()).toBe(false);
  });

  it("leaving without edits does not ask", () => {
    renderPanel();
    expect(leave()).toBe(false);
  });
});

describe("AssessmentReviewPanel releasing", () => {
  it("asks before it releases", async () => {
    vi.mocked(assessments.releaseAssessment).mockResolvedValue({ ...view, status: "released" });
    renderPanel({ ...view, status: "reviewed", revision: 2 });
    await userEvent.click(button("Công bố"));
    expect(
      await screen.findByText(/Sinh viên sẽ thấy báo cáo. Muốn sửa sau đó thì phải rút lại\./),
    ).toBeInTheDocument();
    expect(assessments.releaseAssessment).not.toHaveBeenCalled();
    await userEvent.click(Swal.getConfirmButton() as HTMLElement);
    await waitFor(() => expect(assessments.releaseAssessment).toHaveBeenCalledWith(view.id, 2));
  });

  it("does not release when Enter is pressed again on the question", async () => {
    // SweetAlert focuses only what has a size, and jsdom has no layout.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1);
    renderPanel({ ...view, status: "reviewed" });
    button("Công bố").focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByText(/Sinh viên sẽ thấy báo cáo/);
    await waitFor(() => expect(Swal.getCancelButton()).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(Swal.getPopup()).toHaveClass("swal2-hide"));
    expect(assessments.releaseAssessment).not.toHaveBeenCalled();
  });

  it("does not release while there are unsaved changes", async () => {
    renderPanel({ ...view, status: "reviewed" });
    expect(button("Công bố")).toBeEnabled();
    await userEvent.type(screen.getByLabelText("Nhận xét của S1"), "Đang gõ");
    expect(button("Công bố")).toBeDisabled();
  });

  it("does not release when the lecturer cancels", async () => {
    renderPanel({ ...view, status: "reviewed" });
    await userEvent.click(button("Công bố"));
    await screen.findByText(/Sinh viên sẽ thấy báo cáo/);
    await userEvent.click(Swal.getCancelButton() as HTMLElement);
    await waitFor(() => expect(Swal.isVisible()).toBe(false));
    expect(assessments.releaseAssessment).not.toHaveBeenCalled();
  });

  it("does not release a class upload and says why", () => {
    renderPanel({ ...view, status: "reviewed", source: "bulk" });
    expect(button("Công bố")).toBeDisabled();
    expect(screen.getByText("Bài tải lên cả lớp chỉ dùng cho báo cáo lớp")).toBeInTheDocument();
  });

  it("is read-only once released and can be withdrawn after a confirmation", async () => {
    vi.mocked(assessments.withdrawAssessment).mockResolvedValue({
      ...view,
      status: "reviewed",
      revision: 4,
    });
    renderPanel({
      ...view,
      status: "released",
      revision: 3,
      releases: [
        { number: 1, releasedAt: "2026-12-24T09:00:00.000Z", withdrawnAt: "2026-12-24T10:00:00.000Z" },
        { number: 2, releasedAt: "2026-12-24T11:00:00.000Z", withdrawnAt: null },
      ],
    });
    const fields = [
      ...screen.getAllByRole("textbox"),
      ...screen.getAllByRole("combobox"),
      ...screen.getAllByRole("spinbutton"),
      ...screen.getAllByRole("checkbox"),
    ];
    expect(fields.length).toBeGreaterThan(6);
    for (const field of fields) expect(field).toBeDisabled();
    expect(button("Công bố")).toBeDisabled();
    const releases = screen.getByRole("region", { name: "Các lần công bố" });
    expect(within(releases).getByText("Lần 2")).toBeInTheDocument();

    await userEvent.click(button("Rút lại công bố"));
    expect(
      await screen.findByText("Sinh viên sẽ không còn thấy báo cáo cho tới khi bạn công bố lại."),
    ).toBeInTheDocument();
    await userEvent.click(Swal.getConfirmButton() as HTMLElement);
    await waitFor(() => expect(assessments.withdrawAssessment).toHaveBeenCalledWith(view.id, 3));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Rút lại công bố" })).not.toBeInTheDocument(),
    );
  });
});

describe("AssessmentReviewPanel missing evidence", () => {
  const partly = withCriteria(
    {
      R1: { score: null, passed: null, aiLevel: null, aiComment: null, effectiveScore: null, effectivePassed: null },
      S1: {
        score: 0.5,
        effectiveScore: 0.5,
        evidenceRefs: [
          {
            kind: "static_rule",
            rule: "cppcheck_no_errors",
            ok: null,
            detail: "cppcheck không đọc được bài",
          },
          { kind: "static_rule", rule: "max_cyclomatic", ok: true, detail: "" },
        ],
      },
    },
    {
      status: "reviewed",
      review: {
        status: "failed",
        reason: "provider_unavailable",
        droppedComments: 2,
        model: null,
        traceId: null,
        linesSent: null,
        linesTotal: null,
      },
    },
  );

  it("says that the model did not read the code and that comments were dropped", () => {
    renderPanel(partly);
    expect(
      screen.getByText(
        "Mô hình không đọc được bài này: Nhà cung cấp mô hình không phản hồi. Các tiêu chí đọc code chưa có điểm.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("2 nhận xét của AI bị loại vì trích dẫn sai"),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("provider_unavailable");
  });

  it("says that the AI read only a part of the code", () => {
    renderPanel({ ...view, review: { ...view.review, linesSent: 341, linesTotal: 582 } });
    expect(
      screen.getByText(
        "AI chỉ đọc trọn 341/582 dòng code; phần còn lại bị che vì có thể chứa danh tính hoặc vượt giới hạn đầu vào. Mức AI đề xuất có thể thiếu căn cứ.",
      ),
    ).toBeInTheDocument();
  });

  const PARTIAL =
    "AI chỉ đọc trọn 200/582 dòng code; phần còn lại bị che vì có thể chứa danh tính hoặc vượt giới hạn đầu vào.";
  const partialWith = (
    r1: Partial<AssessmentView["criteria"][number]>,
    review: Partial<AssessmentView["review"]> = {},
  ): AssessmentView => ({
    ...view,
    review: { ...view.review, linesSent: 200, linesTotal: 582, ...review },
    criteria: view.criteria.map((c) => (c.code === "R1" ? { ...c, ...r1 } : c)),
  });

  it("says that no level was proposed when the levels were withheld", () => {
    // The lecturer's own level changes nothing about what the AI proposed.
    renderPanel(partialWith({ aiLevel: null, score: null, lecturerLevel: 2, effectiveScore: 2 / 3 }));
    expect(
      screen.getByText(`${PARTIAL} AI đọc chưa tới một nửa bài nên không đề xuất mức.`),
    ).toBeInTheDocument();
  });

  it.each([
    ["every comment was dropped", { droppedComments: 1 }],
    ["the answer was unusable", { status: "failed", reason: "invalid_output" }],
  ] as const)("speaks of no level when %s", (_, review) => {
    renderPanel(partialWith({ aiLevel: null, aiComment: null, score: null }, review));
    expect(screen.getByText(PARTIAL)).toBeInTheDocument();
  });

  it.each([
    [582, 582],
    [null, null],
    [undefined, undefined], // a record from before the counts
  ])("says nothing about the lines when %s of %s were read", (linesSent, linesTotal) => {
    renderPanel({ ...view, review: { ...view.review, linesSent, linesTotal } as typeof view.review });
    expect(screen.queryByText(/AI chỉ đọc/)).not.toBeInTheDocument();
  });

  it("says that the criteria left no room for the code, and only that", () => {
    renderPanel({
      ...partly,
      review: {
        ...partly.review,
        status: "skipped",
        reason: "no_room_for_code",
        droppedComments: 0,
        linesSent: 0,
        linesTotal: 194,
      },
    });
    expect(
      screen.getByText(
        "AI không đọc code: phần mô tả tiêu chí đã chiếm hết giới hạn của prompt. Các tiêu chí đọc code chưa có điểm.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/AI chỉ đọc/)).not.toBeInTheDocument();
  });

  // One very long line: the model graded its beginning, and no line was read whole.
  it("says that no line was read whole although the model graded", () => {
    renderPanel({ ...view, review: { ...view.review, linesSent: 0, linesTotal: 1 } });
    expect(screen.getByText(/AI chỉ đọc trọn 0\/1 dòng code/)).toBeInTheDocument();
  });

  it("a fully hidden submission has one notice", () => {
    renderPanel({
      ...partly,
      review: {
        ...partly.review,
        status: "skipped",
        reason: null,
        droppedComments: 0,
        linesSent: 0,
        linesTotal: 12,
      },
    });
    expect(
      screen.getByText(
        "AI không đọc code: mọi dòng đều trống hoặc bị che vì có thể chứa danh tính. Các tiêu chí đọc code chưa có điểm.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/AI chỉ đọc/)).not.toBeInTheDocument();
  });

  it("does not call the code criteria unscored once the lecturer scored them", () => {
    renderPanel({
      ...partly,
      criteria: partly.criteria.map((c) =>
        c.evidence === "review" ? { ...c, lecturerLevel: 3, effectiveScore: 1 } : c,
      ),
    });
    expect(screen.getByText(/^Mô hình không đọc được bài này/)).toBeInTheDocument();
    expect(screen.queryByText(/Các tiêu chí đọc code chưa có điểm/)).not.toBeInTheDocument();
  });

  it("marks a criterion without a score, not as 0%", () => {
    renderPanel(partly);
    expect(within(card("R1")).getByText("Chưa đủ bằng chứng")).toBeInTheDocument();
    // Not preceded by a digit: the threshold is 50%.
    expect(card("R1").textContent).not.toMatch(/(?<!\d)0%|NaN/);
  });

  it("marks a static rule that could not be checked", () => {
    renderPanel(partly);
    const s1 = within(card("S1"));
    expect(s1.getByText("Chưa đủ bằng chứng")).toBeInTheDocument();
    expect(s1.getAllByText(/cppcheck không đọc được bài/).length).toBeGreaterThan(0);
    expect(
      s1.getByText("Phần chưa đánh giá được đang tính là không đạt"),
    ).toBeInTheDocument();
  });

  it("lists both criteria before a release, which stays possible", async () => {
    renderPanel(partly);
    await userEvent.click(button("Công bố"));
    const text = (await screen.findByText(/Các tiêu chí sau chưa đủ bằng chứng:/)).textContent;
    expect(text).toContain("R1");
    expect(text).toContain("S1");
    expect(Swal.getConfirmButton()).toBeEnabled();
  });

  it("shows titles as plain text in the release dialog", async () => {
    const html = "<img src=x onerror=alert(1)>";
    renderPanel({ ...partly, criteria: partly.criteria.map((c) => ({ ...c, title: html })) });
    await userEvent.click(button("Công bố"));
    const text = await screen.findByText(/Các tiêu chí sau chưa đủ bằng chứng:/);
    expect(text).toHaveTextContent(html);
    expect(document.querySelector('img[src="x"]')).toBeNull();
  });

  const unconfirmedMemory: AssessmentView = {
    ...view,
    evidence: {
      ...view.evidence,
      tests: {
        ...view.evidence.tests,
        memory: {
          ...view.evidence.tests.memory,
          checked: false,
          skippedReason: "evidence_untrusted",
        },
      },
    },
  };

  it("does not mention the memory check on a criterion without that rule", () => {
    renderPanel(unconfirmedMemory);
    expect(card("S1")).toHaveTextContent("0 lỗi mức error");
    expect(screen.queryByText(/Chưa xác nhận được kết quả kiểm bộ nhớ/)).not.toBeInTheDocument();
  });

  it("asks for a look at the code when the memory check is not confirmed", () => {
    const { evidence } = unconfirmedMemory;
    renderPanel(
      withCriteria(
        {
          S1: {
            evidenceRefs: [
              { kind: "static_rule", rule: "sanitizer_clean", ok: false, detail: "chưa xác nhận" },
            ],
          },
        },
        { evidence },
      ),
    );
    expect(
      within(card("S1")).getByText(
        "Chưa xác nhận được kết quả kiểm bộ nhớ: bài tạo tiến trình con hoặc dùng lệnh có thể ảnh hưởng tới công cụ kiểm. Cần xem code.",
      ),
    ).toBeInTheDocument();
    expect(card("S1")).not.toHaveTextContent("can thiệp");
  });
});

describe("AssessmentReviewPanel evidence", () => {
  it("a finding is not called unconfirmed", () => {
    const { tests } = view.evidence;
    const memory = {
      ...tests.memory,
      checked: false,
      skippedReason: "evidence_untrusted" as const,
      findings: [{ code: "memory_leak" as const, groupId: "g1", case: "mau", summary: "rò 8 byte" }],
    };
    renderPanel(
      withCriteria(
        {
          S1: {
            evidenceRefs: [
              { kind: "static_rule", rule: "sanitizer_clean", ok: false, detail: "rò bộ nhớ" },
            ],
          },
        },
        { evidence: { ...view.evidence, tests: { ...tests, memory } } },
      ),
    );
    expect(card("S1")).toHaveTextContent("rò bộ nhớ");
    expect(screen.queryByText(/Chưa xác nhận được kết quả kiểm bộ nhớ/)).not.toBeInTheDocument();
  });

  it("shows the cases of a hidden group with their verdict only", async () => {
    renderPanel();
    const t1 = within(card("T1"));
    expect(t1.getByText("3/4 test đạt")).toBeInTheDocument();
    await userEvent.click(t1.getByText("hidden-io"));
    const row = t1.getByText("plate-spaces").closest("li") as HTMLElement;
    expect(within(row).getByText("Sai kết quả")).toBeInTheDocument();
    expect(card("T1").textContent).not.toMatch(/null|NaN/);
  });

  it("opens the cited line of the submitted file", async () => {
    vi.mocked(submissions.fetchSubmissionFile).mockResolvedValue({
      name: "charging.cpp",
      content: "#include <string>\n\nstd::string normalizePlate() {\n",
    });
    renderPanel();
    await userEvent.click(within(card("R1")).getByRole("button", { name: "charging.cpp, dòng 3" }));
    const line = (await screen.findByText("std::string normalizePlate() {")).closest("tr");
    expect(submissions.fetchSubmissionFile).toHaveBeenCalledWith(view.submissionId, 0);
    expect(line).toHaveAttribute("data-highlighted", "true");
    expect(within(line as HTMLElement).getByText("3")).toBeInTheDocument();
  });

  it("lets a long file name break inside the word", () => {
    const name = `${"a".repeat(60)}.cpp`;
    const refs = [{ kind: "code", file: name, line: 3 }] as const;
    renderPanel(withCriteria({ R1: { evidenceRefs: [...refs] } }, { files: [{ ...view.files[0], name }] }));
    expect(button(name)).toHaveClass("break-all");
    expect(button(`${name}, dòng 3`)).toHaveClass("break-all");
  });

  it("shows model and student text as plain text", () => {
    const html = "<img src=x onerror=alert(1)>";
    renderPanel(
      withCriteria(
        { R1: { aiComment: html } },
        { suggestions: [{ aiText: html, lecturerText: null, hidden: false }] },
      ),
    );
    expect(screen.getAllByText(html)).toHaveLength(2);
    expect(document.querySelector('img[src="x"]')).toBeNull();
  });
});
