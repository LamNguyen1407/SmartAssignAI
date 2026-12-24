import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import type { QuotaStatus, SubmissionView } from "@/interface/submission.interface";
import { API_ERROR_MESSAGES } from "@/lib/api-error";
import { checkConfigKeys } from "@/services/checkConfig.keys";
import { submissionKeys } from "@/services/submission.keys";
import * as service from "@/services/submission.service";
import { axiosError } from "@/test/axios-error";
import { readJsonFixture } from "@/test/fixtures";
import { SelfCheckForm } from "./SelfCheckForm";

const config = readJsonFixture<CheckConfigView>("check-config-view.json");
const view = readJsonFixture<SubmissionView>("submission-view-done.json");
const file = new File(["int f();"], "charging.cpp");

function quota(over: Partial<QuotaStatus> = {}): QuotaStatus {
  return { used: 3, limit: 10, remaining: 7, resetAt: "2026-12-11T17:00:00.000Z", ...over };
}

beforeEach(() => {
  vi.spyOn(service, "fetchSelfCheckQuota").mockResolvedValue(quota());
});
afterEach(() => vi.restoreAllMocks());

function renderForm(over: Partial<CheckConfigView> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onSubmitted = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <SelfCheckForm
        assignmentId="a1"
        config={{ ...config, ...over }}
        onSubmitted={onSubmitted}
      />
    </QueryClientProvider>,
  );
  return { client, onSubmitted };
}

const input = () => screen.getByLabelText("Chọn tệp bài làm");
const button = () => screen.getByRole("button", { name: "Kiểm tra bài" });

