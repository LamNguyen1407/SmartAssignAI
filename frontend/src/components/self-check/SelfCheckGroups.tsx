import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  BUILD_STATUS_LABELS,
  SKIP_REASON_LABELS,
  VERDICT_LABELS,
} from "@/const/self-check-labels";
import type { BuildResult, CaseResult, GroupResult } from "@/interface/submission.interface";
import { questionForCase, questionForCompile } from "@/lib/self-check-question";

// The test groups of a self-check, and the parts that the rest of the result uses too.
export type OnAsk = (question: string) => void;

export function AskButton({ question, onAsk }: { question: string; onAsk?: OnAsk }) {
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
export function Output({ children }: { children: string }) {
  return (
    <pre className="max-h-72 w-full overflow-auto rounded-md bg-muted p-2 text-xs break-all whitespace-pre-wrap">
      {children}
    </pre>
  );
}

// "skipped" means the compiler never ran, so there is no compile error to ask about.
export function buildFailed(build: BuildResult | null): boolean {
  return build !== null && !build.ok && build.status !== "skipped";
}

export function BuildDetails({ build, onAsk }: { build: BuildResult; onAsk?: OnAsk }) {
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

export function GroupCard({ group, onAsk }: { group: GroupResult; onAsk?: OnAsk }) {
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
