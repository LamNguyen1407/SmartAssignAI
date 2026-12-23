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

export function submissionRefetchInterval(data?: SubmissionView): number | false {
  return data?.status === "queued" || data?.status === "running" ? 2000 : false;
}
