"""Config cục bộ của một lượt chấm thư mục bài: file JSON và các thư mục test, file khung trên đĩa.

Không cần MongoDB hay NestJS: mọi id trong request đều giả và tất định.
"""

import hashlib
import json
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel, ConfigDict, ValidationError
from pydantic.alias_generators import to_camel

from evaluation.fixture_zips import FIXTURES_DIR, zip_dir
from runner.archive import (
    MAX_JOB_CASES,
    MAX_JOB_UNCOMPRESSED_BYTES,
    GroupFiles,
    LayoutError,
    ZipLimits,
    ZipRejected,
    load_starter,
    load_test_group,
    safe_unzip,
)
from runner.models import (
    AssessmentRequest,
    CheckRules,
    CompareMode,
    CriterionSnapshot,
    GroupKind,
    OutcomeSnapshot,
    ReviewPolicy,
    StarterRef,
    SubmittedFile,
    TestGroupSnapshot,
    Visibility,
    check_assessment_request,
)
from runner.pipeline import CheckInput, GroupInput

# Trần của NestJS cho một file nộp, cũng là trần của `SubmittedFile.size`.
_MAX_UPLOAD_BYTES = 10_485_760


class ConfigError(ValueError):
    """File config không đọc được hoặc không dùng được."""


@dataclass(frozen=True)
class LocalGroup:
    id: str
    name: str
    visibility: Visibility
    kind: GroupKind
    compare: CompareMode
    compile_command: str
    files: GroupFiles


@dataclass(frozen=True)
class LocalAssessmentConfig:
    """`sha256` tính trên cả file config, test và file khung; mọi thứ đã nằm trong bộ nhớ."""

    sha256: str
    submit_files: tuple[str, ...]
    criteria: tuple[CriterionSnapshot, ...]
    outcomes: tuple[OutcomeSnapshot, ...]
    outcome_threshold: float
    compile_command: str
    rules: CheckRules
    policy: ReviewPolicy | None
    starter: Mapping[str, bytes]
    groups: tuple[LocalGroup, ...]

    def check_input(
        self,
        files: Mapping[str, bytes],
        *,
        label: str,
        review_allowed: bool,
        max_file_bytes: int | None = None,
    ) -> CheckInput:
        """File quá `max_file_bytes` chỉ được nêu tên trong `oversized`, như `runner/worker.py`."""
        oversized = frozenset(
            name
            for name, data in files.items()
            if max_file_bytes is not None and len(data) > max_file_bytes
        )
        groups = [
            GroupInput(
                snapshot=TestGroupSnapshot(
                    group_id=group.id,
                    name=group.name,
                    visibility=group.visibility,
                    kind=group.kind,
                    compile_command=group.compile_command,
                    compare=group.compare,
                    storage_id=_fake_id("group-zip", group.id),
                ),
                files=group.files,
            )
            for group in self.groups
        ]
        request = AssessmentRequest(
            submission_id=_fake_id("submission", label),
            assignment_id=_fake_id("assignment"),
            mode="assessment",
            student_ref=hashlib.sha256(label.encode()).hexdigest()[:32],
            files=[
                SubmittedFile(
                    name=name,
                    storage_id=_fake_id("file", label, name),
                    sha256=hashlib.sha256(data).hexdigest(),
                    size=min(len(data), _MAX_UPLOAD_BYTES),
                )
                for name, data in files.items()
            ],
            starter=StarterRef(storage_id=_fake_id("starter"), filename="initial.zip"),
            compile_command=self.compile_command,
            submit_files=list(self.submit_files),
            rules=self.rules,
            test_groups=[group.snapshot for group in groups],
            llm_review_allowed=review_allowed,
            criteria=list(self.criteria),
            outcomes=list(self.outcomes),
            outcome_threshold=self.outcome_threshold,
            **({} if self.policy is None else {"policy": self.policy}),
        )
        return CheckInput(
            request=request,
            submitted={name: data for name, data in files.items() if name not in oversized},
            starter=self.starter,
            groups=groups,
            oversized=oversized,
        )


class _FileModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, extra="forbid")


class _GroupEntry(_FileModel):
    id: str
    name: str
    visibility: Visibility
    kind: GroupKind
    compare: CompareMode
    compile_command: str
    directory: str


class _ConfigFile(_FileModel):
    """`criteria` để thô: `config.groups` còn là tên ngắn, chưa phải id mà model M5 nhận."""

    compile_command: str
    submit_files: list[str]
    rules: CheckRules
    starter_dir: str
    groups: list[_GroupEntry]
    criteria: list[dict]
    outcomes: list[OutcomeSnapshot]
    outcome_threshold: float
    policy: ReviewPolicy | None = None


