"use client";

import { DownOutlined, RightOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Input, Spin, Tag } from "antd";
import { Fragment, useId, useState } from "react";
import { FormField, errorId } from "@/components/dashboard/FormField";
import type { VersionDiffSection } from "@/interface/lecturerLoop.interface";
import { getErrorMessage } from "@/lib/api-error";
import { charCount } from "@/lib/text-length";
import { specDiffQueryOptions } from "@/services/assignment.keys";
import { diffSegments, type DiffSegment } from "./diff-segments";

export const CHANGE_SUMMARY_MAX = 4000;

const STATUS_TAGS: Record<VersionDiffSection["status"], { label: string; color: string }> = {
  changed: { label: "Mục thay đổi", color: "blue" },
  added: { label: "Mục mới", color: "green" },
  removed: { label: "Mục bị bỏ", color: "red" },
};

function sectionTitle({ oldTitle, newTitle }: VersionDiffSection): string {
  if (oldTitle && newTitle && oldTitle !== newTitle) return `${oldTitle} → ${newTitle}`;
  return newTitle ?? oldTitle ?? "(không có tiêu đề)";
}

function Segment({ segment }: { segment: DiffSegment }) {
  if (segment.kind === "same") return segment.text;
  if (segment.kind === "removed") {
    return (
      <del className="bg-red-50 text-red-700">
        <span className="sr-only">đã bỏ:</span> {segment.text}
      </del>
    );
  }
  return (
    <ins className="bg-green-50 text-green-700">
      <span className="sr-only">đã thêm:</span> {segment.text}
    </ins>
  );
}

function SectionDiff({ section }: { section: VersionDiffSection }) {
  const tag = STATUS_TAGS[section.status];
  return (
    <section className="flex flex-col gap-1 rounded border border-gray-200 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{sectionTitle(section)}</span>
        <Tag color={tag.color}>{tag.label}</Tag>
      </div>
      {section.ops.length === 0 && (
        <p className="m-0 text-sm text-gray-500">
          {section.status === "changed"
            ? "Không có phần chữ nào để hiện: mục chỉ đổi tên hoặc số thứ tự, hoặc đoạn thay đổi quá dài."
            : "Không có phần chữ nào để hiện: dưới tiêu đề này không có nội dung riêng, hoặc nội dung quá dài."}{" "}
          Hãy đối chiếu trong tệp đề.
        </p>
      )}
      <p className="m-0 text-sm break-words whitespace-pre-wrap">
        {diffSegments(section.ops).map((segment, i) => (
          // The parts never move, so the index is a stable key.
          <Fragment key={i}>
            {i > 0 && " "}
            <Segment segment={segment} />
          </Fragment>
        ))}
      </p>
    </section>
  );
}

// A new number or name with the same words. A changed section also loses its words when they are
// too long to keep. Its own flag tells that this happened; a diff made before M6 has only
// `diffTruncated`, one flag for all of its sections.
function isRenumberedOnly(
  { status, ops, truncated }: VersionDiffSection,
  diffTruncated: boolean,
): boolean {
  return !(truncated ?? diffTruncated) && status === "changed" && ops.length === 0;
}

