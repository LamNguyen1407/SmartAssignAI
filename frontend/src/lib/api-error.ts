import { isAxiosError } from "axios";
import { COMPILE_COMMAND_HELP } from "@/const/compile-command";
import {
  DAILY_QUOTA_FALLBACK,
  quotaExceededMessage,
  type ApiErrorDetails,
} from "@/lib/quota-message";

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: ApiErrorDetails;

  constructor(
    status: number,
    code?: string,
    opts?: { message?: string; details?: ApiErrorDetails },
  ) {
    super(opts?.message ?? code ?? `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = opts?.details;
  }
}

const IP_LIMIT_MESSAGE =
  "Có quá nhiều câu hỏi được gửi từ mạng của bạn trong một phút. Vui lòng đợi khoảng một phút rồi thử lại.";

// Codes of K8 and K13 (NestJS), K6 and K11 (`error` event), K9 (extra stream codes) and the
// client-side `network_error`.
export const API_ERROR_MESSAGES: Record<string, string> = {
  assignment_exists: "Bài tập lớn này (cùng môn, học kỳ và số thứ tự) đã tồn tại.",
  spec_not_confirmed: "Bài tập lớn cần một phiên bản đề đã được xác nhận.",
  spec_not_ready: "Phiên bản đề chưa nạp xong; hãy đợi trạng thái “Sẵn sàng”.",
  spec_is_current: "Đây là phiên bản đề đang được dùng nên không thể xoá.",
  spec_deleting:
    "Phiên bản đề này đang bị xoá nên không xác nhận được; hãy xoá lại cho xong hoặc tải phiên bản mới.",
  spec_not_retryable: "Lỗi này do chính tệp đề; hãy sửa tệp rồi tải phiên bản mới.",
  unsupported_format: "Định dạng tệp không được hỗ trợ (chỉ nhận PDF, DOCX, MD, TXT).",
  ai_unavailable: "Dịch vụ AI tạm thời không dùng được; vui lòng thử lại sau.",
  session_read_only: "Phiên cũ chỉ để xem; hãy tạo phiên mới theo bài tập lớn.",
  assignment_unavailable: "Bài tập lớn này hiện không mở để hỏi đáp.",
  session_busy: "Câu hỏi trước trong phiên này chưa trả lời xong; đợi xong rồi hỏi tiếp.",
  upstream_unavailable: "Dịch vụ AI đang bận; vui lòng thử lại sau.",
  upstream_rejected: "Dịch vụ AI từ chối yêu cầu; vui lòng thử lại hoặc báo giảng viên.",
  llm_consent_required: "Bạn cần đồng ý việc gửi dữ liệu cho nhà cung cấp AI trước khi tiếp tục.",
  spec_not_found: "Không tìm thấy đề của bài tập lớn này.",
  provider_unavailable: "Nhà cung cấp AI đang quá tải; vui lòng thử lại sau ít phút.",
  deadline_exceeded: "Câu trả lời mất quá nhiều thời gian; vui lòng thử lại.",
  internal_error: "Hệ thống gặp lỗi khi trả lời; vui lòng thử lại.",
  retrieval_unavailable:
    "Chưa tìm được đoạn đề liên quan lúc này; vui lòng thử lại sau ít phút.",
  // Client-side: `retrieval_unavailable` with `retryable: false`.
  retrieval_unavailable_permanent:
    "Hệ thống không tra cứu được đề của bài tập lớn này và hỏi lại cũng không khắc phục được; hãy báo cho giảng viên.",
  upstream_timeout: "Dịch vụ AI phản hồi quá chậm; vui lòng thử lại.",
  upstream_incomplete: "Câu trả lời bị ngắt giữa chừng; vui lòng thử lại.",
  daily_quota_exceeded: DAILY_QUOTA_FALLBACK,
  ip_rate_limited: IP_LIMIT_MESSAGE,
  network_error: "Không kết nối được tới máy chủ; hãy kiểm tra mạng rồi thử lại.",
  // K23 (M3)
  message_not_found: "Không tìm thấy tin nhắn",
  message_not_rateable: "Câu trả lời này không hỗ trợ thao tác đó",
  message_not_escalatable: "Câu trả lời này không hỗ trợ thao tác đó",
  notification_not_found: "Không tìm thấy thông báo",
  escalation_not_found: "Không tìm thấy câu hỏi được chuyển",
  escalation_not_open: "Câu hỏi này đã được xử lý",
  faq_not_found: "Không tìm thấy mục FAQ",
  faq_retired: "Mục FAQ này đã được rút",
  invalid_applies_from_version: "Phiên bản áp dụng không hợp lệ",
  personal_data_found:
    "Nội dung có vẻ chứa thông tin cá nhân; hãy kiểm tra lại trước khi lưu",
  // C10 (M4)
  invalid_compile_command: `Lệnh biên dịch không hợp lệ. ${COMPILE_COMMAND_HELP}`,
  invalid_submit_files:
    "Danh sách tệp phải nộp không hợp lệ (1–10 tên, đuôi .cpp, .cc, .cxx, .h, .hpp, không trùng).",
  invalid_rules: "Quy định không hợp lệ; hãy kiểm lại danh sách thư viện và mẫu cấm.",
  invalid_zip:
    "Tệp zip không đọc được, có mục không được phép hoặc vượt giới hạn; xem hướng dẫn về tệp zip rồi tải lại.",
  invalid_test_group:
    "Bộ test không đúng cấu trúc hoặc vượt giới hạn; xem hướng dẫn về tệp zip rồi tải lại.",
  visibility_not_supported: "Hiện chỉ hỗ trợ nhóm test công khai.",
  invalid_mode: "Chế độ nộp bài không hợp lệ.",
  missing_files: "Còn thiếu tệp phải nộp.",
  unexpected_file: "Có tệp không nằm trong danh sách phải nộp.",
  duplicate_file: "Có hai tệp trùng tên.",
  empty_file: "Có tệp rỗng.",
  self_check_not_configured: "Giảng viên chưa bật tự kiểm tra cho bài tập lớn này.",
  starter_upload_conflict:
    "Người khác vừa tải lên một bộ khởi đầu mới hơn nên tệp của bạn không được áp dụng; hãy kiểm tra bản đang dùng trước khi tải lại.",
  self_check_quota_exceeded:
    "Bạn đã dùng hết lượt tự kiểm tra của hôm nay; lượt mới lúc 00:00 giờ Việt Nam.",
  // H6 (M5)
  duplicate_code: "Có hai chuẩn đầu ra trùng mã.",
  unknown_course_outcome:
    "Có mã chuẩn đầu ra môn không tồn tại; hãy lưu chuẩn đầu ra môn trước rồi chọn lại.",
  unknown_outcome: "Có mã chuẩn đầu ra của đề không tồn tại; hãy tải lại trang rồi chọn lại.",
  unknown_test_group: "Có nhóm test không còn tồn tại; hãy tải lại trang rồi chọn lại.",
  invalid_levels: "Tiêu chí đọc code cần đúng 4 mức mô tả, mỗi mức 1–300 ký tự.",
  invalid_config: "Phần cấu hình không hợp với loại bằng chứng của tiêu chí.",
  too_many_criteria: "Bài tập lớn này đã có số tiêu chí tối đa.",
  unknown_criterion: "Tiêu chí này không có trong bản đánh giá; hãy tải lại trang.",
  unknown_suggestion: "Gợi ý này không có trong bản đánh giá; hãy tải lại trang.",
  invalid_score: "Điểm phải nằm trong khoảng 0 đến 1.",
  level_not_allowed: "Tiêu chí này không chấm theo mức; hãy nhập điểm từ 0 đến 1.",
  zip_limits_exceeded: "Tệp zip vượt giới hạn về số tệp hoặc dung lượng sau khi giải nén.",
  no_student_folders:
    "Tệp zip không có thư mục bài nào; mỗi bài cần nằm trong một thư mục riêng ở gốc tệp zip.",
  outcome_in_use: "Có chuẩn đầu ra đang được dùng nên không bỏ được.",
  edit_conflict:
    "Người khác vừa sửa mục này. Chép lại phần bạn đang gõ rồi tải bản mới.",
  criterion_exists: "Đã có tiêu chí dùng mã này.",
  test_group_in_use:
    "Nhóm test đang được một tiêu chí dùng; hãy bỏ nhóm khỏi tiêu chí đó trước.",
  assessment_not_ready:
    "Bài tập lớn chưa đủ cấu hình để đánh giá; cần lệnh biên dịch, tệp phải nộp và tiêu chí.",
  assessment_in_progress: "Bài nộp trước còn đang được xử lý. Hãy thử lại sau ít phút.",
  assessment_limit_reached:
    "Bạn đã dùng hết số lần nộp đánh giá của bài tập lớn này. Cần nộp thêm thì liên hệ giảng viên.",
  assessment_released: "Bản đánh giá đã công bố nên không sửa được; hãy rút lại công bố trước.",
  assessment_not_released: "Bản đánh giá này chưa được công bố nên không có gì để rút lại.",
  assessment_conflict: "Bản đánh giá vừa được người khác sửa, trang đã tải lại bản mới",
  assessment_not_reviewed: "Bản đánh giá cần được đánh dấu đã duyệt trước khi công bố.",
  bulk_not_releasable: "Bài tải lên cả lớp chỉ dùng cho báo cáo lớp nên không công bố được.",
  file_too_large: "Tệp quá lớn nên không xem được ở đây.",
  // M6
  account_gone: "Tài khoản này đã được xoá.",
  bridge_empty: "Chưa có số liệu để tạo nháp",
  class_too_small: "Cần bài đã duyệt của ít nhất 5 sinh viên khác nhau để tạo gợi ý",
  role_not_supported: "Chỉ tài khoản sinh viên tự xoá được dữ liệu",
  auth_rate_limited: "Bạn thử quá nhiều lần, hãy đợi rồi thử lại.",
  user_rate_limited: "Bạn gửi câu hỏi quá nhanh. Hãy đợi khoảng một phút rồi thử lại.",
};

const STATUS_MESSAGES: Record<number, string> = {
  400: "Dữ liệu gửi lên không hợp lệ",
  401: "Phiên đăng nhập đã hết hạn",
  403: "Bạn không có quyền thực hiện thao tác này",
  404: "Không tìm thấy",
  413: "Tệp quá lớn (tối đa 10 MB)",
  429: IP_LIMIT_MESSAGE,
};

const GENERIC_MESSAGE = "Đã có lỗi xảy ra, vui lòng thử lại";
const SERVER_BUSY_MESSAGE = "Hệ thống đang bận, vui lòng thử lại";

function describe(status: number | undefined, code: string | undefined): string {
  if (code && code in API_ERROR_MESSAGES) return API_ERROR_MESSAGES[code];
  if (status === undefined || status === 0) return GENERIC_MESSAGE;
  if (status >= 500) return SERVER_BUSY_MESSAGE;
  return STATUS_MESSAGES[status] ?? GENERIC_MESSAGE;
}

// undefined when there was no answer.
export function getErrorStatus(err: unknown): number | undefined {
  if (err instanceof ApiError) return err.status;
  return isAxiosError(err) ? err.response?.status : undefined;
}

// The code of the server's answer, for a caller that does more than show the message.
export function getErrorCode(err: unknown): string | undefined {
  if (err instanceof ApiError) return err.code;
  const data: unknown = isAxiosError(err) ? err.response?.data : undefined;
  return typeof data === "object" && data !== null && "code" in data && typeof data.code === "string"
    ? data.code
    : undefined;
}

// `outcome_in_use` comes with the codes that are still used (H4).
function usedCodes(data: unknown): string {
  if (typeof data !== "object" || data === null) return "";
  if (!("codes" in data) || !Array.isArray(data.codes)) return "";
  const codes = data.codes.filter((c): c is string => typeof c === "string");
  return codes.length > 0 ? ` Mã đang dùng: ${codes.join(", ")}.` : "";
}

// Never returns the server's raw `message`.
export function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    return err.code === "daily_quota_exceeded"
      ? quotaExceededMessage(err.details)
      : describe(err.status, err.code);
  }
  if (isAxiosError(err)) {
    if (!err.response) return API_ERROR_MESSAGES.network_error;
    const data: unknown = err.response.data;
    const code = getErrorCode(err);
    const message = describe(err.response.status, code);
    return code === "outcome_in_use" ? message + usedCodes(data) : message;
  }
  return GENERIC_MESSAGE;
}

// The message of an `error` event in the answer stream.
export function getStreamErrorMessage(code: string, retryable: boolean): string {
  const permanent = code === "retrieval_unavailable" && !retryable;
  return getErrorMessage(new ApiError(0, permanent ? "retrieval_unavailable_permanent" : code));
}
