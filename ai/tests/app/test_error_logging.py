"""Lỗi bất ngờ chỉ để lại kiểu và vị trí trong log: thông báo có thể chứa câu hỏi hay bài nộp."""

import asyncio
import json
import logging
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from types import SimpleNamespace

import httpx
import pytest
import uvicorn
from conftest import make_settings
from test_answer_route import F4, HEADERS

import app.api
import app.routes.answers
import jobs.worker
from app.logging import JsonFormatter, configure_logging, error_fields
from app.settings import SettingsError

pytestmark = pytest.mark.anyio

MARKER = "CAU-HOI-CUA-SINH-VIEN"


@pytest.fixture(autouse=True)
def restore_logging() -> Iterator[None]:
    saved = [
        (logger, list(logger.handlers), logger.level, logger.propagate, logger.disabled)
        for logger in map(
            logging.getLogger, (None, "ai", "uvicorn", "uvicorn.error", "uvicorn.access")
        )
    ]
    yield
    for logger, handlers, level, propagate, disabled in saved:
        logger.handlers[:], logger.propagate = handlers, propagate
        logger.disabled = disabled
        logger.setLevel(level)


def raise_marker() -> None:
    raise RuntimeError(MARKER)


def caught(call=raise_marker) -> Exception:
    try:
        call()
    except Exception as err:  # noqa: BLE001
        return err
    raise AssertionError("không ném lỗi")


def lines(text: str) -> list[dict]:
    return [json.loads(line) for line in text.splitlines()]


def test_error_fields_give_type_and_place_only() -> None:
    fields = error_fields(caught())
    assert fields["error"] == "RuntimeError"
    assert fields["frames"][-1].endswith(" raise_marker")
    assert "test_error_logging.py:" in fields["frames"][-1]
    assert "causes" not in fields and MARKER not in str(fields)


def test_error_fields_name_causes_and_group_members() -> None:
    def chained() -> None:
        try:
            raise_marker()
        except RuntimeError as err:
            raise ValueError(MARKER) from err

    fields = error_fields(ExceptionGroup(MARKER, [caught(chained)]))
    assert fields["error"] == "ExceptionGroup"
    assert [cause["error"] for cause in fields["causes"]] == ["ValueError", "RuntimeError"]
    assert fields["causes"][1]["frames"][-1].endswith(" raise_marker")
    assert MARKER not in str(fields)


def test_error_fields_survive_a_cause_cycle_and_deep_recursion() -> None:
    err = caught()
    err.__cause__ = err
    assert "causes" not in error_fields(err)

    def deep() -> None:
        deep()

    assert len(error_fields(caught(deep))["frames"]) <= 30


def test_formatter_drops_the_message_of_exc_info() -> None:
    err = caught()
    info = (type(err), err, err.__traceback__)
    record = logging.LogRecord("lib", logging.ERROR, __file__, 1, "lib_failed", None, info)
    text = JsonFormatter().format(record)
    assert MARKER not in text
    assert json.loads(text)["error"] == "RuntimeError"


async def test_unretrieved_task_error_keeps_the_message_out(
    capsys: pytest.CaptureFixture[str],
) -> None:
    configure_logging("INFO")
    err = caught()
    # asyncio ghép repr của task, có cả thông báo của ngoại lệ, vào dòng log
    task = asyncio.get_running_loop().create_future()
    task.set_exception(err)
    asyncio.get_running_loop().default_exception_handler(
        {"message": "Task exception was never retrieved", "exception": err, "future": task}
    )
    task.exception()
    output = capsys.readouterr().err
    assert MARKER not in output
    [line] = lines(output)
    assert line["event"] == "Task exception was never retrieved"
    assert line["error"] == "RuntimeError"


@pytest.mark.parametrize(
    "message",
    [
        f"Exception in callback main.<locals>.<lambda>('{MARKER}')\nhandle: <Handle>",
        f"Exception in callback TaskGroup._on_task_done(<Task finishe...{MARKER}')>)",
    ],
)
def test_asyncio_callback_line_drops_the_arguments(message: str) -> None:
    """Python 3.12 ghép tham số của callback vào ngay dòng đầu."""
    record = logging.LogRecord("asyncio", logging.ERROR, __file__, 1, message, None, None)
    text = JsonFormatter().format(record)
    assert MARKER not in text
    assert json.loads(text)["event"].startswith("Exception in callback ")


