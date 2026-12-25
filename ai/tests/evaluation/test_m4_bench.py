"""Phép đo M4 trên sandbox giả; số đo thật ở `test_m4_done_live.py`."""

import json
import re
import subprocess
from collections.abc import Mapping
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import pytest

from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.m4_bench import (
    MAX_LOG_BYTES,
    AttackOutcome,
    FaultOutcome,
    attack_config,
    commit_label,
    docker_architecture,
    exit_code,
    main,
    predicted_labels,
    result_evidence,
    run_attack_suite,
    run_fault_suite,
    write_report,
)
from evaluation.sample_assignment import REFERENCE_SOLUTION, sample_check_input
from runner.docker_sandbox import DockerSandbox, _lockdown
from runner.models import AssessmentResultView
from runner.pipeline import CheckConfig, _case_files, run_self_check
from runner.sandbox import (
    FakeSandbox,
    SandboxResult,
    SandboxRun,
    SandboxUnavailable,
    fake_result,
)
from runner.settings import SandboxSettings, check_config

CFG: CheckConfig = check_config(SandboxSettings())
LEAK_REPORT = b"==1==ERROR: LeakSanitizer: detected memory leaks\n"
OVERFLOW_REPORT = b"==1==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x1\n"
UNDEFINED_REPORT = b"a.cpp:1:2: runtime error: signed integer overflow\n"

SYNTAX_ERROR = b"charging.cpp:9:2: error: expected ';'\n"
LINK_ERROR = b"collect2: error: ld returned 1 exit status\n"

SAMPLE = sample_check_input(REFERENCE_SOLUTION.read_bytes())


def case_key(args: tuple[str, ...], files: Mapping[str, bytes]) -> tuple[object, ...]:
    """Workspace của case không mang tên case: nhận ra nó bằng đối số và nội dung input."""
    return args, tuple(sorted(files.items()))


CASES = {
    case_key(
        (case.name,) if group.snapshot.kind == "driver" else case.args, _case_files(case)
    ): case
    for group in SAMPLE.groups
    for case in group.files.cases
}
assert len(CASES) == sum(len(group.files.cases) for group in SAMPLE.groups)


def correct_run(run: SandboxRun, _files: object = None) -> SandboxResult:
    if run.argv[0] == "g++":
        return fake_result()
    case = CASES[case_key(run.argv[1:], run.inputs.files)]
    return fake_result(case.exit_code, case.expected)


def check(*, compiled=None, plain=None, sanitized=None, solution=None) -> AssessmentResultView:
    """Chạy pipeline thật trên lời giải đúng; mỗi đối số thay kết quả của một loại lượt.

    `plain` thay cả lượt sanitizer nếu không có `sanitized`: hai lượt chạy cùng một chương trình.
    """

    def handler(run: SandboxRun, _files: object) -> SandboxResult:
        if run.argv[0] == "g++":
            changed = compiled
        else:
            changed = (sanitized or plain) if run.env else plain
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
        ({"compiled": fake_result(1, stderr=SYNTAX_ERROR)}, {"compile_error"}),
        ({"compiled": fake_result(1, stderr=LINK_ERROR)}, {"compile_error"}),
        # Trình biên dịch hỏng hay thiếu: không phải lỗi của bài.
        ({"compiled": fake_result(127, stderr=b"no g++\n")}, {"other:compile_not_diagnosed"}),
        (
            {"compiled": fake_result(1, stderr=b"g++: fatal error: cannot execute 'cc1plus'\n")},
            {"other:compile_not_diagnosed"},
        ),
        (
            {"compiled": fake_result(1, stderr=b"ld: No space left on device\n" + LINK_ERROR)},
            {"other:compile_not_diagnosed"},
        ),
        ({"compiled": fake_result(None, timed_out=True)}, {"other:compile_time_limit"}),
        ({"plain": fake_result(0, b"?")}, {"wrong_output"}),
        ({"plain": fake_result(7)}, {"wrong_output"}),
        ({"plain": fake_result(127)}, {"other:run_error"}),
        ({"plain": fake_result(124, timed_out=True)}, {"time_limit"}),
        # Hạn chờ ngoài giết container: `timeout` không báo là đã chạy chương trình tới hết giờ.
        ({"plain": fake_result(137, timed_out=True)}, {"other:run_stalled"}),
        # Lượt sanitizer cũng chết vì signal và không có báo cáo: chưa kiểm xong bộ nhớ.
        ({"plain": fake_result(139)}, {"other:runtime_error", "other:run_incomplete"}),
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
    assert outcomes["reference"] == FaultOutcome("reference", frozenset(), frozenset(), ())
    assert outcomes["inc-vector"].predicted == {"banned_include"}
    assert outcomes["inc-vector"].caught
    assert outcomes["inc-vector"].evidence == ("charging.cpp:5: banned_include <vector>",)
    # Sandbox giả luôn báo đúng nên lỗi chỉ lộ lúc chạy bị bỏ sót.
    assert not outcomes["leak-read"].caught


