"""File config của lệnh chấm thư mục bài (m6k Task 1)."""

import json
import re
from collections.abc import Callable
from pathlib import Path

import pytest

from evaluation.assessment_config import ConfigError, load_local_config
from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.sample_assignment import (
    REFERENCE_SOLUTION,
    SAMPLE_COMPILE,
    SAMPLE_DRIVER_COMPILE,
    SAMPLE_RULES,
    SAMPLE_SUBMIT_FILES,
    SPEC_PATH,
)
from runner.models import AssessmentRequest, TestsConfig, check_assessment_request

CONFIG = FIXTURES_DIR / "sample-spec" / "assessment" / "config.json"
FILES = {"charging.cpp": REFERENCE_SOLUTION.read_bytes()}


def write_config(folder: Path, change: Callable[[dict], None] = lambda _: None) -> Path:
    """Bản sao của config mẫu ở thư mục khác, trỏ tới fixture bằng đường dẫn tuyệt đối."""
    data = json.loads(CONFIG.read_text("utf-8"))
    data["starterDir"] = str((CONFIG.parent / data["starterDir"]).resolve())
    for group in data["groups"]:
        group["directory"] = str((CONFIG.parent / group["directory"]).resolve())
    change(data)
    path = folder / "config.json"
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return path


def test_sample_config_loads() -> None:
    config = load_local_config(CONFIG)
    assert [item.code for item in config.criteria] == ["T1", "S1", "R1", "R2", "R3"]
    assert [(g.name, g.visibility, g.kind) for g in config.groups] == [
        ("public-io", "public", "io"),
        ("public-driver", "public", "driver"),
        ("hidden-io", "hidden", "io"),
    ]
    assert list(config.submit_files) == SAMPLE_SUBMIT_FILES
    assert config.compile_command == SAMPLE_COMPILE
    assert config.rules == SAMPLE_RULES
    assert config.outcome_threshold == 0.6
    assert {item.threshold for item in config.criteria} == {0.5}

    # Mã và mô tả chuẩn đầu ra đúng như mục 1 của đề.
    spec = re.findall(r"^- \*\*(CĐR\d)\.\*\* (.+)$", SPEC_PATH.read_text("utf-8"), re.MULTILINE)
    assert [(item.code, item.description) for item in config.outcomes] == spec
    assert {code for item in config.criteria for code in item.outcome_codes} == dict(spec).keys()


def test_check_input_is_a_valid_m5_request() -> None:
    config = load_local_config(CONFIG)
    inp = config.check_input(FILES, label="ref-a", review_allowed=True)
    request = AssessmentRequest.model_validate(inp.request.model_dump(by_alias=True))
    check_assessment_request(request)
    assert request.mode == "assessment"
    assert request.llm_review_allowed is True
    assert request.redacted_lines == {}
    assert re.fullmatch(r"[0-9a-f]{32}", request.student_ref)
    assert inp.submitted == FILES
    assert "charging.h" in inp.starter
    assert [group.snapshot for group in inp.groups] == request.test_groups
    assert all(group.files.cases for group in inp.groups)

    # Tiêu chí `tests` trỏ tới đúng id của ba nhóm.
    tests = request.criteria[0].config
    assert isinstance(tests, TestsConfig)
    assert tests.groups == [group.group_id for group in request.test_groups]

    again = load_local_config(CONFIG).check_input(FILES, label="ref-a", review_allowed=True)
    assert again.request == inp.request
    other = config.check_input(FILES, label="ref-b", review_allowed=False).request
    assert other.submission_id != request.submission_id
    assert other.student_ref != request.student_ref
    assert other.llm_review_allowed is False


@pytest.mark.parametrize("field", ["starterDir", "groups"])
@pytest.mark.parametrize("target", ["../../../etc", "/etc"])
def test_group_path_must_stay_inside(tmp_path: Path, field: str, target: str) -> None:
    def change(data: dict) -> None:
        if field == "groups":
            data["groups"][0]["directory"] = target
        else:
            data["starterDir"] = target

    with pytest.raises(ConfigError, match=re.escape(target)):
        load_local_config(write_config(tmp_path, change))


def test_paths_next_to_the_config_are_allowed(tmp_path: Path) -> None:
    case = tmp_path / "tests" / "cases" / "one"
    case.mkdir(parents=True)
    (case / "expected").write_bytes(b"1\n")

    def change(data: dict) -> None:
        data["groups"][0]["directory"] = "tests"

    config = load_local_config(write_config(tmp_path, change))
    inp = config.check_input(FILES, label="ref-a", review_allowed=False)
    assert [item.name for item in inp.groups[0].files.cases] == ["one"]


def test_each_group_keeps_its_compile_command() -> None:
    commands = {group.name: group.compile_command for group in load_local_config(CONFIG).groups}
    assert commands == {
        "public-io": SAMPLE_COMPILE,
        "public-driver": SAMPLE_DRIVER_COMPILE,
        "hidden-io": SAMPLE_COMPILE,
    }


def test_unknown_outcome_code_is_rejected(tmp_path: Path) -> None:
    def change(data: dict) -> None:
        data["criteria"][1]["outcomeCodes"] = ["CĐR9"]

    with pytest.raises(ConfigError, match="S1 nối với chuẩn đầu ra không có"):
        load_local_config(write_config(tmp_path, change))


