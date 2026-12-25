import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigProvider, Modal } from "antd";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import type { TestGroupView } from "@/interface/testGroup.interface";
import { ApiError, API_ERROR_MESSAGES } from "@/lib/api-error";
import * as checkConfig from "@/services/checkConfig.service";
import { testGroupKeys } from "@/services/testGroup.keys";
import * as testGroups from "@/services/testGroup.service";
import { readJsonFixture } from "@/test/fixtures";
import { CheckConfigForm } from "./CheckConfigForm";
import { TestGroupTable } from "./TestGroupTable";

const [io] = readJsonFixture<TestGroupView[]>("test-groups.json");
const driver: TestGroupView = {
  ...io,
  id: "65f0c0ffee000000000e0002",
  name: "Kiểm hàm",
  kind: "driver",
  compare: "exact",
  compileCommand: "g++ -o driver driver.cpp charging.cpp",
  effectiveCompileCommand: "g++ -o driver driver.cpp charging.cpp",
  filename: "driver.zip",
};
const REQUIRED = "Nhóm chương trình kiểm cần lệnh biên dịch riêng";

// jsdom fires no animationend, so an animated modal would never close.
beforeAll(() => ConfigProvider.config({ theme: { token: { motion: false } } }));
beforeEach(() => {
  vi.spyOn(testGroups, "fetchTestGroups").mockResolvedValue([io, driver]);
});
afterEach(async () => {
  Modal.destroyAll();
  await waitFor(() => expect(document.querySelector(".ant-modal-confirm")).toBeNull());
  vi.restoreAllMocks();
});

function file(name: string, size = 100): File {
  const f = new File(["x"], name);
  Object.defineProperty(f, "size", { value: size });
  return f;
}

function renderTable() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TestGroupTable assignmentId="a1" />
      </ConfigProvider>
    </QueryClientProvider>,
  );
  return client;
}

const rowOf = async (name: string) =>
  (await screen.findByText(name)).closest("tr") as HTMLTableRowElement;

async function openCreate() {
  await userEvent.click(await screen.findByRole("button", { name: "Thêm nhóm test" }));
  return screen.findByRole("dialog");
}

async function openEdit(name: string) {
  await userEvent.click(within(await rowOf(name)).getByRole("button", { name: "Sửa" }));
  return screen.findByRole("dialog");
}

async function openReplace(name: string) {
  await userEvent.click(within(await rowOf(name)).getByRole("button", { name: "Thay tệp" }));
  return screen.findByRole("dialog");
}

async function chooseZip(root: HTMLElement, f: File) {
  const input = root.querySelector('input[type="file"]') as HTMLInputElement;
  await userEvent.upload(input, f, { applyAccept: false });
}

describe("testGroup.service (C9)", () => {
  it("creates with only the given fields", async () => {
    const post = vi.spyOn(axiosClient, "post").mockResolvedValue({ data: io } as never);
    await expect(
      testGroups.createTestGroup("a1", {
        file: file("io.zip"),
        name: "Ví dụ",
        kind: "io",
        compare: "trim",
        visibility: "public",
      }),
    ).resolves.toEqual(io);
    const [url, body, cfg] = post.mock.calls[0];
    expect(url).toBe("/assignments/a1/test-groups");
    expect([...(body as FormData).keys()].sort()).toEqual([
      "compare",
      "file",
      "kind",
      "name",
      "visibility",
    ]);
    expect((body as FormData).get("visibility")).toBe("public");
    expect(cfg).toEqual({ headers: { "Content-Type": "multipart/form-data" } });

    await testGroups.createTestGroup("a1", {
      file: file("d.zip"),
      name: "Kiểm hàm",
      kind: "driver",
      compare: "exact",
      visibility: "hidden",
      compileCommand: "g++ -o d d.cpp",
    });
    expect((post.mock.calls[1][1] as FormData).get("visibility")).toBe("hidden");
    expect((post.mock.calls[1][1] as FormData).get("compileCommand")).toBe("g++ -o d d.cpp");
  });

  it("calls the list, update, file and delete routes", async () => {
    vi.mocked(testGroups.fetchTestGroups).mockRestore();
    const get = vi.spyOn(axiosClient, "get").mockResolvedValue({ data: [io] } as never);
    const patch = vi.spyOn(axiosClient, "patch").mockResolvedValue({ data: io } as never);
    const put = vi.spyOn(axiosClient, "put").mockResolvedValue({ data: io } as never);
    const del = vi.spyOn(axiosClient, "delete").mockResolvedValue({ data: "" } as never);
    await expect(testGroups.fetchTestGroups("a1")).resolves.toEqual([io]);
    expect(get).toHaveBeenCalledWith("/assignments/a1/test-groups");
    await testGroups.updateTestGroup("a1", "g1", { compileCommand: null });
    expect(patch).toHaveBeenCalledWith("/assignments/a1/test-groups/g1", { compileCommand: null });
    await testGroups.replaceTestGroupFile("a1", "g1", file("new.zip"));
    expect(put.mock.calls[0][0]).toBe("/assignments/a1/test-groups/g1/file");
    expect(((put.mock.calls[0][1] as FormData).get("file") as File).name).toBe("new.zip");
    await testGroups.deleteTestGroup("a1", "g1");
    expect(del).toHaveBeenCalledWith("/assignments/a1/test-groups/g1");
  });
});

