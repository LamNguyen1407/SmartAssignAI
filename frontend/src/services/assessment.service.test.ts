import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axiosClient from "@/config/axios.config";
import type { CriterionInput } from "@/interface/criterion.interface";
import * as assessments from "./assessment.service";
import * as criteria from "./criterion.service";
import * as outcomes from "./outcome.service";
import {
  fetchAssessmentSubmissions,
  fetchMyAssessments,
  fetchOwnAssessments,
  fetchSubmissionFile,
  submitForAssessment,
} from "./submission.service";

const BODY = { any: "body" };
const MULTIPART = { headers: { "Content-Type": "multipart/form-data" } };
const answer = { data: BODY } as never;

beforeEach(() => {
  vi.spyOn(axiosClient, "get").mockResolvedValue(answer);
  vi.spyOn(axiosClient, "post").mockResolvedValue(answer);
  vi.spyOn(axiosClient, "put").mockResolvedValue(answer);
  vi.spyOn(axiosClient, "patch").mockResolvedValue(answer);
  vi.spyOn(axiosClient, "delete").mockResolvedValue({ data: "" } as never);
});
afterEach(() => vi.restoreAllMocks());

const criterion: CriterionInput = {
  code: "R1",
  title: "Phân rã hàm",
  evidence: "review",
  levels: ["a", "b", "c", "d"],
  outcomeCodes: ["CĐR1"],
  config: {},
};

describe("M5 routes (H4)", () => {
  it("reads and writes outcomes", async () => {
    await expect(outcomes.fetchCourse("c1")).resolves.toBe(BODY);
    expect(axiosClient.get).toHaveBeenLastCalledWith("/course/c1");
    const course = { outcomes: [{ code: "L.O.1", description: "x" }], revision: 2 };
    await outcomes.updateCourseOutcomes("c1", course);
    expect(axiosClient.put).toHaveBeenLastCalledWith("/course/c1/outcomes", course);
    await outcomes.fetchAssignmentOutcomes("a1");
    expect(axiosClient.get).toHaveBeenLastCalledWith("/assignments/a1/outcomes");
    const assignment = { outcomes: [], outcomeThreshold: 0.6, revision: 1 };
    await outcomes.putAssignmentOutcomes("a1", assignment);
    expect(axiosClient.put).toHaveBeenLastCalledWith("/assignments/a1/outcomes", assignment);
  });

  it("manages criteria and never sends the code in an update", async () => {
    await criteria.fetchCriteria("a1");
    expect(axiosClient.get).toHaveBeenLastCalledWith("/assignments/a1/criteria");
    await criteria.createCriterion("a1", criterion);
    expect(axiosClient.post).toHaveBeenLastCalledWith("/assignments/a1/criteria", criterion);
    const { code: _code, ...rest } = criterion;
    await criteria.updateCriterion("k1", { ...rest, revision: 3 });
    expect(axiosClient.patch).toHaveBeenLastCalledWith("/criteria/k1", { ...rest, revision: 3 });
    await criteria.deleteCriterion("k1");
    expect(axiosClient.delete).toHaveBeenLastCalledWith("/criteria/k1");
  });

  it("lists assessment submissions for each role and reads a file", async () => {
    await fetchAssessmentSubmissions("a1", { source: "bulk", latestOnly: true, limit: 500 });
    expect(axiosClient.get).toHaveBeenLastCalledWith("/assignments/a1/submissions", {
      params: { mode: "assessment", source: "bulk", latestOnly: true, limit: 500 },
    });
    // The server accepts only `latestOnly=true`.
    await fetchAssessmentSubmissions("a1", { latestOnly: false });
    expect(axiosClient.get).toHaveBeenLastCalledWith("/assignments/a1/submissions", {
      params: { mode: "assessment", source: undefined, latestOnly: undefined, limit: undefined },
    });
    await fetchMyAssessments("a1");
    expect(axiosClient.get).toHaveBeenLastCalledWith("/assignments/a1/submissions", {
      params: { mode: "assessment", mine: true },
    });
    await fetchOwnAssessments();
    expect(axiosClient.get).toHaveBeenLastCalledWith("/me/assessment-submissions");
    await fetchSubmissionFile("s1", 2);
    expect(axiosClient.get).toHaveBeenLastCalledWith("/submissions/s1/files/2");
  });

  it("submits for assessment with one `files` field per file", async () => {
    await submitForAssessment("a1", [new File(["a"], "a.cpp"), new File(["b"], "b.h")]);
    const [url, body, config] = vi.mocked(axiosClient.post).mock.calls[0];
    const form = body as FormData;
    expect(url).toBe("/assignments/a1/submissions");
    expect(form.get("mode")).toBe("assessment");
    expect(form.getAll("files").map((f) => (f as File).name)).toEqual(["a.cpp", "b.h"]);
    expect(config).toEqual(MULTIPART);
  });

  it("sends the revision with every write to an assessment", async () => {
    await assessments.fetchAssessment("s1");
    expect(axiosClient.get).toHaveBeenLastCalledWith("/assessments/s1");
    await assessments.patchAssessment("s1", { revision: 4 });
    expect(axiosClient.patch).toHaveBeenLastCalledWith("/assessments/s1", { revision: 4 });
    for (const [call, action] of [
      [assessments.reviewAssessment, "review"],
      [assessments.releaseAssessment, "release"],
      [assessments.withdrawAssessment, "withdraw"],
    ] as const) {
      await call("s1", 4);
      expect(axiosClient.post).toHaveBeenLastCalledWith(`/assessments/s1/${action}`, {
        revision: 4,
      });
    }
  });

  it("sends the LLM permission of a class upload only when it was given", async () => {
    const zip = new File(["z"], "class.zip");
    await assessments.uploadClassZip("a1", zip, true);
    await assessments.uploadClassZip("a1", zip, false);
    const [first, second] = vi.mocked(axiosClient.post).mock.calls;
    expect(first[0]).toBe("/assignments/a1/submissions/bulk");
    expect(first[2]).toEqual(MULTIPART);
    expect((first[1] as FormData).get("llmReviewAllowed")).toBe("true");
    expect(((first[1] as FormData).get("file") as File).name).toBe("class.zip");
    expect((second[1] as FormData).has("llmReviewAllowed")).toBe(false);
  });
});