def test_unknown_group_is_rejected(tmp_path: Path) -> None:
    def change(data: dict) -> None:
        data["criteria"][0]["config"]["groups"].append("stress-io")

    with pytest.raises(ConfigError, match="T1.*stress-io"):
        load_local_config(write_config(tmp_path, change))


def _duplicate_group(data: dict) -> None:
    data["groups"][1]["id"] = data["groups"][0]["id"]


def _duplicate_criterion(data: dict) -> None:
    data["criteria"][1]["code"] = "T1"


def _bad_threshold(data: dict) -> None:
    data["criteria"][0]["threshold"] = 2


def _unknown_key(data: dict) -> None:
    data["specSections"] = []


def _empty_group(data: dict) -> None:
    data["groups"][0]["directory"] = "missing"


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (_duplicate_group, "public-io"),
        (_duplicate_criterion, "criteria"),
        (_bad_threshold, "threshold"),
        (_unknown_key, "specSections"),
        (_empty_group, "missing"),
    ],
)
def test_bad_config_is_a_config_error(
    tmp_path: Path, change: Callable[[dict], None], message: str
) -> None:
    with pytest.raises(ConfigError, match=message):
        load_local_config(write_config(tmp_path, change))


def test_unreadable_config_is_a_config_error(tmp_path: Path) -> None:
    with pytest.raises(ConfigError, match="none.json"):
        load_local_config(tmp_path / "none.json")
    broken = tmp_path / "broken.json"
    broken.write_text("{", encoding="utf-8")
    with pytest.raises(ConfigError, match="broken.json"):
        load_local_config(broken)


def test_sha256_changes_with_content(tmp_path: Path) -> None:
    before = load_local_config(write_config(tmp_path)).sha256
    assert re.fullmatch(r"[0-9a-f]{64}", before)
    assert load_local_config(write_config(tmp_path)).sha256 == before

    def change(data: dict) -> None:
        data["outcomeThreshold"] = 0.7

    assert load_local_config(write_config(tmp_path, change)).sha256 != before


def test_sha256_covers_tests_and_starter(tmp_path: Path) -> None:
    case = tmp_path / "tests" / "cases" / "one"
    case.mkdir(parents=True)
    (case / "expected").write_bytes(b"1\n")
    (tmp_path / "starter").mkdir()
    (tmp_path / "starter" / "charging.h").write_bytes(b"int f();\n")

    def change(data: dict) -> None:
        data["groups"][0]["directory"] = "tests"
        data["starterDir"] = "starter"

    path = write_config(tmp_path, change)
    loaded = load_local_config(path)
    seen = {loaded.sha256}
    (case / "expected").write_bytes(b"2\n")
    seen.add(load_local_config(path).sha256)
    (tmp_path / "starter" / "charging.h").write_bytes(b"int g();\n")
    seen.add(load_local_config(path).sha256)
    assert len(seen) == 3

    # Bản đã nạp không đọc lại đĩa.
    inp = loaded.check_input(FILES, label="ref-a", review_allowed=False)
    assert inp.starter["charging.h"] == b"int f();\n"
    assert inp.groups[0].files.cases[0].expected == b"1\n"


def test_sample_policy_names_the_functions_students_write() -> None:
    policy = load_local_config(CONFIG).policy
    assert policy is not None
    header = (FIXTURES_DIR / "sample-starter" / "charging.h").read_text("utf-8")
    declared = re.findall(r"^[\w:]+ (\w+)\(", header, re.MULTILINE)
    assert len(declared) == 6
    assert policy.protected_identifiers == declared
    inp = load_local_config(CONFIG).check_input(FILES, label="ref-a", review_allowed=True)
    assert inp.request.policy == policy


def test_policy_is_optional_and_checked(tmp_path: Path) -> None:
    config = load_local_config(write_config(tmp_path, lambda data: data.pop("policy")))
    assert config.policy is None

    def bad(data: dict) -> None:
        data["policy"]["protectedIdentifiers"] = ["not a name"]

    with pytest.raises(ConfigError, match="policy"):
        load_local_config(write_config(tmp_path, bad))


def test_too_many_cases_are_rejected_like_in_the_worker(tmp_path: Path) -> None:
    for number in range(150):
        case = tmp_path / "tests" / "cases" / f"c{number}"
        case.mkdir(parents=True)
        (case / "expected").write_bytes(b"1\n")

    def change(data: dict) -> None:
        data["groups"][0]["directory"] = data["groups"][2]["directory"] = "tests"

    with pytest.raises(ConfigError, match="200"):
        load_local_config(write_config(tmp_path, change))


def test_oversized_file_is_named_not_read(tmp_path: Path) -> None:
    files = {"charging.cpp": b"x" * 11}
    config = load_local_config(CONFIG)
    inp = config.check_input(files, label="a", review_allowed=False, max_file_bytes=10)
    assert (dict(inp.submitted), inp.oversized) == ({}, frozenset({"charging.cpp"}))
    inp = config.check_input(files, label="a", review_allowed=False, max_file_bytes=11)
    assert (dict(inp.submitted), inp.oversized) == (files, frozenset())
