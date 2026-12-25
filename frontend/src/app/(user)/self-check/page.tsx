"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { OwnAssessmentList } from "@/components/assessment/MyAssessmentList";
import { LoadError } from "@/components/LoadError";
import { SelfCheckForm } from "@/components/self-check/SelfCheckForm";
import { SelfCheckHistory } from "@/components/self-check/SelfCheckHistory";
import { SelfCheckResult } from "@/components/self-check/SelfCheckResult";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type { SubmissionView } from "@/interface/submission.interface";
import { assignmentKeys } from "@/services/assignment.keys";
import { fetchOpenAssignments } from "@/services/assignment.service";
import { checkConfigQueryOptions } from "@/services/checkConfig.keys";
import {
  LONG_WAIT_MS,
  isWaiting,
  submissionKeys,
  submissionListQueryOptions,
  submissionQueryOptions,
  submissionRefetchInterval,
} from "@/services/submission.keys";
import { useChatDraftStore } from "@/stores/useChatDraftStore";

// Fields and open menus where a focus move would interrupt the student.
const TYPING =
  "input:not([type='file']), textarea, [role='combobox'], [role='listbox'], [role='menu']";

// Mount a new instance (key) for each opening.
function SubmissionSection({ id, assignmentId }: { id: string; assignmentId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const sectionRef = useRef<HTMLElement>(null);
  const [waitingSince, setWaitingSince] = useState(() => Date.now());
  const [longWait, setLongWait] = useState(false);
  const submission = useQuery({
    ...submissionQueryOptions(id),
    // An error stops the polling; a successful "Thử lại" starts it again.
    refetchInterval: (q) =>
      q.state.status === "error"
        ? false
        : submissionRefetchInterval(q.state.data, Date.now() - waitingSince),
  });
  const list = useQuery(submissionListQueryOptions(assignmentId));

  // The result may open above the visible part of the page. No smooth scrolling:
  // nothing to switch off for prefers-reduced-motion.
  useEffect(() => {
    if (document.activeElement?.closest(TYPING)) return;
    sectionRef.current?.scrollIntoView({ block: "start" });
    sectionRef.current?.focus({ preventScroll: true });
  }, []);

  const waiting = isWaiting(submission.data);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setLongWait(true), LONG_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  const retry = () => {
    setWaitingSince(Date.now()); // the student is looking again: ask often again
    void submission.refetch();
  };

  // The history still shows the old status when the opened check finishes.
  const status = submission.data?.status;
  const listedStatus = list.data?.find((item) => item.id === id)?.status;
  const finished = status === "done" || status === "failed";
  const listIsStale = finished && listedStatus !== undefined && listedStatus !== status;
  useEffect(() => {
    if (listIsStale) {
      void queryClient.invalidateQueries({ queryKey: submissionKeys.list(assignmentId) });
    }
  }, [listIsStale, queryClient, assignmentId]);

  // The server may have given the run back.
  useEffect(() => {
    if (status === "failed") {
      void queryClient.invalidateQueries({ queryKey: submissionKeys.quota() });
    }
  }, [status, queryClient]);

  const askChatbot = (question: string) => {
    useChatDraftStore.getState().setDraft({ assignmentId, question });
    router.push("/chat");
  };

  // A finished result does not change, so a failed refresh does not matter then.
  const showError = submission.isError && !finished;

  return (
    <section
      ref={sectionRef}
      aria-label="Kết quả"
      tabIndex={-1}
      // The scroll margin keeps the form's "reused" sentence in view above the result.
      className="flex scroll-mt-40 flex-col gap-4 rounded-xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {submission.isPending && <Skeleton className="h-40 w-full" />}
      {showError && (
        <LoadError error={submission.error} retrying={submission.isFetching} onRetry={retry} />
      )}
      {submission.data && !showError && (
        <SelfCheckResult submission={submission.data} longWait={longWait} onAsk={askChatbot} />
      )}
    </section>
  );
}

function AssignmentSection({ assignmentId }: { assignmentId: string }) {
  const queryClient = useQueryClient();
  // `turn` counts the openings, so opening the same submission again moves to it again.
  const [opened, setOpened] = useState<{ id: string; turn: number } | null>(null);
  const config = useQuery(checkConfigQueryOptions(assignmentId));
  const list = useQuery(submissionListQueryOptions(assignmentId));

  const open = (id: string) => setOpened((prev) => ({ id, turn: (prev?.turn ?? 0) + 1 }));

  const openSubmitted = (view: SubmissionView) => {
    queryClient.setQueryData(submissionKeys.detail(view.id), view);
    open(view.id);
  };

  return (
    <>
      <div className="flex flex-col items-start gap-2">
        <Button asChild size="sm" variant="outline">
          <Link href={`/assignment/${assignmentId}/assessment`}>Nộp để đánh giá</Link>
        </Button>
        <p className="text-sm text-muted-foreground">
          Khi đánh giá, kết quả kiểm bộ nhớ có thể khác: chương trình phải kết thúc bình thường
          (không dùng _exit, quick_exit) và không can thiệp vào công cụ kiểm bộ nhớ.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Nộp bài để kiểm tra</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {config.isPending && <Skeleton className="h-32 w-full" />}
          {config.isError && (
            <LoadError error={config.error} onRetry={() => void config.refetch()} />
          )}
          {config.data && (
            <SelfCheckForm
              assignmentId={assignmentId}
              config={config.data}
              onSubmitted={openSubmitted}
            />
          )}
        </CardContent>
      </Card>
      {opened && (
        <SubmissionSection key={opened.turn} id={opened.id} assignmentId={assignmentId} />
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Các lần kiểm tra trước</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {list.isPending && <Skeleton className="h-20 w-full" />}
          {list.isError && <LoadError error={list.error} onRetry={() => void list.refetch()} />}
          {list.data && (
            <SelfCheckHistory
              items={list.data}
              selectedId={opened?.id ?? null}
              onSelect={open}
            />
          )}
        </CardContent>
      </Card>
    </>
  );
}

export default function SelfCheckPage() {
  const [assignmentId, setAssignmentId] = useState<string | null>(null);
  const assignments = useQuery({
    queryKey: assignmentKeys.list({ status: "open" }),
    queryFn: fetchOpenAssignments,
  });
  const noneOpen = assignments.isSuccess && assignments.data.length === 0;

  return (
    <div className="h-[calc(100vh-80px)] overflow-y-auto p-3 lg:p-5">
      <div className="mx-auto flex max-w-4xl flex-col gap-4">
        <h1 className="text-xl font-semibold">Tự kiểm tra bài làm</h1>
        <div className="flex flex-col gap-2">
          <Label htmlFor="self-check-assignment">Bài tập lớn</Label>
          <Select
            value={assignmentId ?? undefined}
            onValueChange={setAssignmentId}
            disabled={!assignments.data || noneOpen}
          >
            <SelectTrigger id="self-check-assignment" className="min-h-9 w-full text-left whitespace-normal data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none sm:w-96">
              <SelectValue placeholder="Chọn bài tập lớn" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {assignments.data?.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.courseName} · {a.title}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {assignments.isPending && (
            <p className="text-sm text-muted-foreground">Đang tải danh sách bài tập lớn…</p>
          )}
          {assignments.isError && (
            <LoadError error={assignments.error} onRetry={() => void assignments.refetch()} />
          )}
          {noneOpen && (
            <p className="text-sm text-muted-foreground">Chưa có bài tập lớn nào đang mở.</p>
          )}
        </div>
        {/* The key drops the opened submission and the chosen files on a switch. */}
        {assignmentId !== null && (
          <AssignmentSection key={assignmentId} assignmentId={assignmentId} />
        )}
        <OwnAssessmentList />
      </div>
    </div>
  );
}
