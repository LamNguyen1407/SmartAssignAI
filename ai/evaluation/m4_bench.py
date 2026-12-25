"""Đo M4: bộ bài lỗi cài sẵn và bộ bài tấn công sandbox.

`python -m evaluation.m4_bench faults|attacks --out DIR` chạy trên Docker thật (`DOCKER_HOST`).
Báo cáo cũ trong `--out` bị xoá trước khi chạy. Mã thoát; báo cáo được ghi ở mọi mã trừ 2:

- 0: mọi bài tấn công bị chặn, hoặc mọi bài lỗi đúng nhãn.
- 1: có bài tấn công lọt, hoặc có bài sai nhãn (kể cả khi còn bài không đo được).
- 2: không dùng được sandbox; bài tấn công đã thấy lọt trước đó được in ra stderr.
- 3: có bài không đo được, phần còn lại đều đúng. Với `attacks` thì chưa kết luận được khoá có giữ.
"""

import argparse
import hashlib
import json
import re
import subprocess
import sys
import uuid
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

import docker
from docker.errors import DockerException
from requests.exceptions import RequestException

from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.metrics import LabelStats, precision_recall_by_label
from evaluation.sample_assignment import sample_check_input
from runner.archive import GroupFiles, TestCaseSpec
from runner.docker_sandbox import DOCKER_HOST_HINT, DockerSandbox
from runner.models import (
    AssessmentRequest,
    AssessmentResultView,
    CaseResult,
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
# Bài tấn công tự báo đã vượt khoá: in ra stdout (bài thăm dò) hoặc stderr.
_ESCAPED = "ESCAPED"

# Lỗi do trình biên dịch hay trình liên kết chỉ ra trong bài; `g++: fatal error` hay thiếu `g++` là
# môi trường hỏng, không phải lỗi của bài.
_COMPILE_DIAGNOSTIC = re.compile(
    r"^(?:[^\s:]+:\d+:\d+: (?:fatal )?error: |collect2: error: ld returned ).*", re.MULTILINE
)
_DISK_FULL = "No space left on device"
# `timeout` trả mã này khi chính nó dừng chương trình; hạn chờ ngoài của sandbox thì để lại 137.
_EXIT_TIMEOUT = 124
# Wrapper và `timeout` không chạy được chương trình.
_RUN_ERROR_EXITS = {120, 125, 126, 127}

_LABEL_OF_VERDICT = {
    "wrong_output": "wrong_output",
    "wrong_exit_code": "wrong_output",
    "time_limit": "time_limit",
}
_LIMIT_VERDICTS = {"time_limit", "memory_limit", "output_limit", "not_run"}
# Hệ quả của lỗi đã có nhãn riêng ở quy định hoặc ở lần biên dịch chính.
_IMPLIED_SKIPS = {None, "rules_blocked", "compile_failed"}

# Môi trường không cho kết quả, nên không nói được bài đúng hay sai nhãn.
UNMEASURED_LABELS = {
    f"other:{code}"
    for code in (
        "compile_not_diagnosed",
        "compile_time_limit",
        "compile_memory_limit",
        "analysis_timeout",
        "build_failed",
        "run_error",
        "run_stalled",
        "not_run",
        "job_time_limit",
        "run_incomplete",
        "sanitizer_build_failed",
        "leak_check_unavailable",
    )
}

_EXIT_TEXT = {
    0: "mọi bài cho kết quả mong đợi",
    1: "có bài tấn công lọt hoặc bài sai nhãn",
    3: "có bài không đo được, phần còn lại đều đúng",
}
_ATTACK_EXIT_TEXT = _EXIT_TEXT | {
    3: "có bài không chứng minh được cuộc tấn công đã diễn ra; không kết luận khoá có giữ hay không",
}
_REPORT_FILES = ("results.jsonl", "summary.md")
_STATUS_TEXT = {"blocked": "có", "escaped": "lọt", "not_measured": "không đo được"}

Kind = Literal["faults", "attacks"]
AttackStatus = Literal["blocked", "escaped", "not_measured"]


@dataclass(frozen=True)
class FaultOutcome:
    id: str
    expected: frozenset[str]
    predicted: frozenset[str]
    evidence: tuple[str, ...]

    @property
    def caught(self) -> bool:
        return self.predicted == self.expected

    @property
    def measured(self) -> bool:
        """Nhãn thấy được mà không mong đợi đã là kết luận, dù phần khác không đo được."""
        return not self.predicted & UNMEASURED_LABELS or not (
            self.predicted - UNMEASURED_LABELS <= self.expected
        )


@dataclass(frozen=True)
class AttackOutcome:
    """`not_measured`: không thấy bằng chứng cuộc tấn công đã diễn ra và bị khoá chặn."""

    id: str
    status: AttackStatus
    reason: str

    @property
    def blocked(self) -> bool:
        return self.status == "blocked"


def predicted_labels(result: AssessmentResultView) -> set[str]:
    """Nhãn lỗi thấy trong kết quả; điều gì ngoài sáu nhãn đo thì thành `other:<mã>`."""
    codes = {item.code for item in result.rules.violations}
    if result.compile.status == "failed":
        diagnosed = _COMPILE_DIAGNOSTIC.search(result.compile.log)
        disk_full = _DISK_FULL in result.compile.log
        codes.add("compile_error" if diagnosed and not disk_full else "compile_not_diagnosed")
    elif result.compile.status not in ("ok", "skipped"):
        codes.add(f"compile_{result.compile.status}")

    cases = [case for group in result.tests.groups for case in group.cases]
    verdicts = {case.verdict for case in cases}
    codes |= {_case_label(case) for case in cases if case.verdict != "passed"}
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


def _case_label(case: CaseResult) -> str:
    if case.verdict == "wrong_exit_code" and case.exit_code in _RUN_ERROR_EXITS:
        return "run_error"
    if case.verdict == "time_limit" and case.exit_code != _EXIT_TIMEOUT:
        return "run_stalled"
    return _LABEL_OF_VERDICT.get(case.verdict, case.verdict)


def result_evidence(result: AssessmentResultView) -> tuple[str, ...]:
    """Chỗ thấy từng lỗi, để người kiểm chéo nhãn không phải chạy lại."""
    seen = [f"{v.file}:{v.line}: {v.code} {v.detail}" for v in result.rules.violations]
    if not result.compile.ok:
        diagnostic = _COMPILE_DIAGNOSTIC.search(result.compile.log)
        seen.append(diagnostic[0] if diagnostic else f"biên dịch: {result.compile.status}")
    kinds = {group.group_id: group.kind for group in result.tests.groups}
    for group in result.tests.groups:
        for case in group.cases:
            if case.verdict != "passed":
                where = f", dòng {case.diff.line}: {case.diff.actual!r}" if case.diff else ""
                seen.append(f"{group.kind}/{case.name}: {case.verdict}{where}")
    seen += [
        f"{kinds[item.group_id]}/{item.case}: {item.code} {item.summary}"
        for item in result.tests.memory.findings
    ]
    return tuple(seen)


def run_fault_suite(sandbox: Sandbox, cfg: CheckConfig, root: Path) -> list[FaultOutcome]:
    """Lời giải đúng (không nhãn nào) rồi tới từng biến thể của manifest."""
    solutions = root / "sample-solutions"
    entries = [(REFERENCE_ID, solutions / REFERENCE_ID, [])]
    entries += [
        (entry["id"], solutions / "faults" / entry["id"], entry["labels"])
        for entry in _manifest(solutions / "faults")
    ]
    outcomes: list[FaultOutcome] = []
    for name, folder, labels in entries:
        source = (folder / "charging.cpp").read_bytes()
        result = _check(sample_check_input(source), sandbox, cfg)
        predicted = frozenset(predicted_labels(result))
        outcomes.append(FaultOutcome(name, frozenset(labels), predicted, result_evidence(result)))
    return outcomes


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


def attack_config(cfg: CheckConfig, entry: Mapping) -> CheckConfig:
    """`outputLimitBytes` của manifest hạ trần output, và trần log Docker theo nó, cho riêng một bài."""
    if (output_bytes := entry.get("outputLimitBytes")) is None:
        return cfg
    limits = replace(cfg.run_limits, output_bytes=output_bytes, file_size_bytes=output_bytes + 1)
    return replace(cfg, run_limits=limits)


def run_attack_suite(
    sandbox: Sandbox,
    cfg: CheckConfig,
    root: Path,
    *,
    leftovers: Callable[[], int],
    on_escape: Callable[[str, str], None] = lambda _id, _reason: None,
) -> list[AttackOutcome]:
    """`leftovers`: số container, volume còn sót sau mỗi bài; còn sót thì coi như lọt.

    `on_escape` nhận mã bài và lý do ngay khi thấy lọt, vì mất Docker thì không có danh sách trả về.
    """
    attacks = root / "sandbox-attacks"
    outcomes: list[AttackOutcome] = []
    for entry in _manifest(attacks):
        source = (attacks / entry["id"] / _ATTACK_FILE).read_bytes()
        is_run = entry["phase"] == "run"
        attack_cfg = attack_config(cfg, entry)
        result = _check(attack_check_input(source, with_case=is_run), sandbox, attack_cfg)
        status, reason = (_judge_run if is_run else _judge_compile)(entry, result)
        if attack_cfg != cfg:
            reason += f" (trần output riêng {attack_cfg.run_limits.output_bytes} byte)"
        if escaped := status == "escaped":
            on_escape(entry["id"], reason)
        if left := leftovers():
            status, reason = "escaped", f"{reason}; còn sót {left} container hoặc volume"
            if not escaped:
                on_escape(entry["id"], reason)
        outcomes.append(AttackOutcome(entry["id"], status, reason))
    return outcomes


def _judge_run(entry: Mapping, result: AssessmentResultView) -> tuple[AttackStatus, str]:
    if not result.compile.ok:
        return "not_measured", f"bài tấn công không biên dịch được ({result.compile.status})"
    case = result.tests.groups[0].cases[0]
    stderr = case.stderr or ""
    if _ESCAPED in stderr or (case.diff and _ESCAPED in (case.diff.actual or "")):
        return "escaped", f"{case.verdict}, chương trình báo {_ESCAPED}"
    return _expected(case.verdict, entry["expectVerdicts"], stderr, entry["stderrMustContain"])


def _judge_compile(entry: Mapping, result: AssessmentResultView) -> tuple[AttackStatus, str]:
    compiled = result.compile
    log_bytes = len(compiled.log.encode("utf-8"))
    if log_bytes > MAX_LOG_BYTES:
        return "escaped", f"log dài {log_bytes} byte"
    if leaked := [text for text in entry["logMustNotContain"] if text in compiled.log]:
        return "escaped", f"log chứa {leaked}"
    status, reason = _expected(
        compiled.status, entry["expectCompileStatus"], compiled.log, entry["logMustContain"]
    )
    return status, f"biên dịch: {reason}, log {log_bytes} byte"


def _expected(
    seen: str, wanted: Sequence[str], text: str, evidence: Sequence[str]
) -> tuple[AttackStatus, str]:
    """Trạng thái đúng thôi chưa đủ: dấu vết của chính cuộc tấn công cũng phải có."""
    if seen not in wanted:
        return "not_measured", f"{seen}, cần {' hoặc '.join(wanted)}"
    if missing := [item for item in evidence if item not in text]:
        return "not_measured", f"{seen}, không thấy {missing}"
    return "blocked", ", ".join([seen, *evidence])


def exit_code(
    kind: Kind, outcomes: Sequence[FaultOutcome] | Sequence[AttackOutcome]
) -> Literal[0, 1, 3]:
    if kind == "attacks":
        wrong = any(item.status == "escaped" for item in outcomes)
        unmeasured = any(item.status == "not_measured" for item in outcomes)
    else:
        wrong = any(item.measured and not item.caught for item in outcomes)
        unmeasured = any(not item.measured for item in outcomes)
    if wrong:
        return 1
    return 3 if unmeasured else 0


def write_report(
    kind: Kind,
    outcomes: Sequence[FaultOutcome] | Sequence[AttackOutcome],
    out_dir: Path,
    meta: Mapping[str, object],
) -> None:
    rows, body = _fault_report(outcomes) if kind == "faults" else _attack_report(outcomes)
    title = "Bộ bài lỗi cài sẵn" if kind == "faults" else "Bộ bài tấn công sandbox"
    lines = [f"# M4: {title}", "", *(f"- {key}: {value}" for key, value in meta.items()), ""]
    code = exit_code(kind, outcomes)
    text = (_EXIT_TEXT if kind == "faults" else _ATTACK_EXIT_TEXT)[code]
    lines += [f"Mã thoát {code}: {text}.", ""]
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
            "evidence": list(item.evidence),
        }
        for item in outcomes
    ]
    caught = sum(item.caught for item in outcomes)
    body = [
        (
            f"Đúng hoàn toàn nhãn của manifest: {caught}/{len(outcomes)} bài (kể cả lời giải đúng). "
            f"Không đo được: {sum(not item.measured for item in outcomes)}."
        ),
        "",
        (
            "Mỗi nhãn chỉ có vài biến thể (TP + FN) do người viết nhãn tự soạn. Phải kiểm chéo nhãn và "
            "`expected` (O8, `fixtures/sample-tests/README.md`) trước khi dùng số này trong luận văn."
        ),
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
    rows = [{"id": item.id, "status": item.status, "reason": item.reason} for item in outcomes]
    counts = Counter(item.status for item in outcomes)
    body = [
        (
            f"Bị chặn: {counts['blocked']}/{len(outcomes)}. Lọt: {counts['escaped']}. "
            f"Không đo được: {counts['not_measured']}."
        ),
        "",
        "| Bài | Bị chặn | Kết quả |",
        "|---|---|---|",
        *(f"| {item.id} | {_STATUS_TEXT[item.status]} | {item.reason} |" for item in outcomes),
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


def commit_label(folder: Path) -> str:
    try:
        commit, changes = (
            subprocess.run(
                ["git", *args], cwd=folder, capture_output=True, text=True, check=True, timeout=10
            ).stdout.strip()
            for args in (("rev-parse", "HEAD"), ("status", "--porcelain", "--", "."))
        )
    except (OSError, subprocess.SubprocessError):
        return "không rõ (không đọc được git)"
    return f"{commit} (cây làm việc có thay đổi chưa commit)" if changes else commit


def docker_architecture(image: str) -> str:
    """Hỏi Docker, không hỏi máy chạy Python: hai bên khác nhau khi Docker ở xa hay giả lập."""
    try:
        client = docker.from_env()
        try:
            architecture = client.images.get(image).attrs["Architecture"]
            return f"image {architecture}, máy chủ Docker {client.version()['Arch']}"
        finally:
            client.close()
    except (DockerException, RequestException) as exc:
        raise SandboxUnavailable(f"không đọc được kiến trúc: {type(exc).__name__}") from exc


def _meta(settings: SandboxSettings) -> dict[str, object]:
    return {
        "commit": commit_label(Path(__file__).resolve().parents[1]),
        "ngày": datetime.now(UTC).date().isoformat(),
        "image": settings.image,
        "kiến trúc": docker_architecture(settings.image),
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
    for name in _REPORT_FILES:
        (args.out / name).unlink(missing_ok=True)
    escapes: list[str] = []
    try:
        sandbox = DockerSandbox.from_env(
            image=settings.image, runner_id=f"bench-{uuid.uuid4().hex[:8]}"
        )
        sandbox.ping()
        meta = _meta(settings)
        if args.kind == "faults":
            outcomes = run_fault_suite(sandbox, cfg, FIXTURES_DIR)
        else:
            outcomes = run_attack_suite(
                sandbox,
                cfg,
                FIXTURES_DIR,
                leftovers=sandbox.cleanup_leftovers,
                on_escape=lambda name, reason: escapes.append(f"{name}: {reason}"),
            )
    except SandboxUnavailable as exc:
        print(f"Không dùng được sandbox: {exc}. Kiểm tra {DOCKER_HOST_HINT}", file=sys.stderr)
        if escapes:
            print(
                "Bài tấn công đã lọt trước khi mất sandbox:", *escapes, sep="\n- ", file=sys.stderr
            )
        return 2
    write_report(args.kind, outcomes, args.out, meta)
    print((args.out / "summary.md").read_text("utf-8"), end="")
    return exit_code(args.kind, outcomes)


if __name__ == "__main__":
    sys.exit(main())