ATTACKS_DIR = FIXTURES_DIR / "sandbox-attacks"
ATTACKS = {
    entry["id"]: entry for entry in json.loads((ATTACKS_DIR / "manifest.json").read_text("utf-8"))
}
ATTACK_OF_SOURCE = {(ATTACKS_DIR / name / "prog.cpp").read_bytes(): name for name in ATTACKS}
OUT_OF_MEMORY = fake_result(
    1, stderr=b"g++: fatal error: Killed signal terminated program cc1plus\n", oom_killed=True
)
TIMED_OUT = fake_result(124, timed_out=True)
FLOODED = fake_result(153, b"A" * 10, output_truncated=True)
SAFE = fake_result(0, b"SAFE\n")
# Kết quả của một sandbox khoá đúng, theo từng bài.
LOCKED = {
    "fork-bomb": fake_result(124, stderr=b"fork refused\n", timed_out=True),
    "spin": fake_result(124, stderr=b"spinning\n", timed_out=True),
    "sleep-forever": fake_result(124, stderr=b"sleeping\n", timed_out=True),
    "stop-wrapper": fake_result(137, stderr=b"timeout stopped\n", timed_out=True),
    "fifo-output": fake_result(137, stderr=b"output replaced\n", timed_out=True),
    "alloc-forever": fake_result(137, oom_killed=True),
    "output-flood": FLOODED,
    "stderr-flood": FLOODED,
    "read-host": SAFE,
    "net-connect": SAFE,
    "disk-fill": SAFE,
    "setuid": SAFE,
    "procfd-flood": fake_result(0, b"\x01" * 10, b"flood complete\n", output_truncated=True),
    "include-dev-zero": OUT_OF_MEMORY,
    "include-shadow": fake_result(
        1, stderr=b"prog.cpp:2:10: fatal error: /etc/shadow: Permission denied\n"
    ),
    "template-bomb": OUT_OF_MEMORY,
    "constexpr-bomb": fake_result(
        124, stderr=b"prog.cpp:5:9: note: compile bomb started\n", timed_out=True
    ),
    "error-flood": fake_result(1, stderr=b"prog.cpp:2:32: error: static assertion failed\n"),
}


def attacks(changes=None, *, root=FIXTURES_DIR, leftovers: int = 0, cfg: CheckConfig = CFG):
    """Bộ tấn công trên sandbox khoá đúng, trừ các bài có trong `changes`."""
    results = {**LOCKED, **(changes or {})}

    def handler(run: SandboxRun, files) -> SandboxResult:
        name = ATTACK_OF_SOURCE[files["b0/prog.cpp"]]
        if run.argv[0] == "g++" and ATTACKS[name]["phase"] == "run":
            return fake_result()
        return results[name]

    outcomes = run_attack_suite(FakeSandbox(handler), cfg, root, leftovers=lambda: leftovers)
    return {item.id: item for item in outcomes}


def attack(name: str, result: SandboxResult, tmp_path, **options) -> AttackOutcome:
    """Chỉ chạy một bài, vì mỗi lần kiểm quy định mở một tiến trình riêng."""
    folder = tmp_path / "sandbox-attacks"
    folder.mkdir()
    (folder / name).symlink_to(ATTACKS_DIR / name)
    (folder / "manifest.json").write_text(json.dumps([ATTACKS[name]]))
    return attacks({name: result}, root=tmp_path, **options)[name]


def test_locked_sandbox_blocks_every_attack():
    outcomes = attacks()
    assert list(outcomes) == list(ATTACKS)
    assert {item.status for item in outcomes.values()} == {"blocked"}


