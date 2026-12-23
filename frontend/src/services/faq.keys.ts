import { queryOptions } from "@tanstack/react-query";
import type { FaqView } from "@/interface/lecturerLoop.interface";
import { fetchFaq } from "./faq.service";

export const faqKeys = {
  all: ["faq"] as const,
  list: (assignmentId: string, status?: FaqView["status"]) =>
    ["faq", "list", assignmentId, status ?? null] as const,
};

// Poll while an entry is on its way into or out of the knowledge base. An entry
// retired before its ingestion ended keeps `queued` or `running` for good.
export function faqPollInterval(items: FaqView[] | undefined): number | false {
  return items?.some(
    (f) =>
      f.removalPending ||
      (f.status === "published" && (f.ingestStatus === "queued" || f.ingestStatus === "running")),
  )
    ? 3000
    : false;
}

export const faqQueryOptions = (assignmentId: string, status?: FaqView["status"]) =>
  queryOptions({
    queryKey: faqKeys.list(assignmentId, status),
    queryFn: () => fetchFaq(assignmentId, status),
    refetchInterval: (query) => faqPollInterval(query.state.data),
  });
