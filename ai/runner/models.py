"""Model hợp đồng của job `assessment`: yêu cầu (C2) và kết quả (C3). JSON camelCase."""

import unicodedata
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
    "evidence_untrusted",  # chỉ ở `mode = "assessment"`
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
EvidenceType = Literal["tests", "static", "review"]
StaticRuleKind = Literal["sanitizer_clean", "cppcheck_no_errors", "max_cyclomatic"]

EVIDENCE_TYPES: tuple[str, ...] = get_args(EvidenceType)
STATIC_RULE_KINDS: tuple[str, ...] = get_args(StaticRuleKind)
REVIEW_LEVEL_COUNT = 4
DEFAULT_OUTCOME_THRESHOLD = 0.6
DEFAULT_CRITERION_THRESHOLD = 0.5


def check_outcome_code(value: str) -> str:
    if not 1 <= len(value) <= 20:
        raise ValueError("mã chuẩn đầu ra phải có 1 đến 20 ký tự")
    if not all(char.isalnum() or char in "._-" for char in value):
        raise ValueError("mã chuẩn đầu ra chỉ gồm chữ, số và ._-")
    if not unicodedata.is_normalized("NFC", value):
        raise ValueError("mã chuẩn đầu ra phải ở dạng Unicode NFC")
    return value


OutcomeCode = Annotated[str, AfterValidator(check_outcome_code)]
Ratio = Annotated[float, Field(ge=0, le=1)]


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


class SanitizerCleanRule(_CamelRequest):
    kind: Literal["sanitizer_clean"]


class CppcheckNoErrorsRule(_CamelRequest):
    kind: Literal["cppcheck_no_errors"]


class MaxCyclomaticRule(_CamelRequest):
    kind: Literal["max_cyclomatic"]
    max: Annotated[int, Field(ge=1, le=100)]


StaticRule = Annotated[
    SanitizerCleanRule | CppcheckNoErrorsRule | MaxCyclomaticRule, Field(discriminator="kind")
]


class TestsConfig(_CamelRequest):
    __test__ = False

    groups: Annotated[list[ObjectIdStr], Field(min_length=1)]


class StaticConfig(_CamelRequest):
    rules: Annotated[list[StaticRule], Field(min_length=1)]


class ReviewConfig(_CamelRequest):
    pass


_CONFIG_EVIDENCE = {TestsConfig: "tests", StaticConfig: "static", ReviewConfig: "review"}


class CriterionSnapshot(_CamelRequest):
    code: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._-]{1,20}$")]
    title: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    description: Annotated[str, StringConstraints(max_length=2000)] = ""
    evidence: EvidenceType
    levels: list[Annotated[str, StringConstraints(min_length=1, max_length=300)]]
    outcome_codes: Annotated[list[OutcomeCode], Field(min_length=1, max_length=30)]
    config: TestsConfig | StaticConfig | ReviewConfig
    weight: Annotated[float, Field(gt=0, le=100)]
    threshold: Ratio = DEFAULT_CRITERION_THRESHOLD

    @model_validator(mode="after")
    def _shape_matches_evidence(self) -> Self:
        if _CONFIG_EVIDENCE[type(self.config)] != self.evidence:
            raise ValueError(f"config không khớp evidence {self.evidence}")
        level_count = REVIEW_LEVEL_COUNT if self.evidence == "review" else 0
        if len(self.levels) != level_count:
            raise ValueError(f"levels của evidence {self.evidence} phải có {level_count} phần tử")
        return self


class OutcomeSnapshot(_CamelRequest):
    code: OutcomeCode
    description: Annotated[str, StringConstraints(min_length=1, max_length=1000)]
    course_outcome_codes: Annotated[list[OutcomeCode], Field(max_length=20)]


class ReviewPolicy(_CamelRequest):
    """Cùng field và ràng buộc với `AnswerPolicy`; import thẳng thì thành vòng qua `app.schemas`."""

    protected_identifiers: Annotated[
        list[Annotated[str, StringConstraints(pattern=r"^[A-Za-z_]\w{0,63}$")]],
        Field(max_length=200),
    ]
    max_code_lines: Annotated[int, Field(ge=1, le=200)]


