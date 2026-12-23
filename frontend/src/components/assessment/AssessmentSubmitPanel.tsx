"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LlmConsentCard } from "@/components/chat/LlmConsentCard";
import { LoadError } from "@/components/LoadError";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { checkConfigQueryOptions } from "@/services/checkConfig.keys";
import { consentKeys, llmConsentQueryOptions } from "@/services/consent.service";
import { AssessmentSubmitForm } from "./AssessmentSubmitForm";
import { MyAssessmentList } from "./MyAssessmentList";

function SubmitCard({ assignmentId }: { assignmentId: string }) {
  const config = useQuery(checkConfigQueryOptions(assignmentId));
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
        <SubmitCard assignmentId={assignmentId} />
        <MyAssessmentList assignmentId={assignmentId} />
      </>
    );
  }
  if (consent.isError) {
    return <LoadError error={consent.error} onRetry={() => void consent.refetch()} />;
  }
  return <Skeleton className="h-40 w-full" />;
}
