import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigProvider, Modal } from "antd";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssignmentView, SpecVersionDetail } from "@/interface/assignment.interface";
import type { SpecVersionDiffView, VersionDiffSection } from "@/interface/lecturerLoop.interface";
import { ApiError } from "@/lib/api-error";
import { specDiffQueryOptions } from "@/services/assignment.keys";
import * as assignments from "@/services/assignment.service";
import { readJsonFixture } from "@/test/fixtures";
import { diffSegments } from "./diff-segments";
import { SpecPreviewDrawer } from "./SpecPreviewDrawer";

const f7 = readJsonFixture<SpecVersionDetail>("spec-version-detail.json");
const f8 = readJsonFixture<AssignmentView>("assignment-view.json");
const IDENTIFIERS = ["normalizePlate", "calculateFee"];
const AI_DRAFT_NOTE =
  "Bản nháp do AI viết từ phần thay đổi: hãy đọc và sửa trước khi xác nhận.";
const DRAFT = "- Mục 3.2: kết quả ví dụ 2 đổi từ 90.000 thành 91.000.";

// The section and the draft of F15.
const diff: SpecVersionDiffView = {
  documentId: f7.documentId,
  version: 2,
  previous: { documentId: "6650a1b2c3d4e5f601234520", version: 1 },
  state: "ready",
  sections: [
    {
      status: "changed",
      oldKey: "n:3.2",
      newKey: "n:3.2",
      oldTitle: "3.2. Nhiệm vụ 2: Tính tiền một phiên",
      newTitle: "3.2. Nhiệm vụ 2: Tính tiền một phiên",
      ops: [
        { tag: "equal", old: "làm tròn lên thành", new: "làm tròn lên thành" },
        { tag: "replace", old: "90.000.", new: "91.000." },
      ],
    },
  ],
  unchangedCount: 25,
  truncated: false,
  changeSummary: { text: DRAFT, source: "llm", status: "draft" },
};
const NONE: SpecVersionDiffView = {
  ...diff,
  previous: null,
  state: "none",
  sections: [],
  unchangedCount: 0,
  changeSummary: null,
};

let confirm: ReturnType<typeof spyConfirm>;
function spyConfirm() {
  return vi.spyOn(assignments, "confirmSpecVersion").mockResolvedValue(f8);
}
beforeEach(() => {
  vi.spyOn(assignments, "fetchSpecVersion").mockResolvedValue(f7);
  confirm = spyConfirm();
});
// jsdom fires no animationend, so an animated dialog would never close.
beforeAll(() => ConfigProvider.config({ theme: { token: { motion: false } } }));
afterEach(async () => {
  Modal.destroyAll();
  await waitFor(() => expect(document.querySelector(".ant-modal-confirm")).toBeNull());
  vi.restoreAllMocks();
});

function renderDrawer(view: SpecVersionDiffView | Error) {
  const fetch = vi.spyOn(assignments, "fetchSpecVersionDiff");
  if (view instanceof Error) fetch.mockRejectedValue(view);
  else fetch.mockResolvedValue(view);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <SpecPreviewDrawer
        assignmentId="a1"
        currentSpecId={f8.currentSpecId}
        documentId={f7.documentId}
        onConfirmed={() => {}}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  return fetch;
}

// What one chapter inserted before them does to `count` sections: new numbers, same words.
function renumbered(count: number): VersionDiffSection[] {
  return Array.from({ length: count }, (_, i) => ({
    status: "changed",
    oldKey: `n:${i + 2}`,
    newKey: `n:${i + 3}`,
    oldTitle: `${i + 2}. Phần ${i + 1}`,
    newTitle: `${i + 3}. Phần ${i + 1}`,
    ops: [],
  }));
}
const renumberedButton = () => screen.queryByRole("button", { name: /chỉ đổi số thứ tự hoặc tên/ });
const summaryBox = () => screen.findByRole("textbox", { name: "Tóm tắt thay đổi" });
const confirmButton = () => screen.getByRole("button", { name: "Xác nhận phiên bản này" });

