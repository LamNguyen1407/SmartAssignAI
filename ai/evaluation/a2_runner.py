"""Chạy bộ câu hỏi qua `POST /v1/answers/stream` (nhánh A1, A2) và ghi kết quả từng câu ra JSONL."""

import argparse
import asyncio
import hashlib
import json
import os
import shlex
import subprocess
import sys
import time
import uuid
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

import httpx

from app.settings import SettingsError, load_settings
from evaluation.a0_runner import AuthError, _drop_partial_tail, _out_dir
from evaluation.dataset import Question, file_sha256, load_dataset
from evaluation.sse import SseParser

ENV_TOKEN = "AI_SERVICE_TOKEN"
EVAL_USER_REF = hashlib.sha256(b"evaluation").hexdigest()[:32]
UNAVAILABLE = "provider_unavailable"


@dataclass(frozen=True)
class A2Result:
    id: str
    status: str | None
    answer: str | None
    citations: list[dict]
    usage: dict | None
    checks: dict | None
    mode: str | None
    trace_id: str | None
    ttft_ms: float | None
    total_ms: float | None
    error: str | None
    requests: int
    llm_calls: int
    retrieval: dict | None = None


@dataclass(frozen=True)
class StreamOutcome:
    final: dict | None
    memory: dict | None
    error: dict | None
    text: str
    ttft_ms: float | None
    total_ms: float | None


@dataclass(frozen=True)
class RunConfig:
    assignment_id: str
    spec_document_id: str
    protected_identifiers: tuple[str, ...]
    max_code_lines: int = 10
    user_ref: str = EVAL_USER_REF
    mode: Literal["full_context", "retrieval"] | None = None  # None: ai-api tự chọn


class FakeModelError(Exception):
    pass


class ProviderOutage(Exception):
    def __init__(self, done: int) -> None:
        super().__init__(f"provider_unavailable liên tiếp sau {done} câu")
        self.done = done


class ResumeMismatch(Exception):
    """Thư mục đã có câu trả lời của một cấu hình khác: chạy tiếp sẽ trộn hai cấu hình."""


class AnswerStreamClient:
    def __init__(
        self,
        http: httpx.AsyncClient,
        token: str,
        *,
        clock: Callable[[], float] = time.perf_counter,
    ) -> None:
        self._http = http
        self._token = token
        self._clock = clock

    async def ask(self, body: dict) -> StreamOutcome:
        headers = {"Authorization": f"Bearer {self._token}", "X-Request-Id": body["requestId"]}
        parser = SseParser()
        text: list[str] = []
        final = memory = error = None
        ttft_ms = total_ms = None
        started = self._clock()

        def failure(code: str, message: str) -> StreamOutcome:
            return StreamOutcome(None, None, {"code": code, "message": message}, "".join(text),
                                 ttft_ms, None)  # fmt: skip

        try:
            async with self._http.stream(
                "POST", "/v1/answers/stream", json=body, headers=headers
            ) as response:
                if response.status_code in (401, 403):
                    raise AuthError(f"ai-api trả HTTP {response.status_code}: token không hợp lệ")
                if not response.is_success:
                    raw = (await response.aread()).decode("utf-8", "replace")
                    return failure(f"http_{response.status_code}", raw[:200])
                done = False
                async for chunk in response.aiter_text():
                    for frame in parser.feed(chunk):
                        try:
                            data = json.loads(frame.data)
                        except json.JSONDecodeError:
                            return failure("invalid_frame", frame.event)
                        if frame.event == "delta":
                            if ttft_ms is None:
                                ttft_ms = (self._clock() - started) * 1000
                            text.append(data.get("text", ""))
                        elif frame.event == "final" and final is None:
                            total_ms = (self._clock() - started) * 1000
                            final = data
                        elif frame.event == "memory":
                            memory = data
                        elif frame.event == "error":
                            error, done = data, True
                            break
                    if done:
                        break
                parser.finish()
        except httpx.TransportError as err:
            return failure(type(err).__name__, str(err))
        return StreamOutcome(final, memory, error, "".join(text), ttft_ms, total_ms)


def load_a2_results(path: Path) -> dict[str, A2Result]:
    if not path.exists():
        return {}
    results: dict[str, A2Result] = {}
    lines = path.read_text(encoding="utf-8").splitlines()
    for number, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        try:
            record = json.loads(line)
        except json.JSONDecodeError as err:
            if number == len(lines):
                break  # dòng cuối bị cắt dở; câu đó sẽ chạy lại
            raise ValueError(f"{path}:{number}: dòng JSON hỏng, xoá dòng này rồi chạy lại") from err
        results[record["id"]] = A2Result(**record)
    return results


