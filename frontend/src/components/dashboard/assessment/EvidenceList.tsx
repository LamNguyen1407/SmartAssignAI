import { Alert, Button, Tag } from "antd";
import { STATIC_RULE_LABELS } from "@/const/assessment-labels";
import { SKIP_REASON_LABELS, VERDICT_LABELS } from "@/const/self-check-labels";
import type {
  AssessmentCriterionView,
  AssessmentEvidence,
  EvidenceRef,
} from "@/interface/assessment.interface";
import type { CodeTarget } from "./CodeDrawer";

function TestGroupEvidence({
  evidence,
  groupRef,
}: {
  evidence: AssessmentEvidence;
  groupRef: Extract<EvidenceRef, { kind: "test_group" }>;
}) {
  const group = evidence.tests.groups.find((g) => g.groupId === groupRef.groupId);
  return (
    <details>
      <summary className="cursor-pointer">
        <span className="font-medium break-all">{groupRef.name}</span>{" "}
        {groupRef.visibility === "hidden" && <Tag color="purple">Ẩn</Tag>}{" "}
        <span>{`${groupRef.passed}/${groupRef.total} test đạt`}</span>
        {group?.skippedReason && (
          <span className="text-gray-500">{` · ${SKIP_REASON_LABELS[group.skippedReason] ?? "Chưa chạy"}`}</span>
        )}
      </summary>
      <ul className="m-0 mt-1 list-none pl-5">
        {(group?.cases ?? []).map((c) => (
          <li key={c.name} className="flex flex-wrap gap-x-3">
            <span className="break-all">{c.name}</span>
            <span className={c.verdict === "passed" ? "text-green-700" : "text-red-700"}>
              {VERDICT_LABELS[c.verdict] ?? "Không đạt"}
            </span>
          </li>
        ))}
        {!group?.cases.length && <li className="text-gray-500">Không có case nào được chạy.</li>}
      </ul>
    </details>
  );
}

function RuleEvidence({ rule, ok, detail }: Extract<EvidenceRef, { kind: "static_rule" }>) {
  const [color, text] =
    ok === null ? ["orange", "Chưa đánh giá được"] : ok ? ["green", "Đạt"] : ["red", "Không đạt"];
  return (
    <div>
      <Tag color={color}>{text}</Tag> {STATIC_RULE_LABELS[rule] ?? rule}
      {detail && <span className="break-words text-gray-500">{` · ${detail}`}</span>}
    </div>
  );
}

// Names, details and paths come from the submission or the tools: text only.
export function EvidenceList({
  criterion,
  evidence,
  files,
  onOpenCode,
}: {
  criterion: AssessmentCriterionView;
  evidence: AssessmentEvidence;
  files: { name: string }[];
  onOpenCode: (target: CodeTarget) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {criterion.evidenceRefs.some(
        (ref) => ref.kind === "static_rule" && ref.rule === "sanitizer_clean",
      ) &&
        evidence.tests.memory.skippedReason === "evidence_untrusted" &&
        // A finding counts although the rest of the check is not confirmed.
        evidence.tests.memory.findings.length === 0 && (
          <Alert
            type="warning"
            showIcon
            title="Chưa xác nhận được kết quả kiểm bộ nhớ: bài tạo tiến trình con hoặc dùng lệnh có thể ảnh hưởng tới công cụ kiểm. Cần xem code."
          />
        )}
      {criterion.evidenceRefs.length === 0 && (
        <p className="m-0 text-gray-500">Không có bằng chứng nào được ghi lại.</p>
      )}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {criterion.evidenceRefs.map((ref, i) => (
          <li key={i}>
            {ref.kind === "test_group" && <TestGroupEvidence evidence={evidence} groupRef={ref} />}
            {ref.kind === "static_rule" && <RuleEvidence {...ref} />}
            {ref.kind === "code" &&
              (files.some((f) => f.name === ref.file) ? (
                <Button
                  type="link"
                  className="!h-auto !p-0 break-all !whitespace-normal"
                  onClick={() => onOpenCode({ file: ref.file, line: ref.line })}
                >
                  {`${ref.file}, dòng ${ref.line}`}
                </Button>
              ) : (
                `${ref.file}, dòng ${ref.line}`
              ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
