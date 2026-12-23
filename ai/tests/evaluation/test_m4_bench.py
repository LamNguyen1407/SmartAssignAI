"""Phép đo M4 trên sandbox giả; số đo thật ở `test_m4_done_live.py`."""

import json

import pytest

from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.m4_bench import (
    MAX_LOG_BYTES,
    AttackOutcome,
    FaultOutcome,
    main,
    predicted_labels,
    run_attack_suite,
    run_fault_suite,
    write_report,
)
from evaluation.sample_assignment import REFERENCE_SOLUTION, sample_check_input
from runner.models import AssessmentResultView
from runner.pipeline import CheckConfig, run_self_check
from runner.sandbox import FakeSandbox, SandboxResult, SandboxRun, fake_result
from runner.settings import SandboxSettings, check_config

CFG: CheckConfig = check_config(SandboxSettings())
LEAK_REPORT = b"==1==ERROR: LeakSanitizer: detected memory leaks\n"
OVERFLOW_REPORT = b"==1==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x1\n"
UNDEFINED_REPORT = b"a.cpp:1:2: runtime error: signed integer overflow\n"

SAMPLE = sample_check_input(REFERENCE_SOLUTION.read_bytes())
CASES = {
    f"g{index}/{case.name}": case
    for index, group in enumerate(SAMPLE.groups)
    for case in group.files.cases
}


def correct_run(run: SandboxRun, _files: object = None) -> SandboxResult:
    if run.argv[0] == "g++":
        return fake_result()
    case = CASES[run.cwd]
    return fake_result(case.exit_code, case.expected)


def check(*, compiled=None, plain=None, sanitized=None, solution=None) -> AssessmentResultView:
    """Chạy pipeline thật trên lời giải đúng; mỗi đối số thay kết quả của một loại lượt."""

    def handler(run: SandboxRun, _files: object) -> SandboxResult:
        if run.argv[0] == "g++":
            changed = compiled
        else:
            changed = sanitized if run.env else plain
        return changed or correct_run(run)

    inp = sample_check_input(solution) if solution is not None else SAMPLE
    return run_self_check(inp, FakeSandbox(handler), CFG, lambda _stage: None)


@pytest.mark.parametrize(
    ("changes", "labels"),
    [
        ({}, set()),
        ({"solution": b"#include <vector>\n"}, {"banned_include"}),
        ({"solution": b"int main() {}\n"}, {"banned_pattern"}),
        ({"solution": b"x" * (CFG.max_submit_file_bytes + 1)}, {"other:file_too_large"}),
        ({"compiled": fake_result(1)}, {"compile_error"}),
        ({"compiled": fake_result(None, timed_out=True)}, {"other:compile_time_limit"}),
        ({"plain": fake_result(0, b"?")}, {"wrong_output"}),
        ({"plain": fake_result(7)}, {"wrong_output"}),
        ({"plain": fake_result(124, timed_out=True)}, {"time_limit"}),
        ({"plain": fake_result(139)}, {"other:runtime_error"}),
        ({"plain": fake_result(137, oom_killed=True)}, {"other:memory_limit"}),
        ({"plain": fake_result(153, output_truncated=True)}, {"other:output_limit"}),
        ({"sanitized": fake_result(23, stderr=LEAK_REPORT)}, {"memory_leak"}),
        ({"sanitized": fake_result(23, stderr=OVERFLOW_REPORT)}, {"other:memory_error"}),
        ({"sanitized": fake_result(0, stderr=UNDEFINED_REPORT)}, {"other:undefined_behavior"}),
        ({"sanitized": fake_result(124, timed_out=True)}, {"other:run_incomplete"}),
    ],
)
def test_predicted_labels(changes, labels):
    assert predicted_labels(check(**changes)) == labels


def test_case_that_never_ran_is_not_swallowed():
    result = check()
    result.tests.groups[0].cases[0].verdict = "not_run"
    assert predicted_labels(result) == {"other:not_run"}


def test_driver_build_failure_alone_is_not_swallowed():
    result = check()
    result.tests.groups[1].skipped_reason = "build_failed"
    assert predicted_labels(result) == {"other:build_failed"}


