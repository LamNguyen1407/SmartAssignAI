import { afterEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type {
  QuotaStatus,
  SubmissionListItem,
  SubmissionStatus,
  SubmissionView,
} from "@/interface/submission.interface";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import { readJsonFixture } from "@/test/fixtures";
import { fetchCheckConfig } from "./checkConfig.service";
import { submissionRefetchInterval } from "./submission.keys";
import {
  fetchSelfCheckQuota,
  fetchSelfCheckSubmissions,
  fetchSubmission,
  submitSelfCheck,
} from "./submission.service";

afterEach(() => vi.restoreAllMocks());

function ok<T>(data: T) {
  return { data } as never;
}

const view = readJsonFixture<SubmissionView>("submission-view-done.json");

describe("submission.service (C9)", () => {
  it("submitSelfCheck sends the mode and one `files` field per file", async () => {
    const post = vi.spyOn(axiosClient, "post").mockResolvedValue(ok(view));
    const f1 = new File(["a"], "charging.cpp");
    const f2 = new File(["b"], "charging.h");
    await expect(submitSelfCheck("a1", [f1, f2])).resolves.toEqual(view);
    const [url, body, cfg] = post.mock.calls[0];
    expect(url).toBe("/assignments/a1/submissions");
    const form = body as FormData;
    expect(form.get("mode")).toBe("self_check");
    expect(form.getAll("files").map((f) => (f as File).name)).toEqual([
      "charging.cpp",
      "charging.h",
    ]);
    expect(cfg).toEqual({ headers: { "Content-Type": "multipart/form-data" } });
  });

  it("fetchSubmission returns the body", async () => {
    const get = vi.spyOn(axiosClient, "get").mockResolvedValue(ok(view));
    await expect(fetchSubmission("s1")).resolves.toEqual(view);
    expect(get).toHaveBeenCalledWith("/submissions/s1");
  });

  it("fetchSelfCheckSubmissions asks for the own self-check runs only", async () => {
    const list = readJsonFixture<SubmissionListItem[]>("submission-list.json");
    const get = vi.spyOn(axiosClient, "get").mockResolvedValue(ok(list));
    await expect(fetchSelfCheckSubmissions("a1")).resolves.toEqual(list);
    expect(get).toHaveBeenCalledWith("/assignments/a1/submissions", {
      params: { mode: "self_check", mine: true },
    });
  });

  it("fetchSelfCheckQuota returns the body", async () => {
    const quota: QuotaStatus = {
      used: 1,
      limit: 10,
      remaining: 9,
      resetAt: "2026-12-11T17:00:00.000Z",
    };
    const get = vi.spyOn(axiosClient, "get").mockResolvedValue(ok(quota));
    await expect(fetchSelfCheckQuota()).resolves.toEqual(quota);
    expect(get).toHaveBeenCalledWith("/self-check/quota");
  });

  it("fetchCheckConfig returns the body", async () => {
    const config = readJsonFixture<CheckConfigView>("check-config-view.json");
    const get = vi.spyOn(axiosClient, "get").mockResolvedValue(ok(config));
    await expect(fetchCheckConfig("a1")).resolves.toEqual(config);
    expect(get).toHaveBeenCalledWith("/assignments/a1/check-config");
  });
});

describe("submissionRefetchInterval", () => {
  it.each<[SubmissionStatus, number | false]>([
    ["queued", 2000],
    ["running", 2000],
    ["done", false],
    ["failed", false],
  ])("%s → %s", (status, expected) => {
    expect(submissionRefetchInterval({ ...view, status }, 0)).toBe(expected);
  });

  it.each([
    [59_999, 2_000],
    [60_000, 5_000],
    [299_999, 5_000],
    [300_000, 15_000],
    [86_400_000, 15_000],
  ])("after %i ms asks every %i ms, and never once finished", (waitedMs, expected) => {
    expect(submissionRefetchInterval({ ...view, status: "queued" }, waitedMs)).toBe(expected);
    expect(submissionRefetchInterval({ ...view, status: "done" }, waitedMs)).toBe(false);
  });

  it("does not poll before the first answer", () => {
    expect(submissionRefetchInterval(undefined, 0)).toBe(false);
  });
});
