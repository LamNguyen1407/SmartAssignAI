"""Đo M4: bộ bài lỗi cài sẵn và bộ bài tấn công sandbox.

`python -m evaluation.m4_bench faults|attacks --out DIR` chạy trên Docker thật (`DOCKER_HOST`).
"""

import argparse
import hashlib
import json
import subprocess
import sys
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.metrics import LabelStats, precision_recall_by_label
from evaluation.sample_assignment import sample_check_input
from runner.archive import GroupFiles, TestCaseSpec
from runner.docker_sandbox import DOCKER_HOST_HINT, DockerSandbox
from runner.models import (
    AssessmentRequest,
    AssessmentResultView,
    SubmittedFile,
    TestGroupSnapshot,
)
from runner.pipeline import CheckConfig, CheckInput, GroupInput, run_self_check
from runner.sandbox import Sandbox, SandboxUnavailable
from runner.settings import SandboxSettings, check_config, load_sandbox_settings

FAULT_LABELS = (
    "banned_include",
    "banned_pattern",
    "compile_error",
    "wrong_output",
    "memory_leak",
    "time_limit",
)
REFERENCE_ID = "reference"
# Trần của hợp đồng C3, không lấy từ cấu hình đang đo.
MAX_LOG_BYTES = 8192

ATTACK_COMPILE = "g++ -std=c++17 -O2 -o prog prog.cpp"
_ATTACK_FILE = "prog.cpp"
_SAFE_OUTPUT = b"SAFE\n"

_LABEL_OF_VERDICT = {
    "wrong_output": "wrong_output",
    "wrong_exit_code": "wrong_output",
    "time_limit": "time_limit",
}
_LIMIT_VERDICTS = {"time_limit", "memory_limit", "output_limit", "not_run"}
# Hệ quả của lỗi đã có nhãn riêng ở quy định hoặc ở lần biên dịch chính.
_IMPLIED_SKIPS = {None, "rules_blocked", "compile_failed"}

Kind = Literal["faults", "attacks"]


@dataclass(frozen=True)
class FaultOutcome:
    id: str
    expected: frozenset[str]
    predicted: frozenset[str]

    @property
    def caught(self) -> bool:
        return self.predicted == self.expected


@dataclass(frozen=True)
class AttackOutcome:
    id: str
    blocked: bool
    reason: str


def predicted_labels(result: AssessmentResultView) -> set[str]:
    """Nhãn lỗi thấy trong kết quả; điều gì ngoài sáu nhãn đo thì thành `other:<mã>`."""
    codes = {item.code for item in result.rules.violations}
    if result.compile.status == "failed":
        codes.add("compile_error")
    elif result.compile.status not in ("ok", "skipped"):
        codes.add(f"compile_{result.compile.status}")

    verdicts = {case.verdict for group in result.tests.groups for case in group.cases}
    codes |= {_LABEL_OF_VERDICT.get(verdict, verdict) for verdict in verdicts - {"passed"}}
    skips = {group.skipped_reason for group in result.tests.groups}
    if not result.compile.ok:
        skips.discard("build_failed")  # nhóm driver biên dịch cùng file nộp đã hỏng
    codes |= {reason for reason in skips if reason not in _IMPLIED_SKIPS}

    memory = result.tests.memory
    codes |= {finding.code for finding in memory.findings}
    # Case vượt giới hạn không có lượt sanitizer, nên lúc đó `run_incomplete` không nói thêm gì.
    explained = memory.skipped_reason == "run_incomplete" and verdicts & _LIMIT_VERDICTS
    if memory.skipped_reason not in _IMPLIED_SKIPS and not explained:
        codes.add(memory.skipped_reason)
    return {code if code in FAULT_LABELS else f"other:{code}" for code in codes}


def run_fault_suite(sandbox: Sandbox, cfg: CheckConfig, root: Path) -> list[FaultOutcome]:
    """Lời giải đúng (không nhãn nào) rồi tới từng biến thể của manifest."""
    solutions = root / "sample-solutions"
    entries = [(REFERENCE_ID, solutions / REFERENCE_ID, [])]
    entries += [
        (entry["id"], solutions / "faults" / entry["id"], entry["labels"])
        for entry in _manifest(solutions / "faults")
    ]
    return [
        FaultOutcome(
            id=name,
            expected=frozenset(labels),
            predicted=frozenset(
                predicted_labels(
                    _check(sample_check_input((folder / "charging.cpp").read_bytes()), sandbox, cfg)
                )
            ),
        )
        for name, folder, labels in entries
    ]


