"""Đề mẫu đầy đủ: bố cục và quy định; biên dịch và chạy thật nằm ở test mang marker `sandbox`."""

import re
import shutil

import pytest

from evaluation.fixture_zips import (
    HIDDEN_IO_DIR,
    PUBLIC_DRIVER_DIR,
    PUBLIC_IO_DIR,
    STARTER_DIR,
    main,
    zip_dir,
)
from evaluation.sample_assignment import (
    REFERENCE_SOLUTION,
    SAMPLE_DRIVER_COMPILE,
    SAMPLE_RULES,
    SAMPLE_SUBMIT_FILES,
    SPEC_PATH,
    sample_check_input,
)
from runner.archive import GroupFiles, ZipLimits, load_starter, load_test_group, safe_unzip
from runner.models import AssessmentRequest
from runner.rules import check_rules


def load_group(path, kind) -> GroupFiles:
    return load_test_group(safe_unzip(zip_dir(path), ZipLimits()), kind)


def spec_block(heading: str, language: str) -> bytes:
    section = SPEC_PATH.read_text("utf-8").split(f"\n{heading}", 1)[1]
    block = re.search(rf"^```{language}\n(.*?)^```$", section, re.MULTILINE | re.DOTALL)
    assert block is not None
    return block[1].encode("utf-8")


def test_header_matches_spec():
    assert (STARTER_DIR / "charging.h").read_bytes() == spec_block("### 4.2.", "cpp")


def test_sample_log_matches_spec():
    log = (STARTER_DIR / "sessions.txt").read_bytes()
    assert log == spec_block("### 3.3.", "text")
    sample = PUBLIC_IO_DIR / "cases" / "sample"
    assert (sample / "input.txt").read_bytes() == log
    assert (sample / "expected").read_bytes() == (STARTER_DIR / "expected_output.txt").read_bytes()


def test_zip_dir_deterministic():
    assert zip_dir(PUBLIC_IO_DIR) == zip_dir(PUBLIC_IO_DIR)


def test_zip_command_writes_the_three_archives(tmp_path):
    assert main(["--out", str(tmp_path / "zips")]) == 0
    written = {path.name: path.read_bytes() for path in (tmp_path / "zips").iterdir()}
    assert written == {
        "initial.zip": zip_dir(STARTER_DIR),
        "public-io.zip": zip_dir(PUBLIC_IO_DIR),
        "public-driver.zip": zip_dir(PUBLIC_DRIVER_DIR),
    }


def test_public_io_layout():
    cases = {case.name: case for case in load_group(PUBLIC_IO_DIR, "io").cases}
    assert sorted(cases) == ["edge-lines", "missing-file", "sample", "usage"]
    assert cases["usage"].exit_code == 1
    assert cases["usage"].args == ()
    assert cases["missing-file"].exit_code == 2
    assert cases["missing-file"].args[0] not in cases["missing-file"].inputs
    assert cases["sample"].args == ("input.txt",)


def test_edge_lines_cover_spec_section_4_4():
    log = (PUBLIC_IO_DIR / "cases" / "edge-lines" / "input.txt").read_bytes()
    for wanted in (b"\r\n", b"\n\r\n", b"\n\n", b";24:00;", b";17:00;", b";20:59;", b";0;"):
        assert wanted in log, wanted


def test_public_driver_layout():
    group = load_group(PUBLIC_DRIVER_DIR, "driver")
    assert [case.name for case in group.cases] == ["average", "fee", "normalize"]
    assert "driver.cpp" in group.sources


def test_hidden_io_layout():
    cases = load_group(HIDDEN_IO_DIR, "io").cases
    assert [case.name for case in cases] == [
        "broken-line",
        "no-sessions",
        "peak-crossing",
        "plate-spaces",
    ]
    assert all(case.args == ("input.txt",) and case.exit_code == 0 for case in cases)


def test_starter_layout():
    starter = load_starter(safe_unzip(zip_dir(STARTER_DIR), ZipLimits()))
    assert sorted(starter) == [
        "charging.cpp",
        "charging.h",
        "expected_output.txt",
        "main.cpp",
        "sessions.txt",
    ]


@pytest.mark.parametrize("path", [REFERENCE_SOLUTION, STARTER_DIR / "charging.cpp"])
def test_reference_and_stub_pass_rules(path):
    result = check_rules(
        {"charging.cpp": path.read_bytes()},
        SAMPLE_SUBMIT_FILES,
        SAMPLE_RULES,
        max_file_bytes=262_144,
    )
    assert result.ok, result.violations


def test_sample_input_validates():
    solution = REFERENCE_SOLUTION.read_bytes()
    inp = sample_check_input(solution)
    raw = inp.request.model_dump(by_alias=True, mode="json")
    assert AssessmentRequest.model_validate(raw) == inp.request
    assert inp.submitted == {"charging.cpp": solution}
    assert [group.snapshot.kind for group in inp.groups] == ["io", "driver"]
    assert inp.groups[1].snapshot.compile_command == SAMPLE_DRIVER_COMPILE

    without_driver = sample_check_input(solution, include_driver=False)
    assert [group.snapshot.kind for group in without_driver.groups] == ["io"]


def test_finder_files_do_not_reach_the_archive(tmp_path):
    folder = tmp_path / "group"
    shutil.copytree(PUBLIC_IO_DIR, folder)
    before = zip_dir(folder)
    (folder / ".DS_Store").write_bytes(b"\0\0\0\1Bud1")
    assert zip_dir(folder) == before
    (folder / ".extra").write_bytes(b"x")
    assert zip_dir(folder) != before
