import { queryOptions } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import type { SubmissionView } from "@/interface/submission.interface";
import {
  fetchSelfCheckQuota,
  fetchSelfCheckSubmissions,
  fetchSubmission,
} from "./submission.service";

export const submissionKeys = {
  list: (assignmentId: string) => ["submissions", "list", assignmentId] as const,
  detail: (id: string) => ["submissions", "detail", id] as const,
  quota: () => ["self-check", "quota"] as const,
};

// A 4xx other than 429 stays the same however often it is asked; anything else gets
// three more tries, spaced by TanStack Query's exponential back-off.
function retrySubmission(failureCount: number, error: Error): boolean {
  const status = isAxiosError(error) ? error.response?.status : undefined;
  if (status !== undefined && status >= 400 && status < 500 && status !== 429) return false;
  return failureCount < 3;
}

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
