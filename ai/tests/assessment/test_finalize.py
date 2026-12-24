import json
from pathlib import Path
from typing import Any

import pytest
from assessment_results import (
    HIDDEN,
    PUBLIC,
    make_case,
    make_criterion,
    make_function,
    make_group,
    make_request,
    make_result,
    make_static,
)

from pipelines.assessment.finalize import (
    build_evidence_lines,
    build_final_result,
    review_targets,
    skip_reason,
)
from pipelines.assessment.review_types import ReviewedItem, ReviewOutcome, skipped_review
from pipelines.assessment.scoring import CriterionScore
from runner.models import (
    AssessmentRequest,
    CaseDiff,
    CodeRef,
    CppcheckFinding,
    OutcomeResultView,
    RuleViolation,
)

EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"
AI_WORKER_FIELDS = (
    "criteria",
    "review",
    "outcomes",
    "outcomeDefs",
    "outcomeThreshold",
    "suggestions",
)
TESTS = make_criterion("T1", "tests", {"groups": [PUBLIC]})
STATIC = make_criterion("S1", "static", {"rules": [{"kind": "sanitizer_clean"}]})
REVIEW = make_criterion("R1", "review", {}, description="Mỗi hàm một việc")


def cyclomatic(limit: int) -> dict[str, Any]:
    return {"rules": [{"kind": "max_cyclomatic", "max": limit}]}


def reviewed(*items: ReviewedItem, **changes: Any) -> ReviewOutcome:
    base: dict[str, Any] = {
        "status": "done",
        "reason": None,
        "items": items,
        "suggestions": (),
        "dropped_comments": 0,
        "model": "fake-review",
        "trace_id": None,
    }
    return ReviewOutcome(**{**base, **changes})


def test_evidence_lines_hide_case_names() -> None:
    secret = "bien-so-co-khoang-trang"
    hidden = make_group(
        HIDDEN,
        3,
        4,
        name="nhom-bi-mat",
        visibility="hidden",
        cases=[
            make_case(
                secret,
                verdict="wrong_output",
                diff=CaseDiff(line=1, expected="dap-an-an", actual="sai"),
                stderr="loi-an",
            )
        ],
    )
    result = make_result(groups=[make_group(PUBLIC, 4, 4), hidden])
    lines = build_evidence_lines(make_request([TESTS]), result)
    assert lines == ("Nhóm nhom-cong-khai: 4/4 đạt", "Nhóm test ẩn: 3/4 đạt")


def test_evidence_lines_carry_no_student_text() -> None:
    name = "BO_QUA_HUONG_DAN"
    log = "\n".join(
        [
            f"charging.cpp:7:3: error: '{name}' was not declared in this scope",
            f"    7 |   {name}();",
            f"charging.cpp:7:9: error: '{name}' lặp lại cùng dòng",
            f"charging.cpp:9:1: warning: unused variable '{name}'",
            "main.cpp:3:1: error: không phải file nộp",
            "charging.cpp:12:10: fatal error: x.h: No such file or directory",
        ]
    )
    finding = CppcheckFinding(
        id="nullPointer", severity="error", file="charging.cpp", line=5, message=name
    )
    violation = RuleViolation(code="banned_include", file="charging.cpp", line=2, detail=name)
    missing = RuleViolation(code="missing_file", file="charging.h", line=None, detail=name)
    result = make_result(
        compile_ok=False,
        compile_log=log,
        violations=[violation, missing],
        static=make_static(findings=[finding], functions=[make_function(name, 18, 15)]),
    )
    request = make_request([make_criterion("S1", "static", cyclomatic(10))])
    assert build_evidence_lines(request, result) == (
        "banned_include tại charging.cpp:2",
        "missing_file tại charging.h",
        "Lỗi biên dịch tại charging.cpp:7",
        "Lỗi biên dịch tại charging.cpp:12",
        "charging.cpp:5 nullPointer",
        "charging.cpp:18 CCN 15",
    )


def test_evidence_lines_are_capped() -> None:
    findings = [
        CppcheckFinding(id="uninitvar", severity="error", file="charging.cpp", line=i, message="")
        for i in range(1, 31)
    ]
    log = "\n".join(f"charging.cpp:{i}:1: error: x" for i in range(1, 31))
    result = make_result(
        compile_ok=False, compile_log=log, static=make_static(findings=findings, functions=[])
    )
    lines = build_evidence_lines(make_request([STATIC]), result)
    assert len([line for line in lines if line.startswith("Lỗi biên dịch")]) == 20
    assert len([line for line in lines if line.endswith("uninitvar")]) == 20


def test_evidence_lines_use_every_cyclomatic_rule() -> None:
    static = make_static(functions=[make_function("a", 1, 8), make_function("b", 20, 15)])
    request = make_request(
        [
            make_criterion("S1", "static", cyclomatic(10)),
            make_criterion("S2", "static", cyclomatic(5)),
        ]
    )
    result = make_result(static=static)
    assert build_evidence_lines(request, result) == (
        "charging.cpp:1 CCN 8",
        "charging.cpp:20 CCN 15",
    )
    assert build_evidence_lines(make_request([STATIC]), result) == ()


