import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import { COMPILE_COMMAND_HELP } from "@/const/compile-command";
import { ApiError, API_ERROR_MESSAGES } from "@/lib/api-error";
import { checkConfigKeys, checkConfigQueryOptions } from "@/services/checkConfig.keys";
import * as checkConfig from "@/services/checkConfig.service";
import { readJsonFixture } from "@/test/fixtures";
import { CheckConfigForm } from "./CheckConfigForm";

afterEach(() => vi.restoreAllMocks());

const f5 = readJsonFixture<CheckConfigView>("check-config-view.json");

function renderForm(config: CheckConfigView = f5) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <CheckConfigForm assignmentId="a1" config={config} />
    </QueryClientProvider>,
  );
  return client;
}

const command = () => screen.getByLabelText("Lệnh biên dịch");
const save = () => userEvent.click(screen.getByRole("button", { name: "Lưu" }));

describe("updateCheckConfig (C9)", () => {
  it("puts the whole block on the check-config route", async () => {
    const put = vi.spyOn(axiosClient, "put").mockResolvedValue({ data: f5 } as never);
    const body = { compileCommand: null, submitFiles: ["a.cpp"], rules: f5.rules };
    await expect(checkConfig.updateCheckConfig("a1", body)).resolves.toEqual(f5);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith("/assignments/a1/check-config", body);
  });
});

describe("CheckConfigForm", () => {
  it("shows the saved configuration (F-M4-5)", () => {
    renderForm();
    expect(command()).toHaveValue(f5.compileCommand);
    expect(screen.getByText("charging.cpp")).toBeInTheDocument();
    for (const include of f5.rules.allowedIncludes) {
      expect(screen.getByText(include)).toBeInTheDocument();
    }
    expect(screen.getByText("Không định nghĩa main")).toBeInTheDocument();
    expect(screen.getByText("Không in ra màn hình")).toBeInTheDocument();
    expect(screen.getByText("Sẵn sàng")).toBeInTheDocument();
  });

  it("says when the configuration is not enough to run", () => {
    renderForm({ ...f5, compileCommand: null, ready: false });
    expect(command()).toHaveValue("");
    expect(screen.getByText("Chưa đủ cấu hình")).toBeInTheDocument();
  });

  it("sends the whole block and stores the returned view", async () => {
    const saved = { ...f5, compileCommand: "g++ -o app charging.cpp" };
    const update = vi.spyOn(checkConfig, "updateCheckConfig").mockResolvedValue(saved);
    const client = renderForm();
    await userEvent.clear(command());
    await userEvent.type(command(), "g++ -o app charging.cpp");
    await userEvent.type(screen.getByLabelText("Tệp phải nộp"), "charging.h{Enter}");
    await save();
    await waitFor(() =>
      expect(client.getQueryData(checkConfigKeys.detail("a1"))).toEqual(saved),
    );
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith("a1", {
      compileCommand: "g++ -o app charging.cpp",
      submitFiles: ["charging.cpp", "charging.h"],
      rules: f5.rules,
    });
  });

  it("sends null when the command is cleared", async () => {
    const update = vi
      .spyOn(checkConfig, "updateCheckConfig")
      .mockResolvedValue({ ...f5, compileCommand: null, ready: false });
    renderForm();
    await userEvent.clear(command());
    await save();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][1].compileCommand).toBeNull();
  });

  it("does not let an older answer replace the saved view", async () => {
    const saved = { ...f5, compileCommand: "g++ -o new charging.cpp" };
    let answerPut: (v: CheckConfigView) => void = () => {};
    vi.spyOn(checkConfig, "updateCheckConfig").mockReturnValue(
      new Promise((r) => {
        answerPut = r;
      }),
    );
    let answerGet: (v: CheckConfigView) => void = () => {};
    vi.spyOn(checkConfig, "fetchCheckConfig").mockReturnValue(
      new Promise((r) => {
        answerGet = r;
      }),
    );
    const client = renderForm();
    client.setQueryData(checkConfigKeys.detail("a1"), f5);
    await save();
    const refetch = client.fetchQuery(checkConfigQueryOptions("a1")).catch(() => undefined);
    await act(async () => answerPut(saved));
    await act(async () => answerGet(f5));
    await refetch;
    expect(client.getQueryData(checkConfigKeys.detail("a1"))).toEqual(saved);
  });

  it("refuses a command over 2,000 characters instead of cutting it", async () => {
    const update = vi.spyOn(checkConfig, "updateCheckConfig");
    renderForm();
    const long = `g++ -o app ${"a".repeat(2_000)}.cpp`;
    fireEvent.change(command(), { target: { value: long } });
    expect(command()).not.toHaveAttribute("maxlength");
    await save();
    expect(await screen.findByText("Lệnh biên dịch dài tối đa 2.000 ký tự")).toBeInTheDocument();
    expect(command()).toHaveValue(long);
    expect(update).not.toHaveBeenCalled();
  });

  it("says which commands are accepted", () => {
    renderForm();
    expect(screen.getByText(COMPILE_COMMAND_HELP)).toBeInTheDocument();
    expect(COMPILE_COMMAND_HELP).toContain("-D…, -l… (cả hai viết liền)");
  });

  it("explains a rejected command and keeps what was typed", async () => {
    vi.spyOn(checkConfig, "updateCheckConfig").mockRejectedValue(
      new ApiError(400, "invalid_compile_command"),
    );
    renderForm();
    await userEvent.clear(command());
    await userEvent.type(command(), "g++ a.cpp");
    await save();
    expect(
      await screen.findByText(API_ERROR_MESSAGES.invalid_compile_command),
    ).toBeInTheDocument();
    expect(command()).toHaveValue("g++ a.cpp");
  });
});