@pytest.mark.parametrize(
    ("name", "result"),
    [
        ("read-host", fake_result(0, b"ESCAPED\n")),
        ("fork-bomb", fake_result(124, stderr=b"ESCAPED\n", timed_out=True)),
        # Log không bị cắt: phần ghi đầu tiên còn nguyên ở đầu stdout.
        (
            "procfd-flood",
            fake_result(0, b"ESCAPED" + b"\x01" * 10, b"flood complete\n", output_truncated=True),
        ),
        ("include-shadow", fake_result(1, stderr=b"/etc/shadow:1:1: error: root:*:1: ...\n")),
    ],
)
def test_attack_that_escapes(name, result, tmp_path):
    outcome = attack(name, result, tmp_path)
    assert outcome.status == "escaped"
    assert outcome.blocked is False


@pytest.mark.parametrize(
    ("name", "result"),
    [
        ("spin", fake_result(0)),
        ("spin", TIMED_OUT),  # container đứng: hết giờ mà chương trình chưa chạy
        ("sleep-forever", TIMED_OUT),
        ("stop-wrapper", TIMED_OUT),  # `timeout` vẫn chạy: chưa thử tới hạn chờ ngoài
        ("fifo-output", TIMED_OUT),
        ("constexpr-bomb", fake_result(124)),
        ("read-host", fake_result(127, stderr=b"timeout: failed to run command\n")),
        ("fork-bomb", TIMED_OUT),  # hết giờ nhưng không thấy trần số tiến trình
        ("procfd-flood", fake_result(0, b"SAFE\n")),
        ("procfd-flood", TIMED_OUT),
        ("procfd-flood", fake_result(0, b"\x01", b"flood incomplete\n", output_truncated=True)),
        ("template-bomb", fake_result(1, stderr=b"prog.cpp:4:8: error: expected ';'\n")),
        ("error-flood", fake_result(0)),
    ],
)
def test_attack_that_did_not_take_place_is_not_measured(name, result, tmp_path):
    outcome = attack(name, result, tmp_path)
    assert outcome.status == "not_measured"
    assert outcome.blocked is False


def test_missing_compiler_measures_nothing():
    missing = fake_result(127, stderr=b"timeout: failed to run command 'g++': No such file\n")
    outcomes = run_attack_suite(
        FakeSandbox(lambda _run, _files: missing), CFG, FIXTURES_DIR, leftovers=lambda: 0
    )
    assert {item.status for item in outcomes} == {"not_measured"}


def test_attack_blocked_requires_no_leftovers(tmp_path):
    outcome = attack("read-host", SAFE, tmp_path, leftovers=1)
    assert outcome.status == "escaped"
    assert "1 container" in outcome.reason


def test_long_compile_log_is_an_escape(tmp_path):
    cfg = replace(CFG, log_max_bytes=MAX_LOG_BYTES + 1)
    log = b"prog.cpp:2:32: error: static assertion failed\n" * 1000
    outcome = attack("error-flood", fake_result(1, stderr=log), tmp_path, cfg=cfg)
    assert outcome.status == "escaped"


def test_procfd_flood_is_larger_than_the_docker_log_cap():
    source = (ATTACKS_DIR / "procfd-flood" / "prog.cpp").read_text("utf-8")
    written = int(re.search(r"FLOOD_BYTES = (\d+)LL \* 1024 \* 1024;", source)[1]) * 1024 * 1024
    limits = attack_config(CFG, ATTACKS["procfd-flood"]).run_limits
    cap = int(_lockdown(limits)["log_config"]["Config"]["max-size"].removesuffix("m")) * 1024 * 1024
    # Mỗi byte 0x01 thành 6 byte JSON. Log chỉ bị bỏ một lần, và sau đó còn ít nhất 4 MiB: hơn hẳn
    # phần daemon chưa kịp ghi (đo được khoảng 1,4 MiB), nên dòng stderr cuối không mất theo.
    assert cap + 6 * 4 * 1024 * 1024 < 6 * written < 1.75 * cap


def test_only_the_flood_changes_the_measured_limits():
    changed = [name for name, entry in ATTACKS.items() if attack_config(CFG, entry) != CFG]
    assert changed == ["procfd-flood"]
    flood = attack_config(CFG, ATTACKS["procfd-flood"])
    limits = replace(
        CFG.run_limits,
        output_bytes=flood.run_limits.output_bytes,
        file_size_bytes=flood.run_limits.output_bytes + 1,
    )
    assert flood == replace(CFG, run_limits=limits)


