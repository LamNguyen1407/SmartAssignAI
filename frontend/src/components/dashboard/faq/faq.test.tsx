import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import { toast } from "react-toastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FaqPage from "@/app/(dashboard)/dashboard/assignment/[id]/faq/page";
import axiosClient from "@/config/axios.config";
import type { AssignmentView } from "@/interface/assignment.interface";
import type { FaqView } from "@/interface/lecturerLoop.interface";
import * as assignments from "@/services/assignment.service";
import * as faqs from "@/services/faq.service";
import { readJsonFixture } from "@/test/fixtures";
import { ingestStatusText } from "./ingest-status-text";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "a1" }) }));

const f8 = readJsonFixture<AssignmentView>("assignment-view.json");

const faq: FaqView = {
  id: "id1",
  assignmentId: "a1",
  seq: 1,
  ref: "f1",
  question: "Phúc khảo thế nào?",
  answer: "Gửi yêu cầu trong **3 ngày**.",
  appliesFromVersion: 1,
  status: "published",
  ingestStatus: "ready",
  ingestError: null,
  revisionOf: null,
  sourceEscalationId: null,
  removalPending: false,
  createdAt: "2026-12-11T08:00:00.000Z",
  updatedAt: "2026-12-11T08:00:00.000Z",
};
const failed: FaqView = {
  ...faq,
  id: "id2",
  seq: 2,
  ref: "f2",
  question: "Nộp muộn được không?",
  ingestStatus: "failed",
  ingestError: { code: "provider_unavailable", message: "SECRET" },
};

