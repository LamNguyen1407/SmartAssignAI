// Labels of the `step` events. M2b/M2f add steps (rewrite_query, retrieve,
// review_code) by adding a key here; names not in the table are not shown.
export const STEP_LABELS: Record<string, string> = {
  load_scope: "Đọc đề",
  generate: "Soạn câu trả lời",
  verify_citations: "Kiểm tra trích dẫn",
};