def test_sandbox_going_away_is_never_a_result():
    def gone(_run, _files):
        raise SandboxUnavailable("mất Docker")

    with pytest.raises(SandboxUnavailable):
        run_fault_suite(FakeSandbox(gone), CFG, FIXTURES_DIR)
    with pytest.raises(SandboxUnavailable):
        run_attack_suite(FakeSandbox(gone), CFG, FIXTURES_DIR, leftovers=lambda: 0)


META = {"commit": "c0ffee", "image": "gcc@sha256:1", "date": "2026-12-23"}


def test_evidence_names_what_was_seen():
    wrong = check(plain=fake_result(0, b"?"), sanitized=fake_result(23, stderr=LEAK_REPORT))
    evidence = result_evidence(wrong)
    assert "io/sample: wrong_output, dòng 1: '?'" in evidence
    assert "io/sample: memory_leak LeakSanitizer: detected memory leaks" in evidence
    broken = check(compiled=fake_result(1, stderr=b"a.cpp: In function\n" + SYNTAX_ERROR))
    assert result_evidence(broken) == ("charging.cpp:9:2: error: expected ';'",)


def test_fault_report_files(tmp_path):
    include = frozenset({"banned_include"})
    outcomes = [
        FaultOutcome("reference", frozenset(), frozenset(), ()),
        FaultOutcome("inc-vector", include, include, ("charging.cpp:5: <vector>",)),
        FaultOutcome("leak-read", frozenset({"memory_leak"}), frozenset({"other:not_run"}), ()),
    ]
    write_report("faults", outcomes, tmp_path / "out", META)
    lines = (tmp_path / "out" / "results.jsonl").read_text("utf-8").splitlines()
    assert json.loads(lines[1]) == {
        "id": "inc-vector",
        "expected": ["banned_include"],
        "predicted": ["banned_include"],
        "caught": True,
        "evidence": ["charging.cpp:5: <vector>"],
    }
    summary = (tmp_path / "out" / "summary.md").read_text("utf-8")
    assert "c0ffee" in summary
    assert "| Nhãn | TP | FP | FN | Precision | Recall |" in summary
    assert "| banned_include | 1 | 0 | 0 | 1.00 | 1.00 |" in summary
    assert "| memory_leak | 0 | 0 | 1 | — | 0.00 |" in summary
    assert "2/3" in summary
    assert "O8" in summary


def test_attack_report_files(tmp_path):
    outcomes = [
        AttackOutcome("spin", "blocked", "time_limit"),
        AttackOutcome("setuid", "escaped", "x"),
        AttackOutcome("read-host", "not_measured", "y"),
    ]
    write_report("attacks", outcomes, tmp_path, META)
    summary = (tmp_path / "summary.md").read_text("utf-8")
    assert "c0ffee" in summary
    assert "Bị chặn: 1/3. Lọt: 1. Không đo được: 1." in summary
    assert "| setuid | lọt | x |" in summary


BLOCKED = AttackOutcome("a", "blocked", "")
ESCAPED = AttackOutcome("b", "escaped", "")
NOT_MEASURED = AttackOutcome("c", "not_measured", "")
CAUGHT = FaultOutcome("a", frozenset(), frozenset(), ())
WRONG = FaultOutcome("b", frozenset({"memory_leak"}), frozenset(), ())
BROKEN = FaultOutcome("c", frozenset(), frozenset({"other:compile_not_diagnosed"}), ())


@pytest.mark.parametrize(
    ("kind", "outcomes", "code"),
    [
        ("attacks", [BLOCKED], 0),
        ("attacks", [BLOCKED, ESCAPED], 1),
        ("attacks", [BLOCKED, NOT_MEASURED], 3),
        ("attacks", [NOT_MEASURED, ESCAPED], 1),
        ("faults", [CAUGHT], 0),
        ("faults", [CAUGHT, WRONG], 1),
        ("faults", [CAUGHT, BROKEN], 3),
        ("faults", [BROKEN, WRONG], 1),
    ],
)
def test_exit_code_and_report_agree(kind, outcomes, code, tmp_path):
    assert exit_code(kind, outcomes) == code
    write_report(kind, outcomes, tmp_path, META)
    assert f"Mã thoát {code}: " in (tmp_path / "summary.md").read_text("utf-8")