@pytest.mark.parametrize(
    "library",
    [
        "groq._base_client",
        "pymongo.command",
        "httpx",
        "httpcore.http11",
        "google_genai",
        "langfuse",
    ],
)
def test_debug_level_is_for_our_own_loggers_only(
    library: str, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    configure_logging("DEBUG")
    logging.getLogger("ai.answer").debug("own_debug")
    logger = logging.getLogger(library)
    logger.debug("request %s", MARKER)
    monkeypatch.setattr(logger, "level", logging.DEBUG)  # thư viện tự bật debug cho mình
    logger._cache.clear()
    logger.debug("request %s", MARKER)
    logger.warning("library_warning")
    output = capsys.readouterr().err
    assert MARKER not in output
    assert [line["event"] for line in lines(output)] == ["own_debug", "library_warning"]


def test_a_stricter_level_applies_to_libraries_too(capsys: pytest.CaptureFixture[str]) -> None:
    configure_logging("WARNING")
    logging.getLogger("ai.answer").info("own_info")
    logging.getLogger("httpx").info("library_info")
    assert capsys.readouterr().err == ""


@asynccontextmanager
async def serving(deps: SimpleNamespace) -> AsyncIterator[str]:
    # không tắt access log ở đây: `ai/README.md` khởi động không có `--no-access-log`
    config = uvicorn.Config(lambda: app.api.create_app(deps=deps), factory=True, port=0)
    server = uvicorn.Server(config)
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.01)
    try:
        yield f"http://127.0.0.1:{server.servers[0].sockets[0].getsockname()[1]}"
    finally:
        server.should_exit = True
        await task


async def test_failed_route_logs_its_request_id_once(capfd: pytest.CaptureFixture[str]) -> None:
    async def broken(submission_id: str) -> int:
        raise RuntimeError(MARKER)

    deps = SimpleNamespace(
        settings=make_settings(), queue=SimpleNamespace(delete_for_submission=broken)
    )
    async with serving(deps) as url, httpx.AsyncClient(headers=HEADERS) as client:
        assert (await client.delete(f"{url}/v1/assessments/sub-1")).status_code == 500
        assert (await client.get(f"{url}/health/none")).status_code == 404
    output = "".join(capfd.readouterr())
    assert MARKER not in output and "sub-1" not in output
    [line] = [line for line in lines(output) if line["level"] == "ERROR"]
    assert line["requestId"] == F4["requestId"]
    assert line["error"] == "RuntimeError" and line["frames"][-1].endswith(" broken")


async def test_uncaught_route_error_reaches_uvicorn_without_its_message(
    monkeypatch: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    async def broken(*_: object) -> AsyncIterator[object]:
        raise RuntimeError(MARKER)
        yield

    monkeypatch.setattr(app.routes.answers, "run_answer", broken)
    names = ("kb", "llm", "tracer", "embedder", "chunk_search", "answer_graph")
    deps = SimpleNamespace(settings=make_settings(), **dict.fromkeys(names))

    async with serving(deps) as url, httpx.AsyncClient() as client:
        with pytest.raises(httpx.RemoteProtocolError):
            await client.post(f"{url}/v1/answers/stream", json=F4, headers=HEADERS)
    output = "".join(capfd.readouterr())
    assert MARKER not in output
    [line] = [line for line in lines(output) if line["level"] == "ERROR"]
    assert "RuntimeError" in [line["error"], *(c["error"] for c in line.get("causes", []))]
    assert " broken" in str(line)


def test_startup_error_is_logged_without_its_message(
    monkeypatch: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    async def broken(*_: object) -> None:
        raise_marker()

    monkeypatch.setattr(app.api, "build_deps", broken)
    with pytest.raises(SystemExit):
        uvicorn.run(lambda: app.api.create_app(settings=make_settings()), factory=True, port=0)
    output = "".join(capfd.readouterr())
    assert MARKER not in output
    [line] = [line for line in lines(output) if line["event"] == "api_lifespan_failed"]
    assert line["error"] == "RuntimeError" and line["frames"][-1].endswith(" raise_marker")


def test_worker_crash_is_logged_without_its_message(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def broken() -> None:
        configure_logging("INFO")
        raise_marker()

    monkeypatch.setattr(jobs.worker, "_main", broken)
    with pytest.raises(SystemExit) as stopped:
        jobs.worker.main()
    assert stopped.value.code == 1
    output = capsys.readouterr().err
    assert MARKER not in output
    [line] = lines(output)
    assert (line["event"], line["error"]) == ("worker_crashed", "RuntimeError")


def test_worker_names_the_missing_settings(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def broken() -> None:
        raise SettingsError("Thiếu biến MONGODB_URI")

    monkeypatch.setattr(jobs.worker, "_main", broken)
    with pytest.raises(SystemExit) as stopped:
        jobs.worker.main()
    assert stopped.value.code == 1
    assert "MONGODB_URI" in capsys.readouterr().err