describe("diffSegments", () => {
  it("splits a replacement into a removed and an added part", () => {
    expect(
      diffSegments([
        { tag: "equal", old: "a", new: "a" },
        { tag: "replace", old: "b", new: "c" },
        { tag: "insert", old: "", new: "d" },
        { tag: "delete", old: "e", new: "" },
      ]),
    ).toEqual([
      { kind: "same", text: "a" },
      { kind: "removed", text: "b" },
      { kind: "added", text: "c" },
      { kind: "added", text: "d" },
      { kind: "removed", text: "e" },
    ]);
  });
});

describe("spec diff polling (E4)", () => {
  it("asks again every 3 s only while the diff is pending", () => {
    const { refetchInterval } = specDiffQueryOptions("a1", "d1");
    const at = (data: SpecVersionDiffView | undefined) =>
      typeof refetchInterval === "function" &&
      refetchInterval({ state: { data } } as Parameters<typeof refetchInterval>[0]);
    expect(at({ ...diff, state: "pending" })).toBe(3000);
    expect(at(diff)).toBe(false);
    expect(at(undefined)).toBe(false);
  });
});

describe("SpecPreviewDrawer with a previous version", () => {
  it("shows removed and added words, also to a screen reader", async () => {
    const fetch = renderDrawer(diff);
    const title = await screen.findByText("3.2. Nhiệm vụ 2: Tính tiền một phiên");
    const section = title.closest("section")!;
    expect(within(section).getByText("Mục thay đổi")).toBeInTheDocument();
    expect(section.querySelector("del")).toHaveTextContent("đã bỏ: 90.000.");
    expect(section.querySelector("ins")).toHaveTextContent("đã thêm: 91.000.");
    expect(within(section).getByText("đã bỏ:")).toHaveClass("sr-only");
    expect(screen.getByText("25 mục không đổi.")).toBeInTheDocument();
    expect(
      screen.getByText("Sinh viên chỉ thấy tóm tắt sau khi bạn xác nhận"),
    ).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("a1", f7.documentId);
  });

  it("says when the list of changes is cut", async () => {
    renderDrawer({ ...diff, truncated: true });
    expect(await screen.findByText(/chỉ hiện một phần/)).toBeInTheDocument();
  });

  it("confirms with the draft as it stands", async () => {
    renderDrawer(diff);
    expect(await summaryBox()).toHaveValue(DRAFT);
    await userEvent.click(confirmButton());
    await waitFor(() => expect(confirm.mock.calls).toEqual([["a1", f7.documentId, IDENTIFIERS, DRAFT]]));
  });

  it("marks the prefilled summary as an AI draft until the lecturer edits it", async () => {
    renderDrawer(diff);
    const box = await summaryBox();
    expect(screen.getByText(AI_DRAFT_NOTE)).toBeInTheDocument();
    expect(box).toHaveAccessibleDescription(AI_DRAFT_NOTE);
    fireEvent.change(box, { target: { value: "Ví dụ 2 đổi kết quả." } });
    expect(screen.queryByText(AI_DRAFT_NOTE)).not.toBeInTheDocument();
  });

  it.each([
    ["llm", "confirmed"],
    ["lecturer", "draft"],
  ] as const)("does not call a summary (%s, %s) an AI draft", async (source, status) => {
    renderDrawer({ ...diff, changeSummary: { text: DRAFT, source, status } });
    expect(await summaryBox()).toHaveValue(DRAFT);
    expect(screen.queryByText(AI_DRAFT_NOTE)).not.toBeInTheDocument();
  });

  it("confirms with the edited summary, trimmed", async () => {
    renderDrawer(diff);
    fireEvent.change(await summaryBox(), { target: { value: " Ví dụ 2 đổi kết quả. " } });
    await userEvent.click(confirmButton());
    await waitFor(() =>
      expect(confirm.mock.calls).toEqual([
        ["a1", f7.documentId, IDENTIFIERS, "Ví dụ 2 đổi kết quả."],
      ]),
    );
  });

  it("confirms without a summary when the lecturer empties it", async () => {
    renderDrawer(diff);
    fireEvent.change(await summaryBox(), { target: { value: "" } });
    expect(await summaryBox()).toHaveValue("");
    await userEvent.click(confirmButton());
    await waitFor(() => expect(confirm.mock.calls).toEqual([["a1", f7.documentId, IDENTIFIERS]]));
  });

  it("says that an empty box keeps a confirmed summary, and only then", async () => {
    const note = /để trống ô này thì nội dung đã xác nhận được giữ nguyên/;
    renderDrawer({ ...diff, changeSummary: { text: DRAFT, source: "llm", status: "confirmed" } });
    const box = await summaryBox();
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: "  " } });
    expect(screen.getByText(note)).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "Ví dụ 2 đổi kết quả." } });
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  });

  const confirmed: SpecVersionDiffView = {
    ...diff,
    changeSummary: { text: DRAFT, source: "llm", status: "confirmed" },
  };
  const withdrawButton = () => screen.findByRole("button", { name: "Rút tóm tắt" });
  // The drawer is a dialog too.
  const dialog = async () =>
    (
      await screen.findByText("Rút tóm tắt đã gửi?", { selector: ".ant-modal-confirm-title" })
    ).closest<HTMLElement>(".ant-modal-confirm")!;

  it("withdraw asks first", async () => {
    const withdraw = vi.spyOn(assignments, "withdrawChangeSummary").mockResolvedValue(f8);
    renderDrawer(confirmed);
    await userEvent.click(await withdrawButton());
    expect(await dialog()).toHaveTextContent(
      "Sinh viên sẽ không còn thấy tóm tắt này, kể cả trong thông báo đã nhận. Tóm tắt bạn xác nhận sau đó không được đưa vào các thông báo này.",
    );
    await userEvent.click(within(await dialog()).getByRole("button", { name: "Huỷ" }));
    expect(withdraw).not.toHaveBeenCalled();
  });

  it("withdraw sends the flag and refills the box", async () => {
    const withdraw = vi.spyOn(assignments, "withdrawChangeSummary");
    const fetch = renderDrawer(confirmed);
    withdraw.mockImplementation(async () => {
      fetch.mockResolvedValue(diff);
      return f8;
    });
    fireEvent.change(await summaryBox(), { target: { value: "" } });
    await userEvent.click(await withdrawButton());
    await userEvent.click(within(await dialog()).getByRole("button", { name: "Rút tóm tắt" }));
    await waitFor(async () => expect(await summaryBox()).toHaveValue(DRAFT));
    expect(withdraw).toHaveBeenCalledExactlyOnceWith("a1", f7.documentId);
    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Rút tóm tắt" })).not.toBeInTheDocument(),
    );
  });

  it("keeps what the lecturer typed when the summary is withdrawn", async () => {
    const withdraw = vi.spyOn(assignments, "withdrawChangeSummary").mockResolvedValue(f8);
    renderDrawer(confirmed);
    fireEvent.change(await summaryBox(), { target: { value: "Bản viết lại" } });
    await userEvent.click(await withdrawButton());
    await userEvent.click(within(await dialog()).getByRole("button", { name: "Rút tóm tắt" }));
    await waitFor(() => expect(withdraw).toHaveBeenCalled());
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    expect(await summaryBox()).toHaveValue("Bản viết lại");
  });

  it("explains a failed withdrawal", async () => {
    vi.spyOn(assignments, "withdrawChangeSummary").mockRejectedValue(new ApiError(403));
    renderDrawer(confirmed);
    await userEvent.click(await withdrawButton());
    await userEvent.click(within(await dialog()).getByRole("button", { name: "Rút tóm tắt" }));
    expect(await screen.findByText("Bạn không có quyền thực hiện thao tác này")).toBeInTheDocument();
    expect(await withdrawButton()).toBeEnabled();
  });

  it("no withdraw button for a draft", async () => {
    renderDrawer(diff);
    await summaryBox();
    expect(screen.queryByRole("button", { name: "Rút tóm tắt" })).not.toBeInTheDocument();
  });

  it("does not say so for a draft that was never confirmed", async () => {
    renderDrawer(diff);
    fireEvent.change(await summaryBox(), { target: { value: "" } });
    expect(screen.queryByText(/nội dung đã xác nhận được giữ nguyên/)).not.toBeInTheDocument();
  });

  it("refuses a summary of 4.001 characters", async () => {
    renderDrawer(diff);
    fireEvent.change(await summaryBox(), { target: { value: "a".repeat(4001) } });
    expect(await screen.findByText("Tóm tắt dài tối đa 4.000 ký tự.")).toBeInTheDocument();
    expect(await summaryBox()).toHaveAttribute("aria-invalid", "true");
    expect(confirmButton()).toBeDisabled();
    await userEvent.click(confirmButton());
    expect(confirm).not.toHaveBeenCalled();
  });

  it("counts the summary in characters as the server does, not in UTF-16 units", async () => {
    const text = "𝑛".repeat(4000);
    renderDrawer(diff);
    fireEvent.change(await summaryBox(), { target: { value: text } });
    expect(screen.queryByText("Tóm tắt dài tối đa 4.000 ký tự.")).not.toBeInTheDocument();
    await userEvent.click(confirmButton());
    await waitFor(() => expect(confirm.mock.calls).toEqual([["a1", f7.documentId, IDENTIFIERS, text]]));
  });

  // C20: a section says for itself whether it lost words.
  const cutSection: VersionDiffSection = { ...diff.sections[0], ops: [], truncated: true };
  const whole = (sections: VersionDiffSection[]) => sections.map((s) => ({ ...s, truncated: false }));

  it("one cut section does not stop the grouping", async () => {
    renderDrawer({ ...diff, truncated: true, sections: [cutSection, ...whole(renumbered(2))] });
    expect(await screen.findByText("2 mục chỉ đổi số thứ tự hoặc tên")).toBeInTheDocument();
    expect(screen.getAllByText("Mục thay đổi")).toHaveLength(1);
  });

  it("a cut section is not grouped", async () => {
    renderDrawer({ ...diff, sections: [cutSection] });
    const section = (await screen.findByText(cutSection.newTitle!)).closest("section")!;
    expect(within(section).getByText(/hoặc đoạn thay đổi quá dài/)).toBeInTheDocument();
    expect(renumberedButton()).not.toBeInTheDocument();
  });

  it.each([undefined, null])("a diff without per-section flags behaves as before (%s)", async (flag) => {
    const sections = renumbered(2).map((s) => ({ ...s, truncated: flag }));
    renderDrawer({ ...diff, truncated: true, sections });
    expect(await screen.findAllByText("Mục thay đổi")).toHaveLength(2);
    expect(renumberedButton()).not.toBeInTheDocument();
  });

  // `truncated` is one flag for the whole diff, so an edit too long to keep looks like a new number.
  it("keeps a changed section without words among the changes when the diff is cut", async () => {
    renderDrawer({
      ...diff,
      truncated: true,
      sections: [{ ...diff.sections[0], ops: [] }, ...renumbered(2)],
    });
    const section = (await screen.findByText(diff.sections[0].newTitle!)).closest("section")!;
    expect(within(section).getByText(/chỉ đổi tên hoặc số thứ tự/)).toBeInTheDocument();
    expect(screen.getAllByText("Mục thay đổi")).toHaveLength(3);
    expect(renumberedButton()).not.toBeInTheDocument();
  });

  it("collects the sections that only got a new number behind one button after the real changes", async () => {
    const added = { ...diff.sections[0], status: "added" as const, oldKey: null, oldTitle: null, newTitle: "2. Chương mới" };
    const removed = { ...diff.sections[0], status: "removed" as const, newKey: null, newTitle: null, oldTitle: "9. Phụ lục", ops: [] };
    renderDrawer({ ...diff, sections: [added, ...renumbered(21), diff.sections[0], removed] });

    const button = await screen.findByRole("button", { name: "21 mục chỉ đổi số thứ tự hoặc tên" });
    const cards = [...document.querySelectorAll("section")];
    expect(cards.map((c) => c.querySelector("span")?.textContent)).toEqual([
      "2. Chương mới",
      diff.sections[0].newTitle,
      "9. Phụ lục",
    ]);
    expect(cards[2].compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("2. Phần 1 → 3. Phần 1")).not.toBeInTheDocument();

    button.focus();
    await userEvent.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-expanded", "true");
    const list = document.getElementById(button.getAttribute("aria-controls")!)!;
    expect(within(list).getAllByRole("listitem")).toHaveLength(21);
    expect(within(list).getByText("2. Phần 1 → 3. Phần 1")).toBeInTheDocument();

    await userEvent.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("2. Phần 1 → 3. Phần 1")).not.toBeInTheDocument();
  });

  it("has no such group when no section only got a new number", async () => {
    renderDrawer(diff);
    await screen.findByText(diff.sections[0].newTitle!);
    expect(renumberedButton()).not.toBeInTheDocument();
  });

  it.each([
    ["added", "Mục mới"],
    ["removed", "Mục bị bỏ"],
  ] as const)("does not call an %s heading without own text a renamed one", async (status, tag) => {
    const heading = { ...diff.sections[0], status, ops: [] };
    renderDrawer({ ...diff, sections: [heading] });
    const section = (await screen.findByText(tag)).closest("section")!;
    expect(within(section).getByText(/dưới tiêu đề này không có nội dung riêng/)).toBeInTheDocument();
    expect(within(section).queryByText(/chỉ đổi tên hoặc số thứ tự/)).not.toBeInTheDocument();
  });

  it("shows two changed sections that have the same heading", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const example = { ...diff.sections[0], oldTitle: "Ví dụ", newTitle: "Ví dụ" };
    renderDrawer({ ...diff, sections: [example, example] });
    expect(await screen.findAllByText("Ví dụ")).toHaveLength(2);
    expect(logged.mock.calls.flat().join(" ")).not.toContain("same key");
  });

  it("names the version it compares with", async () => {
    renderDrawer({ ...diff, version: 5, previous: { ...diff.previous!, version: 3 } });
    expect(
      await screen.findByRole("heading", { name: "Thay đổi so với phiên bản 3" }),
    ).toBeInTheDocument();
  });

  it("shows a ready diff without the previous version", async () => {
    renderDrawer({ ...diff, previous: null });
    expect(
      await screen.findByRole("heading", { name: "Thay đổi so với phiên bản trước" }),
    ).toBeInTheDocument();
    expect(await screen.findByText(diff.sections[0].newTitle!)).toBeInTheDocument();
    expect(await summaryBox()).toHaveValue(DRAFT);
  });

  it("asks for an own summary when the versions cannot be compared", async () => {
    renderDrawer({ ...diff, state: "unavailable", sections: [], changeSummary: null });
    expect(
      await screen.findByText("Không so được với phiên bản 1; hãy tự viết tóm tắt"),
    ).toBeInTheDocument();
    expect(await summaryBox()).toHaveValue("");
  });
});

describe("SpecPreviewDrawer without a usable diff", () => {
  async function confirmsWithThreeArguments() {
    await userEvent.click(await screen.findByRole("button", { name: "Xác nhận phiên bản này" }));
    await waitFor(() => expect(confirm.mock.calls).toEqual([["a1", f7.documentId, IDENTIFIERS]]));
  }

  it("has no summary box for a first version", async () => {
    const fetch = renderDrawer(NONE);
    await screen.findByText("normalizePlate");
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole("textbox", { name: "Tóm tắt thay đổi" })).not.toBeInTheDocument();
    await confirmsWithThreeArguments();
  });

  it("does not block the confirmation while the diff is pending", async () => {
    renderDrawer({ ...diff, state: "pending", sections: [], changeSummary: null });
    expect(await screen.findByText("Đang so với phiên bản 1…")).toBeInTheDocument();
    await confirmsWithThreeArguments();
  });

  it("does not block the confirmation when the diff cannot be loaded", async () => {
    renderDrawer(new Error("SECRET"));
    expect(await screen.findByText("Đã có lỗi xảy ra, vui lòng thử lại")).toBeInTheDocument();
    await confirmsWithThreeArguments();
  });
});