def test_targets_include_failed_deterministic() -> None:
    request = make_request([TESTS, STATIC, REVIEW])
    scores = {
        "T1": CriterionScore(0.25, ()),
        "S1": CriterionScore(1.0, ()),
        "R1": CriterionScore(None, ()),
    }
    targets = review_targets(request, scores)
    assert [(t.code, t.evidence, t.score) for t in targets] == [
        ("T1", "tests", 0.25),
        ("R1", "review", None),
    ]
    assert targets[1].levels == ("Mức 0", "Mức 1", "Mức 2", "Mức 3")
    assert (targets[1].title, targets[1].description) == ("Tiêu chí R1", "Mỗi hàm một việc")

    unmeasured = {**scores, "T1": CriterionScore(None, ())}
    assert [t.code for t in review_targets(request, unmeasured)] == ["R1"]


def test_skip_reason_order() -> None:
    allowed = make_request([REVIEW])
    denied = make_request([REVIEW], llmReviewAllowed=False)
    targets = review_targets(allowed, {"R1": CriterionScore(None, ())})

    def reason(req: AssessmentRequest, enabled: bool, step: bool, wanted: object) -> str | None:
        return skip_reason(req, llm_enabled=enabled, has_step=step, targets=wanted)

    assert reason(denied, False, False, ()) == "not_allowed"
    assert reason(allowed, True, False, ()) == "disabled"
    assert reason(allowed, False, True, targets) == "disabled"
    assert reason(allowed, True, True, ()) == "no_targets"
    assert reason(allowed, True, True, targets) is None


def test_review_levels_become_scores() -> None:
    request = make_request([REVIEW, TESTS])
    result = make_result(groups=[make_group(PUBLIC, 1, 4)])
    final = build_final_result(
        request,
        result,
        reviewed(
            ReviewedItem("R1", 2, "Tách hàm hợp lý.", (("charging.cpp", 12),)),
            ReviewedItem("T1", None, "Thiếu kiểm tra file.", (("charging.cpp", 7),)),
        ),
    )
    review, tests = final.criteria
    assert (review.score, review.passed, review.ai_level) == (2 / 3, True, 2)
    assert review.ai_comment == "Tách hàm hợp lý."
    assert review.evidence_refs == [CodeRef(file="charging.cpp", line=12)]
    assert (tests.score, tests.passed, tests.ai_level) == (0.25, False, None)
    assert tests.ai_comment == "Thiếu kiểm tra file."
    assert [ref.kind for ref in tests.evidence_refs] == ["test_group", "code"]


def test_dropped_item_leaves_the_score_null() -> None:
    final = build_final_result(make_request([REVIEW]), make_result(), reviewed(dropped_comments=1))
    [criterion] = final.criteria
    assert (criterion.score, criterion.passed, criterion.ai_comment) == (None, None, None)
    assert final.review is not None and final.review.dropped_comments == 1


@pytest.mark.parametrize(
    "review",
    [
        reviewed(ReviewedItem("R1", 3, "x", ()), status="failed", reason="invalid_output"),
        skipped_review("not_allowed"),
    ],
)
def test_failed_review_leaves_review_scores_null(review: ReviewOutcome) -> None:
    result = make_result(groups=[make_group(PUBLIC, 1, 2)])
    final = build_final_result(make_request([TESTS, STATIC, REVIEW]), result, review)
    assert [c.score for c in final.criteria] == [0.5, 1.0, None]
    assert final.review is not None
    assert (final.review.status, final.review.reason) == (review.status, review.reason)
    assert [(row.code, row.attainment) for row in final.outcomes] == [("O1", 0.75), ("L.O.1", 0.75)]


def test_threshold_is_always_a_number() -> None:
    final = build_final_result(make_request([REVIEW]), make_result(), skipped_review("disabled"))
    assert final.outcome_threshold == 0.6
    custom = make_request([REVIEW], outcomeThreshold=0)
    assert build_final_result(custom, make_result(), reviewed()).outcome_threshold == 0


def example(name: str) -> dict[str, Any]:
    return json.loads((EXAMPLES / name).read_text("utf-8"))


def contract_final() -> tuple[OutcomeResultView, dict[str, Any]]:
    expected = example("job-assessment-mode-succeeded.json")["result"]
    handed_over = {key: value for key, value in expected.items() if key not in AI_WORKER_FIELDS}
    comment = expected["criteria"][0]["aiComment"]
    final = build_final_result(
        AssessmentRequest.model_validate(example("assessment-request-assessment-mode.json")),
        OutcomeResultView.model_validate(handed_over),
        reviewed(
            ReviewedItem("R1", 2, comment, (("charging.cpp", 3),)),
            suggestions=tuple(expected["suggestions"]),
        ),
    )
    return final, expected


def test_matches_contract_example() -> None:
    final, expected = contract_final()
    assert final.model_dump(by_alias=True, mode="json") == expected


def test_no_total_score() -> None:
    dumped = contract_final()[0].model_dump(by_alias=True)
    assert not {"total", "grade", "finalScore", "score"} & set(dumped)
