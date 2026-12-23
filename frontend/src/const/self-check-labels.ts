import type {
  BuildResult,
  GroupSkippedReason,
  MemoryFinding,
  MemorySkippedReason,
  RuleViolation,
  Verdict,
} from "@/interface/submission.interface";

export const VERDICT_LABELS: Record<Verdict, string> = {
  passed: "Đạt",
  wrong_output: "Sai kết quả",
  wrong_exit_code: "Sai mã thoát",
  runtime_error: "Lỗi khi chạy",
  time_limit: "Quá thời gian",
  memory_limit: "Quá bộ nhớ",
  output_limit: "In quá nhiều",
  not_run: "Chưa chạy (cả lượt đã hết giờ)",
};

// Keyed by string: later milestones add stages (contract C5; `static` to `aggregate`
// are of M5).
export const STAGE_LABELS: Record<string, string> = {
  queued: "Đang chờ",
  rules: "Kiểm quy định",
  compile: "Biên dịch",
  tests: "Chạy test",
  static: "Phân tích tĩnh",
  review: "Đọc code",
  aggregate: "Tổng hợp",
  done: "Xong",
};

export const BUILD_STATUS_LABELS: Record<BuildResult["status"], string> = {
  ok: "Thành công",
  failed: "Lỗi biên dịch",
  time_limit: "Quá thời gian",
  memory_limit: "Quá bộ nhớ",
  output_limit: "In quá nhiều",
  skipped: "Chưa chạy",
};

export const SKIP_REASON_LABELS: Record<GroupSkippedReason, string> = {
  rules_blocked: "Bài thiếu tệp phải nộp, hoặc có tệp quá lớn hay quá phức tạp",
  compile_failed: "Bài không biên dịch được",
  build_failed: "Bài không biên dịch được cùng bộ test này",
  job_time_limit: "Cả lượt đã hết giờ",
};

export const MEMORY_REASON_LABELS: Record<MemorySkippedReason, string> = {
  rules_blocked: SKIP_REASON_LABELS.rules_blocked,
  compile_failed: SKIP_REASON_LABELS.compile_failed,
  sanitizer_build_failed: "Không dựng được bản kiểm bộ nhớ",
  run_incomplete: "Có test không kiểm được bộ nhớ vì quá giới hạn hoặc dừng giữa chừng",
  leak_check_unavailable:
    "Hệ thống chưa kiểm được rò rỉ bộ nhớ; điều này không có nghĩa là bài không rò rỉ",
};

export const FINDING_LABELS: Record<MemoryFinding["code"], string> = {
  memory_leak: "Rò rỉ bộ nhớ",
  memory_error: "Truy cập bộ nhớ sai",
  undefined_behavior: "Hành vi không xác định",
};

const TEST_SETUP_ERROR = "Bộ test hoặc bộ khởi đầu của bài có lỗi; hãy báo giảng viên.";

export const JOB_ERROR_LABELS: Record<string, string> = {
  invalid_starter: TEST_SETUP_ERROR,
  invalid_test_group: TEST_SETUP_ERROR,
};

export function jobErrorText(code: string | undefined): string {
  return (code && JOB_ERROR_LABELS[code]) || "Hệ thống chấm gặp lỗi; hãy nộp lại sau.";
}

const PATTERN_RULE_LABELS: Record<string, string> = {
  "rule:no_main": "không được định nghĩa hàm main",
  "rule:no_output": "không được in ra màn hình",
};

export function bannedPatternText(pattern: string): string {
  return PATTERN_RULE_LABELS[pattern] ?? `không được dùng ${pattern}`;
}

function violationReason(v: RuleViolation): string {
  switch (v.code) {
    case "missing_file":
      return "thiếu tệp phải nộp";
    case "file_too_large":
      return "tệp quá lớn";
    case "analysis_timeout":
      return "tệp quá phức tạp nên không phân tích kịp; hãy viết đơn giản hơn";
    case "banned_include":
      return `thư viện ${v.detail} không được phép dùng`;
    case "banned_pattern":
      return bannedPatternText(v.detail);
    // The contract may add codes before this page knows them.
    default:
      return "vi phạm quy định";
  }
}

export function violationText(v: RuleViolation): string {
  const place = v.line === null ? v.file : `${v.file}, dòng ${v.line}`;
  return `${place}: ${violationReason(v)}`;
}