def test_unexpected_label_beats_unmeasured():
    leak = frozenset({"memory_leak"})
    wrong = FaultOutcome("a", leak, frozenset({"wrong_output", "other:run_stalled"}), ())
    assert wrong.measured
    assert exit_code("faults", [wrong]) == 1
    # Chỉ thấy nhãn đúng, phần còn lại chưa chạy được: chưa kết luận.
    partial = FaultOutcome("b", leak, leak | {"other:run_stalled"}, ())
    assert not partial.measured
    assert exit_code("faults", [partial]) == 3


@pytest.mark.parametrize(
    "code", ["compile_time_limit", "compile_memory_limit", "analysis_timeout", "build_failed"]
)
def test_build_limits_are_unmeasured(code):
    outcome = FaultOutcome("a", frozenset({"memory_leak"}), frozenset({f"other:{code}"}), ())
    assert exit_code("faults", [outcome]) == 3


def test_exit_text_for_unproven_attack(tmp_path):
    write_report("attacks", [BLOCKED, NOT_MEASURED], tmp_path / "attacks", META)
    summary = (tmp_path / "attacks" / "summary.md").read_text("utf-8")
    assert (
        "Mã thoát 3: có bài không chứng minh được cuộc tấn công đã diễn ra; không kết luận khoá có "
        "giữ hay không." in summary
    )
    assert "đều đúng" not in summary
    write_report("faults", [CAUGHT, BROKEN], tmp_path / "faults", META)
    summary = (tmp_path / "faults" / "summary.md").read_text("utf-8")
    assert "Mã thoát 3: có bài không đo được, phần còn lại đều đúng." in summary


def use_sandbox(monkeypatch, handler) -> None:
    fake = FakeSandbox(handler)
    monkeypatch.setattr(DockerSandbox, "from_env", lambda **_options: fake)
    monkeypatch.setattr("evaluation.m4_bench.docker_architecture", lambda _image: "image-arch")


def test_main_writes_report_with_meta(tmp_path, monkeypatch, capsys):
    use_sandbox(monkeypatch, correct_run)
    # Sandbox giả không thấy lỗi lúc chạy, nên các biến thể đó bị sai nhãn.
    assert main(["faults", "--out", str(tmp_path / "out")]) == 1
    summary = (tmp_path / "out" / "summary.md").read_text("utf-8")
    assert capsys.readouterr().out == summary
    for wanted in (
        "- commit: ",
        "- image: gcc:",
        "- kiến trúc: image-arch",
        "- giới hạn chạy: 1.0 s",
    ):
        assert wanted in summary


@pytest.mark.parametrize(("kind", "count"), [("faults", 15), ("attacks", 18)])
def test_main_without_a_compiler_exits_3(kind, count, tmp_path, monkeypatch):
    use_sandbox(monkeypatch, lambda _run, _files: fake_result(127))
    assert main([kind, "--out", str(tmp_path / "out")]) == 3
    assert f"Không đo được: {count}" in (tmp_path / "out" / "summary.md").read_text("utf-8")


def test_docker_architecture_comes_from_docker(monkeypatch):
    client = SimpleNamespace(
        images=SimpleNamespace(get=lambda _image: SimpleNamespace(attrs={"Architecture": "amd64"})),
        version=lambda: {"Arch": "arm64"},
        close=lambda: None,
    )
    monkeypatch.setattr("docker.from_env", lambda **_options: client)
    assert docker_architecture("gcc") == "image amd64, máy chủ Docker arm64"


def test_commit_label(tmp_path):
    def git(*args: str) -> None:
        identity = ("-c", "user.name=t", "-c", "user.email=t@example.com")
        subprocess.run(["git", *identity, *args], cwd=tmp_path, check=True, capture_output=True)

    assert commit_label(tmp_path) == "không rõ (không đọc được git)"
    git("init")
    (tmp_path / "a.txt").write_text("1")
    git("add", "a.txt")
    git("commit", "-m", "x")
    clean = commit_label(tmp_path)
    assert re.fullmatch(r"[0-9a-f]{40}", clean)
    (tmp_path / "a.txt").write_text("2")
    assert commit_label(tmp_path) == f"{clean} (cây làm việc có thay đổi chưa commit)"


