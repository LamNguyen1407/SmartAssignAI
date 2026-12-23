"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2Icon } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "react-toastify";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CheckConfigView } from "@/interface/checkConfig.interface";
import { submitOutcome } from "@/lib/assessmentSubmit";
import { acceptOf, validateSubmitFiles } from "@/lib/self-check-files";
import { checkConfigKeys } from "@/services/checkConfig.keys";
import { consentKeys } from "@/services/consent.service";
import { submissionKeys } from "@/services/submission.keys";
import { submitForAssessment } from "@/services/submission.service";

interface AssessmentSubmitFormProps {
  assignmentId: string;
  config: CheckConfigView;
}

export function AssessmentSubmitForm(props: AssessmentSubmitFormProps) {
  if (!props.config.ready) {
    return (
      <Alert>
        <AlertDescription>
          Giảng viên chưa mở nộp bài đánh giá cho bài tập lớn này.
        </AlertDescription>
      </Alert>
    );
  }
  return <ReadyForm {...props} />;
}

function ReadyForm({ assignmentId, config }: AssessmentSubmitFormProps) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false); // blocks a second submit before the disabled state renders
  const [files, setFiles] = useState<File[]>([]);
  const [invalid, setInvalid] = useState<string | null>(null);

  const clearFiles = () => {
    if (inputRef.current) inputRef.current.value = "";
    setFiles([]);
  };

  const submit = useMutation({
    mutationFn: (chosen: File[]) => submitForAssessment(assignmentId, chosen),
    onSuccess: (view) => {
      toast.success(submitOutcome(view).message);
      clearFiles();
    },
    onError: (error) => {
      // The consent version changed while the page was open: the panel asks again.
      if (submitOutcome({ error }).kind === "need_consent") {
        void queryClient.invalidateQueries({ queryKey: consentKeys.llm() });
      }
      // The lecturer may have changed the required files since the page loaded.
      void queryClient.invalidateQueries({ queryKey: checkConfigKeys.detail(assignmentId) });
    },
    // After an error too: a request that timed out may have been stored.
    onSettled: () => {
      busy.current = false;
      void queryClient.invalidateQueries({ queryKey: submissionKeys.list(assignmentId) });
      void queryClient.invalidateQueries({ queryKey: submissionKeys.ownAssessments() });
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (busy.current) return;
    submit.reset();
    const problem = validateSubmitFiles(files, config.submitFiles);
    setInvalid(problem);
    if (problem) return;
    busy.current = true;
    submit.mutate(files);
  };

  const error =
    invalid ?? (submit.isError ? submitOutcome({ error: submit.error }).message : null);

  return (
    <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="assessment-files">Chọn tệp bài làm</Label>
        <Input
          ref={inputRef}
          id="assessment-files"
          type="file"
          multiple
          accept={acceptOf(config.submitFiles)}
          aria-describedby="assessment-required-files"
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
        <p id="assessment-required-files" className="text-sm break-words text-muted-foreground">
          Tệp phải nộp: {config.submitFiles.join(", ")}
        </p>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col items-start gap-2">
        <Button type="submit" disabled={submit.isPending}>
          {submit.isPending && <Loader2Icon className="animate-spin" aria-hidden />}
          Nộp để đánh giá
        </Button>
        <p className="text-sm text-muted-foreground">
          Số lần nộp đánh giá có giới hạn và mỗi lúc chỉ xử lý một bài. Hãy tự kiểm tra trước khi
          nộp.
        </p>
      </div>
    </form>
  );
}
