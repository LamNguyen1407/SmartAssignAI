"use client";

import { Loader2Icon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  BUILD_STATUS_LABELS,
  FINDING_LABELS,
  MEMORY_REASON_LABELS,
  SKIP_REASON_LABELS,
  STAGE_LABELS,
  VERDICT_LABELS,
  jobErrorText,
  violationText,
} from "@/const/self-check-labels";
import type {
  BuildResult,
  CaseResult,
  CheckResult,
  GroupResult,
  SubmissionView,
} from "@/interface/submission.interface";
import {
  questionForCase,
  questionForCompile,
  questionForFinding,
  questionForViolation,
} from "@/lib/self-check-question";
import { isWaiting } from "@/services/submission.keys";

type OnAsk = (question: string) => void;

function AskButton({ question, onAsk }: { question: string; onAsk?: OnAsk }) {
  if (!onAsk) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="self-start"
      onClick={() => onAsk(question)}
    >
      Hỏi chatbot về lỗi này
    </Button>
  );
}

// Everything that comes from the submission, the compiler or a test is plain
// text in a <pre>: the student controls it.
function Output({ children }: { children: string }) {
  return (
    <pre className="max-h-72 w-full overflow-auto rounded-md bg-muted p-2 text-xs break-all whitespace-pre-wrap">
      {children}
    </pre>
  );
}

// "skipped" means the compiler never ran, so there is no compile error to ask about.
function buildFailed(build: BuildResult | null): boolean {
  return build !== null && !build.ok && build.status !== "skipped";
}

function BuildDetails({ build, onAsk }: { build: BuildResult; onAsk?: OnAsk }) {
  const failed = buildFailed(build);
  return (
    <>
      {failed && <p className="text-sm">{BUILD_STATUS_LABELS[build.status]}</p>}
      {build.log && (
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted-foreground">
            Thông báo của trình biên dịch{build.logTruncated && " (đã cắt bớt)"}
          </p>
          <Output>{build.log}</Output>
        </div>
      )}
      {failed && <AskButton question={questionForCompile(build)} onAsk={onAsk} />}
    </>
  );
}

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

// Cases beyond the first 20 failures of a group come without a diff (contract C3).
function diffNote({ verdict, diff }: CaseResult): string | null {
  if (verdict === "wrong_output" && !diff) {
    return "Chỉ 20 test không đạt đầu tiên của mỗi nhóm có chi tiết.";
  }
  if (
    typeof diff?.expected === "string" &&
    typeof diff.actual === "string" &&
    diff.expected !== diff.actual &&
    diff.expected.trimEnd() === diff.actual.trimEnd()
  ) {
    return "Hai dòng chỉ khác nhau ở khoảng trắng ở cuối dòng.";
  }
  return null;
}

function CaseRow({
  groupName,
  result,
  onAsk,
}: {
  groupName: string;
  result: CaseResult;
  onAsk?: OnAsk;
}) {
  const passed = result.verdict === "passed";
  const showExitCodes = result.verdict === "wrong_exit_code" || result.verdict === "runtime_error";
  const note = diffNote(result);
  return (
    <li className="flex flex-col gap-2 border-t py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium break-all">{result.name}</span>
        <Badge variant={passed ? "secondary" : "destructive"}>
          {VERDICT_LABELS[result.verdict]}
        </Badge>
        <span className="text-xs text-muted-foreground">{result.durationMs} ms</span>
      </div>
      {showExitCodes && (
        <p className="text-sm text-muted-foreground">
          Mã thoát {result.exitCode ?? "không có"}, mong đợi {result.expectedExitCode}
        </p>
      )}
      {!passed && result.diff && (
        <div className="flex flex-col gap-1 text-sm">
          <p>Khác lần đầu ở dòng {result.diff.line}</p>
          <p className="text-muted-foreground">Mong đợi</p>
          <Output>{result.diff.expected ?? "(hết dữ liệu)"}</Output>
          <p className="text-muted-foreground">Nhận được</p>
          <Output>{result.diff.actual ?? "(hết dữ liệu)"}</Output>
        </div>
      )}
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {!passed && result.stderr && (
        <div className="flex flex-col gap-1 text-sm">
          <p className="text-muted-foreground">Thông báo lỗi (stderr)</p>
          <Output>{result.stderr}</Output>
        </div>
      )}
      {!passed && result.verdict !== "not_run" && (
        <AskButton question={questionForCase(groupName, result)} onAsk={onAsk} />
      )}
    </li>
  );
}

function GroupCard({ group, onAsk }: { group: GroupResult; onAsk?: OnAsk }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3 className="wrap-anywhere">{group.name}</h3>
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-2">
          {group.status === "skipped" ? (
            <>
              <Badge variant="outline">Bỏ qua</Badge>
              {group.skippedReason && <span>{SKIP_REASON_LABELS[group.skippedReason]}</span>}
            </>
          ) : (
            <span>
              {group.passed}/{group.total} test đạt
            </span>
          )}
        </CardDescription>
      </CardHeader>
      {(group.build?.log || buildFailed(group.build) || group.cases.length > 0) && (
        <CardContent className="flex flex-col gap-2">
          {group.build && <BuildDetails build={group.build} onAsk={onAsk} />}
          <ul>
            {group.cases.map((c) => (
              <CaseRow key={c.name} groupName={group.name} result={c} onAsk={onAsk} />
            ))}
          </ul>
        </CardContent>
      )}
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