function apiError(status: number, data: object): AxiosError {
  return new AxiosError("SECRET", "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    statusText: "",
    data,
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

beforeEach(() => {
  vi.spyOn(assignments, "fetchAssignment").mockResolvedValue({
    ...f8,
    currentSpec: { ...f8.currentSpec!, version: 3 },
  });
  // The consent query.
  vi.spyOn(axiosClient, "get").mockResolvedValue({
    data: { consentedAt: "2026-12-11T00:00:00Z", version: 2 },
  } as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <FaqPage />
    </QueryClientProvider>,
  );
}

async function rowOf(question: string) {
  return (await screen.findByText(question)).closest("tr")!;
}

const setText = (name: string, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });

describe("ingestStatusText", () => {
  it.each([
    [{ ingestStatus: "queued" }, "Đang nạp: bot chưa dùng được"],
    [{ ingestStatus: "running" }, "Đang nạp: bot chưa dùng được"],
    [{ ingestStatus: "ready" }, "Bot đã dùng được"],
    [{ status: "retired" }, "Đã gỡ"],
    [
      { status: "retired", removalPending: true },
      "Đang gỡ khỏi kho tri thức: bot có thể còn dùng mục này",
    ],
  ] as [Partial<FaqView>, string][])("%o → %s", (over, text) => {
    expect(ingestStatusText({ ...faq, ...over })).toBe(text);
  });

  // The list has no "Thử lại" button and an entry has no file: the texts of a spec do not fit.
  it.each([
    ["provider_unavailable", "Nhà cung cấp AI đang quá tải hoặc tạm ngưng."],
    ["attempts_exhausted", "Hệ thống đã thử nhiều lần nhưng chưa nạp xong."],
    ["canceled", "Việc nạp đã bị huỷ."],
    ["internal_error", "Hệ thống gặp lỗi khi nạp."],
    ["a_new_code", "Hệ thống gặp lỗi khi nạp."],
  ])("explains %s and how to load the entry again", (code, reason) => {
    expect(ingestStatusText({ ...failed, ingestError: { code, message: "SECRET" } })).toBe(
      `Bot chưa có câu trả lời này. Nạp lỗi: ${reason} Để nạp lại, bấm Sửa rồi lưu, không cần đổi nội dung.`,
    );
  });

  it("says that a failed revision leaves the question without an answer", () => {
    expect(ingestStatusText({ ...failed, revisionOf: "id1" })).toContain(
      "Mục cũ đã được rút, nên hiện không có câu trả lời nào cho câu hỏi này.",
    );
  });
});

describe("FaqPage", () => {
  it("lists the entries of the assignment with their state in words", async () => {
    const list = vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq, failed]);
    renderPage();
    expect(await screen.findByText("f1")).toBeInTheDocument();
    expect(screen.getByText("f2")).toBeInTheDocument();
    expect(screen.getByText("Bot đã dùng được")).toBeInTheDocument();
    expect(
      screen.getByText(/Nạp lỗi: Nhà cung cấp AI đang quá tải hoặc tạm ngưng\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/provider_unavailable|SECRET/)).not.toBeInTheDocument();
    expect(list).toHaveBeenCalledWith("a1", undefined);
  });

  it("explains how much FAQ text the bot reads", async () => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    renderPage();
    expect(
      await screen.findByText(
        "Bot chỉ đọc được khoảng 18.000 ký tự FAQ mỗi bài. Vượt mức đó, các mục cũ nhất không còn được dùng dù vẫn ghi “Bot đã dùng được”: hãy gộp hoặc rút bớt mục cũ.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the whole answer as Markdown when a row is expanded", async () => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Expand row" }));
    expect(screen.getByText("3 ngày").tagName).toBe("STRONG");
  });

  // jsdom has no layout, so this checks the widths the table asks for. A 1280 px screen leaves it
  // 866 px; a wider table puts the action buttons out of sight.
  it("fits a 1280 px screen with room for the question", async () => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    renderPage();
    await rowOf(faq.question);
    expect(parseInt(screen.getByRole("table").style.width)).toBeLessThanOrEqual(866);
    const fixed = [...document.querySelectorAll("col")].map((c) => parseInt(c.style.width) || 0);
    // 48 px: the column of the expand button.
    expect(866 - 48 - fixed.reduce((sum, w) => sum + w, 0)).toBeGreaterThanOrEqual(300);
  });

  it("offers Thêm FAQ when there is none, and creates one for this assignment", async () => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValueOnce([]).mockResolvedValue([faq]);
    const create = vi.spyOn(faqs, "createFaq").mockResolvedValue(faq);
    renderPage();
    expect(await screen.findByText("Bài này chưa có mục FAQ nào.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Thêm FAQ" }));
    await screen.findByRole("textbox", { name: "Câu hỏi" });
    expect(screen.getByText(/^Xoá tên, mã số sinh viên hay thông tin cá nhân/)).toBeInTheDocument();
    setText("Câu hỏi", " Phúc khảo thế nào? ");
    setText("Câu trả lời", "Trong 3 ngày.");
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0]).toStrictEqual({
      assignmentId: "a1",
      question: "Phúc khảo thế nào?",
      answer: "Trong 3 ngày.",
      appliesFromVersion: 3,
      clientKey: expect.any(String),
    });
    expect(await screen.findByText("f1")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("pre-fills Sửa with the entry and sends a revision", async () => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    const revise = vi.spyOn(faqs, "reviseFaq").mockResolvedValue({ ...faq, revisionOf: "id1" });
    renderPage();
    await userEvent.click(within(await rowOf(faq.question)).getByRole("button", { name: "Sửa" }));
    expect(await screen.findByRole("textbox", { name: "Câu hỏi" })).toHaveValue(faq.question);
    setText("Câu trả lời", "Trong 5 ngày.");
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    await waitFor(() =>
      expect(revise).toHaveBeenCalledWith("id1", {
        question: faq.question,
        answer: "Trong 5 ngày.",
        appliesFromVersion: 1,
      }),
    );
  });

  // K21: a repeat after an interrupted attempt returns the text stored the first time.
  it.each([
    ["Trong 3 ngày.", true],
    ["Trong 7 ngày.", false],
  ])("server kept %j for a sent \"Trong 7 ngày.\": warns %s", async (stored, warns) => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    vi.spyOn(faqs, "reviseFaq").mockResolvedValue({ ...faq, answer: stored });
    const warning = vi.spyOn(toast, "warning");
    renderPage();
    await userEvent.click(within(await rowOf(faq.question)).getByRole("button", { name: "Sửa" }));
    await screen.findByRole("textbox", { name: "Câu hỏi" });
    setText("Câu trả lời", "Trong 7 ngày.");
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    if (warns) {
      expect(warning).toHaveBeenCalledWith(expect.stringContaining("nội dung của lần gửi trước"));
    } else {
      expect(warning).not.toHaveBeenCalled();
    }
  });

  // The server also keeps the question and the version of the first attempt.
  it.each([
    ["only the question", { question: "Câu hỏi của lần gửi trước" }],
    ["warns when only the version differs", { appliesFromVersion: 2 }],
  ])("warns about a different stored entry: %s", async (_, stored) => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    vi.spyOn(faqs, "reviseFaq").mockResolvedValue({ ...faq, ...stored });
    const warning = vi.spyOn(toast, "warning");
    renderPage();
    await userEvent.click(within(await rowOf(faq.question)).getByRole("button", { name: "Sửa" }));
    await screen.findByRole("textbox", { name: "Câu hỏi" });
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    await waitFor(() =>
      expect(warning).toHaveBeenCalledWith(expect.stringContaining("nội dung của lần gửi trước")),
    );
  });

  it("retry reuses the key", async () => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    const create = vi
      .spyOn(faqs, "createFaq")
      .mockRejectedValueOnce(new AxiosError("offline", "ERR_NETWORK"))
      .mockResolvedValue(faq);
    renderPage();
    const fillAndSave = async () => {
      await userEvent.click(await screen.findByRole("button", { name: "Thêm FAQ" }));
      await screen.findByRole("textbox", { name: "Câu hỏi" });
      setText("Câu hỏi", faq.question);
      setText("Câu trả lời", faq.answer);
      await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    };
    await fillAndSave();
    await screen.findByText(/Không kết nối được tới máy chủ/);
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await fillAndSave(); // a new form
    await waitFor(() => expect(create).toHaveBeenCalledTimes(3));
    const [first, again, next] = create.mock.calls.map(([body]) => body.clientKey);
    expect(first).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(again).toBe(first);
    expect(next).not.toBe(first);
  });

  // `crypto.randomUUID` exists only on https and localhost.
  it("revises and creates without crypto.randomUUID", async () => {
    vi.stubGlobal("crypto", {});
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    const create = vi.spyOn(faqs, "createFaq").mockResolvedValue(faq);
    renderPage();
    await userEvent.click(within(await rowOf(faq.question)).getByRole("button", { name: "Sửa" }));
    expect(await screen.findByRole("textbox", { name: "Câu hỏi" })).toHaveValue(faq.question);
    await userEvent.click(screen.getByRole("button", { name: "Huỷ" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Thêm FAQ" }));
    await screen.findByRole("textbox", { name: "Câu hỏi" });
    setText("Câu hỏi", "Câu mẫu?");
    setText("Câu trả lời", "Trả lời mẫu");
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0].clientKey).toBeUndefined();
  });

  it("counts the answer in characters as the server does, not in UTF-16 units", async () => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    const revise = vi.spyOn(faqs, "reviseFaq").mockResolvedValue(faq);
    renderPage();
    await userEvent.click(within(await rowOf(faq.question)).getByRole("button", { name: "Sửa" }));
    await screen.findByRole("textbox", { name: "Câu trả lời" });
    setText("Câu trả lời", "😀".repeat(8001));
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    expect(await screen.findByText("Câu trả lời dài tối đa 8.000 ký tự.")).toBeInTheDocument();
    expect(revise).not.toHaveBeenCalled();
    setText("Câu trả lời", "😀".repeat(8000));
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    await waitFor(() => expect(revise).toHaveBeenCalledTimes(1));
  });

  it("marks an empty question as invalid", async () => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    renderPage();
    await userEvent.click(within(await rowOf(faq.question)).getByRole("button", { name: "Sửa" }));
    const question = await screen.findByRole("textbox", { name: "Câu hỏi" });
    expect(question).toHaveAttribute("aria-invalid", "false");
    setText("Câu hỏi", " ");
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    await screen.findByText("Nhập câu hỏi.");
    expect(question).toHaveAttribute("aria-invalid", "true");
    expect(question).toHaveAccessibleDescription("Nhập câu hỏi.");
  });

  it("explains a revision of an entry retired meanwhile and loads the list again", async () => {
    const list = vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    vi.spyOn(faqs, "reviseFaq").mockRejectedValue(
      apiError(409, { statusCode: 409, code: "faq_retired", message: "SECRET" }),
    );
    renderPage();
    await userEvent.click(within(await rowOf(faq.question)).getByRole("button", { name: "Sửa" }));
    await screen.findByRole("textbox", { name: "Câu hỏi" });
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    expect(await screen.findByText("Mục FAQ này đã được rút")).toBeInTheDocument();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it("acknowledges the kinds that were found: asks to confirm personal data before saving with the flag", async () => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    const revise = vi
      .spyOn(faqs, "reviseFaq")
      .mockRejectedValueOnce(apiError(400, { code: "personal_data_found", kinds: ["student_id"] }))
      .mockResolvedValueOnce(faq);
    renderPage();
    await userEvent.click(within(await rowOf(faq.question)).getByRole("button", { name: "Sửa" }));
    await screen.findByRole("textbox", { name: "Câu hỏi" });
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    await userEvent.click(await screen.findByRole("checkbox", { name: /Tôi đã kiểm tra/ }));
    expect(screen.getByText(/dãy số giống mã số sinh viên/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Lưu mục FAQ" }));
    await waitFor(() => expect(revise).toHaveBeenCalledTimes(2));
    expect(revise.mock.calls[0][1]).not.toHaveProperty("acknowledgedKinds");
    expect(revise.mock.calls[1][1]).toMatchObject({
      acknowledgePersonalData: true,
      acknowledgedKinds: ["student_id"],
    });
  });

  it("retires an entry only after a confirmation, then loads the list again", async () => {
    const list = vi
      .spyOn(faqs, "fetchFaq")
      .mockResolvedValueOnce([faq])
      .mockResolvedValue([{ ...faq, status: "retired", removalPending: true }]);
    const retire = vi.spyOn(faqs, "retireFaq").mockResolvedValue({ ...faq, status: "retired" });
    renderPage();
    await userEvent.click(within(await rowOf(faq.question)).getByRole("button", { name: "Rút" }));
    const dialog = await screen.findByRole("dialog");
    expect(retire).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Rút mục này" }));
    await waitFor(() => expect(retire).toHaveBeenCalledWith("id1"));
    expect(await screen.findByText(/Đang gỡ khỏi kho tri thức/)).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
    const row = await rowOf(faq.question);
    expect(within(row).queryByRole("button", { name: "Sửa" })).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Rút" })).not.toBeInTheDocument();
  });

  it("explains a failed list and offers Thử lại", async () => {
    const list = vi.spyOn(faqs, "fetchFaq").mockRejectedValue(apiError(403, {}));
    renderPage();
    expect(await screen.findByText("Bạn không có quyền thực hiện thao tác này")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });
});
