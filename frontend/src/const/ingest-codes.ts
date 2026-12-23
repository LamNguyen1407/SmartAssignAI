// Codes of contracts K3 and K18. Adding a code is a contract change (rule I3).
export type IngestErrorCode =
  | "no_text_layer"
  | "encrypted"
  | "empty_document"
  | "parse_failed"
  | "limit_exceeded"
  | "storage_not_found"
  | "provider_unavailable"
  | "attempts_exhausted"
  | "canceled"
  | "internal_error";

export type IngestWarningCode =
  | "no_headings"
  | "images_skipped"
  | "tables"
  | "empty_pages"
  | "exceeds_full_context_budget"
  | "previous_version_not_found"
  | "version_diff_failed"
  | "change_summary_failed";

export const INGEST_ERROR_TEXT: Record<IngestErrorCode, string> = {
  no_text_layer:
    "PDF không có lớp chữ (có thể là bản scan). Hãy xuất lại PDF từ Word hoặc tải bản DOCX/MD.",
  encrypted: "Tệp được đặt mật khẩu hoặc mã hoá. Hãy gỡ mật khẩu rồi tải lại.",
  empty_document: "Tệp không có nội dung chữ nào. Hãy kiểm tra tệp rồi tải bản khác.",
  parse_failed: "Không đọc được cấu trúc của tệp (có thể tệp bị hỏng). Hãy tải bản khác.",
  limit_exceeded: "Tệp vượt quá giới hạn xử lý (quá nhiều trang hoặc quá dài). Hãy rút gọn hoặc tách tệp.",
  storage_not_found: "Hệ thống không còn tìm thấy tệp đã tải lên. Hãy tải lại tệp.",
  provider_unavailable: "Nhà cung cấp AI đang quá tải hoặc tạm ngưng. Bấm “Thử lại” sau ít phút.",
  attempts_exhausted: "Hệ thống đã thử nhiều lần nhưng chưa nạp xong. Bấm “Thử lại”.",
  canceled: "Việc nạp đề đã bị huỷ. Hãy tải lại tệp.",
  internal_error: "Hệ thống gặp lỗi khi nạp đề. Bấm “Thử lại”; nếu vẫn lỗi hãy báo nhóm phát triển.",
};

export const INGEST_WARNING_TEXT: Record<IngestWarningCode, string> = {
  no_headings: "Đề không có tiêu đề rõ ràng nên trích dẫn chỉ tới đoạn.",
  images_skipped: "Một số hình ảnh trong đề bị bỏ qua; nội dung chỉ nằm trong hình sẽ không được trợ lý biết.",
  tables: "Đề có bảng; bảng được đọc thành chữ và có thể mất bố cục.",
  empty_pages: "Một số trang không có chữ (có thể là trang scan hoặc trang trắng).",
  exceeds_full_context_budget:
    "Đề dài hơn ngân sách đưa cả đề vào một lần hỏi; M1 vẫn trả lời nhưng chi phí cao hơn.",
  previous_version_not_found:
    "Không tìm thấy phiên bản trước trong kho nên chưa so được thay đổi.",
  version_diff_failed: "Không so được với phiên bản trước; hãy tự viết tóm tắt thay đổi.",
  change_summary_failed: "Chưa tạo được bản nháp tóm tắt; hãy tự viết tóm tắt thay đổi.",
};

// Exactly the set of the `retry` route in K7.
export const RETRYABLE_INGEST_ERRORS = [
  "provider_unavailable",
  "attempts_exhausted",
  "internal_error",
] as const;

export function isRetryableIngestError(code: string): boolean {
  return (RETRYABLE_INGEST_ERRORS as readonly string[]).includes(code);
}

// Unknown code: a generic sentence that still carries the code for the developers.
export function describeIngestCode(kind: "error" | "warning", code: string): string {
  const table: Record<string, string> = kind === "error" ? INGEST_ERROR_TEXT : INGEST_WARNING_TEXT;
  return (
    table[code] ??
    (kind === "error"
      ? `Nạp đề gặp lỗi chưa được mô tả (mã: ${code}).`
      : `Cảnh báo chưa được mô tả (mã: ${code}).`)
  );
}