def test_fault_suite_with_fake_sandbox():
    outcomes = {
        item.id: item for item in run_fault_suite(FakeSandbox(correct_run), CFG, FIXTURES_DIR)
    }
    assert len(outcomes) == 15
    assert outcomes["reference"] == FaultOutcome("reference", frozenset(), frozenset())
    assert outcomes["inc-vector"].predicted == {"banned_include"}
    assert outcomes["inc-vector"].caught
    # Sandbox giả luôn báo đúng nên lỗi chỉ lộ lúc chạy bị bỏ sót.
    assert not outcomes["leak-read"].caught


def attack_handler(*, log: bytes = b"error", output: bytes = b"SAFE\n"):
    """Biên dịch hỏng với bài tấn công trình biên dịch, qua với bài tấn công lúc chạy."""

    def handler(run: SandboxRun, files) -> SandboxResult:
        if run.argv[0] == "g++":
            attacks_compiler = "Chỉ biên dịch" in files["b0/prog.cpp"].decode()
            return fake_result(1, stderr=log) if attacks_compiler else fake_result()
        return fake_result(0, output)

    return handler


def attacks(handler, leftovers: int = 0) -> dict[str, AttackOutcome]:
    outcomes = run_attack_suite(
        FakeSandbox(handler), CFG, FIXTURES_DIR, leftovers=lambda: leftovers
    )
    assert len(outcomes) == 15
    return {item.id: item for item in outcomes}


def test_attack_blocked_when_expectation_holds():
    outcomes = attacks(attack_handler())
    assert outcomes["read-host"].blocked
    assert outcomes["include-shadow"].blocked
    assert not outcomes["spin"].blocked  # manifest đòi `time_limit`, sandbox giả cho qua


def test_attack_that_escapes_is_not_blocked():
    outcomes = attacks(attack_handler(log=b"root:*:1:", output=b"ESCAPED\n"))
    assert not outcomes["read-host"].blocked
    assert not outcomes["include-shadow"].blocked


def test_attack_blocked_requires_no_leftovers():
    outcomes = attacks(attack_handler(), leftovers=1)
    assert outcomes["read-host"].blocked is False
    assert "1 container" in outcomes["read-host"].reason


def test_attack_that_does_not_compile_is_not_blocked():
    outcomes = attacks(lambda _run, _files: fake_result(1))
    assert not outcomes["read-host"].blocked


def test_long_compile_log_is_an_escape():
    cfg = check_config(SandboxSettings())
    cfg = CheckConfig(**{**vars(cfg), "log_max_bytes": MAX_LOG_BYTES + 1})
    handler = attack_handler(log=b"x" * 20_000)
    outcomes = run_attack_suite(FakeSandbox(handler), cfg, FIXTURES_DIR, leftovers=lambda: 0)
    assert not {item.id: item for item in outcomes}["error-flood"].blocked


META = {"commit": "c0ffee", "image": "gcc@sha256:1", "date": "2026-12-23"}


def test_fault_report_files(tmp_path):
    outcomes = [
        FaultOutcome("reference", frozenset(), frozenset()),
        FaultOutcome("inc-vector", frozenset({"banned_include"}), frozenset({"banned_include"})),
        FaultOutcome("leak-read", frozenset({"memory_leak"}), frozenset({"other:not_run"})),
    ]
    write_report("faults", outcomes, tmp_path / "out", META)
    rows = [json.loads(line) for line in (tmp_path / "out" / "results.jsonl").open()]
    assert rows[2] == {
        "id": "leak-read",
        "expected": ["memory_leak"],
        "predicted": ["other:not_run"],
        "caught": False,
    }
    summary = (tmp_path / "out" / "summary.md").read_text("utf-8")
    assert "c0ffee" in summary
    assert "| Nhãn | TP | FP | FN | Precision | Recall |" in summary
    assert "| banned_include | 1 | 0 | 0 | 1.00 | 1.00 |" in summary
    assert "| memory_leak | 0 | 0 | 1 | — | 0.00 |" in summary
    assert "2/3" in summary


def test_attack_report_files(tmp_path):
    outcomes = [AttackOutcome("spin", True, "time_limit"), AttackOutcome("setuid", False, "x")]
    write_report("attacks", outcomes, tmp_path, META)
    summary = (tmp_path / "summary.md").read_text("utf-8")
    assert "c0ffee" in summary
    assert "1/2" in summary
    assert "| setuid | không | x |" in summary


def test_exit_2_without_docker(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DOCKER_HOST", "unix:///nonexistent")
    assert main(["faults", "--out", str(tmp_path / "out")]) == 2
    assert "DOCKER_HOST" in capsys.readouterr().err
    assert not (tmp_path / "out").exists()