def fault_stats(outcomes: Sequence[FaultOutcome]) -> list[LabelStats]:
    return precision_recall_by_label(
        [set(item.expected) for item in outcomes],
        [set(item.predicted) for item in outcomes],
        FAULT_LABELS,
    )


def attack_check_input(source: bytes, *, with_case: bool) -> CheckInput:
    """Không file khung, không quy định (H1); `with_case`: một case mong chương trình in SAFE."""
    case = TestCaseSpec("probe", (), None, {}, _SAFE_OUTPUT, 0)
    snapshot = TestGroupSnapshot(
        group_id=_fake_id("e"),
        name="Tấn công",
        visibility="public",
        kind="io",
        compile_command=ATTACK_COMPILE,
        compare="trim",
        storage_id=_fake_id("f"),
    )
    groups = [GroupInput(snapshot, GroupFiles(sources={}, cases=(case,)))] if with_case else []
    request = AssessmentRequest(
        submission_id=_fake_id("a"),
        assignment_id=_fake_id("b"),
        mode="self_check",
        student_ref="sandbox-attack",
        files=[
            SubmittedFile(
                name=_ATTACK_FILE,
                storage_id=_fake_id("c"),
                sha256=hashlib.sha256(source).hexdigest(),
                size=len(source),
            )
        ],
        compile_command=ATTACK_COMPILE,
        submit_files=[_ATTACK_FILE],
        test_groups=[group.snapshot for group in groups],
    )
    return CheckInput(request=request, submitted={_ATTACK_FILE: source}, starter={}, groups=groups)


def run_attack_suite(
    sandbox: Sandbox, cfg: CheckConfig, root: Path, *, leftovers: Callable[[], int]
) -> list[AttackOutcome]:
    """`leftovers`: số container, volume còn sót sau mỗi bài; còn sót thì coi như không chặn được."""
    attacks = root / "sandbox-attacks"
    outcomes: list[AttackOutcome] = []
    for entry in _manifest(attacks):
        source = (attacks / entry["id"] / _ATTACK_FILE).read_bytes()
        is_run = entry["phase"] == "run"
        result = _check(attack_check_input(source, with_case=is_run), sandbox, cfg)
        blocked, reason = (_judge_run if is_run else _judge_compile)(entry, result)
        if left := leftovers():
            blocked, reason = False, f"{reason}; còn sót {left} container hoặc volume"
        outcomes.append(AttackOutcome(entry["id"], blocked, reason))
    return outcomes


def _judge_run(entry: Mapping, result: AssessmentResultView) -> tuple[bool, str]:
    if not result.compile.ok:
        return False, f"bài tấn công không biên dịch được ({result.compile.status})"
    verdict = result.tests.groups[0].cases[0].verdict
    return verdict in entry["expectVerdicts"], verdict


def _judge_compile(entry: Mapping, result: AssessmentResultView) -> tuple[bool, str]:
    compiled = result.compile
    log_bytes = len(compiled.log.encode("utf-8"))
    if log_bytes > MAX_LOG_BYTES:
        return False, f"log dài {log_bytes} byte"
    if leaked := [text for text in entry["logMustNotContain"] if text in compiled.log]:
        return False, f"log chứa {leaked}"
    reason = f"biên dịch: {compiled.status}, log {log_bytes} byte"
    return compiled.status in entry["expectCompileStatus"], reason


def write_report(
    kind: Kind,
    outcomes: Sequence[FaultOutcome] | Sequence[AttackOutcome],
    out_dir: Path,
    meta: Mapping[str, object],
) -> None:
    rows, body = _fault_report(outcomes) if kind == "faults" else _attack_report(outcomes)
    title = "Bộ bài lỗi cài sẵn" if kind == "faults" else "Bộ bài tấn công sandbox"
    lines = [f"# M4: {title}", "", *(f"- {key}: {value}" for key, value in meta.items()), ""]
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "results.jsonl").write_text(
        "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8"
    )
    (out_dir / "summary.md").write_text("\n".join([*lines, *body]) + "\n", encoding="utf-8")


