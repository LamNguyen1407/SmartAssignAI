"""Chấm mọi bài trong một thư mục bằng pipeline đánh giá của M5, không cần `ai-api` hay MongoDB.

`python -m evaluation.assessment_runner run --config PATH --submissions DIR --out-dir DIR
[--review off|fake|real]`: mỗi thư mục con của DIR là một bài, tên thư mục là nhãn. Chạy lại cùng
lệnh thì chấm nốt bài chưa xong. Mã thoát:

- 0: mọi bài `succeeded`.
- 1: có dòng `failed`.
- 2: sai tham số hoặc config, thiếu key, cây làm việc chưa commit khi `--review real`, hoặc thư mục
  kết quả thuộc một lượt chấm khác điều kiện.
- 3: không dùng được sandbox.
"""

import argparse
import asyncio
import json
import os
import re
import sys
import time
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from app.settings import Settings, SettingsError, load_settings
from app.tracing import NoopTracer
from evaluation.a0_runner import _out_dir
from evaluation.assessment_config import ConfigError, LocalAssessmentConfig, load_local_config
from evaluation.m4_bench import commit_label
from pipelines.assessment.finalize import (
    build_evidence_lines,
    build_final_result,
    review_targets,
    skip_reason,
)
from pipelines.assessment.review_types import (
    ReviewInput,
    ReviewOutcome,
    ReviewStep,
    skipped_review,
)
from pipelines.assessment.scoring import score_deterministic
from pipelines.llm.factory import build_llm_clients
from pipelines.llm.types import LlmUnavailable
from pipelines.review.prompt import ASSESSMENT_REVIEW_PROMPT_ID
from pipelines.review.run import LlmReviewStep
from runner.docker_sandbox import DOCKER_HOST_HINT, DockerSandbox, SandboxImageMissing
from runner.models import OutcomeResultView
from runner.pipeline import CheckInput
from runner.sandbox import Sandbox, SandboxUnavailable
from runner.settings import RunnerSettings, load_sandbox_settings, load_static_settings
from runner.static_stage import run_assessment_checks

LABEL_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
STATUS_OK = "succeeded"
STATUS_FAILED = "failed"

_AI_DIR = Path(__file__).resolve().parents[1]
_COMMIT = re.compile(r"[0-9a-f]{40}")
_IDENTITY_WARNING = (
    "Lệnh này không che tên, mã số sinh viên: chỉ dùng với bài do nhóm viết, không có danh tính"
)
# Khác một trong các khoá này là khác điều kiện đo, không chấm tiếp vào cùng thư mục.
_RESUME_KEYS = (
    "commit",
    "review",
    "configSha256",
    "models",
    "promptVersion",
    "sandboxImage",
    "staticImage",
)


class _BadRun(Exception):
    """Tham số hoặc thư mục kết quả không dùng được."""


@dataclass(frozen=True)
class _Grader:
    config: LocalAssessmentConfig
    settings: RunnerSettings
    sandbox: Sandbox
    static_sandbox: Sandbox
    step: ReviewStep | None


def result_row(
    label: str, *, result: OutcomeResultView | None, error: str | None, duration_ms: int
) -> dict:
    return {
        "label": label,
        "status": STATUS_OK if error is None else STATUS_FAILED,
        "error": error,
        "durationMs": duration_ms,
        "result": None if result is None else result.model_dump(by_alias=True, mode="json"),
    }


async def _grade(folder: Path, grader: _Grader) -> dict:
    """Mọi lỗi của riêng một bài thành dòng `failed`; sandbox hỏng thì dừng cả lượt."""
    label = folder.name
    if not LABEL_PATTERN.fullmatch(label):
        return result_row(label, result=None, error="invalid_label", duration_ms=0)
    paths = {name: folder / name for name in grader.config.submit_files}
    if not all(path.is_file() for path in paths.values()):
        return result_row(label, result=None, error="missing_file", duration_ms=0)

    started = time.monotonic()
    result, error = None, None
    try:
        inp = grader.config.check_input(
            {name: path.read_bytes() for name, path in paths.items()},
            label=label,
            review_allowed=grader.step is not None,
        )
        checked = await run_assessment_checks(
            inp,
            grader.sandbox,
            grader.static_sandbox,
            grader.settings,
            lambda stage: _say(f"{label} · {stage}"),
            _no_beat,
        )
        assert isinstance(checked, OutcomeResultView)
        review = await _review(label, inp, checked, grader)
        result = build_final_result(inp.request, checked, review)
    except SandboxUnavailable:
        raise
    except Exception as err:  # noqa: BLE001 - một bài hỏng không làm hỏng cả lượt
        # chỉ kiểu ngoại lệ: thông báo có thể chứa nội dung bài nộp
        _say(f"{label} · lỗi {type(err).__name__}")
        error = "internal_error"
    duration_ms = round((time.monotonic() - started) * 1000)
    return result_row(label, result=result, error=error, duration_ms=duration_ms)