def _body(q: Question, text: str, history: list[dict], summary: str, config: RunConfig) -> dict:
    return {
        "requestId": uuid.uuid4().hex,
        "assignmentId": config.assignment_id,
        "specDocumentId": config.spec_document_id,
        "question": text,
        "history": history,
        "historySummary": summary,
        "userRef": config.user_ref,
        "policy": {
            "protectedIdentifiers": list(config.protected_identifiers),
            "maxCodeLines": config.max_code_lines,
        },
        "modeOverride": config.mode,
    }


def _error_text(outcome: StreamOutcome) -> str:
    assert outcome.error is not None
    return f"{outcome.error.get('code')}: {outcome.error.get('message', '')}"


async def _run_question(q: Question, client: AnswerStreamClient, config: RunConfig) -> A2Result:
    turns = [t.content for t in q.history if t.role == "user"] + [q.question]
    history: list[dict] = []
    summary = ""
    requests = llm_calls = 0
    outcome: StreamOutcome | None = None
    for index, text in enumerate(turns):
        requests += 1
        outcome = await client.ask(_body(q, text, history, summary, config))
        if outcome.final is not None:
            llm_calls += int((outcome.final.get("usage") or {}).get("llmCalls", 0))
        if outcome.error is not None or outcome.final is None:
            break
        if index < len(turns) - 1:
            n = len(history)
            history += [
                {"id": f"{q.id}-h{n}", "role": "user", "content": text},
                {"id": f"{q.id}-h{n + 1}", "role": "assistant", "content": outcome.final["answer"]},
            ]
            if outcome.memory is not None:
                summary = outcome.memory.get("historySummary", summary)
    assert outcome is not None
    final = outcome.final
    if outcome.error is not None:
        error: str | None = _error_text(outcome)
    elif final is None:
        error = "no_final"
    else:
        error = None
    if error is not None:
        return A2Result(q.id, None, outcome.text, [], None, None, None, None, outcome.ttft_ms,
                        None, error, requests, llm_calls)  # fmt: skip
    assert final is not None
    return A2Result(
        id=q.id,
        status=final.get("status"),
        answer=final.get("answer"),
        citations=final.get("citations") or [],
        usage=final.get("usage"),
        checks=final.get("checks"),
        mode=final.get("mode"),
        trace_id=final.get("traceId"),
        ttft_ms=outcome.ttft_ms,
        total_ms=outcome.total_ms,
        error=None,
        requests=requests,
        llm_calls=llm_calls,
        retrieval=final.get("retrieval"),
    )


def is_fake_model(name: str) -> bool:
    return name.startswith("fake")


