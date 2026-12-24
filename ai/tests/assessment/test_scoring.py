import pytest
from assessment_results import (
    HIDDEN,
    PUBLIC,
    make_criterion,
    make_finding,
    make_function,
    make_group,
    make_result,
    make_static,
)
from pydantic import TypeAdapter

from pipelines.assessment.scoring import (
    CriterionScore,
    evaluate_static_rule,
    level_to_score,
    passed_of,
    score_deterministic,
    score_static,
    score_tests,
)
from runner.models import (
    CriterionSnapshot,
    RuleViolation,
    StaticConfig,
    StaticResult,
    StaticRule,
    TestsConfig,
)

SANITIZER = {"kind": "sanitizer_clean"}
CPPCHECK = {"kind": "cppcheck_no_errors"}
CYCLOMATIC = {"kind": "max_cyclomatic", "max": 10}


def rule(raw: dict) -> StaticRule:
    return TypeAdapter(StaticRule).validate_python(raw)


def static_config(*rules: dict) -> StaticConfig:
    return StaticConfig(rules=list(rules))


def test_level_to_score() -> None:
    assert [level_to_score(i) for i in range(4)] == [0, 1 / 3, 2 / 3, 1]
    for level in (-1, 4):
        with pytest.raises(ValueError):
            level_to_score(level)


def test_passed_of_boundary() -> None:
    assert passed_of(0.5, 0.5) is True
    assert passed_of(0.1 + 0.2 + 0.3 - 1e-12, 0.6) is True
    assert passed_of(0.499, 0.5) is False
    assert passed_of(None, 0.5) is None


def test_tests_sum_over_groups() -> None:
    result = make_result(
        groups=[
            make_group(PUBLIC, 7, 10),
            make_group(HIDDEN, 1, 2, name="nhom-an", visibility="hidden"),
        ]
    )
    scored = score_tests(TestsConfig(groups=[PUBLIC, HIDDEN]), result)
    assert scored.score == 8 / 12
    assert [
        (r.group_id, r.name, r.visibility, r.passed, r.total) for r in scored.evidence_refs
    ] == [
        (PUBLIC, "nhom-cong-khai", "public", 7, 10),
        (HIDDEN, "nhom-an", "hidden", 1, 2),
    ]
    only_hidden = score_tests(TestsConfig(groups=[HIDDEN]), result)
    assert only_hidden.score == 0.5 and len(only_hidden.evidence_refs) == 1


def test_compile_failure() -> None:
    group = make_group(PUBLIC, 0, 4, status="skipped", skipped_reason="compile_failed")
    result = make_result(
        groups=[group],
        compile_ok=False,
        memory_clean=None,
        skipped_reason="compile_failed",
        static=make_static(error_count=0),
    )
    assert score_tests(TestsConfig(groups=[PUBLIC]), result).score == 0.0
    sanitizer = evaluate_static_rule(rule(SANITIZER), result)
    assert (sanitizer.ok, sanitizer.detail) == (False, "không biên dịch được")


@pytest.mark.parametrize("skipped_reason", ["compile_failed", "rules_blocked"])
def test_static_rule_does_not_pass_without_a_build(skipped_reason: str) -> None:
    """Công cụ không thấy gì ở bài không biên dịch được thì chưa kết luận; thấy thì vẫn là lỗi."""

    def refs(static: StaticResult) -> list[tuple[bool | None, str]]:
        result = make_result(
            compile_ok=False, memory_clean=None, skipped_reason=skipped_reason, static=static
        )
        scored = score_static(static_config(CPPCHECK, CYCLOMATIC), result)
        assert scored.score == 0.0
        return [(ref.ok, ref.detail) for ref in scored.evidence_refs]

    not_judged = (None, "bài không biên dịch được nên chưa xét luật này")
    assert refs(make_static(functions=[make_function("f", 3, 5)])) == [not_judged, not_judged]
    assert refs(make_static(error_count=1, functions=[make_function("f", 3, 15)])) == [
        (False, "1 lỗi mức error"),
        (False, "f (charging.cpp:3) CCN 15"),
    ]
    unreadable = make_static(status="tool_error", reason="unreadable", functions=[])
    assert refs(unreadable) == [
        (None, "cppcheck không đọc được bài"),
        (None, "không đo được độ phức tạp"),
    ]


def test_blocked_rules_score_zero() -> None:
    group = make_group(PUBLIC, 0, 4, status="skipped", skipped_reason="rules_blocked")
    result = make_result(groups=[group], compile_ok=False, memory_clean=None)
    assert score_tests(TestsConfig(groups=[PUBLIC]), result).score == 0.0


@pytest.mark.parametrize(
    ("codes", "detail"),
    [
        (["missing_file"], "chưa biên dịch: thiếu tệp phải nộp"),
        (["file_too_large"], "chưa biên dịch: có tệp quá lớn"),
        (["analysis_timeout"], "chưa biên dịch: có tệp quá phức tạp, không phân tích xong"),
        (
            ["banned_include", "missing_file", "missing_file", "file_too_large"],
            "chưa biên dịch: thiếu tệp phải nộp; có tệp quá lớn",
        ),
    ],
)
def test_stop_before_the_build_is_not_a_compile_error(codes: list[str], detail: str) -> None:
    result = make_result(
        compile_ok=False,
        memory_clean=None,
        skipped_reason="rules_blocked",
        violations=[
            RuleViolation(code=code, file="charging.cpp", line=None, detail="") for code in codes
        ],
    )
    sanitizer = evaluate_static_rule(rule(SANITIZER), result)
    assert (sanitizer.ok, sanitizer.detail) == (False, detail)