function RenumberedSections({ sections }: { sections: VersionDiffSection[] }) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        size="small"
        icon={open ? <DownOutlined aria-hidden /> : <RightOutlined aria-hidden />}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((shown) => !shown)}
      >
        {sections.length} mục chỉ đổi số thứ tự hoặc tên
      </Button>
      {open && (
        <ul id={listId} className="m-0 list-disc pl-5 text-sm break-words">
          {sections.map((s, i) => (
            <li key={i}>{sectionTitle(s)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// `value` is the summary as it will be confirmed; the drawer owns it.
export function SpecVersionDiff({
  assignmentId,
  documentId,
  value,
  onChange,
  onWithdraw,
  withdrawDisabled,
  withdrawing,
}: {
  assignmentId: string;
  documentId: string;
  value: string;
  onChange: (value: string) => void;
  onWithdraw: () => void;
  withdrawDisabled: boolean;
  withdrawing: boolean;
}) {
  const id = useId();
  const diff = useQuery(specDiffQueryOptions(assignmentId, documentId));

  if (!diff.data) {
    return diff.isError ? (
      <Alert
        type="warning"
        showIcon
        title="Không tải được phần so với phiên bản trước"
        description={getErrorMessage(diff.error)}
        action={
          <Button size="small" onClick={() => void diff.refetch()}>
            Thử lại
          </Button>
        }
      />
    ) : (
      <Spin />
    );
  }
  const { state, previous, sections, unchangedCount, truncated, changeSummary } = diff.data;
  if (state === "none") return null;
  const previousName = previous ? `phiên bản ${previous.version}` : "phiên bản trước";
  if (state === "pending") {
    return (
      <div role="status" className="flex items-center gap-2 text-sm">
        <Spin size="small" />
        Đang so với {previousName}…
      </div>
    );
  }

  const renumbered = sections.filter((s) => isRenumberedOnly(s, truncated));
  const edited = sections.filter((s) => !isRenumberedOnly(s, truncated));
  const tooLong = charCount(value.trim()) > CHANGE_SUMMARY_MAX;
  const isAiDraft =
    changeSummary?.source === "llm" &&
    changeSummary.status === "draft" &&
    value === changeSummary.text;
  const draftNoteId = `${id}-draft`;
  return (
    <div className="flex flex-col gap-3">
      {state === "unavailable" ? (
        <Alert
          type="warning"
          showIcon
          title={`Không so được với ${previousName}; hãy tự viết tóm tắt`}
        />
      ) : (
        <>
          <h3 className="m-0 text-sm font-medium">Thay đổi so với {previousName}</h3>
          {truncated && (
            <Alert
              type="warning"
              showIcon
              title="Đề thay đổi nhiều nên danh sách dưới đây chỉ hiện một phần"
            />
          )}
          {edited.map((s, i) => (
            // Headings can repeat in a spec, and the list never changes order.
            <SectionDiff key={i} section={s} />
          ))}
          {renumbered.length > 0 && <RenumberedSections sections={renumbered} />}
          <p className="m-0 text-sm text-gray-500">{unchangedCount} mục không đổi.</p>
        </>
      )}
      <FormField
        id={id}
        label="Tóm tắt thay đổi"
        error={tooLong ? "Tóm tắt dài tối đa 4.000 ký tự." : undefined}
      >
        {isAiDraft && (
          <p id={draftNoteId} className="m-0 text-sm font-medium text-amber-700">
            Bản nháp do AI viết từ phần thay đổi: hãy đọc và sửa trước khi xác nhận.
          </p>
        )}
        <Input.TextArea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoSize={{ minRows: 3, maxRows: 10 }}
          status={tooLong ? "error" : undefined}
          aria-invalid={tooLong}
          aria-describedby={tooLong ? errorId(id) : isAiDraft ? draftNoteId : undefined}
        />
        <p className="m-0 text-xs text-gray-500">
          Sinh viên chỉ thấy tóm tắt sau khi bạn xác nhận
        </p>
        {changeSummary?.status === "confirmed" && value.trim() === "" && (
          <p role="status" className="m-0 text-sm text-amber-600">
            Xác nhận khi để trống ô này thì nội dung đã xác nhận được giữ nguyên. Muốn bỏ nội dung
            đó, hãy bấm “Rút tóm tắt”.
          </p>
        )}
        {changeSummary?.status === "confirmed" && (
          <Button
            danger
            size="small"
            className="self-start"
            disabled={withdrawDisabled}
            loading={withdrawing}
            onClick={onWithdraw}
          >
            Rút tóm tắt
          </Button>
        )}
      </FormField>
    </div>
  );
}
