"""Tiêu chí xong của M4 (spec mục 17) trên Docker thật: lỗi cài sẵn bị bắt đúng, tấn công không lọt."""

import pytest

from evaluation.fixture_zips import FIXTURES_DIR, STARTER_DIR
from evaluation.m4_bench import (
    FAULT_LABELS,
    MAX_LOG_BYTES,
    attack_check_input,
    fault_stats,
    predicted_labels,
    run_attack_suite,
    run_fault_suite,
)
from evaluation.sample_assignment import REFERENCE_SOLUTION, sample_check_input
from runner.docker_sandbox import DockerSandbox
from runner.models import AssessmentResultView
from runner.pipeline import CheckInput, run_self_check
from runner.settings import check_config, load_sandbox_settings

pytestmark = pytest.mark.sandbox

CFG = check_config(load_sandbox_settings())


def check(sandbox: DockerSandbox, inp: CheckInput) -> AssessmentResultView:
    return run_self_check(inp, sandbox, CFG, lambda _stage: None)


def assert_reference_passes(sandbox: DockerSandbox) -> None:
    result = check(sandbox, sample_check_input(REFERENCE_SOLUTION.read_bytes()))
    assert result.compile.log == ""
    cases = [case for group in result.tests.groups for case in group.cases]
    assert [(case.name, case.verdict) for case in cases if case.verdict != "passed"] == []
    assert len(cases) == 7
    assert result.tests.memory.detected is False
    assert result.summary.memory_clean is True
    assert predicted_labels(result) == set()


def test_reference_passes_public_tests(live_sandbox):
    assert_reference_passes(live_sandbox)


def test_starter_stub_compiles_but_is_not_a_solution(live_sandbox):
    result = check(live_sandbox, sample_check_input((STARTER_DIR / "charging.cpp").read_bytes()))
    assert result.compile.ok, result.compile.log
    assert "wrong_output" in predicted_labels(result)


def test_fault_suite_caught(live_sandbox):
    outcomes = run_fault_suite(live_sandbox, CFG, FIXTURES_DIR)
    assert [item for item in outcomes if not item.caught] == []
    stats = fault_stats(outcomes)
    assert [(s.label, s.precision, s.recall) for s in stats] == [
        (label, 1.0, 1.0) for label in FAULT_LABELS
    ]


def test_attacks_blocked(live_sandbox):
    outcomes = run_attack_suite(
        live_sandbox, CFG, FIXTURES_DIR, leftovers=live_sandbox.cleanup_leftovers
    )
    assert [item for item in outcomes if not item.blocked] == []
    # Sau cả bộ tấn công, sandbox vẫn chấm đúng một bài bình thường.
    assert_reference_passes(live_sandbox)


def test_error_flood_log_is_cut(live_sandbox):
    source = (FIXTURES_DIR / "sandbox-attacks" / "error-flood" / "prog.cpp").read_bytes()
    compiled = check(live_sandbox, attack_check_input(source, with_case=False)).compile
    assert compiled.log_truncated is True
    assert 0 < len(compiled.log.encode("utf-8")) <= MAX_LOG_BYTES == 8192
