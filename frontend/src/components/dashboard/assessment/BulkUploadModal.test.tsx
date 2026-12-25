import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BulkUploadResult } from "@/interface/assessment.interface";
import * as service from "@/services/assessment.service";
import { submissionKeys } from "@/services/submission.keys";
import { axiosError } from "@/test/axios-error";
import { BulkUploadModal } from "./BulkUploadModal";

vi.mock("@/services/assessment.service");
afterEach(() => vi.resetAllMocks());

const result: BulkUploadResult = {
  created: 12,
  reused: 3,
  skipped: [
    { label: "0000001-mau", reason: "label_too_long" },
    { label: "0000002-mau", reason: "no_files" },
  ],
  submissionIds: [],
};
const RESUME = /Tải lại cùng tệp để tiếp tục, bài đã có sẽ không tạo lại\./;

function file(name = "class.zip", size = 100): File {
  const f = new File(["x"], name);
  Object.defineProperty(f, "size", { value: size });
  return f;
}

async function choose(f = file()) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <BulkUploadModal assignmentId="a1" open onClose={() => {}} />
    </QueryClientProvider>,
  );
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  await userEvent.upload(input, f, { applyAccept: false });
  return invalidate;
}
const send = () => userEvent.click(screen.getByRole("button", { name: "Tải lên" }));

describe("BulkUploadModal", () => {
  it("the upload form names what a zip may not contain", async () => {
    await choose();
    expect(
      screen.getByText(
        /Nén các thư mục bài nộp, không nén thư mục bọc ngoài chúng\. Tên tệp và thư mục không được có \\, : hay ký tự điều khiển\./,
      ),
    ).toBeInTheDocument();
  });

  it("does not allow the language model unless the lecturer ticks the box", async () => {
    vi.mocked(service.uploadClassZip).mockResolvedValue(result);
    const invalidate = await choose();
    await send();
    await waitFor(() => expect(service.uploadClassZip).toHaveBeenCalledTimes(1));
    const [id, sent, allowed] = vi.mocked(service.uploadClassZip).mock.calls[0];
    expect([id, sent.name, allowed]).toEqual(["a1", "class.zip", false]);
    expect(await screen.findByText(/12 bài mới/)).toBeInTheDocument();
    expect(screen.getByText(/3 bài đã có/)).toBeInTheDocument();
    expect(screen.getByText("0000001-mau")).toBeInTheDocument();
    expect(screen.getByText("Tên thư mục dài quá 100 ký tự")).toBeInTheDocument();
    expect(screen.queryByText("no_files")).not.toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: submissionKeys.list("a1") });
  });

  it("sends the permission when the box is ticked", async () => {
    vi.mocked(service.uploadClassZip).mockResolvedValue({ ...result, skipped: [] });
    await choose();
    await userEvent.click(
      screen.getByRole("checkbox", {
        name: "Tôi xác nhận có quyền cho mô hình ngôn ngữ đọc các bài này",
      }),
    );
    await send();
    await waitFor(() => expect(service.uploadClassZip).toHaveBeenCalledTimes(1));
    expect(vi.mocked(service.uploadClassZip).mock.calls[0][2]).toBe(true);
  });

  it("lists two skipped folders whose shortened names are the same", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const twin = { label: "a".repeat(100), reason: "label_too_long" as const };
    vi.mocked(service.uploadClassZip).mockResolvedValue({ ...result, skipped: [twin, twin] });
    await choose();
    await send();
    expect(await screen.findAllByText(twin.label)).toHaveLength(2);
    expect(logged.mock.calls.flat().join(" ")).not.toMatch(/same key/);
    logged.mockRestore();
  });

  it("names its own limit on a 413", async () => {
    vi.mocked(service.uploadClassZip).mockRejectedValue(axiosError(413, { statusCode: 413 }));
    await choose();
    await send();
    expect(await screen.findByText("Tệp zip tối đa 20 MB")).toBeInTheDocument();
  });

  it.each([
    ["a 500", axiosError(500, {})],
    ["a lost connection", new AxiosError("Network Error", "ERR_NETWORK")],
  ])("offers to continue with the same file after %s", async (_, error) => {
    vi.mocked(service.uploadClassZip).mockRejectedValueOnce(error).mockResolvedValue(result);
    const invalidate = await choose();
    await send();
    expect(await screen.findByText(RESUME)).toBeInTheDocument();
    expect(screen.getByText("class.zip")).toBeInTheDocument();
    // Some submissions may exist already.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: submissionKeys.list("a1") });
    await send();
    await waitFor(() => expect(service.uploadClassZip).toHaveBeenCalledTimes(2));
    expect(vi.mocked(service.uploadClassZip).mock.calls[1][1].name).toBe("class.zip");
  });

  it("explains a refused archive", async () => {
    vi.mocked(service.uploadClassZip).mockRejectedValue(
      axiosError(400, { code: "no_student_folders", message: "RAW" }),
    );
    await choose();
    await send();
    expect(await screen.findByText(/không có thư mục bài nào/)).toBeInTheDocument();
    expect(screen.queryByText(RESUME)).not.toBeInTheDocument();
  });

  it.each([
    [file("class.rar"), "Chỉ nhận tệp .zip."],
    [file("class.zip", 20_971_521), "Tệp zip tối đa 20 MB"],
  ])("does not take a wrong file", async (wrong, message) => {
    await choose(wrong);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tải lên" })).toBeDisabled();
  });
});
