import { queryOptions } from "@tanstack/react-query";
import {
  fetchBridgeReport,
  fetchDrafts,
  fetchOutcomeReport,
  fetchQuestionReport,
} from "./report.service";

export const reportKeys = {
  questions: (assignmentId: string) => ["reports", "questions", assignmentId] as const,
  outcomes: (assignmentId: string, includeDraft: boolean) =>
    ["reports", "outcomes", assignmentId, { includeDraft }] as const,
  bridge: (assignmentId: string, includeDraft: boolean) =>
    ["reports", "bridge", assignmentId, { includeDraft }] as const,
  drafts: (assignmentId: string) => ["reports", "drafts", assignmentId] as const,
};

export const questionReportQueryOptions = (assignmentId: string) =>
  queryOptions({
    queryKey: reportKeys.questions(assignmentId),
    queryFn: () => fetchQuestionReport(assignmentId),
  });

export const outcomeReportQueryOptions = (assignmentId: string, includeDraft: boolean) =>
  queryOptions({
    queryKey: reportKeys.outcomes(assignmentId, includeDraft),
    queryFn: () => fetchOutcomeReport(assignmentId, includeDraft),
  });

export const bridgeReportQueryOptions = (assignmentId: string, includeDraft: boolean) =>
  queryOptions({
    queryKey: reportKeys.bridge(assignmentId, includeDraft),
    queryFn: () => fetchBridgeReport(assignmentId, includeDraft),
  });

export const draftsQueryOptions = (assignmentId: string) =>
  queryOptions({
    queryKey: reportKeys.drafts(assignmentId),
    queryFn: () => fetchDrafts(assignmentId),
  });
