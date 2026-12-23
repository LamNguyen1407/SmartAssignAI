import { queryOptions } from "@tanstack/react-query";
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

export const submissionQueryOptions = (id: string) =>
  queryOptions({
    queryKey: submissionKeys.detail(id),
    queryFn: () => fetchSubmission(id),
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
