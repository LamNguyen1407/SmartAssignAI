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
    StarterRef,
    SubmittedFile,
    TestGroupSnapshot,
    Visibility,
    check_assessment_request,
)
from runner.pipeline import CheckInput, GroupInput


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
    directory: Path


@dataclass(frozen=True)
class LocalAssessmentConfig:
    sha256: str
    submit_files: tuple[str, ...]
    criteria: tuple[CriterionSnapshot, ...]
    outcomes: tuple[OutcomeSnapshot, ...]
    outcome_threshold: float
    compile_command: str
    rules: CheckRules
    starter_dir: Path
    groups: tuple[LocalGroup, ...]

    def check_input(
        self, files: Mapping[str, bytes], *, label: str, review_allowed: bool
    ) -> CheckInput:
        """Test và file khung đi qua đúng đường zip của bài thật."""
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
                files=load_test_group(_unzipped(group.directory), group.kind),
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
                    size=len(data),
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
        )
        return CheckInput(
            request=request,
            submitted=dict(files),
            starter=load_starter(_unzipped(self.starter_dir)),
            groups=groups,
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


def load_local_config(path: Path) -> LocalAssessmentConfig:
    """Đọc và kiểm cả test, file khung: config hỏng thì hỏng trước bài đầu tiên."""
    try:
        data = path.read_bytes()
        entry = _ConfigFile.model_validate(json.loads(data))
        base = path.resolve().parent
        ids = _group_ids(entry.groups)
        config = LocalAssessmentConfig(
            sha256=hashlib.sha256(data).hexdigest(),
            submit_files=tuple(entry.submit_files),
            criteria=tuple(_criterion(item, ids) for item in entry.criteria),
            outcomes=tuple(entry.outcomes),
            outcome_threshold=entry.outcome_threshold,
            compile_command=entry.compile_command,
            rules=entry.rules,
            starter_dir=_inside(base, entry.starter_dir),
            groups=tuple(
                LocalGroup(
                    id=ids[group.id],
                    name=group.name,
                    visibility=group.visibility,
                    kind=group.kind,
                    compare=group.compare,
                    compile_command=group.compile_command,
                    directory=_inside(base, group.directory),
                )
                for group in entry.groups
            ),
        )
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


def _unzipped(directory: Path) -> dict[str, bytes]:
    return safe_unzip(zip_dir(directory), ZipLimits())


def _fake_id(*parts: str) -> str:
    """24 ký tự hex như ObjectId, cùng đầu vào thì cùng id."""
    return "65f0c0ffee" + hashlib.sha256("/".join(parts).encode()).hexdigest()[:14]
