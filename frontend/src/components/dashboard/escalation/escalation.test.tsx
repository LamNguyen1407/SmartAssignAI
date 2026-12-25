import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import EscalationsPage from "@/app/(dashboard)/dashboard/escalations/page";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import axiosClient from "@/config/axios.config";
import type { AssignmentView } from "@/interface/assignment.interface";
import type { EscalationLecturerView, FaqView } from "@/interface/lecturerLoop.interface";
import * as assignments from "@/services/assignment.service";
import * as consent from "@/services/consent.service";
import * as escalations from "@/services/escalation.service";
import * as faqs from "@/services/faq.service";
import { useAuthStore } from "@/stores/useAuthStore";
import { readJsonFixture } from "@/test/fixtures";
import { AnswerEscalationModal } from "./AnswerEscalationModal";
import { CloseEscalationModal } from "./CloseEscalationModal";
import { EscalationTable } from "./EscalationTable";
import { LinkFaqModal } from "./LinkFaqModal";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.search),
  usePathname: () => "/dashboard/escalations",
}));

const f8 = readJsonFixture<AssignmentView>("assignment-view.json");
const ID = "e1";

const open: EscalationLecturerView = {
  id: ID,
  assignmentId: f8.id,
  assignmentTitle: "Trạm sạc xe điện",
  question: "Có được phúc khảo không?",
  botAnswer: "Đề không nói về phúc khảo.",
  botStatus: "not_in_spec",
  reason: "student_flagged",
  status: "open",
  faqEntryId: null,
  resolutionNote: null,
  createdAt: "2026-12-11T08:00:00.000Z",
  resolvedAt: null,
};