async def _review(
    label: str, inp: CheckInput, result: OutcomeResultView, grader: _Grader
) -> ReviewOutcome:
    """S5, nối như `jobs/assessment_ai.py` nhưng không thử lại: lỗi thành `status="failed"`."""
    req = inp.request
    scores = {item.code: score_deterministic(item, result) for item in req.criteria}
    targets = review_targets(req, scores)
    reason = skip_reason(req, llm_enabled=True, has_step=grader.step is not None, targets=targets)
    if reason is not None or grader.step is None:
        return skipped_review(reason or "disabled")
    limit = grader.settings.sandbox.submit_file_max_bytes
    files = {
        name: data.decode("utf-8", "replace")
        for name, data in inp.submitted.items()
        if len(data) <= limit
    }
    if not files:
        return skipped_review("no_room_for_code")
    _say(f"{label} · review")
    try:
        return await grader.step.review(
            ReviewInput(
                request_id=label,
                student_ref=req.student_ref,
                files=files,
                redacted_lines=req.redacted_lines,
                policy=req.policy,
                targets=targets,
                evidence_lines=build_evidence_lines(req, result),
            )
        )
    except Exception as err:  # noqa: BLE001 - giữ kết quả S1–S4 của bài
        _say(f"{label} · nhận xét lỗi {type(err).__name__}")
        unavailable = isinstance(err, LlmUnavailable)
        return ReviewOutcome(
            status="failed", reason="provider_unavailable" if unavailable else "internal_error"
        )


async def _no_beat() -> None:
    """Không có hàng đợi nên không có lease để gia hạn."""


def _say(text: str) -> None:
    print(text, file=sys.stderr, flush=True)


def _llm_settings(review: str) -> Settings | None:
    """Đọc như `ai-worker`; biến không dùng ở đây được điền chỗ trống."""
    if review == "off":
        return None
    unused = {"AI_SERVICE_TOKEN": "-" * 32, "MONGODB_URI": "-", "MONGODB_DB": "-"}
    return load_settings({**os.environ, **unused, "LLM_PROVIDER": review})


def _review_step(settings: Settings) -> ReviewStep:
    return LlmReviewStep(build_llm_clients(settings).review, NoopTracer(), settings)


def _runner_settings() -> RunnerSettings:
    return RunnerSettings(
        mongodb_uri="-",
        mongodb_db="-",
        runner_id=f"grade-{uuid.uuid4().hex[:8]}",
        sandbox=load_sandbox_settings(),
        static=load_static_settings(),
    )


def _ping(sandbox: Sandbox, fix: str) -> None:
    try:
        sandbox.ping()
    except SandboxImageMissing as exc:
        raise SandboxUnavailable(f"thiếu image {sandbox.image}. Chạy từ gốc repo: {fix}") from exc
    except SandboxUnavailable as exc:
        raise SandboxUnavailable(
            f"{exc}. Kiểm tra {DOCKER_HOST_HINT}; thiếu image thì chạy từ gốc repo: {fix}"
        ) from exc


def _folders(submissions: Path) -> list[Path]:
    if not submissions.is_dir():
        raise _BadRun(f"{submissions}: không phải thư mục")
    folders = sorted((item for item in submissions.iterdir() if item.is_dir()), key=_label)
    if not folders:
        raise _BadRun(f"{submissions}: không có thư mục bài nào")
    return folders


def _label(folder: Path) -> str:
    return folder.name


def _started_meta(out_dir: Path, meta: dict) -> dict:
    """Thư mục đã có lượt chấm thì giữ ngày bắt đầu của nó, và phải cùng điều kiện đo."""
    path = out_dir / "run.json"
    if not path.exists():
        if (out_dir / "results.jsonl").exists():
            raise _BadRun(f"{out_dir} đã có kết quả nhưng thiếu run.json; dùng --out-dir mới")
        return meta
    try:
        started = json.loads(path.read_text("utf-8"))
    except ValueError as exc:
        raise _BadRun(f"{path} không đọc được; dùng --out-dir mới") from exc
    changed = [
        f"{key}: {started.get(key)} → {meta[key]}"
        for key in _RESUME_KEYS
        if started.get(key) != meta[key]
    ]
    if changed:
        raise _BadRun(
            f"{out_dir} đã chấm trong điều kiện khác ({'; '.join(changed)}); "
            "chạy lại đúng điều kiện cũ hoặc dùng --out-dir mới"
        )
    return {**meta, "date": started["date"]}


