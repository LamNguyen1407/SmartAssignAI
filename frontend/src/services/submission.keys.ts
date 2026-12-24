import { queryOptions } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import type { SubmissionView } from "@/interface/submission.interface";
import {
  fetchAssessmentSubmissions,
  fetchMyAssessments,
  fetchOwnAssessments,
  fetchSelfCheckQuota,
  fetchSelfCheckSubmissions,
  fetchSubmission,
  fetchSubmissionFile,
  type AssessmentListFilters,
} from "./submission.service";

// One URL answers differently for the two roles, so their data never share a key (D57).
export const submissionKeys = {
  list: (assignmentId: string) => ["submissions", "list", assignmentId] as const,
  assessmentList: (assignmentId: string, filters: AssessmentListFilters) =>
    [...submissionKeys.list(assignmentId), "assessment", "lecturer", filters] as const,
  myAssessments: (assignmentId: string) =>
    [...submissionKeys.list(assignmentId), "assessment", "mine"] as const,
  ownAssessments: () => ["submissions", "own", "assessment"] as const,
  file: (viewer: "lecturer" | "student", id: string, index: number) =>
    ["submissions", "file", viewer, id, index] as const,
  detail: (id: string) => ["submissions", "detail", id] as const,
  quota: () => ["self-check", "quota"] as const,
};

// A 4xx other than 429 stays the same however often it is asked.
export function isRefused(error: Error | null): boolean {
  const status = isAxiosError(error) ? error.response?.status : undefined;
  return status !== undefined && status >= 400 && status < 500 && status !== 429;
}

// Anything else gets three more tries, spaced by TanStack Query's exponential back-off.
export const retrySubmission = (failureCount: number, error: Error): boolean =>
  !isRefused(error) && failureCount < 3;

export const submissionQueryOptions = (id: string) =>
  queryOptions({
    queryKey: submissionKeys.detail(id),
    queryFn: () => fetchSubmission(id),
    retry: retrySubmission,
  });

export const submissionListQueryOptions = (assignmentId: string) =>
  queryOptions({
    queryKey: submissionKeys.list(assignmentId),
    queryFn: () => fetchSelfCheckSubmissions(assignmentId),
  });

export const assessmentListQueryOptions = (
  assignmentId: string,
  filters: AssessmentListFilters,
) =>
  queryOptions({
    queryKey: submissionKeys.assessmentList(assignmentId, filters),
    queryFn: () => fetchAssessmentSubmissions(assignmentId, filters),
  });

export const myAssessmentsQueryOptions = (assignmentId: string) =>
  queryOptions({
    queryKey: submissionKeys.myAssessments(assignmentId),
    queryFn: () => fetchMyAssessments(assignmentId),
  });

export const ownAssessmentsQueryOptions = () =>
  queryOptions({
    queryKey: submissionKeys.ownAssessments(),
    queryFn: fetchOwnAssessments,
  });

export const submissionFileQueryOptions = (
  viewer: "lecturer" | "student",
  id: string,
  index: number,
) =>
  queryOptions({
    queryKey: submissionKeys.file(viewer, id, index),
    queryFn: () => fetchSubmissionFile(id, index),
    retry: retrySubmission,
  });

export const selfCheckQuotaQueryOptions = () =>
  queryOptions({
    queryKey: submissionKeys.quota(),
    queryFn: fetchSelfCheckQuota,
  });

// A wait this long is unusual: the polling slows down and the page says so.
export const LONG_WAIT_MS = 60_000;

const POLL_STEPS = [
  { untilMs: LONG_WAIT_MS, everyMs: 2_000 },
  { untilMs: 5 * 60_000, everyMs: 5_000 },
];
const POLL_SLOWEST_MS = 15_000;

export function isWaiting(data?: SubmissionView): boolean {
  return data?.status === "queued" || data?.status === "running";
}

export function submissionRefetchInterval(
  data: SubmissionView | undefined,
  waitedMs: number,
): number | false {
  if (!isWaiting(data)) return false;
  return POLL_STEPS.find((step) => waitedMs < step.untilMs)?.everyMs ?? POLL_SLOWEST_MS;
}
