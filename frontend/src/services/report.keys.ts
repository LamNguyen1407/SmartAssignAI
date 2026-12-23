import { queryOptions } from "@tanstack/react-query";
import { fetchQuestionReport } from "./report.service";

export const reportKeys = {
  questions: (assignmentId: string) => ["reports", "questions", assignmentId] as const,
};

export const questionReportQueryOptions = (assignmentId: string) =>
  queryOptions({
    queryKey: reportKeys.questions(assignmentId),
    queryFn: () => fetchQuestionReport(assignmentId),
  });