async def run_a2(
    questions: list[Question],
    client: AnswerStreamClient,
    config: RunConfig,
    out_path: Path,
    *,
    allow_fake: bool = False,
    max_consecutive_unavailable: int = 3,
    on_result: Callable[[A2Result], None] | None = None,
) -> list[A2Result]:
    done = load_a2_results(out_path)
    _drop_partial_tail(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    unavailable = 0
    model_checked = False
    ran = 0
    with out_path.open("a", encoding="utf-8") as out:
        for q in questions:
            if q.id in done and done[q.id].error is None:
                continue
            result = await _run_question(q, client, config)
            out.write(json.dumps(asdict(result), ensure_ascii=False) + "\n")
            out.flush()
            done[q.id] = result
            ran += 1
            if on_result is not None:
                on_result(result)
            if not model_checked and result.usage is not None:
                model_checked = True
                if not allow_fake and is_fake_model(str(result.usage.get("model", ""))):
                    raise FakeModelError(str(result.usage.get("model")))
            if result.error is not None and result.error.startswith(f"{UNAVAILABLE}:"):
                unavailable += 1
                if unavailable >= max_consecutive_unavailable:
                    raise ProviderOutage(ran)
            else:
                unavailable = 0
    return [done[q.id] for q in questions if q.id in done]


def _select(path: Path, split: str, limit: int | None) -> tuple[list[Question], str]:
    questions = load_dataset(path)
    chosen = questions if split == "all" else [q for q in questions if q.split == split]
    return (chosen[:limit] if limit else chosen), hashlib.sha256(path.read_bytes()).hexdigest()


def _commit() -> str | None:
    try:
        out = subprocess.run(
            ["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True, timeout=10
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() or None


RESUME_KEYS = (
    "commit",
    "combo",
    "mode",
    "datasetSha256",
    "split",
    "specDocumentId",
    "format",
    "maxCodeLines",
)
# Thư mục đo từ trước khi có các khoá này thì không có gì để so.
_SERVICE_ENV = ("AUX_", "RETRIEVAL_")
SETTING_KEYS = ("auxModel", "auxThinking", "retrieval", "specSha256")


def _service_settings() -> dict:
    """Cấu hình `ai-api` đọc từ cùng biến môi trường; là giá trị của tiến trình đo, không hỏi service.

    Biến không dùng ở đây được điền chỗ trống: lệnh đo không cần Mongo hay key của nhà cung cấp.
    """
    unused = {"AI_SERVICE_TOKEN": "-" * 32, "MONGODB_URI": "-", "MONGODB_DB": "-"}
    settings = load_settings({**os.environ, **unused, "LLM_PROVIDER": "fake"})
    return {
        "auxModel": {
            "primary": settings.aux_model_primary,
            "fallback": settings.aux_model_fallback,
        },
        "auxThinking": settings.aux_thinking,
        "retrieval": {
            "branchK": settings.retrieval_branch_k,
            "numCandidates": settings.retrieval_num_candidates,
            "rrfK": settings.retrieval_rrf_k,
            "topK": settings.retrieval_top_k,
            "contextTokenBudget": settings.retrieval_context_token_budget,
            "changeLogMaxTokens": settings.retrieval_change_log_max_tokens,
        },
    }


def _started_meta(out_dir: Path, meta: dict) -> dict:
    """Thông tin lần chạy: thư mục đã có câu trả lời giữ commit và ngày bắt đầu của nó.

    Khoá của `SETTING_KEYS` mà file cũ không có thì bỏ ra, không gán cho câu trả lời đã có.
    Chỉ có dòng lỗi thì coi như chưa chạy, vì câu lỗi được chạy lại.
    """
    results = load_a2_results(out_dir / "results.jsonl").values()
    if all(r.error is not None for r in results):
        return meta
    path = out_dir / "run.json"
    if not path.exists():
        raise ResumeMismatch(f"{out_dir} đã có câu trả lời nhưng thiếu run.json")
    started = json.loads(path.read_text("utf-8"))
    unknown = set(SETTING_KEYS) - set(started)
    changed = [
        f"{key}: {started.get(key)} → {meta[key]}"
        for key in (*RESUME_KEYS, *SETTING_KEYS)
        if key not in unknown and started.get(key) != meta[key]
    ]
    if changed:
        raise ResumeMismatch(
            f"{out_dir} đã chạy bằng cấu hình khác ({'; '.join(changed)}); "
            "chạy lại đúng cấu hình cũ hoặc dùng --out-dir mới"
        )
    kept = {key: value for key, value in meta.items() if key not in unknown}
    return {**kept, "date": started["date"]}


def _served_models(results: dict[str, A2Result]) -> list[str]:
    models: dict[str, None] = {}
    for r in results.values():
        if r.usage and r.usage.get("model"):
            models[str(r.usage["model"])] = None
    return list(models)


def _resume_command(args: argparse.Namespace) -> str:
    parts = [
        "python -m evaluation.a2_runner run",
        f"--base-url {shlex.quote(args.base_url)}",
        f"--job-id {shlex.quote(args.job_id)}",
        f"--assignment-id {shlex.quote(args.assignment_id)}",
        f"--format {args.format}",
        f"--dataset {shlex.quote(str(args.dataset))}",
        f"--out-dir {shlex.quote(str(args.out_dir))}",
        f"--split {args.split}",
        f"--max-code-lines {args.max_code_lines}",
    ]
    if args.mode:
        parts.append(f"--mode {args.mode}")
    if args.combo:
        parts.append(f"--combo {shlex.quote(args.combo)}")
    if args.spec_file:
        parts.append(f"--spec-file {shlex.quote(str(args.spec_file))}")
    if args.limit:
        parts.append(f"--limit {args.limit}")
    if args.allow_fake:
        parts.append("--allow-fake")
    return " ".join(parts)


async def _fetch_job(http: httpx.AsyncClient, token: str, job_id: str) -> dict:
    headers = {"Authorization": f"Bearer {token}", "X-Request-Id": uuid.uuid4().hex}
    response = await http.get(f"/v1/jobs/{job_id}", headers=headers)
    if response.status_code in (401, 403):
        raise AuthError(f"ai-api trả HTTP {response.status_code}: token không hợp lệ")
    response.raise_for_status()
    return response.json()


async def _cmd_run_async(
    args: argparse.Namespace,
    token: str,
    settings: dict,
    transport: httpx.AsyncBaseTransport | None,
) -> int:
    questions, dataset_sha = _select(args.dataset, args.split, args.limit)
    out_dir: Path = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    results_path = out_dir / "results.jsonl"
    async with httpx.AsyncClient(
        base_url=args.base_url, transport=transport, timeout=httpx.Timeout(120.0)
    ) as http:
        job = await _fetch_job(http, token, args.job_id)
        result = job.get("result") or {}
        document_id = job.get("documentId")
        if job.get("status") != "succeeded" or not document_id:
            print(f"Job {args.job_id} chưa xong hoặc không có documentId", file=sys.stderr)
            return 2
        config = RunConfig(
            assignment_id=args.assignment_id,
            spec_document_id=document_id,
            protected_identifiers=tuple(
                (result.get("suggestions") or {}).get("protectedIdentifiers") or []
            ),
            max_code_lines=args.max_code_lines,
            mode=args.mode,
        )
        meta = {
            "commit": _commit(),
            "date": datetime.now(UTC).isoformat(timespec="seconds"),
            "baseUrl": args.base_url,
            "datasetPath": str(args.dataset),
            "datasetSha256": dataset_sha,
            "split": args.split,
            "jobId": args.job_id,
            "specDocumentId": document_id,
            "format": args.format,
            "embeddingModel": result.get("embeddingModel"),
            "servedModels": _served_models(load_a2_results(results_path)),
            "maxCodeLines": args.max_code_lines,
            "allowFake": args.allow_fake,
            "mode": args.mode,
            "combo": args.combo,
            "outline": result.get("outline") or [],
            **settings,
        }
        try:
            meta = _started_meta(out_dir, meta)
        except ResumeMismatch as err:
            print(str(err), file=sys.stderr)
            return 2
        run_json = out_dir / "run.json"

        def write_meta(_: A2Result | None = None) -> None:
            meta["servedModels"] = _served_models(load_a2_results(results_path))
            run_json.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", "utf-8")

        write_meta()
        client = AnswerStreamClient(http, token)
        try:
            await run_a2(
                questions,
                client,
                config,
                results_path,
                allow_fake=args.allow_fake,
                on_result=write_meta,
            )
        except AuthError as err:
            print(str(err), file=sys.stderr)
            return 2
        except FakeModelError:
            print("model giả; chỉ dùng --allow-fake trong CI", file=sys.stderr)
            return 2
        except ProviderOutage as err:
            print(
                f"Nhà cung cấp hết quota hoặc không dùng được ({err}). "
                f"Chạy lại đúng lệnh này vào lần sau để chạy tiếp:\n{_resume_command(args)}",
                file=sys.stderr,
            )
            return 4
    return 0


def _cmd_run(args: argparse.Namespace, transport: httpx.AsyncBaseTransport | None = None) -> int:
    token = (os.environ.get(ENV_TOKEN) or "").strip()
    if not token:
        print(f"Thiếu biến môi trường: {ENV_TOKEN}", file=sys.stderr)
        return 2
    try:
        settings = _service_settings()
        settings["specSha256"] = file_sha256(args.spec_file) if args.spec_file else None
    except (SettingsError, OSError) as err:
        print(str(err), file=sys.stderr)
        return 2
    if not any(name.startswith(_SERVICE_ENV) for name in os.environ):
        print(
            "Không có biến AUX_*, RETRIEVAL_* nào: run.json sẽ ghi giá trị mặc định. Service chạy "
            "bằng deploy/.env thì nạp file đó vào shell này trước",
            file=sys.stderr,
        )
    try:
        return asyncio.run(_cmd_run_async(args, token, settings, transport))
    except AuthError as err:
        print(str(err), file=sys.stderr)
        return 2
    except httpx.HTTPError as err:
        print(f"Gọi ai-api lỗi: {type(err).__name__}", file=sys.stderr)
        return 2


def main(
    argv: list[str] | None = None, *, transport: httpx.AsyncBaseTransport | None = None
) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.a2_runner")
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run")
    run.add_argument("--base-url", required=True)
    run.add_argument("--job-id", required=True)
    run.add_argument("--assignment-id", required=True)
    run.add_argument("--format", required=True, choices=["md", "pdf", "docx", "txt"])
    run.add_argument("--dataset", type=Path, required=True)
    run.add_argument("--out-dir", type=_out_dir, required=True)
    run.add_argument("--split", choices=["all", "dev", "test"], default="all")
    run.add_argument("--limit", type=int, default=None)
    run.add_argument("--max-code-lines", type=int, default=10)
    run.add_argument("--mode", choices=["full_context", "retrieval"], default=None)
    run.add_argument("--combo", default=None, help="nhãn tổ hợp model và mức thinking đang đo")
    run.add_argument("--spec-file", type=Path, default=None, help="file đề đã nạp, để ghi SHA-256")
    run.add_argument("--allow-fake", action="store_true")
    args = parser.parse_args(argv)
    return _cmd_run(args, transport)


if __name__ == "__main__":
    sys.exit(main())