def _finished_rows(path: Path) -> dict[str, dict]:
    """Dòng `succeeded` theo nhãn. Phần cuối chưa có xuống dòng là dòng bị cắt lúc đang ghi."""
    if not path.exists():
        return {}
    *lines, _cut = path.read_bytes().split(b"\n")
    rows: dict[str, dict] = {}
    for number, line in enumerate(lines, start=1):
        try:
            row = json.loads(line)
        except ValueError as exc:
            raise _BadRun(f"{path}: dòng {number} hỏng; sửa file hoặc dùng --out-dir mới") from exc
        if row["status"] == STATUS_OK:
            rows[row["label"]] = row
    return rows


def _line(row: Mapping[str, object]) -> str:
    return json.dumps(row, ensure_ascii=False) + "\n"


def _replace(path: Path, text: str) -> None:
    temporary = path.with_name(f"{path.name}.tmp")
    temporary.write_text(text, encoding="utf-8")
    os.replace(temporary, path)


def _write_rows(path: Path, rows: Mapping[str, dict]) -> None:
    _replace(path, "".join(_line(rows[label]) for label in sorted(rows)))


async def _grade_all(folders: Sequence[Path], grader: _Grader, path: Path) -> list[dict]:
    rows = _finished_rows(path)
    # Bỏ dòng hỏng và dòng `failed` trước: bài của chúng được chấm lại ngay dưới đây.
    _write_rows(path, rows)
    for folder in folders:
        label = folder.name
        if label in rows:
            continue
        row = await _grade(folder, grader)
        is_last = all(label > done for done in rows)
        rows[label] = row
        if is_last:
            with path.open("a", encoding="utf-8") as out:
                out.write(_line(row))
                out.flush()
        else:
            _write_rows(path, rows)
    return list(rows.values())


def _run(args: argparse.Namespace, sandbox: Sandbox | None, static_sandbox: Sandbox | None) -> int:
    config = load_local_config(args.config)
    folders = _folders(args.submissions)
    settings = _runner_settings()
    llm = _llm_settings(args.review)
    commit = commit_label(_AI_DIR)
    dirty = _COMMIT.fullmatch(commit) is None
    if args.review == "real" and dirty:
        raise _BadRun(f"--review real cần cây làm việc đã commit, đang là: {commit}")

    sandbox = sandbox or DockerSandbox.from_env(
        image=settings.sandbox.image, runner_id=settings.runner_id
    )
    static_sandbox = static_sandbox or DockerSandbox.from_env(
        image=settings.static.image, runner_id=settings.runner_id
    )
    meta = _started_meta(
        args.out_dir,
        {
            "commit": commit,
            "dirty": dirty,
            "date": datetime.now(UTC).isoformat(timespec="seconds"),
            "review": args.review,
            # chỉ là route đã cấu hình; model đã trả lời nằm ở `review.model` của từng dòng
            "models": {"primary": llm.review_model_primary, "fallback": llm.review_model_fallback}
            if llm is not None and args.review == "real"
            else None,
            "promptVersion": None if llm is None else ASSESSMENT_REVIEW_PROMPT_ID,
            "sandboxImage": sandbox.image,
            "staticImage": static_sandbox.image,
            "configSha256": config.sha256,
            "count": len(folders),
        },
    )
    _ping(sandbox, f"docker pull {sandbox.image}")
    _ping(
        static_sandbox,
        f"docker build -t {static_sandbox.image} -f ai/runner/static.Dockerfile ai/runner",
    )
    grader = _Grader(
        config=config,
        settings=settings,
        sandbox=sandbox,
        static_sandbox=static_sandbox,
        step=None if llm is None else _review_step(llm),
    )
    if args.review == "real":
        _say(_IDENTITY_WARNING)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    _replace(args.out_dir / "run.json", json.dumps(meta, ensure_ascii=False, indent=2) + "\n")
    rows = asyncio.run(_grade_all(folders, grader, args.out_dir / "results.jsonl"))
    failed = sum(row["status"] == STATUS_FAILED for row in rows)
    print(f"{len(rows)} bài, {failed} hỏng: {args.out_dir / 'results.jsonl'}")
    return 1 if failed else 0


def main(
    argv: list[str] | None = None,
    *,
    sandbox: Sandbox | None = None,
    static_sandbox: Sandbox | None = None,
) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.assessment_runner")
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run")
    run.add_argument("--config", type=Path, required=True)
    run.add_argument("--submissions", type=Path, required=True)
    run.add_argument("--out-dir", type=_out_dir, required=True)
    run.add_argument("--review", choices=["off", "fake", "real"], default="off")
    args = parser.parse_args(argv)
    try:
        return _run(args, sandbox, static_sandbox)
    except (ConfigError, SettingsError, _BadRun) as exc:
        _say(str(exc))
        return 2
    except SandboxUnavailable as exc:
        _say(f"Không dùng được sandbox: {exc}")
        return 3


if __name__ == "__main__":
    sys.exit(main())