def test_missing_group_is_null() -> None:
    result = make_result(groups=[make_group(PUBLIC, 4, 4)])
    scored = score_tests(TestsConfig(groups=[PUBLIC, HIDDEN]), result)
    assert scored.score is None
    assert [ref.group_id for ref in scored.evidence_refs] == [PUBLIC]


def test_group_without_cases_is_null() -> None:
    result = make_result(groups=[make_group(PUBLIC, 0, 0)])
    assert score_tests(TestsConfig(groups=[PUBLIC]), result).score is None


@pytest.mark.parametrize(
    ("raw", "changes", "ok", "detail"),
    [
        (SANITIZER, {}, True, "0 phát hiện"),
        (
            SANITIZER,
            {"memory_clean": False, "findings": [make_finding()] * 2},
            False,
            "2 phát hiện",
        ),
        (
            SANITIZER,
            {
                "memory_clean": False,
                "findings": [make_finding()],
                "skipped_reason": "evidence_untrusted",
            },
            False,
            "1 phát hiện",
        ),
        (
            SANITIZER,
            {"memory_clean": None, "skipped_reason": "evidence_untrusted"},
            False,
            (
                "chưa xác nhận được kết quả kiểm bộ nhớ vì chương trình tạo tiến trình con hoặc dùng "
                "lệnh có thể ảnh hưởng tới công cụ kiểm, cần giảng viên xem"
            ),
        ),
        (
            SANITIZER,
            {"memory_clean": None, "skipped_reason": "run_incomplete"},
            None,
            "có case không chạy hết",
        ),
        (
            SANITIZER,
            {"memory_clean": None, "skipped_reason": "leak_check_unavailable"},
            None,
            "không kiểm được bộ nhớ",
        ),
        (CPPCHECK, {"static": make_static(error_count=2)}, False, "2 lỗi mức error"),
        (CPPCHECK, {"static": make_static()}, True, "0 lỗi mức error"),
        (
            CPPCHECK,
            {"static": make_static(status="tool_error", reason="unreadable")},
            None,
            "cppcheck không đọc được bài",
        ),
        (
            CPPCHECK,
            {"static": make_static(status="tool_error", reason="tool_failed")},
            None,
            "cppcheck không chạy xong",
        ),
        (
            CPPCHECK,
            {"static": make_static(status="tool_error", reason="image_missing")},
            None,
            "máy chấm chưa có cppcheck",
        ),
        (CPPCHECK, {"static": None}, None, "máy chấm chưa có cppcheck"),
        (CYCLOMATIC, {"static": make_static(functions=[make_function("f", 3, 10)])}, True, ""),
        (
            CYCLOMATIC,
            {"static": make_static(functions=[make_function("tinhPhi", 18, 15)])},
            False,
            "tinhPhi (charging.cpp:18) CCN 15",
        ),
        (CYCLOMATIC, {"static": None}, None, "không đo được độ phức tạp"),
        (
            CYCLOMATIC,
            {"static": make_static(lizard_status="tool_error")},
            None,
            "không đo được độ phức tạp",
        ),
        (
            CYCLOMATIC,
            {"static": make_static(functions=[])},
            None,
            "không đo được độ phức tạp",
        ),
    ],
)
def test_static_rules(raw: dict, changes: dict, ok: bool | None, detail: str) -> None:
    ref = evaluate_static_rule(rule(raw), make_result(**changes))
    assert (ref.rule, ref.ok, ref.detail) == (raw["kind"], ok, detail)


def test_cyclomatic_detail_lists_five_functions() -> None:
    functions = [make_function(f"ham{i}", i, 11) for i in range(1, 8)]
    ref = evaluate_static_rule(
        rule(CYCLOMATIC), make_result(static=make_static(functions=functions))
    )
    assert ref.ok is False
    assert "ham5 (charging.cpp:5) CCN 11" in ref.detail and "ham6" not in ref.detail


@pytest.mark.parametrize(
    ("null_rule", "changes"),
    [
        (SANITIZER, {"memory_clean": None, "skipped_reason": "run_incomplete"}),
        (CPPCHECK, {"static": make_static(status="tool_error", reason="unreadable")}),
        (CPPCHECK, {"static": make_static(status="tool_error", reason="tool_failed")}),
        (CPPCHECK, {"static": make_static(status="tool_error", reason="image_missing")}),
        (CYCLOMATIC, {"static": make_static(lizard_status="tool_error")}),
    ],
)
def test_null_rules_stay_in_the_denominator(null_rule: dict, changes: dict) -> None:
    result = make_result(**changes)
    # luật còn lại đạt: sanitizer sạch, hoặc hàm đủ đơn giản
    good = SANITIZER if null_rule != SANITIZER else CYCLOMATIC
    if "static" not in changes:
        result = result.model_copy(update={"static": make_static()})
    scored = score_static(static_config(good, null_rule), result)
    assert scored.score == 0.5
    assert [ref.ok for ref in scored.evidence_refs] == [True, None]
    assert scored.evidence_refs[1].detail

    assert score_static(static_config(null_rule, null_rule), result).score == 0.0


def test_score_deterministic_picks_the_evidence() -> None:
    result = make_result(groups=[make_group(PUBLIC, 1, 4)], static=make_static(error_count=1))

    def score(evidence: str, config: dict) -> CriterionScore:
        raw = make_criterion("C1", evidence, config)
        return score_deterministic(CriterionSnapshot.model_validate(raw), result)

    assert score("tests", {"groups": [PUBLIC]}).score == 0.25
    assert score("static", {"rules": [CPPCHECK, SANITIZER]}).score == 0.5


def test_review_is_not_deterministic() -> None:
    criterion = CriterionSnapshot.model_validate(make_criterion("R1", "review", {}))
    assert score_deterministic(criterion, make_result()) == CriterionScore(None, ())
