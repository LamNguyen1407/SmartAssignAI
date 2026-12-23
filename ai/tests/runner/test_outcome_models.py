import copy
import json
import unicodedata
from pathlib import Path
from typing import Any

import pytest
from pydantic import TypeAdapter, ValidationError

from pipelines.answer.schemas import AnswerPolicy
from runner.models import (
    AssessmentContractError,
    AssessmentRequest,
    AssessmentResultView,
    CriterionSnapshot,
    OutcomeResultView,
    OutcomeSnapshot,
    ReviewPolicy,
    StaticRule,
    check_assessment_request,
)

EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"


def read_example(name: str) -> dict[str, Any]:
    return json.loads((EXAMPLES / name).read_text("utf-8"))


SELF_CHECK = read_example("assessment-request.json")
OUTCOME = read_example("assessment-request-assessment-mode.json")
REVIEW, STATIC, TESTS = OUTCOME["criteria"]


def test_m4_examples_still_valid() -> None:
    request = AssessmentRequest.model_validate(SELF_CHECK)
    assert request.llm_review_allowed is False
    assert request.criteria == [] and request.outcomes == []
    assert request.outcome_threshold == 0.6
    assert request.redacted_lines == {}
    assert request.policy.protected_identifiers == [] and request.policy.max_code_lines == 10

    raw = read_example("job-assessment-succeeded.json")["result"]
    assert AssessmentResultView.model_validate(raw).model_dump(by_alias=True, mode="json") == raw


def test_outcome_request_round_trips() -> None:
    dumped = AssessmentRequest.model_validate(OUTCOME).model_dump(by_alias=True, mode="json")
    assert dumped == OUTCOME


def test_outcome_result_round_trips() -> None:
    raw = read_example("job-assessment-mode-succeeded.json")["result"]
    assert OutcomeResultView.model_validate(raw).model_dump(by_alias=True, mode="json") == raw

    self_check = read_example("job-assessment-succeeded.json")["result"]
    with pytest.raises(ValidationError) as caught:
        OutcomeResultView.model_validate(self_check)
    assert [error["loc"] for error in caught.value.errors()] == [("mode",)]


@pytest.mark.parametrize(
    "changes",
    [
        {"llmReviewAllowed": True},
        {"criteria": [STATIC]},
        {"outcomes": OUTCOME["outcomes"]},
        {"outcomeThreshold": 0.7},
        {"policy": OUTCOME["policy"]},
        {"redactedLines": {"charging.cpp": [1]}},
    ],
)
def test_self_check_rejects_outcome_fields(changes: dict[str, Any]) -> None:
    with pytest.raises(ValidationError, match="self_check"):
        AssessmentRequest.model_validate({**SELF_CHECK, **changes})
    AssessmentRequest.model_validate({**OUTCOME, **changes})


@pytest.mark.parametrize(
    ("criterion", "valid"),
    [
        ({**TESTS, "config": STATIC["config"]}, False),
        ({**STATIC, "config": {}}, False),
        ({**REVIEW, "config": TESTS["config"]}, False),
        ({**REVIEW, "levels": REVIEW["levels"][:3]}, False),
        ({**TESTS, "levels": ["x"]}, False),
        ({**TESTS, "config": {"groups": []}}, False),
        ({**TESTS, "outcomeCodes": []}, False),
        ({**TESTS, "weight": 0}, False),
        (REVIEW, True),
        (STATIC, True),
        (TESTS, True),
    ],
)
def test_criterion_config_must_match_evidence(criterion: dict[str, Any], valid: bool) -> None:
    if valid:
        CriterionSnapshot.model_validate(criterion)
        return
    with pytest.raises(ValidationError):
        CriterionSnapshot.model_validate(criterion)


@pytest.mark.parametrize("field", ["criteria", "outcomes"])
def test_codes_must_be_unique(field: str) -> None:
    with pytest.raises(ValidationError, match="trùng"):
        AssessmentRequest.model_validate({**OUTCOME, field: OUTCOME[field] + OUTCOME[field][:1]})


def test_policy_matches_answer_policy() -> None:
    review, answer = (
        model.model_json_schema(by_alias=True)["properties"]
        for model in (ReviewPolicy, AnswerPolicy)
    )
    assert review == answer


@pytest.mark.parametrize(
    "rule",
    [{"kind": "max_cyclomatic"}, {"kind": "max_cyclomatic", "max": 0}, {"kind": "clang_tidy"}],
)
def test_static_rules(rule: dict[str, Any]) -> None:
    adapter = TypeAdapter(StaticRule)
    adapter.validate_python({"kind": "max_cyclomatic", "max": 1})
    with pytest.raises(ValidationError):
        adapter.validate_python(rule)


@pytest.mark.parametrize(
    ("code", "valid"),
    [
        ("CĐR1", True),
        ("L.O.1", True),
        ("CĐR 1", False),
        (unicodedata.normalize("NFD", "CĐỘ1"), False),
        ("", False),
        ("C" * 21, False),
    ],
)
def test_outcome_codes(code: str, valid: bool) -> None:
    raw = {"code": code, "description": "x", "courseOutcomeCodes": []}
    if valid:
        assert OutcomeSnapshot.model_validate(raw).code == code
        return
    with pytest.raises(ValidationError):
        OutcomeSnapshot.model_validate(raw)


@pytest.mark.parametrize("lines", [{"other.cpp": [1]}, {"charging.cpp": [0]}])
def test_redacted_lines_keys_must_be_files(lines: dict[str, list[int]]) -> None:
    with pytest.raises(ValidationError, match="redactedLines"):
        AssessmentRequest.model_validate({**OUTCOME, "redactedLines": lines})


def test_check_unknown_group_then_outcome() -> None:
    raw = copy.deepcopy(OUTCOME)
    tests = raw["criteria"][2]
    tests["config"]["groups"].append("65f0c0ffee000000000e0009")
    tests["outcomeCodes"].append("CĐR9")
    with pytest.raises(AssessmentContractError) as caught:
        check_assessment_request(AssessmentRequest.model_validate(raw))
    assert caught.value.code == "unknown_test_group"

    tests["config"]["groups"].pop()
    with pytest.raises(AssessmentContractError) as caught:
        check_assessment_request(AssessmentRequest.model_validate(raw))
    assert caught.value.code == "unknown_outcome"

    tests["outcomeCodes"].pop()
    check_assessment_request(AssessmentRequest.model_validate(raw))
