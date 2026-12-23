"""Đề mẫu `sample-ktlt-01` dưới dạng đầu vào của `run_self_check`; quy định lấy từ `spec.md`."""

import hashlib
from pathlib import Path

from evaluation.fixture_zips import (
    FIXTURES_DIR,
    PUBLIC_DRIVER_DIR,
    PUBLIC_IO_DIR,
    STARTER_DIR,
    zip_dir,
)
from runner.archive import ZipLimits, load_starter, load_test_group, safe_unzip
from runner.models import (
    AssessmentRequest,
    CheckRules,
    GroupKind,
    StarterRef,
    SubmittedFile,
    TestGroupSnapshot,
)
from runner.pipeline import CheckInput, GroupInput

SPEC_PATH = FIXTURES_DIR / "sample-spec" / "spec.md"
REFERENCE_SOLUTION = FIXTURES_DIR / "sample-solutions" / "reference" / "charging.cpp"

# Mục 5.2, 5.1 và 5.3 của đề.
SAMPLE_COMPILE = "g++ -std=c++17 -Wall -Wextra -O2 -o charging main.cpp charging.cpp"
SAMPLE_DRIVER_COMPILE = "g++ -std=c++17 -Wall -Wextra -O2 -o driver driver.cpp charging.cpp"
SAMPLE_SUBMIT_FILES = ["charging.cpp"]
SAMPLE_RULES = CheckRules(
    allowed_includes=[
        "<iostream>",
        "<fstream>",
        "<string>",
        "<cmath>",
        "<iomanip>",
        '"charging.h"',
    ],
    banned_patterns=["rule:no_main", "rule:no_output"],
)


def sample_check_input(solution: bytes, *, include_driver: bool = True) -> CheckInput:
    """Nội dung đi qua đúng đường zip của bài thật; mọi id đều giả."""
    groups = [_group(1, "Ví dụ trong đề", "io", SAMPLE_COMPILE, PUBLIC_IO_DIR)]
    if include_driver:
        groups.append(_group(2, "Từng hàm", "driver", SAMPLE_DRIVER_COMPILE, PUBLIC_DRIVER_DIR))
    name = SAMPLE_SUBMIT_FILES[0]
    request = AssessmentRequest(
        submission_id=_fake_id("a", 1),
        assignment_id=_fake_id("b", 1),
        mode="self_check",
        student_ref="sample-solution",
        files=[
            SubmittedFile(
                name=name,
                storage_id=_fake_id("c", 1),
                sha256=hashlib.sha256(solution).hexdigest(),
                size=len(solution),
            )
        ],
        starter=StarterRef(storage_id=_fake_id("d", 1), filename="initial.zip"),
        compile_command=SAMPLE_COMPILE,
        submit_files=SAMPLE_SUBMIT_FILES,
        rules=SAMPLE_RULES,
        test_groups=[group.snapshot for group in groups],
    )
    return CheckInput(
        request=request,
        submitted={name: solution},
        starter=load_starter(safe_unzip(zip_dir(STARTER_DIR), ZipLimits())),
        groups=groups,
    )


def _group(
    number: int, name: str, kind: GroupKind, compile_command: str, directory: Path
) -> GroupInput:
    return GroupInput(
        snapshot=TestGroupSnapshot(
            group_id=_fake_id("e", number),
            name=name,
            visibility="public",
            kind=kind,
            compile_command=compile_command,
            compare="trim",
            storage_id=_fake_id("f", number),
        ),
        files=load_test_group(safe_unzip(zip_dir(directory), ZipLimits()), kind),
    )


def _fake_id(kind: str, number: int) -> str:
    return f"65f0c0ffee000000000{kind}{number:04d}"
