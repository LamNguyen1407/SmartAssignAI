"use client";

import { Alert, Card, Checkbox, Input, InputNumber, Select, Tag } from "antd";
import { useId } from "react";
import { WRAPPED_TITLE } from "@/components/dashboard/card-header";
import { EVIDENCE_LABELS } from "@/const/assessment-labels";
import type {
  AssessmentCriterionView,
  AssessmentEvidence,
  ReviewLevel,
} from "@/interface/assessment.interface";
import { NOT_ENOUGH_EVIDENCE, formatAttainment } from "@/lib/assessment";
import type { CriterionDraft, MissingEvidence } from "@/lib/assessmentPatch";
import type { CodeTarget } from "./CodeDrawer";
import { EvidenceList } from "./EvidenceList";

const LEVELS: ReviewLevel[] = [0, 1, 2, 3];

const levelText = (levels: string[], level: number) =>
  levels[level] ? `Mức ${level}: ${levels[level]}` : `Mức ${level}`;

// What the automatic grading gave; the lecturer's own values never replace it.
function AutomaticResult({ criterion }: { criterion: AssessmentCriterionView }) {
  if (criterion.score === null) return <p className="m-0">Chấm tự động: chưa có điểm.</p>;
  return (
    <p className="m-0">
      {criterion.aiLevel === null
        ? `Chấm tự động: ${formatAttainment(criterion.score)}`
        : `AI chọn ${levelText(criterion.levels, criterion.aiLevel)}`}
    </p>
  );
}

export function CriterionReviewCard({
  criterion,
  evidence,
  files,
  missing,
  draft,
  disabled,
  onChange,
  onOpenCode,
}: {
  criterion: AssessmentCriterionView;
  evidence: AssessmentEvidence;
  files: { name: string }[];
  missing: MissingEvidence | undefined;
  draft: CriterionDraft;
  disabled: boolean;
  onChange: (draft: CriterionDraft) => void;
  onOpenCode: (target: CodeTarget) => void;
}) {
  const titleId = useId();
  const { code, effectiveScore, effectivePassed } = criterion;
  return (
    <section aria-labelledby={titleId}>
      <Card
        classNames={WRAPPED_TITLE}
        title={
          <h3 id={titleId} className="m-0 text-base font-semibold">
            {code} · {criterion.title}
          </h3>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Tag>{EVIDENCE_LABELS[criterion.evidence]}</Tag>
            {criterion.outcomeCodes.map((outcome) => (
              <Tag key={outcome}>{outcome}</Tag>
            ))}
            {effectiveScore !== null && (
              <Tag color={effectivePassed ? "green" : "red"}>
                {`${formatAttainment(effectiveScore)} · ${effectivePassed ? "Đạt" : "Chưa đạt"}`}
              </Tag>
            )}
            {missing && <Tag color="orange">{NOT_ENOUGH_EVIDENCE}</Tag>}
            <span className="text-sm text-gray-500">
              {`Trọng số ${criterion.weight}, ngưỡng ${formatAttainment(criterion.threshold)}`}
            </span>
          </div>
          {missing && missing.details.length > 0 && (
            <Alert
              type="warning"
              showIcon
              title="Phần chưa đánh giá được đang tính là không đạt"
              description={
                <ul className="m-0 pl-4">
                  {missing.details.map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              }
            />
          )}
          <EvidenceList
            criterion={criterion}
            evidence={evidence}
            files={files}
            onOpenCode={onOpenCode}
          />
          <div className="flex flex-col gap-2 rounded-lg bg-gray-50 p-3">
            <AutomaticResult criterion={criterion} />
            {criterion.aiComment !== null && (
              <>
                <p className="m-0 break-words whitespace-pre-wrap">{criterion.aiComment}</p>
                <Checkbox
                  checked={draft.aiCommentFlag === "wrong"}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange({ ...draft, aiCommentFlag: e.target.checked ? "wrong" : null })
                  }
                >
                  Nhận xét AI sai
                </Checkbox>
                <span className="text-sm text-gray-500">
                  Đánh dấu thì sinh viên không thấy nhận xét này.
                </span>
              </>
            )}
          </div>
          {criterion.evidence === "review" ? (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${titleId}-level`}>Mức của {code}</label>
              <Select<ReviewLevel>
                id={`${titleId}-level`}
                allowClear
                className="w-full"
                placeholder="Để trống thì dùng mức của AI"
                disabled={disabled}
                value={draft.lecturerLevel}
                onChange={(level) => onChange({ ...draft, lecturerLevel: level ?? null })}
                options={LEVELS.map((level) => ({
                  value: level,
                  label: levelText(criterion.levels, level),
                }))}
              />
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${titleId}-score`}>Điểm của {code} (0–1)</label>
              <InputNumber<number>
                id={`${titleId}-score`}
                className="!w-full md:!w-72"
                min={0}
                max={1}
                step={0.05}
                decimalSeparator=","
                placeholder="Để trống thì dùng điểm tự động"
                disabled={disabled}
                value={draft.lecturerScore}
                onChange={(score) => onChange({ ...draft, lecturerScore: score })}
              />
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor={`${titleId}-comment`}>Nhận xét của {code}</label>
            <Input.TextArea
              id={`${titleId}-comment`}
              placeholder="Có nội dung thì sinh viên thấy nhận xét này thay cho nhận xét của AI"
              autoSize={{ minRows: 2, maxRows: 10 }}
              maxLength={2000}
              showCount
              disabled={disabled}
              value={draft.lecturerComment ?? ""}
              onChange={(e) => onChange({ ...draft, lecturerComment: e.target.value })}
            />
          </div>
        </div>
      </Card>
    </section>
  );
}
