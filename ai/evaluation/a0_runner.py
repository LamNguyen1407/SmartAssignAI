"""Chạy bộ câu hỏi qua backend hiện tại (A0) và ghi kết quả từng câu ra JSONL."""

import argparse
import json
import os
import sys
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path

import httpx

from evaluation.dataset import Question, load_dataset
from evaluation.report import read_grades, summarize, write_grading_sheet

ENV_IDENTIFIER = "A0_IDENTIFIER"
ENV_PASSWORD = "A0_PASSWORD"


@dataclass(frozen=True)
class A0Result:
    id: str
    answer: str | None
    latency_ms: float | None
    http_status: int | None
    chat_session_id: str | None
    error: str | None
    requests: int


class AuthError(RuntimeError):
    pass


class BackendClient:
    def __init__(
        self,
        base_url: str,
        *,
        transport: httpx.BaseTransport | None = None,
        timeout_s: float = 120.0,
    ) -> None:
        self._http = httpx.Client(base_url=base_url, transport=transport, timeout=timeout_s)

    def login(self, identifier: str, password: str) -> None:
        response = self._http.post(
            "/auth/login", json={"identifier": identifier, "password": password}
        )
        if response.status_code in (401, 403) or not response.is_success:
            raise AuthError(f"Đăng nhập thất bại: HTTP {response.status_code}")

    def ask(self, course_id: str, question: str, chat_session_id: str | None) -> httpx.Response:
        body = {"question": question, "courseId": course_id}
        if chat_session_id:
            body["chatSessionID"] = chat_session_id
        return self._http.post("/chat/question", json=body)


def load_results(path: Path) -> dict[str, A0Result]:
    if not path.exists():
        return {}
    results: dict[str, A0Result] = {}
    lines = path.read_text(encoding="utf-8").splitlines()
    for number, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        try:
            record = json.loads(line)
        except json.JSONDecodeError as err:
            if number == len(lines):
                break  # dòng cuối bị cắt dở do tiến trình chết giữa lúc ghi; câu đó sẽ chạy lại
            raise ValueError(f"{path}:{number}: dòng JSON hỏng, xoá dòng này rồi chạy lại") from err
        results[record["id"]] = A0Result(**record)
    return results


def _drop_partial_tail(path: Path) -> None:
    """Cắt phần đuôi chưa kết thúc bằng xuống dòng để dòng ghi tiếp theo không dính vào nó."""
    if not path.exists():
        return
    data = path.read_bytes()
    if data and not data.endswith(b"\n"):
        path.write_bytes(data[: data.rfind(b"\n") + 1])


def _failure(q: Question, status: int | None, message: str, requests: int) -> A0Result:
    return A0Result(q.id, None, None, status, None, message, requests)


def _check_auth(response: httpx.Response) -> None:
    if response.status_code in (401, 403):
        raise AuthError(
            f"Backend trả HTTP {response.status_code}: phiên đăng nhập hết hạn hoặc không đủ quyền"
        )


def _run_question(
    q: Question,
    client: BackendClient,
    course_id: str,
    clock: Callable[[], float],
) -> A0Result:
    turns = [t.content for t in q.history if t.role == "user"] + [q.question]
    session: str | None = None
    requests = 0
    latency_ms: float | None = None
    response: httpx.Response | None = None
    for index, text in enumerate(turns):
        last = index == len(turns) - 1
        requests += 1
        try:
            started = clock() if last else 0.0
            response = client.ask(course_id, text, session)
            if last:
                latency_ms = (clock() - started) * 1000
        except httpx.TransportError as err:  # gồm cả TimeoutException
            return _failure(q, None, f"{type(err).__name__}: {err}", requests)
        _check_auth(response)
        if not response.is_success:
            return _failure(
                q,
                response.status_code,
                f"HTTP {response.status_code}: {response.text[:200]}",
                requests,
            )
        try:
            session = response.json()["chatSessionID"]
        except (ValueError, KeyError, TypeError) as err:
            return _failure(q, response.status_code, f"InvalidResponse: {err!r}", requests)
    assert response is not None
    answer = response.json().get("answer")
    return A0Result(q.id, answer, latency_ms, response.status_code, session, None, requests)


def run_a0(
    questions: list[Question],
    client: BackendClient,
    course_id: str,
    out_path: Path,
    *,
    clock: Callable[[], float] = time.perf_counter,
) -> list[A0Result]:
    done = load_results(out_path)
    _drop_partial_tail(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("a", encoding="utf-8") as out:
        for q in questions:
            if q.id in done and done[q.id].error is None:
                continue
            result = _run_question(q, client, course_id, clock)
            out.write(json.dumps(asdict(result), ensure_ascii=False) + "\n")
            out.flush()
            done[q.id] = result
    return [done[q.id] for q in questions if q.id in done]


def _select(path: Path, split: str) -> list[Question]:
    questions = load_dataset(path)
    return questions if split == "all" else [q for q in questions if q.split == split]


def _cmd_run(args: argparse.Namespace) -> int:
    identifier, password = os.environ.get(ENV_IDENTIFIER), os.environ.get(ENV_PASSWORD)
    missing = [n for n, v in ((ENV_IDENTIFIER, identifier), (ENV_PASSWORD, password)) if not v]
    if missing:
        print(f"Thiếu biến môi trường: {', '.join(missing)}", file=sys.stderr)
        return 2
    questions = _select(args.dataset, args.split)
    out_dir: Path = args.out_dir
    client = BackendClient(args.base_url)
    try:
        client.login(identifier, password)
        results = run_a0(questions, client, args.course_id, out_dir / "results.jsonl")
    except AuthError as err:
        print(str(err), file=sys.stderr)
        return 1
    cleared = write_grading_sheet(questions, {r.id: r for r in results}, out_dir / "grading.csv")
    if cleared:
        print(f"Đã bỏ điểm cũ vì câu trả lời đã đổi, cần chấm lại: {', '.join(cleared)}")
    return 0


def _cmd_summarize(args: argparse.Namespace) -> int:
    questions = _select(args.dataset, "all")
    results = load_results(args.out_dir / "results.jsonl")
    grading = args.out_dir / "grading.csv"
    grades = read_grades(grading) if grading.exists() else None
    text = summarize(questions, results, grades)
    (args.out_dir / "summary.md").write_text(text, encoding="utf-8")
    print(text)
    return 0


def _out_dir(value: str) -> Path:
    # Biến shell chưa đặt cho ra chuỗi rỗng, mà Path("") là thư mục hiện tại.
    if not value.strip():
        raise argparse.ArgumentTypeError("không được rỗng")
    return Path(value)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.a0_runner")
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run")
    run.add_argument("--base-url", required=True)
    run.add_argument("--course-id", required=True)
    run.add_argument("--dataset", type=Path, required=True)
    run.add_argument("--out-dir", type=_out_dir, required=True)
    run.add_argument("--split", choices=["all", "dev", "test"], default="all")
    run.set_defaults(func=_cmd_run)
    summ = sub.add_parser("summarize")
    summ.add_argument("--dataset", type=Path, required=True)
    summ.add_argument("--out-dir", type=_out_dir, required=True)
    summ.set_defaults(func=_cmd_summarize)
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