const faq: FaqView = {
  id: "f1",
  assignmentId: f8.id,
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

function apiError(status: number, data: object): AxiosError {
  return new AxiosError("SECRET", "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    statusText: "",
    data,
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

// Only the consent query still reaches axios in these tests.
const consented = (consentedAt: string | null) => ({ data: { consentedAt, version: 2 } }) as never;
let readConsent: MockInstance<typeof axiosClient.get>;

beforeEach(() => {
  nav.search = "";
  nav.replace.mockReset();
  vi.spyOn(assignments, "fetchAssignment").mockResolvedValue({
    ...f8,
    currentSpec: { ...f8.currentSpec!, version: 3 },
  });
  readConsent = vi
    .spyOn(axiosClient, "get")
    .mockResolvedValue(consented("2026-12-11T00:00:00Z"));
});
afterEach(() => vi.restoreAllMocks());

function renderWith(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return { invalidate };
}

describe("EscalationTable", () => {
  const handlers = { onAnswer: vi.fn(), onLink: vi.fn(), onClose: vi.fn() };

  it("shows a forwarded question with its assignment, reason and state", () => {
    renderWith(<EscalationTable items={[open]} loading={false} {...handlers} />);
    expect(screen.getByText("Trạm sạc xe điện")).toBeInTheDocument();
    expect(screen.getByText("Có được phúc khảo không?")).toBeInTheDocument();
    expect(screen.getByText("Đề không quy định")).toBeInTheDocument();
    expect(screen.getByText("Sinh viên tự chuyển")).toBeInTheDocument();
    expect(screen.getByText("Chờ trả lời")).toBeInTheDocument();
    expect(screen.getByText(/11\/12\/2026|11\/12\/26/)).toBeInTheDocument();
  });

  it("offers the three actions for an open row only", async () => {
    const answered = { ...open, id: "e2", status: "answered" as const, faqEntryId: "f1" };
    renderWith(<EscalationTable items={[open, answered]} loading={false} {...handlers} />);
    const rows = screen.getAllByRole("row").slice(1);
    await userEvent.click(within(rows[0]).getByRole("button", { name: "Trả lời" }));
    expect(handlers.onAnswer).toHaveBeenCalledWith(open);
    await userEvent.click(within(rows[0]).getByRole("button", { name: "Gắn FAQ có sẵn" }));
    expect(handlers.onLink).toHaveBeenCalledWith(open);
    await userEvent.click(within(rows[0]).getByRole("button", { name: "Đóng" }));
    expect(handlers.onClose).toHaveBeenCalledWith(open);
    expect(within(rows[1]).getByText("Đã trả lời")).toBeInTheDocument();
    for (const name of ["Trả lời", "Gắn FAQ có sẵn", "Đóng"]) {
      expect(within(rows[1]).queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("shows what the bot answered when a row is expanded", async () => {
    renderWith(<EscalationTable items={[open]} loading={false} {...handlers} />);
    await userEvent.click(screen.getByRole("button", { name: "Expand row" }));
    expect(screen.getByText("Đề không nói về phúc khảo.")).toBeInTheDocument();
  });

  // jsdom has no layout, so this checks the widths the table asks for. A 1280 px screen leaves it
  // 866 px; a wider table puts the action buttons out of sight.
  it("fits a 1280 px screen with room for the question", () => {
    renderWith(<EscalationTable items={[open]} loading={false} {...handlers} />);
    expect(parseInt(screen.getByRole("table").style.width)).toBeLessThanOrEqual(866);
    const fixed = [...document.querySelectorAll("col")].map((c) => parseInt(c.style.width) || 0);
    // 48 px: the column of the expand button.
    expect(866 - 48 - fixed.reduce((sum, w) => sum + w, 0)).toBeGreaterThanOrEqual(300);
  });
});

describe("EscalationsPage", () => {
  it("lists the open questions by default and opens the answer form", async () => {
    const list = vi.spyOn(escalations, "fetchEscalations").mockResolvedValue([open]);
    renderWith(<EscalationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Trả lời" }));
    expect(list).toHaveBeenCalledWith({ status: "open" });
    expect(await screen.findByRole("dialog")).toHaveTextContent("Trả lời câu hỏi");
  });

  it("reads the state from the URL and writes a new choice there", async () => {
    nav.search = "status=answered";
    const list = vi.spyOn(escalations, "fetchEscalations").mockResolvedValue([]);
    renderWith(<EscalationsPage />);
    expect(await screen.findByText("Không có câu hỏi nào ở trạng thái này.")).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith({ status: "answered" });
    await userEvent.click(screen.getByText("Đã đóng"));
    expect(nav.replace).toHaveBeenCalledWith("/dashboard/escalations?status=closed");
  });

  it("explains a refused list and offers Thử lại", async () => {
    const list = vi
      .spyOn(escalations, "fetchEscalations")
      .mockRejectedValue(apiError(403, { statusCode: 403, message: "Forbidden resource" }));
    renderWith(<EscalationsPage />);
    expect(await screen.findByText("Bạn không có quyền thực hiện thao tác này")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });
});

describe("AnswerEscalationModal", () => {
  const question = () => screen.findByRole("textbox", { name: "Câu hỏi" });
  const answerBox = () => screen.findByRole("textbox", { name: "Câu trả lời" });
  const submit = () => screen.getByRole("button", { name: "Lưu và trả lời" });
  const setText = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });

  it("warns about personal data and sends the trimmed text with the current version", async () => {
    const send = vi.spyOn(escalations, "answerEscalation").mockResolvedValue({
      escalation: { ...open, status: "answered" },
      faq,
    });
    const onClose = vi.fn();
    const { invalidate } = renderWith(<AnswerEscalationModal escalation={open} onClose={onClose} />);
    expect(await question()).toHaveValue(open.question);
    expect(
      screen.getByText(
        "Xoá tên, mã số sinh viên hay thông tin cá nhân trước khi lưu: câu này sẽ hiện cho mọi sinh viên của bài",
      ),
    ).toBeInTheDocument();
    setText(await question(), "  Phúc khảo thế nào? ");
    setText(await answerBox(), " Gửi trong 3 ngày.\n");
    await userEvent.click(submit());
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]).toStrictEqual([
      ID,
      { question: "Phúc khảo thế nào?", answer: "Gửi trong 3 ngày.", appliesFromVersion: 3 },
    ]);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["escalations"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["faq"] });
  });

  it("refuses an empty answer and an empty version without calling the service", async () => {
    const send = vi.spyOn(escalations, "answerEscalation");
    renderWith(<AnswerEscalationModal escalation={open} onClose={() => {}} />);
    setText(await answerBox(), "   ");
    setText(screen.getByRole("spinbutton", { name: /Áp dụng từ phiên bản/ }), "");
    await userEvent.click(submit());
    expect(await screen.findByText("Nhập câu trả lời.")).toBeInTheDocument();
    expect(screen.getByText("Nhập số phiên bản từ 1 trở lên.")).toBeInTheDocument();
    expect(await answerBox()).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("spinbutton", { name: /Áp dụng từ phiên bản/ })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(await question()).not.toHaveAttribute("aria-invalid", "true");
    expect(send).not.toHaveBeenCalled();
  });

  it("accepts a question the student could send: the limits count characters, not UTF-16 units", async () => {
    const long = "𝑛".repeat(2000);
    const send = vi
      .spyOn(escalations, "answerEscalation")
      .mockResolvedValue({ escalation: open, faq });
    renderWith(<AnswerEscalationModal escalation={{ ...open, question: long }} onClose={() => {}} />);
    setText(await answerBox(), "Gửi trong 3 ngày.");
    await userEvent.click(submit());
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it("refuses a question of 2.001 characters", async () => {
    const send = vi.spyOn(escalations, "answerEscalation");
    renderWith(<AnswerEscalationModal escalation={open} onClose={() => {}} />);
    setText(await question(), "a".repeat(2001));
    setText(await answerBox(), "a".repeat(8001));
    await userEvent.click(submit());
    expect(await screen.findByText("Câu hỏi dài tối đa 2.000 ký tự.")).toBeInTheDocument();
    expect(screen.getByText("Câu trả lời dài tối đa 8.000 ký tự.")).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps a typed answer when Esc is pressed", async () => {
    const onClose = vi.fn();
    renderWith(<AnswerEscalationModal escalation={open} onClose={onClose} />);
    await userEvent.type(await answerBox(), "Gửi trong 3 ngày.");
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(await answerBox()).toHaveValue("Gửi trong 3 ngày.");
    await userEvent.click(screen.getByRole("button", { name: "Huỷ" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Esc once the typed text is gone again", async () => {
    const onClose = vi.fn();
    renderWith(<AnswerEscalationModal escalation={open} onClose={onClose} />);
    await userEvent.type(await answerBox(), "Gửi");
    await userEvent.clear(await answerBox());
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks for the LLM consent instead of the form", async () => {
    readConsent.mockResolvedValue(consented(null));
    renderWith(<AnswerEscalationModal escalation={open} onClose={() => {}} />);
    expect(await screen.findByRole("button", { name: "Tôi đồng ý" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lưu và trả lời" })).not.toBeInTheDocument();
  });

  it("asks for the consent the server misses and keeps the typed answer", async () => {
    vi.spyOn(escalations, "answerEscalation").mockRejectedValue(
      apiError(409, { statusCode: 409, code: "llm_consent_required" }),
    );
    vi.spyOn(consent, "giveLlmConsent").mockResolvedValue({ consentedAt: "x", version: 2 });
    renderWith(<AnswerEscalationModal escalation={open} onClose={() => {}} />);
    setText(await answerBox(), "Gửi trong 3 ngày.");
    readConsent.mockResolvedValueOnce(consented(null));
    await userEvent.click(submit());
    await userEvent.click(await screen.findByRole("button", { name: "Tôi đồng ý" }));
    expect(await answerBox()).toHaveValue("Gửi trong 3 ngày.");
  });

  it("explains that someone else answered and refreshes the list", async () => {
    vi.spyOn(escalations, "answerEscalation").mockRejectedValue(
      apiError(409, { statusCode: 409, code: "escalation_not_open", message: "SECRET" }),
    );
    const { invalidate } = renderWith(<AnswerEscalationModal escalation={open} onClose={() => {}} />);
    setText(await answerBox(), "Gửi trong 3 ngày.");
    await userEvent.click(submit());
    expect(await screen.findByText("Câu hỏi này đã được xử lý")).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["escalations"] });
  });

  describe("personal data (E11)", () => {
    const LABEL = "Tôi đã kiểm tra, nội dung này được phép công khai cho cả lớp";
    const found = apiError(400, {
      statusCode: 400,
      code: "personal_data_found",
      message: "SECRET",
      kinds: ["email", "phone"],
    });
    const typed = "Hỏi qua lop@example.com hoặc 0900000000.";

    async function sendTyped() {
      renderWith(<AnswerEscalationModal escalation={open} onClose={() => {}} />);
      setText(await answerBox(), typed);
      await userEvent.click(submit());
      return screen.findByRole("checkbox", { name: LABEL });
    }

    it("lists what was found, keeps the text and waits for the confirmation", async () => {
      const send = vi
        .spyOn(escalations, "answerEscalation")
        .mockRejectedValueOnce(found)
        .mockResolvedValueOnce({ escalation: open, faq });
      const box = await sendTyped();
      expect(screen.getByText(/địa chỉ email/)).toBeInTheDocument();
      expect(screen.getByText(/số điện thoại/)).toBeInTheDocument();
      expect(screen.queryByText(/dãy số giống mã số sinh viên/)).not.toBeInTheDocument();
      expect(await answerBox()).toHaveValue(typed);
      expect(submit()).toBeDisabled();
      expect(send.mock.calls[0][1]).not.toHaveProperty("acknowledgePersonalData");

      await userEvent.click(box);
      await userEvent.click(submit());
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      expect(send.mock.calls[1][1]).toMatchObject({ answer: typed, acknowledgePersonalData: true });
    });

    // Otherwise the box could confirm words the server never looked at.
    it("locks the text while the server looks at it", async () => {
      let refuse: (err: Error) => void = () => {};
      vi.spyOn(escalations, "answerEscalation").mockImplementation(
        () =>
          new Promise((_, reject) => {
            refuse = reject;
          }),
      );
      renderWith(<AnswerEscalationModal escalation={open} onClose={() => {}} />);
      setText(await answerBox(), typed);
      await userEvent.click(submit());
      await waitFor(async () => expect(await answerBox()).toHaveAttribute("readonly"));
      expect(await question()).toHaveAttribute("readonly");
      refuse(found);
      await screen.findByRole("checkbox", { name: LABEL });
      expect(await answerBox()).not.toHaveAttribute("readonly");
    });

    it("takes the confirmation back when the text changes, and has the server look again", async () => {
      const send = vi.spyOn(escalations, "answerEscalation").mockRejectedValue(found);
      const box = await sendTyped();
      await userEvent.click(box);
      expect(box).toBeChecked();
      setText(await answerBox(), `${typed} Sửa.`);
      expect(box).not.toBeChecked();
      expect(box).toBeDisabled();
      await userEvent.click(submit());
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      expect(send.mock.calls[1][1]).not.toHaveProperty("acknowledgePersonalData");
      await waitFor(() => expect(box).toBeEnabled());
      expect(submit()).toBeDisabled();
    });
  });
});

describe("LinkFaqModal", () => {
  it("links a published FAQ of the assignment after showing its answer", async () => {
    const list = vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    const link = vi.spyOn(escalations, "linkEscalation").mockResolvedValue(open);
    const onClose = vi.fn();
    renderWith(<LinkFaqModal escalation={open} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Gắn mục FAQ" }));
    expect(await screen.findByText("Chọn một mục FAQ.")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Mục FAQ" })).toHaveAttribute("aria-invalid", "true");
    expect(link).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("combobox", { name: "Mục FAQ" }));
    await userEvent.click(await screen.findByText("f1 · Phúc khảo thế nào?"));
    expect(await screen.findByText("3 ngày")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Gắn mục FAQ" }));
    await waitFor(() => expect(link).toHaveBeenCalledWith(ID, "f1"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(list).toHaveBeenCalledWith(f8.id, "published");
  });

  it("explains a FAQ that was retired meanwhile and refreshes both lists", async () => {
    vi.spyOn(faqs, "fetchFaq").mockResolvedValue([faq]);
    vi.spyOn(escalations, "linkEscalation").mockRejectedValue(
      apiError(409, { statusCode: 409, code: "faq_retired" }),
    );
    const { invalidate } = renderWith(<LinkFaqModal escalation={open} onClose={() => {}} />);
    await userEvent.click(screen.getByRole("combobox", { name: "Mục FAQ" }));
    await userEvent.click(await screen.findByText("f1 · Phúc khảo thế nào?"));
    await userEvent.click(screen.getByRole("button", { name: "Gắn mục FAQ" }));
    expect(await screen.findByText("Mục FAQ này đã được rút")).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["escalations"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["faq"] });
  });
});

describe("CloseEscalationModal", () => {
  it("needs a note and sends it trimmed", async () => {
    const close = vi.spyOn(escalations, "closeEscalation").mockResolvedValue(open);
    const onClose = vi.fn();
    const { invalidate } = renderWith(<CloseEscalationModal escalation={open} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Đóng câu hỏi" }));
    expect(await screen.findByText("Nhập ghi chú.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /Ghi chú/ })).toHaveAttribute("aria-invalid", "true");
    expect(close).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole("textbox", { name: /Ghi chú/ }), " Đã giải đáp trên lớp ");
    await userEvent.click(screen.getByRole("button", { name: "Đóng câu hỏi" }));
    await waitFor(() => expect(close).toHaveBeenCalledWith(ID, "Đã giải đáp trên lớp"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["escalations"] });
  });

  it("counts the note in characters as the server does, not in UTF-16 units", async () => {
    const close = vi.spyOn(escalations, "closeEscalation").mockResolvedValue(open);
    renderWith(<CloseEscalationModal escalation={open} onClose={vi.fn()} />);
    const note = screen.getByRole("textbox", { name: /Ghi chú/ });
    const submit = screen.getByRole("button", { name: "Đóng câu hỏi" });
    fireEvent.change(note, { target: { value: "😀".repeat(1001) } });
    await userEvent.click(submit);
    expect(await screen.findByText("Ghi chú dài tối đa 1.000 ký tự.")).toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
    fireEvent.change(note, { target: { value: "😀".repeat(1000) } });
    await userEvent.click(submit);
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it("keeps a typed note when Esc is pressed, and closes on Esc without one", async () => {
    const onClose = vi.fn();
    renderWith(<CloseEscalationModal escalation={open} onClose={onClose} />);
    const note = screen.getByRole("textbox", { name: /Ghi chú/ });
    await userEvent.type(note, "Đã giải đáp");
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(note).toHaveValue("Đã giải đáp");
    await userEvent.clear(note);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("DashboardLayout menu (E6)", () => {
  beforeEach(() => {
    // antd's Sider reads a breakpoint; jsdom has no matchMedia.
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["lecture", true],
    ["admin", true],
    ["user", false],
  ])("role %s sees Câu hỏi chuyển tới: %s", (role, visible) => {
    useAuthStore.setState({ role, name: "x" });
    renderWith(<DashboardLayout>nội dung</DashboardLayout>);
    expect(screen.getByText("Bài tập lớn")).toBeInTheDocument();
    expect(screen.queryAllByText("Câu hỏi chuyển tới")).toHaveLength(visible ? 1 : 0);
  });

  // antd opens modals and drawers at z-index 1000.
  it("keeps the sidebar and the header below modals and drawers", () => {
    renderWith(<DashboardLayout>nội dung</DashboardLayout>);
    const zIndex = (selector: string) =>
      Number(/(?:^|\s)z-\[(\d+)\]/.exec(document.querySelector(selector)!.className)?.[1]);
    expect(zIndex(".ant-layout-sider")).toBeLessThan(1000);
    expect(zIndex(".ant-layout-header")).toBeLessThan(zIndex(".ant-layout-sider"));
  });
});
