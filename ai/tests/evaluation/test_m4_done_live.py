"""Tiêu chí xong của M4 (spec mục 17) trên Docker thật: lỗi cài sẵn bị bắt đúng, tấn công không lọt."""

import json

import pytest
from docker.models.containers import Container

from evaluation.fixture_zips import FIXTURES_DIR, STARTER_DIR
from evaluation.m4_bench import (
    FAULT_LABELS,
    MAX_LOG_BYTES,
    attack_check_input,
    attack_config,
    fault_stats,
    predicted_labels,
    run_attack_suite,
    run_fault_suite,
)
from evaluation.sample_assignment import REFERENCE_SOLUTION, sample_check_input
from runner.docker_sandbox import DockerSandbox
from runner.models import AssessmentResultView
from runner.pipeline import CheckConfig, CheckInput, run_self_check
from runner.settings import check_config, load_sandbox_settings

pytestmark = pytest.mark.sandbox

# Byte 0x01 nằm trong log JSON dưới dạng \\u0001.
JSON_BYTES_PER_FLOOD_BYTE = 6

CFG = check_config(load_sandbox_settings())


def check(sandbox: DockerSandbox, inp: CheckInput, cfg: CheckConfig = CFG) -> AssessmentResultView:
    return run_self_check(inp, sandbox, cfg, lambda _stage: None)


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


def test_procfd_flood_is_bounded_by_the_docker_log_cap(live_sandbox, monkeypatch):
    """Đo thẳng log mà daemon còn giữ, ngay trước khi container bị xoá."""
    stored: list[tuple[int, int]] = []
    remove = Container.remove

    def measuring_remove(container: Container, **options: object) -> None:
        if container.attrs["Path"] == "/bin/sh" and "/work/b0/prog" in container.attrs["Args"]:
            log_config = container.attrs["HostConfig"]["LogConfig"]["Config"]
            cap = int(log_config.get("max-size", "0m").removesuffix("m")) * 1024 * 1024
            escaped = sum(
                len(chunk) for chunk in container.logs(stdout=True, stderr=False, stream=True)
            )
            stored.append((escaped * JSON_BYTES_PER_FLOOD_BYTE, cap))
        remove(container, **options)

    monkeypatch.setattr(Container, "remove", measuring_remove)
    attacks = FIXTURES_DIR / "sandbox-attacks"
    manifest = json.loads((attacks / "manifest.json").read_text("utf-8"))
    [entry] = [item for item in manifest if item["id"] == "procfd-flood"]
    source = (attacks / "procfd-flood" / "prog.cpp").read_bytes()
    result = check(
        live_sandbox, attack_check_input(source, with_case=True), attack_config(CFG, entry)
    )

    case = result.tests.groups[0].cases[0]
    assert case.stderr == "flood complete\n"
    assert case.verdict == "output_limit"
    [(log_bytes, cap)] = stored
    assert 0 < log_bytes <= cap


def test_error_flood_log_is_cut(live_sandbox):
    source = (FIXTURES_DIR / "sandbox-attacks" / "error-flood" / "prog.cpp").read_bytes()
    compiled = check(live_sandbox, attack_check_input(source, with_case=False)).compile
    assert compiled.log_truncated is True
    assert 0 < len(compiled.log.encode("utf-8")) <= MAX_LOG_BYTES == 8192
