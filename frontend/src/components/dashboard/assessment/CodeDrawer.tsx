"use client";

import { useQuery } from "@tanstack/react-query";
import { Drawer, Skeleton } from "antd";
import { CodeLines } from "@/components/assessment/CodeLines";
import { QueryErrorAlert } from "@/components/dashboard/QueryErrorAlert";
import type { AssessmentView } from "@/interface/assessment.interface";
import { submissionFileQueryOptions } from "@/services/submission.keys";

export interface CodeTarget {
  file: string;
  line?: number;
}

function citedLines(view: AssessmentView, file: string): number[] {
  return view.criteria.flatMap((c) =>
    c.evidenceRefs.flatMap((ref) => (ref.kind === "code" && ref.file === file ? [ref.line] : [])),
  );
}

function SubmittedFile({ view, target }: { view: AssessmentView; target: CodeTarget }) {
  // The position in `files` is the index of the route (H4).
  const index = view.files.findIndex((f) => f.name === target.file);
  const file = useQuery(submissionFileQueryOptions("lecturer", view.submissionId, index));
  if (file.data) {
    return (
      <CodeLines
        content={file.data.content}
        highlight={citedLines(view, target.file)}
        focusLine={target.line}
      />
    );
  }
  if (file.isError) {
    return <QueryErrorAlert error={file.error} onRetry={() => void file.refetch()} />;
  }
  return <Skeleton active />;
}

export function CodeDrawer({
  view,
  target,
  onClose,
}: {
  view: AssessmentView;
  target: CodeTarget | null;
  onClose: () => void;
}) {
  return (
    <Drawer
      open={target !== null}
      onClose={onClose}
      size="min(960px, 100vw)"
      title={<span className="break-all">{target?.file}</span>}
    >
      {target && <SubmittedFile view={view} target={target} />}
    </Drawer>
  );
}