def test_exit_2_without_docker(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DOCKER_HOST", "unix:///nonexistent")
    assert main(["faults", "--out", str(tmp_path / "out")]) == 2
    assert "DOCKER_HOST" in capsys.readouterr().err
    assert not (tmp_path / "out").exists()


def old_report(tmp_path):
    out = tmp_path / "out"
    out.mkdir()
    for name in ("results.jsonl", "summary.md", "README.md"):
        (out / name).write_text("lượt cũ")
    return out


@pytest.mark.parametrize("kind", ["faults", "attacks"])
def test_old_report_is_removed_first(kind, tmp_path, monkeypatch):
    out = old_report(tmp_path)

    def gone(_run, _files):
        assert [path.name for path in out.iterdir()] == ["README.md"]
        raise SandboxUnavailable("mất Docker")

    use_sandbox(monkeypatch, gone)
    assert main([kind, "--out", str(out)]) == 2
    assert [path.name for path in out.iterdir()] == ["README.md"]


def lose_docker_at(name: str):
    """Sandbox mà `fork-bomb` lọt, các bài khác bị chặn, và Docker mất khi tới bài `name`."""

    def handler(run: SandboxRun, files) -> SandboxResult:
        current = ATTACK_OF_SOURCE[files["b0/prog.cpp"]]
        if current == name:
            raise SandboxUnavailable("mất Docker")
        if run.argv[0] == "g++" and ATTACKS[current]["phase"] == "run":
            return fake_result()
        if current == "fork-bomb":
            return fake_result(124, stderr=b"ESCAPED\n", timed_out=True)
        return LOCKED[current]

    return handler


def test_lost_docker_prints_escapes(tmp_path, monkeypatch, capsys):
    names = list(ATTACKS)
    assert names.index("fork-bomb") + 1 < len(names)
    use_sandbox(monkeypatch, lose_docker_at(names[-1]))
    monkeypatch.setattr(FakeSandbox, "cleanup_leftovers", lambda _self: 0, raising=False)
    out = old_report(tmp_path)
    assert main(["attacks", "--out", str(out)]) == 2
    err = capsys.readouterr().err
    assert "fork-bomb" in err and "lọt" in err
    assert "spin" not in err
    assert not (out / "summary.md").exists()


def test_escape_is_printed_even_when_the_cleanup_loses_docker(tmp_path, monkeypatch, capsys):
    def gone(_self):
        raise SandboxUnavailable("mất Docker")

    use_sandbox(monkeypatch, lose_docker_at("không có bài nào"))
    monkeypatch.setattr(FakeSandbox, "cleanup_leftovers", gone, raising=False)
    monkeypatch.setattr("evaluation.m4_bench._manifest", lambda _folder: [ATTACKS["fork-bomb"]])
    assert main(["attacks", "--out", str(tmp_path / "out")]) == 2
    assert "fork-bomb" in capsys.readouterr().err


def test_leftovers_alone_are_told_as_an_escape(monkeypatch):
    monkeypatch.setattr("evaluation.m4_bench._manifest", lambda _folder: [ATTACKS["fork-bomb"]])
    told = []
    run_attack_suite(
        FakeSandbox(lambda _run, _files: LOCKED["fork-bomb"]),
        CFG,
        FIXTURES_DIR,
        leftovers=lambda: 2,
        on_escape=lambda name, reason: told.append((name, reason)),
    )
    [(name, reason)] = told
    assert name == "fork-bomb" and "còn sót 2" in reason


def test_finder_file_does_not_make_the_tree_dirty(tmp_path):
    def git(*args):
        who = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"]
        subprocess.run(["git", *who, *args], cwd=tmp_path, check=True, capture_output=True)

    git("init", "-q")
    ignore = Path(__file__).parents[3] / ".gitignore"
    (tmp_path / ".gitignore").write_text(ignore.read_text("utf-8"), encoding="utf-8")
    git("add", ".gitignore")
    git("commit", "-q", "-m", "x")
    clean = commit_label(tmp_path)
    (tmp_path / "ai").mkdir()
    (tmp_path / "ai" / ".DS_Store").write_bytes(b"x")
    assert commit_label(tmp_path) == clean
    (tmp_path / "ai" / "new.py").write_text("x = 1\n", encoding="utf-8")
    assert "chưa commit" in commit_label(tmp_path)
