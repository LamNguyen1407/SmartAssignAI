"use client";

import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { LoadError } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { submissionFileQueryOptions } from "@/services/submission.keys";
import { CodeLines } from "./CodeLines";

interface CodeExcerptProps {
  submissionId: string;
  fileIndex: number;
  fileName: string;
  lines: number[];
}

function SubmittedCode({ submissionId, fileIndex, fileName, lines }: CodeExcerptProps) {
  const file = useQuery(submissionFileQueryOptions("student", submissionId, fileIndex));
  if (file.data) {
    return (
      <div
        role="region"
        aria-label={`Code của ${fileName}`}
        tabIndex={0}
        className="max-h-96 overflow-y-auto"
      >
        <CodeLines content={file.data.content} highlight={lines} focusLine={lines[0]} />
      </div>
    );
  }
  if (file.isError) {
    return <LoadError error={file.error} onRetry={() => void file.refetch()} />;
  }
  return <Skeleton className="h-40 w-full" />;
}

// The file is read only when the student opens it.
export function CodeExcerpt(props: CodeExcerptProps) {
  const [open, setOpen] = useState(false);
  const nameId = useId();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span id={nameId} className="font-medium break-all">
          {props.fileName}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={open}
          aria-describedby={nameId}
          onClick={() => setOpen(!open)}
        >
          {open ? "Ẩn code" : "Xem code"}
        </Button>
      </div>
      {open && <SubmittedCode {...props} />}
    </div>
  );
}
