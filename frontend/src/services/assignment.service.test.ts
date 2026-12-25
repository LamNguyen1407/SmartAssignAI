import { afterEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { AssignmentView } from "@/interface/assignment.interface";
import { readJsonFixture } from "@/test/fixtures";
import {
  confirmSpecVersion,
  withdrawChangeSummary,
  createAssignment,
  deleteSpecVersion,
  fetchAssignment,
  fetchAssignments,
  fetchOpenAssignments,
  fetchSpecVersion,
  fetchSpecVersionDiff,
  fetchSpecVersions,
  retrySpecVersion,
  updateAssignment,
  uploadSpecVersion,
} from "./assignment.service";

afterEach(() => vi.restoreAllMocks());

function ok<T>(data: T) {
  return { data } as never;
}

describe("assignment.service (K7)", () => {
  it("fetchOpenAssignments sends status=open", async () => {
    const get = vi.spyOn(axiosClient, "get").mockResolvedValue(ok([]));
    await expect(fetchOpenAssignments()).resolves.toEqual([]);
    expect(get).toHaveBeenCalledWith("/assignments", { params: { status: "open" } });
  });

  it("fetchAssignments passes the filters through", async () => {
    const get = vi.spyOn(axiosClient, "get").mockResolvedValue(ok([]));
    await fetchAssignments({ courseId: "c1" });
    expect(get).toHaveBeenCalledWith("/assignments", { params: { courseId: "c1" } });
  });

  it("fetchAssignment returns the F8 body as an AssignmentView", async () => {
    const f8 = readJsonFixture<AssignmentView>("assignment-view.json");
    const get = vi.spyOn(axiosClient, "get").mockResolvedValue(ok(f8));
    const view: AssignmentView = await fetchAssignment("a1");
    expect(view).toEqual(f8);
    expect(get).toHaveBeenCalledWith("/assignments/a1");
  });

  it("createAssignment and updateAssignment", async () => {
    const post = vi.spyOn(axiosClient, "post").mockResolvedValue(ok({}));
    const patch = vi.spyOn(axiosClient, "patch").mockResolvedValue(ok({}));
    const body = { courseId: "c", semester: "HK251", index: 1, title: "t" };
    await createAssignment(body);
    expect(post).toHaveBeenCalledWith("/assignments", body);
    await updateAssignment("a1", { status: "open" });
    expect(patch).toHaveBeenCalledWith("/assignments/a1", { status: "open" });
  });

  it("spec version reads", async () => {
    const get = vi.spyOn(axiosClient, "get").mockResolvedValue(ok([]));
    await fetchSpecVersions("a1");
    expect(get).toHaveBeenLastCalledWith("/assignments/a1/spec-versions");
    await fetchSpecVersion("a1", "d1");
    expect(get).toHaveBeenLastCalledWith("/assignments/a1/spec-versions/d1");
    await fetchSpecVersionDiff("a1", "d1");
    expect(get).toHaveBeenLastCalledWith("/assignments/a1/spec-versions/d1/diff");
  });

  it("uploadSpecVersion sends multipart with file and language", async () => {
    const post = vi.spyOn(axiosClient, "post").mockResolvedValue(ok({}));
    const file = new File(["x"], "spec.pdf", { type: "application/pdf" });
    await uploadSpecVersion("a1", file, "en");
    const [url, body, cfg] = post.mock.calls[0];
    expect(url).toBe("/assignments/a1/spec-versions");
    expect(body).toBeInstanceOf(FormData);
    expect((body as FormData).get("file")).toBe(file);
    expect((body as FormData).get("language")).toBe("en");
    expect(cfg).toEqual({ headers: { "Content-Type": "multipart/form-data" } });
  });

  it("withdraws a summary with the flag alone (C11)", async () => {
    const post = vi.spyOn(axiosClient, "post").mockResolvedValue({ data: { id: "a1" } } as never);
    await expect(withdrawChangeSummary("a1", "d1")).resolves.toEqual({ id: "a1" });
    expect(post).toHaveBeenCalledExactlyOnceWith("/assignments/a1/spec-versions/d1/confirm", {
      withdrawChangeSummary: true,
    });
  });

  it("confirm, retry and delete use the K7 routes", async () => {
    const post = vi.spyOn(axiosClient, "post").mockResolvedValue(ok({}));
    const del = vi.spyOn(axiosClient, "delete").mockResolvedValue(ok(undefined));
    await confirmSpecVersion("a1", "d1", ["f"]);
    expect(post).toHaveBeenLastCalledWith("/assignments/a1/spec-versions/d1/confirm", {
      protectedIdentifiers: ["f"],
    });
    await confirmSpecVersion("a1", "d1", ["f"], "Đổi mục 3.2");
    expect(post).toHaveBeenLastCalledWith("/assignments/a1/spec-versions/d1/confirm", {
      protectedIdentifiers: ["f"],
      changeSummary: "Đổi mục 3.2",
    });
    await retrySpecVersion("a1", "d1");
    expect(post).toHaveBeenLastCalledWith("/assignments/a1/spec-versions/d1/retry");
    await deleteSpecVersion("a1", "d1");
    expect(del).toHaveBeenCalledWith("/assignments/a1/spec-versions/d1");
  });
});
