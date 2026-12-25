"use client";

import { Loader2Icon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  BUILD_STATUS_LABELS,
  FINDING_LABELS,
  MEMORY_REASON_LABELS,
  STAGE_LABELS,
  jobErrorText,
  violationText,
} from "@/const/self-check-labels";
import type { CheckResult, SubmissionView } from "@/interface/submission.interface";
import { questionForFinding, questionForViolation } from "@/lib/self-check-question";
import { isWaiting } from "@/services/submission.keys";
import {
  AskButton,
  BuildDetails,
  GroupCard,
  Output,
  buildFailed,
  type OnAsk,
} from "./SelfCheckGroups";

function memoryText(clean: boolean | null): string {
  if (clean === null) return "Chưa kiểm được bộ nhớ";
  return clean ? "Không phát hiện lỗi bộ nhớ" : "Có lỗi bộ nhớ";
}

function SummaryCard({ result }: { result: CheckResult }) {
  const { summary, compile, tests } = result;
  const { skippedReason } = tests.memory;
  // Without a test group no test ran, so none was incomplete.
  const memoryReason =
    tests.groups.length === 0 && skippedReason === "run_incomplete" ? null : skippedReason;
  const allPassed = summary.testsPassed === summary.testsTotal;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>Tóm tắt</h3>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          {tests.groups.length === 0 ? (
            <Badge variant="outline">Bài tập lớn chưa có test công khai</Badge>
          ) : (
            <Badge variant={allPassed ? "secondary" : "destructive"}>
              Đạt {summary.testsPassed}/{summary.testsTotal} test
            </Badge>
          )}
          <Badge variant={summary.rulesOk ? "secondary" : "destructive"}>
            Quy định: {summary.rulesOk ? "Đạt" : "Có vi phạm"}
          </Badge>
          <Badge variant={summary.compileOk ? "secondary" : "destructive"}>
            Biên dịch: {BUILD_STATUS_LABELS[compile.status]}
          </Badge>
          <Badge
            variant={
              summary.memoryClean === null
                ? "outline"
                : summary.memoryClean
                  ? "secondary"
                  : "destructive"
            }
          >
            {memoryText(summary.memoryClean)}
          </Badge>
        </div>
        {memoryReason && (
          <p className="text-sm text-muted-foreground">
            {MEMORY_REASON_LABELS[memoryReason]}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// The runner keeps no more than this for one submission.
const MAX_VIOLATIONS = 100;

function FinishedResult({ result, onAsk }: { result: CheckResult; onAsk?: OnAsk }) {
  const { violations } = result.rules;
  const { groups, memory } = result.tests;
  return (
    <div className="flex flex-col gap-4">
      <SummaryCard result={result} />
      {violations.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Vi phạm quy định</h3>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2 text-sm">
              {violations.map((v, i) => (
                <li key={i} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 wrap-anywhere">{violationText(v)}</span>
                  <AskButton question={questionForViolation(v)} onAsk={onAsk} />
                </li>
              ))}
            </ul>
            {violations.length >= MAX_VIOLATIONS && (
              <p className="mt-2 text-sm text-muted-foreground">Chỉ hiện 100 vi phạm đầu tiên.</p>
            )}
          </CardContent>
        </Card>
      )}
      {(result.compile.log || buildFailed(result.compile)) && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Biên dịch</h3>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <BuildDetails build={result.compile} onAsk={onAsk} />
          </CardContent>
        </Card>
      )}
      {groups.map((g) => (
        <GroupCard key={g.groupId} group={g} onAsk={onAsk} />
      ))}
      {memory.findings.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Bộ nhớ</h3>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-3 text-sm">
              {memory.findings.map((f, i) => (
                <li key={i} className="flex flex-col items-start gap-1">
                  <span className="wrap-anywhere">
                    {FINDING_LABELS[f.code]} (test {f.case})
                  </span>
                  <Output>{f.summary}</Output>
                  <AskButton question={questionForFinding(f)} onAsk={onAsk} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function SelfCheckResult({
  submission,
  longWait = false,
  onAsk,
}: {
  submission: SubmissionView;
  longWait?: boolean;
  onAsk?: OnAsk;
}) {
  const pending = isWaiting(submission);
  const result = submission.status === "done" ? submission.checkResult : null;
  return (
    <div className="flex flex-col gap-4">
      {/* One live region for the stages and the end, so the end is announced too. */}
      <div
        role="status"
        className={pending ? "flex flex-col gap-1 text-sm text-muted-foreground" : "sr-only"}
      >
        {pending && (
          <>
            <div className="flex items-center gap-2">
              <Loader2Icon className="animate-spin" aria-hidden />
              {STAGE_LABELS[submission.stage ?? "queued"] ?? "Đang chấm"}…
            </div>
            {longWait && (
              <p>
                Lượt này chờ lâu hơn bình thường. Bạn có thể rời trang rồi quay lại sau; kết quả sẽ
                nằm trong “Các lần kiểm tra trước”.
              </p>
            )}
          </>
        )}
        {result && "Đã có kết quả kiểm tra."}
      </div>
      {result && <FinishedResult result={result} onAsk={onAsk} />}
      {!pending && !result && (
        <Alert variant="destructive">
          <AlertDescription>{jobErrorText(submission.error?.code)}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
