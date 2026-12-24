"""Điểm của tiêu chí `tests` và `static`, tính từ bằng chứng của `runner` (spec mục 11.1)."""

from dataclasses import dataclass

from runner.models import (
    REVIEW_LEVEL_COUNT,
    AssessmentResultView,
    CriterionSnapshot,
    EvidenceRef,
    MaxCyclomaticRule,
    OutcomeResultView,
    SanitizerCleanRule,
    StaticConfig,
    StaticResult,
    StaticRule,
    StaticRuleRef,
    TestGroupRef,
    TestsConfig,
)

# Bù sai số dấu phẩy động khi so với ngưỡng (H5).
EPSILON = 1e-9
_MAX_NAMED_FUNCTIONS = 5
_CPPCHECK_REASONS = {
    "unreadable": "cppcheck không đọc được bài",
    "tool_failed": "cppcheck không chạy xong",
    "image_missing": "máy chấm chưa có cppcheck",
}

# Các mã của S1 làm bài dừng trước khi biên dịch (`runner.rules.blocks_build`).
_STOP_REASONS = {
    "missing_file": "thiếu tệp phải nộp",
    "file_too_large": "có tệp quá lớn",
    "analysis_timeout": "có tệp quá phức tạp, không phân tích xong",
}


@dataclass(frozen=True)
class CriterionScore:
    score: float | None
    evidence_refs: tuple[EvidenceRef, ...]


def level_to_score(level: int) -> float:
    if not 0 <= level < REVIEW_LEVEL_COUNT:
        raise ValueError(f"mức phải từ 0 đến {REVIEW_LEVEL_COUNT - 1}")
    return level / (REVIEW_LEVEL_COUNT - 1)


def passed_of(score: float | None, threshold: float) -> bool | None:
    return None if score is None else score >= threshold - EPSILON


def score_deterministic(
    criterion: CriterionSnapshot, result: AssessmentResultView
) -> CriterionScore:
    if isinstance(criterion.config, TestsConfig):
        return score_tests(criterion.config, result)
    if isinstance(criterion.config, StaticConfig):
        return score_static(criterion.config, result)
    return CriterionScore(None, ())


def score_tests(config: TestsConfig, result: AssessmentResultView) -> CriterionScore:
    by_id = {group.group_id: group for group in result.tests.groups}
    groups = [by_id[group_id] for group_id in config.groups if group_id in by_id]
    total = sum(group.total for group in groups)
    measured = len(groups) == len(config.groups) and total > 0
    return CriterionScore(
        score=sum(group.passed for group in groups) / total if measured else None,
        evidence_refs=tuple(
            TestGroupRef(
                group_id=group.group_id,
                name=group.name,
                visibility=group.visibility,
                passed=group.passed,
                total=group.total,
            )
            for group in groups
        ),
    )


def score_static(config: StaticConfig, result: AssessmentResultView) -> CriterionScore:
    """Luật chưa đánh giá được (`ok = None`) ở lại mẫu số và không tính là đạt (D6)."""
    refs = tuple(evaluate_static_rule(rule, result) for rule in config.rules)
    return CriterionScore(sum(ref.ok is True for ref in refs) / len(refs), refs)


def evaluate_static_rule(rule: StaticRule, result: AssessmentResultView) -> StaticRuleRef:
    static = result.static if isinstance(result, OutcomeResultView) else None
    if isinstance(rule, SanitizerCleanRule):
        ok, detail = _sanitizer_clean(result)
    elif isinstance(rule, MaxCyclomaticRule):
        ok, detail = _max_cyclomatic(static, rule.max)
    else:
        ok, detail = _cppcheck_no_errors(static)
    if ok and not result.summary.compile_ok:
        # không thấy vi phạm ở bài không biên dịch được thì chưa đủ để coi là đạt
        ok, detail = None, "bài không biên dịch được nên chưa xét luật này"
    return StaticRuleRef(rule=rule.kind, ok=ok, detail=detail)


def _sanitizer_clean(result: AssessmentResultView) -> tuple[bool | None, str]:
    memory = result.tests.memory
    if memory.skipped_reason == "rules_blocked":
        codes = dict.fromkeys(item.code for item in result.rules.violations)
        reasons = [_STOP_REASONS[code] for code in codes if code in _STOP_REASONS]
        return False, f"chưa biên dịch: {'; '.join(reasons)}"
    if not result.summary.compile_ok:
        return False, "không biên dịch được"
    if memory.skipped_reason == "evidence_untrusted" and not memory.findings:
        return False, (
            "chưa xác nhận được kết quả kiểm bộ nhớ vì chương trình tạo tiến trình con hoặc dùng lệnh "
            "có thể ảnh hưởng tới công cụ kiểm, cần giảng viên xem"
        )
    if result.summary.memory_clean is None:
        if memory.skipped_reason == "run_incomplete":
            return None, "có case không chạy hết"
        return None, "không kiểm được bộ nhớ"
    return result.summary.memory_clean, f"{len(memory.findings)} phát hiện"


def _cppcheck_no_errors(static: StaticResult | None) -> tuple[bool | None, str]:
    if static is None:
        return None, _CPPCHECK_REASONS["image_missing"]
    cppcheck = static.cppcheck
    if cppcheck.status != "ok":
        return None, _CPPCHECK_REASONS[cppcheck.reason or "tool_failed"]
    return cppcheck.error_count == 0, f"{cppcheck.error_count} lỗi mức error"


def _max_cyclomatic(static: StaticResult | None, limit: int) -> tuple[bool | None, str]:
    if static is None or static.lizard_status != "ok" or not static.functions:
        return None, "không đo được độ phức tạp"
    over = [item for item in static.functions if item.ccn > limit]
    named = [
        f"{item.name} ({item.file}:{item.start_line}) CCN {item.ccn}"
        for item in over[:_MAX_NAMED_FUNCTIONS]
    ]
    return not over, "; ".join(named)
