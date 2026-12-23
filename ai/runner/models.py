"""Model hợp đồng của job `assessment`: yêu cầu (C2) và kết quả (C3). JSON camelCase."""

from typing import Annotated, Literal, Self, get_args

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)
from pydantic.alias_generators import to_camel

from cpp.compile_command import parse_compile_command

SOURCE_SUFFIXES = (".cpp", ".cc", ".cxx", ".h", ".hpp")

ViolationCode = Literal[
    "missing_file", "file_too_large", "banned_include", "banned_pattern", "analysis_timeout"
]
BuildStatus = Literal["ok", "failed", "time_limit", "memory_limit", "output_limit", "skipped"]
# Thứ tự ưu tiên khi nhiều điều cùng đúng; `not_run` là case chưa chạy vì cả lượt hết giờ.
Verdict = Literal[
    "time_limit",
    "memory_limit",
    "output_limit",
    "runtime_error",
    "wrong_exit_code",
    "wrong_output",
    "passed",
    "not_run",
]
GroupSkipReason = Literal["rules_blocked", "compile_failed", "build_failed", "job_time_limit"]
# Thứ tự ưu tiên: lý do đầu tiên đúng thắng.
MemorySkipReason = Literal[
    "rules_blocked",
    "compile_failed",
    "sanitizer_build_failed",
    "run_incomplete",
    "leak_check_unavailable",
]
FindingCode = Literal["memory_leak", "memory_error", "undefined_behavior"]

VIOLATION_CODES: tuple[str, ...] = get_args(ViolationCode)
BUILD_STATUSES: tuple[str, ...] = get_args(BuildStatus)
VERDICTS: tuple[str, ...] = get_args(Verdict)
GROUP_SKIP_REASONS: tuple[str, ...] = get_args(GroupSkipReason)
MEMORY_SKIP_REASONS: tuple[str, ...] = get_args(MemorySkipReason)
FINDING_CODES: tuple[str, ...] = get_args(FindingCode)


def _checked_command(text: str) -> str:
    parse_compile_command(text)
    return text


def _checked_submit_files(names: list[str]) -> list[str]:
    if len(set(names)) != len(names):
        raise ValueError("tên file phải nộp bị trùng")
    for name in names:
        if not name.endswith(SOURCE_SUFFIXES):
            raise ValueError(f"{name}: chỉ nhận đuôi {', '.join(SOURCE_SUFFIXES)}")
    return names


ObjectIdStr = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{24}$")]
FileName = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._-]{1,64}$")]
Sha256Hex = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
StudentRef = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{8,64}$")]
IncludeSpec = Annotated[
    str,
    StringConstraints(pattern=r'^(<[A-Za-z0-9_./+-]{1,100}>|"[A-Za-z0-9_./+-]{1,100}")$'),
]
BannedPattern = Annotated[
    str, StringConstraints(pattern=r"^(rule:no_main|rule:no_output|[A-Za-z_][A-Za-z0-9_]{0,63})$")
]
CompileCommandStr = Annotated[str, AfterValidator(_checked_command)]
GroupKind = Literal["io", "driver"]
CompareMode = Literal["exact", "trim"]
Visibility = Literal["public", "hidden"]
CheckMode = Literal["self_check", "assessment"]


class _Camel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class _CamelRequest(_Camel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


class SubmittedFile(_CamelRequest):
    name: FileName
    storage_id: ObjectIdStr
    sha256: Sha256Hex
    size: Annotated[int, Field(ge=0, le=10_485_760)]


class StarterRef(_CamelRequest):
    storage_id: ObjectIdStr
    filename: Annotated[str, StringConstraints(min_length=1, max_length=255)]


class CheckRules(_CamelRequest):
    allowed_includes: Annotated[list[IncludeSpec], Field(max_length=100)] = []
    banned_patterns: Annotated[list[BannedPattern], Field(max_length=50)] = []


class TestGroupSnapshot(_CamelRequest):
    __test__ = False  # pytest không coi đây là lớp test

    group_id: ObjectIdStr
    name: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    visibility: Visibility
    kind: GroupKind
    compile_command: CompileCommandStr
    compare: CompareMode
    storage_id: ObjectIdStr


class AssessmentRequest(_CamelRequest):
    submission_id: ObjectIdStr
    assignment_id: ObjectIdStr
    mode: CheckMode
    student_ref: StudentRef
    files: Annotated[list[SubmittedFile], Field(min_length=1, max_length=10)]
    starter: StarterRef | None = None
    compile_command: CompileCommandStr
    submit_files: Annotated[
        list[FileName], Field(min_length=1, max_length=10), AfterValidator(_checked_submit_files)
    ]
    rules: CheckRules = CheckRules()
    test_groups: Annotated[list[TestGroupSnapshot], Field(max_length=50)] = []

    @model_validator(mode="after")
    def _files_match_submit_files(self) -> Self:
        names = [file.name for file in self.files]
        if len(set(names)) != len(names):
            raise ValueError("files: tên file bị trùng")
        if unexpected := sorted(set(names) - set(self.submit_files)):
            raise ValueError(f"files: không thuộc submitFiles: {', '.join(unexpected)}")
        return self


class RuleViolation(_Camel):
    code: ViolationCode
    file: str
    line: int | None
    detail: str


class RulesResult(_Camel):
    ok: bool
    violations: list[RuleViolation]


class BuildResult(_Camel):
    ok: bool
    status: BuildStatus
    exit_code: int | None
    log: str
    log_truncated: bool


class CompileResult(BuildResult):
    sanitizer: BuildResult


class CaseDiff(_Camel):
    line: int
    expected: str | None
    actual: str | None


class CaseResult(_Camel):
    name: str
    verdict: Verdict
    exit_code: int | None
    expected_exit_code: int
    duration_ms: int
    diff: CaseDiff | None = None
    stderr: str | None = None


class GroupResult(_Camel):
    group_id: str
    name: str
    kind: GroupKind
    visibility: Visibility
    status: Literal["ran", "skipped"]
    skipped_reason: GroupSkipReason | None
    build: BuildResult | None
    passed: int
    total: int
    cases: list[CaseResult]


class MemoryFinding(_Camel):
    code: FindingCode
    group_id: str
    case: str
    summary: str


class MemoryResult(_Camel):
    checked: bool
    detected: bool
    skipped_reason: MemorySkipReason | None
    findings: list[MemoryFinding]


class TestsResult(_Camel):
    __test__ = False

    groups: list[GroupResult]
    memory: MemoryResult


class ResultSummary(_Camel):
    rules_ok: bool
    compile_ok: bool
    tests_passed: int
    tests_total: int
    memory_clean: bool | None


class CheckEnvironment(_Camel):
    image: str
    run_time_limit_ms: int
    run_memory_mb: int
    output_limit_bytes: int
    sanitizer_time_factor: int


class AssessmentResultView(_Camel):
    schema_version: Literal[1] = 1
    mode: CheckMode
    summary: ResultSummary
    rules: RulesResult
    compile: CompileResult
    tests: TestsResult
    environment: CheckEnvironment
