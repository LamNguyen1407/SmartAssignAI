import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigProvider, Modal } from "antd";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { CheckConfigView, StarterView } from "@/interface/checkConfig.interface";
import { ApiError, API_ERROR_MESSAGES } from "@/lib/api-error";
import { checkConfigKeys } from "@/services/checkConfig.keys";
import * as checkConfig from "@/services/checkConfig.service";
import { readJsonFixture } from "@/test/fixtures";
import { StarterUpload, validateZipFile, ZIP_MAX_BYTES } from "./StarterUpload";

// jsdom fires no animationend, so an animated confirm dialog would never close.
beforeAll(() => ConfigProvider.config({ theme: { token: { motion: false } } }));
afterEach(async () => {
  Modal.destroyAll();
  // The confirm dialog lives outside the rendered tree.
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  vi.restoreAllMocks();
});

const starter = readJsonFixture<CheckConfigView>("check-config-view.json").starter as StarterView;

function file(name: string, size: number): File {
  const f = new File(["x"], name);
  Object.defineProperty(f, "size", { value: size });
  return f;
}

function renderCard(current: StarterView | null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const { container } = render(
    <QueryClientProvider client={client}>
      <StarterUpload assignmentId="a1" starter={current} />
    </QueryClientProvider>,
  );
  return {
    invalidate,
    // Looked up each time: the input is replaced after an upload.
    choose: (f: File) =>
      userEvent.upload(container.querySelector('input[type="file"]') as HTMLInputElement, f, {
        applyAccept: false,
      }),
  };
}

describe("validateZipFile", () => {
  it("accepts any case of .zip up to 10 MiB", () => {
    expect(ZIP_MAX_BYTES).toBe(10_485_760);
    expect(validateZipFile(file("Initial.ZIP", 10_485_760))).toBeNull();
    expect(validateZipFile(file("initial.zip", 10_485_761))).toMatch(/10 MB/);
    expect(validateZipFile(file("a.rar", 10))).toMatch(/\.zip/);
  });
});

describe("starter services (C9)", () => {
  it("send the file as multipart and delete by assignment", async () => {
    const put = vi.spyOn(axiosClient, "put").mockResolvedValue({ data: starter } as never);
    const del = vi.spyOn(axiosClient, "delete").mockResolvedValue({ data: "" } as never);
    await expect(checkConfig.uploadStarter("a1", file("initial.zip", 5))).resolves.toEqual(starter);
    const [url, body, cfg] = put.mock.calls[0];
    expect(url).toBe("/assignments/a1/starter");
    expect(((body as FormData).get("file") as File).name).toBe("initial.zip");
    expect(cfg).toEqual({ headers: { "Content-Type": "multipart/form-data" } });
    await checkConfig.deleteStarter("a1");
    expect(del).toHaveBeenCalledWith("/assignments/a1/starter");
  });
});

describe("StarterUpload", () => {
  it.each([
    ["a.rar", 10, /Chỉ nhận tệp \.zip/],
    ["initial.zip", 10_485_761, /lớn hơn 10 MB/],
  ])("rejects %s of %i bytes without calling the server", async (name, size, message) => {
    const upload = vi.spyOn(checkConfig, "uploadStarter");
    const { choose } = renderCard(null);
    await choose(file(name, size));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });

  it("uploads a zip once and refreshes the configuration", async () => {
    const upload = vi.spyOn(checkConfig, "uploadStarter").mockResolvedValue(starter);
    const { choose, invalidate } = renderCard(null);
    expect(screen.getByText("Chưa có bộ khởi đầu.")).toBeInTheDocument();
    const zip = file("initial.zip", 100);
    await choose(zip);
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: checkConfigKeys.detail("a1") }),
    );
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][0]).toBe("a1");
    expect(upload.mock.calls[0][1].name).toBe("initial.zip");
  });

  it("shows the current starter (F-M4-5)", () => {
    renderCard(starter);
    expect(screen.getByText("initial.zip")).toBeInTheDocument();
    expect(screen.getByText(/phiên bản 1/)).toBeInTheDocument();
    expect(screen.getByText(/3,1 KB/)).toBeInTheDocument();
  });

  it("asks before removing the starter", async () => {
    const remove = vi.spyOn(checkConfig, "deleteStarter").mockResolvedValue();
    const { invalidate } = renderCard(starter);
    await userEvent.click(screen.getByRole("button", { name: "Gỡ" }));
    const dialog = await screen.findByRole("dialog");
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Gỡ" }));
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: checkConfigKeys.detail("a1") }),
    );
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith("a1");
  });

  it("does not keep saying a file was uploaded after it is removed", async () => {
    vi.spyOn(checkConfig, "uploadStarter").mockResolvedValue(starter);
    vi.spyOn(checkConfig, "deleteStarter").mockResolvedValue();
    const { choose } = renderCard(starter);
    await choose(file("initial.zip", 100));
    expect(await screen.findByText(/Đã tải lên “initial\.zip”/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Gỡ" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Gỡ" }));
    await waitFor(() => expect(screen.queryByText(/Đã tải lên/)).not.toBeInTheDocument());
  });

  it.each(["a wrong file", "a failed removal"])(
    "drops the uploaded message after %s",
    async (cause) => {
      vi.spyOn(checkConfig, "uploadStarter").mockResolvedValue(starter);
      vi.spyOn(checkConfig, "deleteStarter").mockRejectedValue(new ApiError(0, "network_error"));
      const { choose } = renderCard(starter);
      await choose(file("initial.zip", 100));
      expect(await screen.findByText(/Đã tải lên/)).toBeInTheDocument();
      if (cause === "a wrong file") {
        await choose(file("a.rar", 10));
      } else {
        await userEvent.click(screen.getByRole("button", { name: "Gỡ" }));
        const dialog = await screen.findByRole("dialog");
        await userEvent.click(within(dialog).getByRole("button", { name: "Gỡ" }));
      }
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.queryByText(/Đã tải lên/)).not.toBeInTheDocument();
    },
  );

  it("states the limits of the zip", () => {
    renderCard(null);
    expect(screen.getByText(/tối đa 200 tệp/)).toBeInTheDocument();
    expect(screen.getByText(/2\.000 mục/)).toBeInTheDocument();
  });

  it("explains a failed removal", async () => {
    vi.spyOn(checkConfig, "deleteStarter").mockRejectedValue(new ApiError(0, "network_error"));
    renderCard(starter);
    await userEvent.click(screen.getByRole("button", { name: "Gỡ" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Gỡ" }));
    expect(await screen.findByText(API_ERROR_MESSAGES.network_error)).toBeInTheDocument();
  });

  it.each([
    ["starter_upload_conflict", 409],
    ["network_error", 0],
  ])("explains %s and reloads the configuration", async (code, status) => {
    vi.spyOn(checkConfig, "uploadStarter").mockRejectedValue(new ApiError(status, code));
    const { choose, invalidate } = renderCard(starter);
    await choose(file("initial.zip", 100));
    expect(await screen.findByText(API_ERROR_MESSAGES[code])).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: checkConfigKeys.detail("a1") });
  });

  it("explains a zip the server refuses", async () => {
    vi.spyOn(checkConfig, "uploadStarter").mockRejectedValue(new ApiError(400, "invalid_zip"));
    const { choose } = renderCard(null);
    await choose(file("initial.zip", 100));
    expect(await screen.findByText(API_ERROR_MESSAGES.invalid_zip)).toBeInTheDocument();
  });
});
