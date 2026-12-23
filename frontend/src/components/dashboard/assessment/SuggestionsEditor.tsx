"use client";

import { Checkbox, Input } from "antd";
import type { AssessmentSuggestion } from "@/interface/assessment.interface";
import type { SuggestionDraft, SuggestionDrafts } from "@/lib/assessmentPatch";

export function SuggestionsEditor({
  suggestions,
  drafts,
  disabled,
  onChange,
}: {
  suggestions: AssessmentSuggestion[];
  drafts: SuggestionDrafts;
  disabled: boolean;
  onChange: (index: number, draft: SuggestionDraft) => void;
}) {
  if (suggestions.length === 0) {
    return <p className="m-0 text-gray-500">Mô hình không đưa ra gợi ý nào.</p>;
  }
  return (
    <ol className="m-0 flex list-none flex-col gap-5 p-0">
      {suggestions.map((suggestion, index) => {
        const draft = drafts[index] ?? {
          lecturerText: suggestion.lecturerText,
          hidden: suggestion.hidden,
        };
        return (
          <li key={index} className="flex flex-col gap-2">
            <p className="m-0 break-words whitespace-pre-wrap">{suggestion.aiText}</p>
            <Input.TextArea
              aria-label={`Sửa gợi ý ${index + 1}`}
              placeholder="Viết lại gợi ý này; để trống thì giữ câu ở trên"
              autoSize={{ minRows: 1, maxRows: 6 }}
              maxLength={1000}
              disabled={disabled}
              value={draft.lecturerText ?? ""}
              onChange={(e) => onChange(index, { ...draft, lecturerText: e.target.value })}
            />
            <Checkbox
              checked={draft.hidden}
              disabled={disabled}
              onChange={(e) => onChange(index, { ...draft, hidden: e.target.checked })}
            >
              Ẩn gợi ý này với sinh viên
            </Checkbox>
          </li>
        );
      })}
    </ol>
  );
}
