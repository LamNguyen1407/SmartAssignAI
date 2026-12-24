"""Dựng tay request và kết quả của `runner` cho test của bước đánh giá."""

from typing import Any

from runner.models import (
    AssessmentRequest,
    BuildResult,
    CaseResult,
    CheckEnvironment,
    CompileResult,
    CppcheckFinding,
    CppcheckResult,
    FunctionMetric,
    GroupResult,
    MemoryFinding,
    MemoryResult,
    OutcomeResultView,
    ResultSummary,
    RulesResult,
    RuleViolation,
    StaticResult,
    TestsResult,
)

PUBLIC, HIDDEN = "65f0c0ffee000000000e0001", "65f0c0ffee000000000e0002"
COMMAND = "g++ -std=c++17 -o charging main.cpp charging.cpp"


def make_group(group_id: str, passed: int, total: int, **changes: Any) -> GroupResult:
    base: dict[str, Any] = {
        "group_id": group_id,
        "name": "nhom-cong-khai",
        "kind": "io",
        "visibility": "public",
        "status": "ran",
        "skipped_reason": None,
        "build": None,
        "passed": passed,
        "total": total,
        "cases": [],
    }
    return GroupResult(**{**base, **changes})


def make_static(
    *,
    status: str = "ok",
    reason: str | None = None,
    error_count: int = 0,
    findings: list[CppcheckFinding] | None = None,
    lizard_status: str = "ok",
    functions: list[FunctionMetric] | None = None,
) -> StaticResult:
    return StaticResult(
        image="static:test",
        cppcheck=CppcheckResult(
            status=status,
            reason=reason,
            error_count=error_count,
            warning_count=0,
            findings=findings or [],
        ),
        lizard_status=lizard_status,
        functions=[make_function("docFile", 40, 5)] if functions is None else functions,
    )


def make_function(name: str, line: int, ccn: int) -> FunctionMetric:
    return FunctionMetric(
        file="charging.cpp", name=name, start_line=line, end_line=line + 9, ccn=ccn, nloc=9
    )


def make_result(
    *,
    groups: list[GroupResult] | None = None,
    static: StaticResult | None = None,
    compile_ok: bool = True,
    compile_log: str = "",
    memory_clean: bool | None = True,
    skipped_reason: str | None = None,
    findings: list[MemoryFinding] | None = None,
    violations: list[RuleViolation] | None = None,
) -> OutcomeResultView:
    groups = groups or []
    status = "ok" if compile_ok else "failed"
    build = BuildResult(
        ok=compile_ok,
        status=status,
        exit_code=0 if compile_ok else 1,
        log=compile_log,
        log_truncated=False,
    )
    return OutcomeResultView(
        mode="assessment",
        summary=ResultSummary(
            rules_ok=not violations,
            compile_ok=compile_ok,
            tests_passed=sum(group.passed for group in groups),
            tests_total=sum(group.total for group in groups),
            memory_clean=memory_clean,
        ),
        rules=RulesResult(ok=not violations, violations=violations or []),
        compile=CompileResult(**dict(build), sanitizer=build),
        tests=TestsResult(
            groups=groups,
            memory=MemoryResult(
                checked=memory_clean is not None,
                detected=bool(findings),
                skipped_reason=skipped_reason,
                findings=findings or [],
            ),
        ),
        environment=CheckEnvironment(
            image="gcc:test",
            run_time_limit_ms=1000,
            run_memory_mb=256,
            output_limit_bytes=1024,
            sanitizer_time_factor=3,
        ),
        static=static,
    )


def make_finding(group_id: str = PUBLIC) -> MemoryFinding:
    return MemoryFinding(code="memory_leak", group_id=group_id, case="sample", summary="rò rỉ")


def make_case(name: str, **changes: Any) -> CaseResult:
    base: dict[str, Any] = {
        "name": name,
        "verdict": "passed",
        "exit_code": None,
        "expected_exit_code": None,
        "duration_ms": None,
    }
    return CaseResult(**{**base, **changes})


def make_criterion(code: str, evidence: str, config: dict, **changes: Any) -> dict[str, Any]:
    levels = ["Mức 0", "Mức 1", "Mức 2", "Mức 3"] if evidence == "review" else []
    return {
        "code": code,
        "title": f"Tiêu chí {code}",
        "evidence": evidence,
        "levels": levels,
        "outcomeCodes": ["O1"],
        "config": config,
        "weight": 1,
        **changes,
    }


def make_request(criteria: list[dict[str, Any]], **changes: Any) -> AssessmentRequest:
    body = {
        "submissionId": "65f0c0ffee000000000a0005",
        "assignmentId": "65f0c0ffee000000000b0001",
        "mode": "assessment",
        "studentRef": "ref-0000001",
        "files": [
            {
                "name": "charging.cpp",
                "storageId": "65f0c0ffee000000000c0005",
                "sha256": "0" * 64,
                "size": 10,
            }
        ],
        "compileCommand": COMMAND,
        "submitFiles": ["charging.cpp"],
        "llmReviewAllowed": True,
        "criteria": criteria,
        "outcomes": [{"code": "O1", "description": "Mô tả O1", "courseOutcomeCodes": ["L.O.1"]}],
    }
    return AssessmentRequest.model_validate({**body, **changes})
