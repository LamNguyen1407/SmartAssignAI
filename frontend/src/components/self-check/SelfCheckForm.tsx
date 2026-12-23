"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2Icon } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { bannedPatternText } from "@/const/self-check-labels";
import type { CheckConfigView, CheckRules } from "@/interface/checkConfig.interface";
import type { SubmissionView } from "@/interface/submission.interface";
import { API_ERROR_MESSAGES, getErrorMessage } from "@/lib/api-error";
import { submitErrorMessage, validateSubmitFiles } from "@/lib/self-check-files";
import { checkConfigKeys } from "@/services/checkConfig.keys";
import { isWaiting, selfCheckQuotaQueryOptions, submissionKeys } from "@/services/submission.keys";
import { submitSelfCheck } from "@/services/submission.service";

interface SelfCheckFormProps {
  assignmentId: string;
  config: CheckConfigView;
  onSubmitted: (view: SubmissionView) => void;
}

function acceptOf(submitFiles: string[]): string {
  return [...new Set(submitFiles.map((name) => name.slice(name.lastIndexOf("."))))].join(",");
}

function RulesText({ rules }: { rules: CheckRules }) {
  return (
    <>
      {rules.allowedIncludes.length > 0 && (
        <p>Thư viện được dùng: {rules.allowedIncludes.join(", ")}</p>
      )}
      {rules.bannedPatterns.length > 0 && (
        <p>Quy định: {rules.bannedPatterns.map(bannedPatternText).join("; ")}</p>
      )}
    </>
  );
}

function QuotaLine() {
  const quota = useQuery(selfCheckQuotaQueryOptions());
  if (quota.isPending) return <Skeleton className="h-5 w-40" />;
  if (quota.isError) {
    return (
      <div className="flex items-center gap-2 text-sm text-destructive">
        {getErrorMessage(quota.error)}
        <Button type="button" size="sm" variant="outline" onClick={() => void quota.refetch()}>
          Thử lại
        </Button>
      </div>
    );
  }
  const { limit, remaining } = quota.data;
  if (limit === null) return <p className="text-sm">Không giới hạn lượt</p>;
  return (
    <div className="text-sm">
      <p>
        Còn {remaining}/{limit} lượt hôm nay
      </p>
      {remaining === 0 && (
        <p className="text-muted-foreground">Lượt mới lúc 00:00 giờ Việt Nam.</p>
      )}
    </div>
  );
}

export function SelfCheckForm(props: SelfCheckFormProps) {
  if (!props.config.ready) {
    return (
      <Alert>
        <AlertDescription>{API_ERROR_MESSAGES.self_check_not_configured}</AlertDescription>
      </Alert>
    );
  }
  return <ReadyForm {...props} />;
}

function ReadyForm({ assignmentId, config, onSubmitted }: SelfCheckFormProps) {
  const queryClient = useQueryClient();
  const quota = useQuery(selfCheckQuotaQueryOptions());
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false); // blocks a second submit before the disabled state renders
  const [files, setFiles] = useState<File[]>([]);
  const [invalid, setInvalid] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: (chosen: File[]) => submitSelfCheck(assignmentId, chosen),
    // The lecturer may have changed the required files since the page loaded.
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: checkConfigKeys.detail(assignmentId) });
    },
    // The list too: after a timeout the submission may exist.
    onSettled: () => {
      busy.current = false;
      void queryClient.invalidateQueries({ queryKey: submissionKeys.list(assignmentId) });
      void queryClient.invalidateQueries({ queryKey: submissionKeys.quota() });
    },
  });

  const clearFiles = () => {
    if (inputRef.current) inputRef.current.value = "";
    setFiles([]);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (busy.current) return;
    submit.reset();
    const problem = validateSubmitFiles(files, config.submitFiles);
    setInvalid(problem);
    if (problem) return;
    busy.current = true;
    submit.mutate(files, {
      // Per-call callback: skipped when the student has switched assignment meanwhile.
      onSuccess: (view) => {
        clearFiles();
        onSubmitted(view);
      },
    });
  };

  const error = invalid ?? (submit.isError ? submitErrorMessage(submit.error) : null);

  return (
    <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="self-check-files">Chọn tệp bài làm</Label>
        <Input
          ref={inputRef}
          id="self-check-files"
          type="file"
          multiple
          accept={acceptOf(config.submitFiles)}
          aria-describedby="self-check-rules"
          aria-invalid={invalid !== null}
          disabled={submit.isPending}
          // Browsers send no change event for the same path, so an edited file
          // could not be chosen again without clearing first.
          onClick={clearFiles}
          onChange={(e) => {
            setFiles(Array.from(e.target.files ?? []));
            setInvalid(null);
          }}
        />
        <div
          id="self-check-rules"
          className="flex flex-col gap-1 text-sm break-words text-muted-foreground"
        >
          <p>Tệp phải nộp: {config.submitFiles.join(", ")}</p>
          <RulesText rules={config.rules} />
        </div>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {submit.data?.reused && (
        <p role="status" className="text-sm">
          {/* The status at the time of the submit, so the wording holds after it finishes too. */}
          {isWaiting(submit.data)
            ? "Bài này giống lần trước, lúc nộp lại vẫn chưa chấm xong nên dùng chung lần đó, không trừ lượt."
            : "Bài này giống lần trước nên dùng lại kết quả, không trừ lượt."}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={submit.isPending || quota.data?.remaining === 0}>
          {submit.isPending && <Loader2Icon className="animate-spin" aria-hidden />}
          Kiểm tra bài
        </Button>
        <QuotaLine />
      </div>
    </form>
  );
}