def load_local_config(path: Path) -> LocalAssessmentConfig:
    """Nạp luôn test và file khung, qua đúng đường zip của bài thật.

    Config hỏng thì hỏng trước bài đầu tiên; sửa đĩa lúc đang chấm không đổi được gì.
    """
    try:
        data = path.read_bytes()
        entry = _ConfigFile.model_validate(json.loads(data))
        base = path.resolve().parent
        ids = _group_ids(entry.groups)
        starter = _unzipped(_inside(base, entry.starter_dir))
        tests = [_unzipped(_inside(base, group.directory)) for group in entry.groups]
        if sum(len(item) for files in tests for item in files.values()) > (
            MAX_JOB_UNCOMPRESSED_BYTES
        ):
            raise ConfigError(f"cộng mọi nhóm test vượt {MAX_JOB_UNCOMPRESSED_BYTES} byte")
        config = LocalAssessmentConfig(
            sha256=_digest(data, starter, *tests),
            submit_files=tuple(entry.submit_files),
            criteria=tuple(_criterion(item, ids) for item in entry.criteria),
            outcomes=tuple(entry.outcomes),
            outcome_threshold=entry.outcome_threshold,
            compile_command=entry.compile_command,
            rules=entry.rules,
            policy=entry.policy,
            starter=load_starter(starter),
            groups=tuple(
                LocalGroup(
                    id=ids[group.id],
                    name=group.name,
                    visibility=group.visibility,
                    kind=group.kind,
                    compare=group.compare,
                    compile_command=group.compile_command,
                    files=load_test_group(files, group.kind),
                )
                for group, files in zip(entry.groups, tests, strict=True)
            ),
        )
        if sum(len(group.files.cases) for group in config.groups) > MAX_JOB_CASES:
            raise ConfigError(f"cộng mọi nhóm test có quá {MAX_JOB_CASES} case")
        probe = config.check_input(
            dict.fromkeys(config.submit_files, b""), label="config", review_allowed=False
        )
        check_assessment_request(probe.request)
    except ValidationError as exc:
        problems = "; ".join(
            ".".join(str(part) for part in item["loc"]) + f": {item['msg']}"
            for item in exc.errors()
        )
        raise ConfigError(f"{path}: {problems}") from exc
    except (OSError, ValueError, LayoutError, ZipRejected) as exc:
        raise ConfigError(f"{path}: {exc}") from exc
    return config


def _group_ids(groups: list[_GroupEntry]) -> dict[str, str]:
    ids = {group.id: _fake_id("group", group.id) for group in groups}
    if len(ids) != len(groups):
        names = [group.id for group in groups]
        repeated = sorted({name for name in names if names.count(name) > 1})
        raise ConfigError(f"nhóm test bị trùng id: {', '.join(repeated)}")
    return ids


def _criterion(item: dict, ids: Mapping[str, str]) -> CriterionSnapshot:
    config = item.get("config")
    if item.get("evidence") == "tests" and isinstance(config, dict):
        names = config.get("groups") or []
        if unknown := [name for name in names if name not in ids]:
            raise ConfigError(f"Tiêu chí {item.get('code')} dùng nhóm test không có: {unknown}")
        item = {**item, "config": {**config, "groups": [ids[name] for name in names]}}
    return CriterionSnapshot.model_validate(item)


def _inside(base: Path, value: str) -> Path:
    directory = (base / value).resolve()
    if not any(directory.is_relative_to(root) for root in (base, FIXTURES_DIR)):
        raise ConfigError(f"thư mục phải nằm cạnh file config hoặc trong {FIXTURES_DIR}: {value}")
    return directory


def _digest(config: bytes, *folders: Mapping[str, bytes]) -> str:
    """Băm từng file theo tên, không băm file zip: bytes nén đổi theo bản zlib của máy."""
    parts = [hashlib.sha256(config).hexdigest()]
    for files in folders:
        parts.append("--")
        parts += [f"{name} {hashlib.sha256(files[name]).hexdigest()}" for name in sorted(files)]
    return hashlib.sha256("\n".join(parts).encode()).hexdigest()


def _unzipped(directory: Path) -> dict[str, bytes]:
    return safe_unzip(zip_dir(directory), ZipLimits())


def _fake_id(*parts: str) -> str:
    """24 ký tự hex như ObjectId, cùng đầu vào thì cùng id."""
    return "65f0c0ffee" + hashlib.sha256("/".join(parts).encode()).hexdigest()[:14]