describe("SelfCheckForm", () => {
  it("lists the required files, the rules and the remaining runs", async () => {
    renderForm();
    expect(await screen.findByText("Còn 7/10 lượt hôm nay")).toBeInTheDocument();
    expect(screen.getByText("Tệp phải nộp: charging.cpp")).toBeInTheDocument();
    expect(screen.getByText(/<iostream>/)).toBeInTheDocument();
    expect(screen.getByText(/không được định nghĩa hàm main/)).toBeInTheDocument();
    expect(input()).toHaveAttribute("accept", ".cpp");
  });

  it("submits the chosen file and hands over the view", async () => {
    const submit = vi.spyOn(service, "submitSelfCheck").mockResolvedValue(view);
    const { client, onSubmitted } = renderForm();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await userEvent.upload(input(), file);
    await userEvent.click(button());
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith(view));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith("a1", [file]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: submissionKeys.quota() });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: submissionKeys.list("a1") });
  });

  it("sends one request for a double click while the first is pending", async () => {
    let finish: (v: SubmissionView) => void = () => {};
    const submit = vi.spyOn(service, "submitSelfCheck").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderForm();
    await userEvent.upload(input(), file);
    // Both clicks land before React re-renders the disabled button.
    const target = button();
    act(() => {
      target.click();
      target.click();
    });
    await waitFor(() => expect(button()).toBeDisabled());
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => finish(view));
    expect(button()).toBeEnabled();
  });

  it("does not send a wrong file and says why", async () => {
    const submit = vi.spyOn(service, "submitSelfCheck").mockResolvedValue(view);
    renderForm();
    await userEvent.upload(input(), new File(["x"], "Charging.cpp"));
    await userEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Tệp Charging.cpp không nằm trong danh sách phải nộp.",
    );
    expect(submit).not.toHaveBeenCalled();
  });

  it("locks the button and names the reset time when no run is left", async () => {
    vi.mocked(service.fetchSelfCheckQuota).mockResolvedValue(quota({ used: 10, remaining: 0 }));
    renderForm();
    expect(await screen.findByText(/00:00 giờ Việt Nam/)).toBeInTheDocument();
    expect(screen.getByText(/Còn 0\/10 lượt hôm nay/)).toBeInTheDocument();
    expect(button()).toBeDisabled();
  });

  it("shows no limit for lecturers", async () => {
    vi.mocked(service.fetchSelfCheckQuota).mockResolvedValue(
      quota({ limit: null, remaining: null }),
    );
    renderForm();
    expect(await screen.findByText("Không giới hạn lượt")).toBeInTheDocument();
    expect(button()).toBeEnabled();
  });

  it("explains a 429 by its code and reads the quota again", async () => {
    vi.spyOn(service, "submitSelfCheck").mockRejectedValue(
      axiosError(429, { statusCode: 429, code: "self_check_quota_exceeded", message: "RAW" }),
    );
    const { onSubmitted } = renderForm();
    await screen.findByText("Còn 7/10 lượt hôm nay");
    await userEvent.upload(input(), file);
    await userEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      API_ERROR_MESSAGES.self_check_quota_exceeded,
    );
    await waitFor(() => expect(service.fetchSelfCheckQuota).toHaveBeenCalledTimes(2));
    expect(onSubmitted).not.toHaveBeenCalled();
  });

  it("reads the configuration and the history again after a failed submit", async () => {
    vi.spyOn(service, "submitSelfCheck").mockRejectedValue(
      axiosError(400, { statusCode: 400, code: "missing_files" }),
    );
    const { client } = renderForm();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await userEvent.upload(input(), file);
    await userEvent.click(button());
    await screen.findByRole("alert");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: checkConfigKeys.detail("a1") });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: submissionKeys.list("a1") });
  });

  it("explains a 413 with the 256 KB limit", async () => {
    vi.spyOn(service, "submitSelfCheck").mockRejectedValue(axiosError(413, { statusCode: 413 }));
    renderForm();
    await userEvent.upload(input(), file);
    await userEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent("Mỗi tệp tối đa 256 KB.");
  });

  it("shows no form when self-check is not configured", () => {
    renderForm({ ready: false, compileCommand: null });
    expect(screen.getByRole("alert")).toHaveTextContent(
      API_ERROR_MESSAGES.self_check_not_configured,
    );
    expect(screen.queryByLabelText("Chọn tệp bài làm")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says when an earlier result was reused", async () => {
    vi.spyOn(service, "submitSelfCheck").mockResolvedValue({ ...view, reused: true });
    renderForm();
    await userEvent.upload(input(), file);
    await userEvent.click(button());
    expect(
      await screen.findByText("Bài này giống lần trước nên dùng lại kết quả, không trừ lượt."),
    ).toBeInTheDocument();
  });

  it.each(["queued", "running"] as const)(
    "does not promise a result when the reused submission is %s",
    async (status) => {
      vi.spyOn(service, "submitSelfCheck").mockResolvedValue({
        ...view,
        status,
        checkResult: null,
        reused: true,
      });
      renderForm();
      await userEvent.upload(input(), file);
      await userEvent.click(button());
      const note = await screen.findByRole("status");
      expect(note).toHaveTextContent("vẫn chưa chấm xong");
      expect(note).toHaveTextContent("không trừ lượt");
      expect(note).not.toHaveTextContent("dùng lại kết quả");
    },
  );

  it("keeps the chosen file after a failed submit, so a second click sends it", async () => {
    const submit = vi
      .spyOn(service, "submitSelfCheck")
      .mockRejectedValueOnce(axiosError(500, { statusCode: 500 }))
      .mockResolvedValue(view);
    const { onSubmitted } = renderForm();
    await userEvent.upload(input(), file);
    await userEvent.click(button());
    await screen.findByRole("alert");
    expect((input() as HTMLInputElement).files).toHaveLength(1);
    await userEvent.click(button());
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith(view));
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenLastCalledWith("a1", [file]);
  });

  it("lets the student retry when the quota cannot be read", async () => {
    vi.mocked(service.fetchSelfCheckQuota).mockRejectedValueOnce(new Error("down"));
    renderForm();
    await userEvent.click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Còn 7/10 lượt hôm nay")).toBeInTheDocument();
  });
});