describe("TestGroupTable", () => {
  it("shows the groups with the command in force (F-M4-6)", async () => {
    renderTable();
    const row = await rowOf("Ví dụ trong đề");
    expect(within(row).getByText("Vào/ra")).toBeInTheDocument();
    expect(within(row).getByText("3")).toBeInTheDocument();
    expect(within(row).getByText(io.effectiveCompileCommand as string)).toBeInTheDocument();
    expect(within(row).getByText("public-io.zip")).toBeInTheDocument();
    expect(within(await rowOf("Kiểm hàm")).getByText("Chương trình kiểm")).toBeInTheDocument();
  });

  it("marks only the hidden groups", async () => {
    vi.mocked(testGroups.fetchTestGroups).mockResolvedValue([
      io,
      { ...driver, visibility: "hidden" },
    ]);
    renderTable();
    const mark = "Ẩn, sinh viên không thấy";
    expect(within(await rowOf("Kiểm hàm")).getByText(mark)).toBeInTheDocument();
    expect(within(await rowOf("Ví dụ trong đề")).queryByText(mark)).not.toBeInTheDocument();
  });

  it("lists the case names in the expanded row", async () => {
    renderTable();
    const row = await rowOf("Ví dụ trong đề");
    await userEvent.click(within(row).getByRole("button", { name: "Xem tên case" }));
    for (const name of io.caseNames) expect(await screen.findByText(name)).toBeInTheDocument();
  });

  it("shows the empty sentence", async () => {
    vi.mocked(testGroups.fetchTestGroups).mockResolvedValue([]);
    renderTable();
    expect(await screen.findByText("Chưa có nhóm test nào.")).toBeInTheDocument();
  });

  it("explains a failed load and retries", async () => {
    vi.mocked(testGroups.fetchTestGroups).mockRejectedValueOnce(new ApiError(0, "network_error"));
    renderTable();
    expect(await screen.findByText(API_ERROR_MESSAGES.network_error)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Ví dụ trong đề")).toBeInTheDocument();
  });

  it("asks before deleting a group, then refreshes the list", async () => {
    const remove = vi.spyOn(testGroups, "deleteTestGroup").mockResolvedValue();
    renderTable();
    const row = await rowOf("Ví dụ trong đề");
    await userEvent.click(within(row).getByRole("button", { name: "Xoá" }));
    const dialog = await screen.findByRole("dialog");
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Xoá" }));
    await waitFor(() => expect(testGroups.fetchTestGroups).toHaveBeenCalledTimes(2));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith("a1", io.id);
  });

  it("replaces the zip of a group", async () => {
    const replace = vi.spyOn(testGroups, "replaceTestGroupFile").mockResolvedValue(io);
    renderTable();
    await chooseZip(await openReplace("Ví dụ trong đề"), file("new.zip"));
    await waitFor(() => expect(testGroups.fetchTestGroups).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls[0].slice(0, 2)).toEqual(["a1", io.id]);
    expect(replace.mock.calls[0][2].name).toBe("new.zip");
  });

  it("does not send a replacement that is not a zip", async () => {
    const replace = vi.spyOn(testGroups, "replaceTestGroupFile");
    renderTable();
    await chooseZip(await openReplace("Ví dụ trong đề"), file("new.rar"));
    expect(await screen.findByText("Chỉ nhận tệp .zip.")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it.each([
    ["Ví dụ trong đề", /^args/, /src\//],
    ["Kiểm hàm", /src\//, /^args/],
  ])("shows the zip guide of the kind when replacing the file of %s", async (name, has, lacks) => {
    renderTable();
    const dialog = await openReplace(name);
    const items = within(dialog).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items.some((text) => has.test(text))).toBe(true);
    expect(items.some((text) => lacks.test(text))).toBe(false);
  });

  it("refreshes the list when the group is already gone", async () => {
    vi.spyOn(testGroups, "deleteTestGroup").mockRejectedValue(new ApiError(404));
    renderTable();
    const row = await rowOf("Ví dụ trong đề");
    vi.mocked(testGroups.fetchTestGroups).mockResolvedValue([driver]);
    await userEvent.click(within(row).getByRole("button", { name: "Xoá" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Xoá" }));
    expect(await screen.findByText("Không tìm thấy")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Ví dụ trong đề")).not.toBeInTheDocument());
    // The old error does not stay above a later action.
    await openCreate();
    expect(screen.queryByText("Không tìm thấy")).not.toBeInTheDocument();
  });

  it.each(["edit", "replace"])("refreshes the list when %s answers 404", async (action) => {
    vi.spyOn(testGroups, "updateTestGroup").mockRejectedValue(new ApiError(404));
    vi.spyOn(testGroups, "replaceTestGroupFile").mockRejectedValue(new ApiError(404));
    renderTable();
    if (action === "edit") {
      const dialog = await openEdit("Ví dụ trong đề");
      await userEvent.type(within(dialog).getByLabelText("Tên nhóm"), " 2");
      await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    } else {
      await chooseZip(await openReplace("Ví dụ trong đề"), file("new.zip"));
    }
    expect(await screen.findByText("Không tìm thấy")).toBeInTheDocument();
    await waitFor(() => expect(testGroups.fetchTestGroups).toHaveBeenCalledTimes(2));
  });

  it("explains a replacement the server refuses", async () => {
    vi.spyOn(testGroups, "replaceTestGroupFile").mockRejectedValue(
      new ApiError(400, "invalid_test_group"),
    );
    renderTable();
    const dialog = await openReplace("Ví dụ trong đề");
    await chooseZip(dialog, file("new.zip"));
    expect(
      await within(dialog).findByText(API_ERROR_MESSAGES.invalid_test_group),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Hướng dẫn về tệp zip")).toBeInTheDocument();
  });
});

describe("TestGroupFormModal", () => {
  it("creates a public io group without a command", async () => {
    const create = vi.spyOn(testGroups, "createTestGroup").mockResolvedValue(io);
    renderTable();
    const dialog = await openCreate();
    await userEvent.type(within(dialog).getByLabelText("Tên nhóm"), "Ví dụ mới");
    await chooseZip(dialog, file("io.zip"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Thêm" }));
    await waitFor(() => expect(testGroups.fetchTestGroups).toHaveBeenCalledTimes(2));
    expect(create).toHaveBeenCalledTimes(1);
    const [assignmentId, body] = create.mock.calls[0];
    expect(assignmentId).toBe("a1");
    expect(body).toEqual({
      file: expect.any(File),
      name: "Ví dụ mới",
      kind: "io",
      compare: "trim",
      compileCommand: undefined,
      visibility: "public",
    });
    expect(body.file.name).toBe("io.zip");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("creates one group when Thêm is activated twice at once, and can retry", async () => {
    renderTable();
    const dialog = await openCreate();
    await userEvent.type(within(dialog).getByLabelText("Tên nhóm"), "Ví dụ mới");
    await chooseZip(dialog, file("io.zip"));
    const add = within(dialog).getByRole("button", { name: "Thêm" });
    let refuse: (e: Error) => void = () => {};
    const create = vi
      .spyOn(testGroups, "createTestGroup")
      .mockImplementationOnce(() => {
        // The second click lands before React re-renders the loading button.
        add.click();
        return new Promise((_, reject) => {
          refuse = reject;
        });
      })
      .mockResolvedValue(io);
    await userEvent.click(add);
    // Let the second click finish its validation.
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => refuse(new ApiError(400, "invalid_test_group")));
    await within(dialog).findByText(API_ERROR_MESSAGES.invalid_test_group);

    await userEvent.click(add);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("creates a hidden group", async () => {
    const create = vi.spyOn(testGroups, "createTestGroup").mockResolvedValue(io);
    renderTable();
    const dialog = await openCreate();
    await userEvent.type(within(dialog).getByLabelText("Tên nhóm"), "Test ẩn");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Ẩn" }));
    await chooseZip(dialog, file("io.zip"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Thêm" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][1]).toMatchObject({ visibility: "hidden" });
  });

  it("does not offer to change the visibility of a group", async () => {
    renderTable();
    const dialog = await openEdit("Kiểm hàm");
    expect(within(dialog).queryByRole("radio", { name: "Ẩn" })).not.toBeInTheDocument();
  });

  it("explains every file and limit of an io zip (C6)", async () => {
    renderTable();
    const dialog = await openCreate();
    const guide = within(dialog).getByRole("list").textContent ?? "";
    for (const part of [
      "cases/<tên>/",
      "expected",
      "args",
      "1.024 byte",
      "16 đối số",
      "exit_code",
      "0–119",
      "input.txt",
      "10 MB",
      "2.000 mục",
      "200 case",
      "50 nhóm",
      "ngay ở gốc tệp zip",
      "không có dấu \\",
    ]) {
      expect(guide).toContain(part);
    }
    await userEvent.click(within(dialog).getByRole("radio", { name: "Chương trình kiểm" }));
    const driverGuide = within(dialog).getByRole("list").textContent ?? "";
    expect(driverGuide).toMatch(/src\/: nằm ngay ở gốc tệp zip/);
    expect(driverGuide).toContain("input.txt");
    expect(driverGuide).not.toContain("16 đối số");
  });

  it("drops the missing-command error when the kind becomes io", async () => {
    renderTable();
    const dialog = await openCreate();
    await userEvent.click(within(dialog).getByRole("radio", { name: "Chương trình kiểm" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Thêm" }));
    expect(await within(dialog).findByText(REQUIRED)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("radio", { name: "Vào/ra" }));
    // Let the revalidation finish: it clears the error before it decides.
    await new Promise((r) => setTimeout(r, 200));
    expect(within(dialog).queryByText(REQUIRED)).not.toBeInTheDocument();
  });

  it("refuses a name or a command that is too long instead of cutting it", async () => {
    const create = vi.spyOn(testGroups, "createTestGroup");
    renderTable();
    const dialog = await openCreate();
    for (const [label, value] of [
      ["Tên nhóm", "a".repeat(101)],
      ["Lệnh biên dịch riêng", `g++ -o a ${"a".repeat(2_000)}.cpp`],
    ]) {
      const input = within(dialog).getByLabelText(label);
      expect(input).not.toHaveAttribute("maxlength");
      fireEvent.change(input, { target: { value } });
    }
    await chooseZip(dialog, file("io.zip"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Thêm" }));
    expect(await within(dialog).findByText("Tên nhóm dài 1–100 ký tự")).toBeInTheDocument();
    expect(
      await within(dialog).findByText("Lệnh biên dịch dài tối đa 2.000 ký tự"),
    ).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("sends only what was changed", async () => {
    const update = vi.spyOn(testGroups, "updateTestGroup").mockResolvedValue(driver);
    renderTable();
    const dialog = await openEdit("Kiểm hàm");
    await userEvent.type(within(dialog).getByLabelText("Tên nhóm"), " 2");
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith("a1", driver.id, { name: "Kiểm hàm 2" });
  });

  it("closes without a request when nothing was changed", async () => {
    const update = vi.spyOn(testGroups, "updateTestGroup");
    renderTable();
    const dialog = await openEdit("Kiểm hàm");
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(update).not.toHaveBeenCalled();
  });

  it("needs a name and a valid zip", async () => {
    const create = vi.spyOn(testGroups, "createTestGroup");
    renderTable();
    const dialog = await openCreate();
    await userEvent.click(within(dialog).getByRole("button", { name: "Thêm" }));
    expect(await within(dialog).findByText("Chọn tệp zip")).toBeInTheDocument();
    expect(within(dialog).getByText("Tên nhóm dài 1–100 ký tự")).toBeInTheDocument();
    await chooseZip(dialog, file("io.rar"));
    expect(await within(dialog).findByText("Chỉ nhận tệp .zip.")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("does not send a driver group without its own command", async () => {
    const create = vi.spyOn(testGroups, "createTestGroup").mockResolvedValue(driver);
    renderTable();
    const dialog = await openCreate();
    await userEvent.type(within(dialog).getByLabelText("Tên nhóm"), "Kiểm hàm");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Chương trình kiểm" }));
    await chooseZip(dialog, file("driver.zip"));
    await userEvent.type(within(dialog).getByLabelText("Lệnh biên dịch riêng"), "  ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Thêm" }));
    expect(await within(dialog).findByText(REQUIRED)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText("Lệnh biên dịch riêng"), "g++ -o d d.cpp");
    await userEvent.click(within(dialog).getByRole("button", { name: "Thêm" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][1]).toMatchObject({
      kind: "driver",
      compileCommand: "g++ -o d d.cpp",
    });
  });

  it("stays open and explains a zip the server refuses", async () => {
    vi.spyOn(testGroups, "createTestGroup").mockRejectedValue(
      new ApiError(400, "invalid_test_group"),
    );
    renderTable();
    const dialog = await openCreate();
    await userEvent.type(within(dialog).getByLabelText("Tên nhóm"), "Ví dụ mới");
    await chooseZip(dialog, file("io.zip"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Thêm" }));
    expect(
      await within(dialog).findByText(API_ERROR_MESSAGES.invalid_test_group),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Tên nhóm")).toHaveValue("Ví dụ mới");
  });

  it("clears the command of an io group with null and cannot change the kind", async () => {
    const update = vi.spyOn(testGroups, "updateTestGroup").mockResolvedValue(io);
    vi.mocked(testGroups.fetchTestGroups).mockResolvedValue([
      { ...io, compileCommand: "g++ -o own a.cpp" },
    ]);
    renderTable();
    const dialog = await openEdit("Ví dụ trong đề");
    expect(within(dialog).queryByRole("radio", { name: "Chương trình kiểm" })).toBeNull();
    const command = within(dialog).getByLabelText("Lệnh biên dịch riêng");
    expect(command).toHaveValue("g++ -o own a.cpp");
    await userEvent.clear(command);
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith("a1", io.id, { compileCommand: null });
  });

  it("does not remove the command of a driver group", async () => {
    const update = vi.spyOn(testGroups, "updateTestGroup");
    renderTable();
    const dialog = await openEdit("Kiểm hàm");
    await userEvent.clear(within(dialog).getByLabelText("Lệnh biên dịch riêng"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Lưu" }));
    expect(await within(dialog).findByText(REQUIRED)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it("shows the values of the group opened last", async () => {
    renderTable();
    const first = await openEdit("Ví dụ trong đề");
    await userEvent.type(within(first).getByLabelText("Tên nhóm"), " sửa dở");
    await userEvent.click(within(first).getByRole("button", { name: "Huỷ" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const second = await openEdit("Kiểm hàm");
    expect(within(second).getByLabelText("Tên nhóm")).toHaveValue("Kiểm hàm");
  });
});

// A group without its own command shows the command of the assignment.
describe("CheckConfigForm and the groups", () => {
  it("refreshes the groups after the configuration is saved", async () => {
    const f5 = readJsonFixture<CheckConfigView>("check-config-view.json");
    vi.spyOn(checkConfig, "updateCheckConfig").mockResolvedValue(f5);
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    render(
      <QueryClientProvider client={client}>
        <CheckConfigForm assignmentId="a1" config={f5} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Lưu" }));
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: testGroupKeys.list("a1") }),
    );
  });
});

describe("TestGroupTable layout", () => {
  // jsdom has no layout, so this checks the widths the table asks for. A 1280 px screen leaves it
  // 866 px; a wider table puts the action buttons out of sight.
  it("fits a 1280 px screen with room for the other columns", async () => {
    renderTable();
    await rowOf(io.name);
    expect(parseInt(screen.getByRole("table").style.width)).toBeLessThanOrEqual(866);
    const fixed = [...document.querySelectorAll("col")].map((c) => parseInt(c.style.width) || 0);
    // 48 px: the column of the expand button.
    expect(866 - 48 - fixed.reduce((sum, w) => sum + w, 0)).toBeGreaterThanOrEqual(600);
  });
});
