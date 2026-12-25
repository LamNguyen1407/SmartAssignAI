import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LLM_CONSENT_VI } from "@/const/llmConsent";
import * as consent from "@/services/consent.service";
import { LlmConsentCard } from "./LlmConsentCard";

afterEach(() => vi.restoreAllMocks());

function renderCard(onAccepted: () => void) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LlmConsentCard onAccepted={onAccepted} />
    </QueryClientProvider>,
  );
}

describe("LlmConsentCard", () => {
  it("lists every point of LLM_CONSENT_VI", () => {
    renderCard(() => {});
    expect(LLM_CONSENT_VI.points).toHaveLength(5);
    expect(screen.getAllByText(/Google Gemini/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/gói miễn phí/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/mã số sinh viên/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/không che họ tên/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Xoá tài khoản và dữ liệu của tôi/).length).toBeGreaterThan(0);
    expect(LLM_CONSENT_VI.version).toBe(3);
    for (const point of LLM_CONSENT_VI.points) {
      expect(screen.getByText(point)).toBeInTheDocument();
    }
  });

  it("says what happens to questions passed to the lecturer and to assessed code", () => {
    expect(LLM_CONSENT_VI.points[3]).toBe(
      "Câu hỏi và câu trả lời được lưu trong hệ thống (nhóm phát triển xem được để kiểm tra chất lượng) cho tới khi bạn xoá cuộc hội thoại; riêng câu hỏi bạn chuyển cho giảng viên, kèm câu trả lời của bot, vẫn được giữ lại sau khi xoá và có thể trở thành mục FAQ của cả lớp, không kèm tên bạn; sinh viên xoá được tài khoản và dữ liệu bằng mục “Xoá tài khoản và dữ liệu của tôi” trong menu tài khoản ở góc trên bên phải, một số phần vẫn được giữ lại như hộp xác nhận liệt kê.",
    );
    for (const part of ["chế độ đánh giá", "có thể sót", "Giảng viên duyệt", "Tự kiểm tra"]) {
      expect(LLM_CONSENT_VI.points[4]).toContain(part);
    }
  });

  it("calls giveLlmConsent once and then onAccepted, even on a double click", async () => {
    let resolve!: (v: { consentedAt: string; version: number }) => void;
    const give = vi.spyOn(consent, "giveLlmConsent").mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const onAccepted = vi.fn();
    renderCard(onAccepted);
    const button = screen.getByRole("button", { name: "Tôi đồng ý" });
    await userEvent.dblClick(button);
    expect(give).toHaveBeenCalledTimes(1);
    expect(onAccepted).not.toHaveBeenCalled();
    resolve({ consentedAt: "2026-12-11T00:00:00Z", version: 1 });
    await waitFor(() => expect(onAccepted).toHaveBeenCalledTimes(1));
  });

  it("shows the error message when accepting fails", async () => {
    vi.spyOn(consent, "giveLlmConsent").mockRejectedValue(new Error("boom"));
    renderCard(() => {});
    await userEvent.click(screen.getByRole("button", { name: "Tôi đồng ý" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});
