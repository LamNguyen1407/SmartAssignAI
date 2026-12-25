import { Alert } from "antd";
import { BUILD_STATUS_LABELS, violationText } from "@/const/self-check-labels";
import type { AssessmentView } from "@/interface/assessment.interface";
import { partialReadText, reviewProblemText } from "@/lib/assessment";

// What the lecturer has to know before reading the criteria.
export function ReviewNotices({ view }: { view: AssessmentView }) {
  const { review, evidence, criteria } = view;
  const unread = criteria.some((c) => c.evidence === "review" && c.effectiveScore === null)
    ? " Các tiêu chí đọc code chưa có điểm."
    : "";
  const problem = reviewProblemText(review);
  const { linesSent, linesTotal } = review;
  const { violations } = evidence.rules;
  const { compile } = evidence;
  return (
    <>
      {problem && (
        <Alert
          type={review.status === "failed" ? "warning" : "info"}
          showIcon
          title={`${problem}${unread}`}
        />
      )}
      {/* When no line was read, the notice above already says so. */}
      {review.reason !== "no_room_for_code" &&
        linesSent !== null &&
        linesSent !== 0 &&
        linesTotal !== null &&
        linesSent < linesTotal && (
          <Alert type="warning" showIcon title={partialReadText(linesSent, linesTotal)} />
        )}
      {review.droppedComments > 0 && (
        <Alert
          type="info"
          showIcon
          title={`${review.droppedComments} nhận xét của AI bị loại vì trích dẫn sai`}
        />
      )}
      {violations.length > 0 && (
        <Alert
          type="warning"
          showIcon
          title="Bài vi phạm quy định"
          description={
            <ul className="m-0 pl-4 break-words">
              {violations.map((violation, i) => (
                <li key={i}>{violationText(violation)}</li>
              ))}
            </ul>
          }
        />
      )}
      {!compile.ok && (
        <Alert
          type="warning"
          showIcon
          title={`Biên dịch: ${BUILD_STATUS_LABELS[compile.status]}`}
          description={
            compile.log ? (
              <pre className="m-0 max-h-60 overflow-auto text-xs break-words whitespace-pre-wrap">
                {compile.log}
              </pre>
            ) : undefined
          }
        />
      )}
    </>
  );
}