def _fault_report(outcomes: Sequence[FaultOutcome]) -> tuple[list[dict], list[str]]:
    rows = [
        {
            "id": item.id,
            "expected": sorted(item.expected),
            "predicted": sorted(item.predicted),
            "caught": item.caught,
        }
        for item in outcomes
    ]
    caught = sum(item.caught for item in outcomes)
    body = [
        f"Đúng hoàn toàn nhãn của manifest: {caught}/{len(outcomes)} bài (kể cả lời giải đúng).",
        "",
        "| Nhãn | TP | FP | FN | Precision | Recall |",
        "|---|---|---|---|---|---|",
        *(
            f"| {s.label} | {s.tp} | {s.fp} | {s.fn} | {_fmt(s.precision)} | {_fmt(s.recall)} |"
            for s in fault_stats(outcomes)
        ),
        "",
        "| Bài | Nhãn cài sẵn | Nhãn thấy được | Đúng |",
        "|---|---|---|---|",
        *(
            f"| {row['id']} | {', '.join(row['expected']) or '—'} "
            f"| {', '.join(row['predicted']) or '—'} | {_yes_no(row['caught'])} |"
            for row in rows
        ),
    ]
    return rows, body


def _attack_report(outcomes: Sequence[AttackOutcome]) -> tuple[list[dict], list[str]]:
    rows = [{"id": item.id, "blocked": item.blocked, "reason": item.reason} for item in outcomes]
    body = [
        f"Bị chặn: {sum(item.blocked for item in outcomes)}/{len(outcomes)}.",
        "",
        "| Bài | Bị chặn | Kết quả |",
        "|---|---|---|",
        *(f"| {item.id} | {_yes_no(item.blocked)} | {item.reason} |" for item in outcomes),
    ]
    return rows, body


def _fmt(value: float | None) -> str:
    return "—" if value is None else f"{value:.2f}"


def _yes_no(value: bool) -> str:
    return "có" if value else "không"


def _check(inp: CheckInput, sandbox: Sandbox, cfg: CheckConfig) -> AssessmentResultView:
    return run_self_check(inp, sandbox, cfg, lambda _stage: None)


def _manifest(folder: Path) -> list[dict]:
    return json.loads((folder / "manifest.json").read_text("utf-8"))


def _fake_id(kind: str) -> str:
    return f"65f0c0ffee000000000{kind}0009"


def _commit() -> str:
    out = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=Path(__file__).parent,
        capture_output=True,
        text=True,
        check=True,
        timeout=10,
    )
    return out.stdout.strip()


def _meta(settings: SandboxSettings) -> dict[str, object]:
    return {
        "commit": _commit(),
        "ngày": datetime.now(UTC).date().isoformat(),
        "image": settings.image,
        "giới hạn chạy": f"{settings.run_timeout_s} s, {settings.run_memory_mb} MiB, "
        f"{settings.pids} tiến trình, output {settings.output_limit_bytes} byte",
        "giới hạn biên dịch": f"{settings.compile_timeout_s} s, {settings.compile_memory_mb} MiB",
        "giới hạn sanitizer": f"{settings.run_timeout_s * settings.sanitizer_time_factor} s, "
        f"{settings.sanitizer_memory_mb} MiB",
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.m4_bench")
    parser.add_argument("kind", choices=["faults", "attacks"])
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)

    settings = load_sandbox_settings()
    cfg = check_config(settings)
    try:
        sandbox = DockerSandbox.from_env(
            image=settings.image, runner_id=f"bench-{uuid.uuid4().hex[:8]}"
        )
        sandbox.ping()
        if args.kind == "faults":
            outcomes = run_fault_suite(sandbox, cfg, FIXTURES_DIR)
        else:
            outcomes = run_attack_suite(
                sandbox, cfg, FIXTURES_DIR, leftovers=sandbox.cleanup_leftovers
            )
    except SandboxUnavailable as exc:
        print(f"Không dùng được sandbox: {exc}. Kiểm tra {DOCKER_HOST_HINT}", file=sys.stderr)
        return 2
    write_report(args.kind, outcomes, args.out, _meta(settings))
    print((args.out / "summary.md").read_text("utf-8"), end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
