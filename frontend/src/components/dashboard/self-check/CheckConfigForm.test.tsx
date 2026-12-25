import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import { COMPILE_COMMAND_HELP } from "@/const/compile-command";
import { ApiError, API_ERROR_MESSAGES } from "@/lib/api-error";
import { checkConfigKeys, checkConfigQueryOptions } from "@/services/checkConfig.keys";
import * as checkConfig from "@/services/checkConfig.service";
import { axiosError } from "@/test/axios-error";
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
      revision: 0,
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

  // The page reads the configuration and hands it to the form.
  function Page() {
    const query = useQuery(checkConfigQueryOptions("a1"));
    return query.data ? <CheckConfigForm assignmentId="a1" config={query.data} /> : null;
  }
  async function renderPage(first: CheckConfigView) {
    const fetch = vi.spyOn(checkConfig, "fetchCheckConfig").mockResolvedValue(first);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>,
    );
    await screen.findByLabelText("Lệnh biên dịch");
    return fetch;
  }
  const MINE = "g++ -o mine charging.cpp";
  const revised: CheckConfigView = { ...f5, revision: 4 };
  const conflict = new ApiError(409, "edit_conflict");
  const typeMine = () => fireEvent.change(command(), { target: { value: MINE } });

  it("edit conflict keeps the form", async () => {
    const theirs = { ...revised, revision: 5, compileCommand: "g++ -o theirs charging.cpp" };
    const update = vi.spyOn(checkConfig, "updateCheckConfig").mockRejectedValueOnce(conflict);
    const fetch = await renderPage(revised);
    typeMine();
    fetch.mockResolvedValue(theirs);
    await save();
    await userEvent.click(await screen.findByRole("button", { name: "Giữ bản của tôi" }));
    expect(update.mock.calls[0][1]).toHaveProperty("revision", 4);
    expect(command()).toHaveValue(MINE);
    expect(screen.queryByText(API_ERROR_MESSAGES.edit_conflict)).not.toBeInTheDocument();
    update.mockResolvedValue({ ...theirs, compileCommand: MINE, revision: 6 });
    await save();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1][1]).toMatchObject({ compileCommand: MINE, revision: 5 });
  });

  // The bodies as the backend sends them (`a0cc989`); a new configuration has revision 0.
  it("talks to the backend about the revision, and keeps the text on its 409", async () => {
    const get = vi.spyOn(axiosClient, "get").mockResolvedValue({ data: f5 });
    const put = vi.spyOn(axiosClient, "put").mockRejectedValueOnce(
      axiosError(409, {
        statusCode: 409,
        code: "edit_conflict",
        message: "Cấu hình tự kiểm tra vừa được người khác sửa, hãy tải lại",
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>,
    );
    await screen.findByLabelText("Lệnh biên dịch");
    typeMine();
    get.mockResolvedValue({
      data: { ...f5, revision: 1, compileCommand: "g++ -o theirs charging.cpp" },
    });
    await save();
    await userEvent.click(await screen.findByRole("button", { name: "Giữ bản của tôi" }));
    expect(put.mock.calls[0]).toEqual([
      "/assignments/a1/check-config",
      { compileCommand: MINE, submitFiles: f5.submitFiles, rules: f5.rules, revision: 0 },
    ]);
    expect(command()).toHaveValue(MINE);
    put.mockResolvedValue({ data: { ...f5, compileCommand: MINE, revision: 2 } });
    await save();
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[1][1]).toMatchObject({ compileCommand: MINE, revision: 1 });
  });

  it("explains a conflict that brought nothing new to choose from", async () => {
    vi.spyOn(checkConfig, "updateCheckConfig").mockRejectedValueOnce(conflict);
    const fetch = await renderPage(revised);
    typeMine();
    fetch.mockResolvedValue({ ...revised, revision: 5 });
    await save();
    expect(await screen.findByText(/bản của bạn chưa được lưu/)).toBeInTheDocument();
    expect(command()).toHaveValue(MINE);
    expect(screen.queryByRole("button", { name: "Nạp lại" })).not.toBeInTheDocument();
  });

  it("says that the text is saved when the conflict was with its own lost save", async () => {
    vi.spyOn(checkConfig, "updateCheckConfig").mockRejectedValueOnce(conflict);
    const fetch = await renderPage(revised);
    typeMine();
    fetch.mockResolvedValue({ ...revised, revision: 5, compileCommand: MINE });
    await save();
    expect(await screen.findByText(/đã được lưu từ lần trước/)).toBeInTheDocument();
    // What is typed next is simply not saved yet: no conflict.
    fireEvent.change(command(), { target: { value: `${MINE} b.cpp` } });
    expect(screen.queryByText(/đã được lưu từ lần trước/)).not.toBeInTheDocument();
    expect(screen.queryByText(/chưa được lưu/)).not.toBeInTheDocument();
  });

  it("a view without revision saves without it", async () => {
    const { revision: _, ...old } = revised;
    const update = vi.spyOn(checkConfig, "updateCheckConfig").mockResolvedValue(old);
    await renderPage(old);
    typeMine();
    await save();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][1]).not.toHaveProperty("revision");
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
