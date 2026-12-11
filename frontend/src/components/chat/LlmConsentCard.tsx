"use client";

import { useMutation } from "@tanstack/react-query";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { LLM_CONSENT_VI } from "@/const/llmConsent";
import { getErrorMessage } from "@/lib/api-error";
import { giveLlmConsent } from "@/services/consent.service";

export function LlmConsentCard({ onAccepted }: { onAccepted: () => void }) {
  const { mutate, isPending, error } = useMutation({
    mutationFn: giveLlmConsent,
    onSuccess: onAccepted,
  });

  return (
    <Card className="mx-auto w-full max-w-2xl">
      <CardHeader>
        <CardTitle>{LLM_CONSENT_VI.title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ul className="list-disc space-y-2 pl-5 text-sm">
          {LLM_CONSENT_VI.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        {error && (
          <Alert variant="destructive">
            <AlertTitle>Không ghi nhận được sự đồng ý</AlertTitle>
            <AlertDescription>{getErrorMessage(error)}</AlertDescription>
          </Alert>
        )}
      </CardContent>
      <CardFooter>
        <Button disabled={isPending} onClick={() => mutate()}>
          {LLM_CONSENT_VI.accept}
        </Button>
      </CardFooter>
    </Card>
  );
}
