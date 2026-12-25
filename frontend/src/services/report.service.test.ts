import { afterEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import { readJsonFixture } from "@/test/fixtures";
import {
  bridgeReportQueryOptions,
  draftsQueryOptions,
  outcomeReportQueryOptions,
  reportKeys,
} from "./report.keys";
import {
  createDraft,
  fetchBridgeReport,
  fetchDrafts,
  fetchOutcomeReport,
  updateDraft,
} from "./report.service";

const ID = "665f00000000000000000601";
const DRAFT_ID = "665f00000000000000000611";
const reports = `/assignments/${ID}/reports`;

afterEach(() => vi.restoreAllMocks());

function mockCall(method: "get" | "post" | "patch", data: unknown) {
  return vi.spyOn(axiosClient, method).mockResolvedValue({ data } as never);
}

describe("report.service (C1, C2, C3)", () => {
  it.each([
    ["outcomes", fetchOutcomeReport, "report-outcomes.json"],
    ["bridge", fetchBridgeReport, "report-bridge.json"],
  ] as const)("reads the %s report, with unreviewed work only on demand", async (path, read, file) => {
    const body = readJsonFixture(file);
    const get = mockCall("get", body);
    await expect(read(ID, true)).resolves.toEqual(body);
    expect(get).toHaveBeenLastCalledWith(`${reports}/${path}`, { params: { include: "draft" } });
    await read(ID, false);
    // The server refuses any other value of `include`.
    expect(get).toHaveBeenLastCalledWith(`${reports}/${path}`, { params: {} });
  });

  it("lists, creates and edits drafts", async () => {
    const draft = readJsonFixture("improvement-draft.json");
    const get = mockCall("get", [draft]);
    await expect(fetchDrafts(ID)).resolves.toEqual([draft]);
    expect(get).toHaveBeenCalledWith(`${reports}/improvement-drafts`);

    const post = mockCall("post", draft);
    await expect(createDraft(ID)).resolves.toEqual(draft);
    expect(post).toHaveBeenCalledWith(`${reports}/improvement-drafts`, {});

    const patch = mockCall("patch", draft);
    await expect(updateDraft(ID, DRAFT_ID, "Bản sửa")).resolves.toEqual(draft);
    expect(patch).toHaveBeenCalledWith(`${reports}/improvement-drafts/${DRAFT_ID}`, {
      editedText: "Bản sửa",
    });
  });
});

describe("report.keys", () => {
  it("keeps the key of the question report", () => {
    expect(reportKeys.questions("a1")).toEqual(["reports", "questions", "a1"]);
  });

  it("separates the reports with and without unreviewed work", () => {
    const keys = [
      reportKeys.questions(ID),
      ...[true, false].flatMap((draft) => [
        outcomeReportQueryOptions(ID, draft).queryKey,
        bridgeReportQueryOptions(ID, draft).queryKey,
      ]),
      draftsQueryOptions(ID).queryKey,
    ];
    expect(new Set(keys.map((k) => JSON.stringify(k))).size).toBe(6);
  });
});
