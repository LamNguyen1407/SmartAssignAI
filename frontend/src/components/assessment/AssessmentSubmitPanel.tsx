"use client";

import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { LlmConsentCard } from "@/components/chat/LlmConsentCard";
import { LoadError } from "@/components/LoadError";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import { checkConfigQueryOptions } from "@/services/checkConfig.keys";
import { consentKeys, llmConsentQueryOptions } from "@/services/consent.service";
import { retrySubmission } from "@/services/submission.keys";
import { AssessmentSubmitForm } from "./AssessmentSubmitForm";
import { MyAssessmentList, OwnAssessmentList } from "./MyAssessmentList";

interface SubmitCardProps {
  assignmentId: string;
  config: UseQueryResult<CheckConfigView>;
}

function SubmitCard({ assignmentId, config }: SubmitCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Nộp bài</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {config.isPending && <Skeleton className="h-32 w-full" />}
        {config.isError && (
          <LoadError error={config.error} onRetry={() => void config.refetch()} />
        )}
        {config.data && <AssessmentSubmitForm assignmentId={assignmentId} config={config.data} />}
      </CardContent>
    </Card>
  );
}

export function AssessmentSubmitPanel({ assignmentId }: { assignmentId: string }) {
  const queryClient = useQueryClient();
  const consent = useQuery(llmConsentQueryOptions());
  const config = useQuery({
    ...checkConfigQueryOptions(assignmentId),
    retry: retrySubmission,
  });

  // The assignment is not open (any more), so nothing can be submitted and its own list
  // answers 404 too. Reports of earlier submissions stay readable, with or without consent.
  if (isAxiosError(config.error) && config.error.response?.status === 404) {
    return (
      <>
        <SubmitCard assignmentId={assignmentId} config={config} />
        <OwnAssessmentList />
      </>
    );
  }

  // The data first: a failed background refresh must not drop the chosen files.
  if (consent.data) {
    if (consent.data.consentedAt === null) {
      return (
        <LlmConsentCard
          onAccepted={() => void queryClient.invalidateQueries({ queryKey: consentKeys.llm() })}
        />
      );
    }
    return (
      <>
        <SubmitCard assignmentId={assignmentId} config={config} />
        <MyAssessmentList assignmentId={assignmentId} />
      </>
    );
  }
  if (consent.isError) {
    return <LoadError error={consent.error} onRetry={() => void consent.refetch()} />;
  }
  return <Skeleton className="h-40 w-full" />;
}
