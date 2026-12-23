import copy
import json
from pathlib import Path
from typing import Any, get_args

import pytest
from pydantic import ValidationError

from runner import models
from runner.models import AssessmentRequest, AssessmentResultView

EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"


def read_example(name: str) -> dict[str, Any]:
    return json.loads((EXAMPLES / name).read_text("utf-8"))


def request_with(**changes: Any) -> dict[str, Any]:
    return {**copy.deepcopy(read_example("assessment-request.json")), **changes}


def submitted_file(name: str) -> dict[str, Any]:
    return {**read_example("assessment-request.json")["files"][0], "name": name}


def group(**changes: Any) -> dict[str, Any]:
    return {**read_example("assessment-request.json")["testGroups"][0], **changes}


def test_request_example_round_trips() -> None:
    raw = read_example("assessment-request.json")
    request = AssessmentRequest.model_validate(raw)
    assert request.model_dump(by_alias=True, mode="json", exclude_unset=True) == raw


def test_result_example_round_trips() -> None:
    raw = read_example("job-assessment-succeeded.json")["result"]
    assert AssessmentResultView.model_validate(raw).model_dump(by_alias=True, mode="json") == raw


def test_request_defaults() -> None:
    raw = request_with()
    for field in ("starter", "rules", "testGroups"):
        del raw[field]
    request = AssessmentRequest.model_validate(raw)
    assert request.starter is None
    assert (request.rules.allowed_includes, request.rules.banned_patterns) == ([], [])
    assert request.test_groups == []


@pytest.mark.parametrize(
    ("changes", "field"),
    [
        ({"extra": 1}, "extra"),
        ({"files": [submitted_file("main.cpp")]}, "main.cpp"),
        ({"files": [submitted_file("charging.cpp")] * 2}, "trùng"),
        ({"files": []}, "files"),
        ({"compileCommand": "g++ a.cpp"}, "compileCommand"),
        ({"submitFiles": ["a.exe"]}, "submitFiles"),
        ({"submitFiles": ["charging.cpp", "charging.cpp"]}, "submitFiles"),
        ({"rules": {"allowedIncludes": [], "bannedPatterns": ["rule:unknown"]}}, "bannedPatterns"),
        ({"rules": {"allowedIncludes": ["vector"], "bannedPatterns": []}}, "allowedIncludes"),
        ({"studentRef": "x"}, "studentRef"),
        ({"testGroups": [group(compileCommand="g++ a.cpp")]}, "compileCommand"),
        ({"testGroups": [group()] * 51}, "testGroups"),
    ],
)
def test_request_rejections(changes: dict[str, Any], field: str) -> None:
    with pytest.raises(ValidationError) as caught:
        AssessmentRequest.model_validate(request_with(**changes))
    assert field in str(caught.value)


def test_constants_match_literals() -> None:
    assert models.VERDICTS == (
        "time_limit",
        "memory_limit",
        "output_limit",
        "runtime_error",
        "wrong_exit_code",
        "wrong_output",
        "passed",
        "not_run",
    )
    assert models.GROUP_SKIP_REASONS == (
        "rules_blocked",
        "compile_failed",
        "build_failed",
        "job_time_limit",
    )
    assert models.MEMORY_SKIP_REASONS == (
        "rules_blocked",
        "compile_failed",
        "sanitizer_build_failed",
        "evidence_untrusted",
        "run_incomplete",
        "leak_check_unavailable",
    )
    assert models.VIOLATION_CODES == (
        "missing_file",
        "file_too_large",
        "banned_include",
        "banned_pattern",
        "analysis_timeout",
    )
    assert models.BUILD_STATUSES == (
        "ok",
        "failed",
        "time_limit",
        "memory_limit",
        "output_limit",
        "skipped",
    )
    assert models.FINDING_CODES == ("memory_leak", "memory_error", "undefined_behavior")
    for constant, literal in (
        (models.VIOLATION_CODES, models.ViolationCode),
        (models.BUILD_STATUSES, models.BuildStatus),
        (models.VERDICTS, models.Verdict),
        (models.GROUP_SKIP_REASONS, models.GroupSkipReason),
        (models.MEMORY_SKIP_REASONS, models.MemorySkipReason),
        (models.FINDING_CODES, models.FindingCode),
    ):
        assert constant == get_args(literal)