# Chỉ dùng khi `mode = "assessment"`; tự kiểm tra phải để mặc định.
_OUTCOME_FIELDS = (
    "llm_review_allowed",
    "criteria",
    "outcomes",
    "outcome_threshold",
    "policy",
    "redacted_lines",
)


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
    llm_review_allowed: bool = False
    criteria: Annotated[list[CriterionSnapshot], Field(max_length=50)] = []
    outcomes: Annotated[list[OutcomeSnapshot], Field(max_length=30)] = []
    outcome_threshold: Ratio = DEFAULT_OUTCOME_THRESHOLD
    policy: ReviewPolicy = ReviewPolicy(protected_identifiers=[], max_code_lines=10)
    redacted_lines: dict[str, list[Annotated[int, Field(ge=1)]]] = {}

    @model_validator(mode="after")
    def _files_match_submit_files(self) -> Self:
        names = [file.name for file in self.files]
        if len(set(names)) != len(names):
            raise ValueError("files: tên file bị trùng")
        if unexpected := sorted(set(names) - set(self.submit_files)):
            raise ValueError(f"files: không thuộc submitFiles: {', '.join(unexpected)}")
        return self

    @model_validator(mode="after")
    def _outcome_fields(self) -> Self:
        if self.mode == "self_check":
            fields = type(self).model_fields
            changed = [
                to_camel(name)
                for name in _OUTCOME_FIELDS
                if getattr(self, name) != fields[name].default
            ]
            if changed:
                raise ValueError(f"mode self_check không nhận: {', '.join(changed)}")
        for name, items in (("criteria", self.criteria), ("outcomes", self.outcomes)):
            codes = [item.code for item in items]
            if len(set(codes)) != len(codes):
                raise ValueError(f"{name}: code bị trùng")
        if unknown := sorted(set(self.redacted_lines) - {file.name for file in self.files}):
            raise ValueError(f"redactedLines: không có trong files: {', '.join(unknown)}")
        return self


class AssessmentContractError(ValueError):
    """Request đúng hình nhưng tham chiếu tới thứ không có trong chính nó; `code` là mã 422."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def check_assessment_request(req: AssessmentRequest) -> None:
    group_ids = {group.group_id for group in req.test_groups}
    for criterion in req.criteria:
        if isinstance(criterion.config, TestsConfig) and not group_ids.issuperset(
            criterion.config.groups
        ):
            raise AssessmentContractError(
                "unknown_test_group",
                f"Tiêu chí {criterion.code} dùng nhóm test không có trong testGroups",
            )
    outcome_codes = {outcome.code for outcome in req.outcomes}
    for criterion in req.criteria:
        if not outcome_codes.issuperset(criterion.outcome_codes):
            raise AssessmentContractError(
                "unknown_outcome",
                f"Tiêu chí {criterion.code} nối với chuẩn đầu ra không có trong outcomes",
            )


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
    expected_exit_code: int | None
    duration_ms: int | None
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


class CppcheckFinding(_Camel):
    id: str
    severity: str
    file: str
    line: int
    message: str


class CppcheckResult(_Camel):
    status: Literal["ok", "tool_error"]
    reason: Literal["image_missing", "tool_failed", "unreadable"] | None
    error_count: int
    warning_count: int
    findings: list[CppcheckFinding]


class FunctionMetric(_Camel):
    file: str
    name: str
    start_line: int
    end_line: int
    ccn: int
    nloc: int


class StaticResult(_Camel):
    image: str
    cppcheck: CppcheckResult
    lizard_status: Literal["ok", "tool_error"]
    functions: list[FunctionMetric]


class TestGroupRef(_Camel):
    __test__ = False

    kind: Literal["test_group"] = "test_group"
    group_id: ObjectIdStr
    name: str
    visibility: Visibility
    passed: int
    total: int


class StaticRuleRef(_Camel):
    kind: Literal["static_rule"] = "static_rule"
    rule: StaticRuleKind
    ok: bool | None
    detail: str


class CodeRef(_Camel):
    kind: Literal["code"] = "code"
    file: str
    line: int


EvidenceRef = Annotated[TestGroupRef | StaticRuleRef | CodeRef, Field(discriminator="kind")]


class CriterionResult(_Camel):
    code: str
    title: str
    evidence: EvidenceType
    weight: float
    threshold: float
    outcome_codes: list[str]
    levels: list[str]
    score: float | None
    passed: bool | None
    ai_level: int | None
    ai_comment: str | None
    evidence_refs: list[EvidenceRef]


class ReviewSummary(_Camel):
    status: Literal["done", "skipped", "failed"]
    reason: (
        Literal[
            "not_allowed",
            "disabled",
            "no_targets",
            "invalid_output",
            "provider_unavailable",
            "interrupted",
            "no_room_for_code",
            "internal_error",
        ]
        | None
    )
    dropped_comments: int
    model: str | None
    trace_id: str | None
    lines_sent: int | None = None
    lines_total: int | None = None


class OutcomeRow(_Camel):
    level: Literal["assignment", "course"]
    code: str
    attainment: float | None
    met: bool | None


class OutcomeResultView(AssessmentResultView):
    """Kết quả của `mode = "assessment"`; lúc chuyển sang `ai-worker` chỉ mới có `static`."""

    mode: Literal["assessment"]
    static: StaticResult | None = None
    criteria: list[CriterionResult] = []
    review: ReviewSummary | None = None
    outcomes: list[OutcomeRow] = []
    outcome_defs: list[OutcomeSnapshot] = []
    outcome_threshold: float | None = None
    suggestions: list[str] = []
