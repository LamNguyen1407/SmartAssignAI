"""Chạy một hàm trên dữ liệu không tin cậy trong tiến trình con: chặn treo, hết RAM và sập."""

import multiprocessing
import sys
from collections.abc import Callable
from multiprocessing.connection import Connection
from typing import Any, Self

_JOIN_GRACE_S = 5


class ChildFailed(Exception):
    """Tiến trình con không trả được kết quả; nó đã bị dọn, lần gọi sau có tiến trình mới."""


class ChildTimeout(ChildFailed):
    pass


class ChildMemoryError(ChildFailed):
    pass


class ChildDied(ChildFailed):
    pass


class ChildRaised(ChildFailed):
    """Message chỉ là tên lớp lỗi: chữ của lỗi có thể chứa dữ liệu đầu vào."""


def limit_memory(max_memory_mb: int | None) -> None:
    """Đặt trần cho tiến trình đang chạy; macOS không cưỡng chế `RLIMIT_AS` nên bỏ qua."""
    if sys.platform == "linux" and max_memory_mb is not None:
        import resource

        cap = max_memory_mb * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (cap, cap))


def _serve(conn: Connection, target: Callable[..., Any], max_memory_mb: int | None) -> None:
    try:
        limited = False
        while True:
            try:
                args = conn.recv()
            except EOFError:
                return
            if not limited:
                # Sau khi nhận yêu cầu đầu: yêu cầu lớn hơn trần thì `target` mới là chỗ báo hết RAM.
                limit_memory(max_memory_mb)
                limited = True
            reply: tuple[str, Any]
            try:
                reply = ("ok", target(*args))
            except MemoryError:
                reply = ("memory", None)
            except Exception as err:  # noqa: BLE001
                reply = ("raised", type(err).__name__)
            # Gửi sau khối except: trong khối, traceback còn giữ bộ nhớ của lần gọi hỏng nên gửi cũng hết RAM.
            _send(conn, reply)
    finally:
        conn.close()


def _send(conn: Connection, reply: tuple[str, Any]) -> None:
    """`send` pickle cả câu trả lời trước khi ghi byte nào, nên pickle hỏng thì vẫn gửi lại được."""
    try:
        conn.send(reply)
        return
    except MemoryError:
        failure = ("memory", None)
    except Exception as err:  # noqa: BLE001
        failure = ("raised", type(err).__name__)
    conn.send(failure)


class IsolatedCalls:
    """Một tiến trình con phục vụ nhiều lần gọi `target`; hỏng lần nào thì bị giết và thay mới.

    `target` phải là hàm cấp module (tiến trình con được `spawn`).
    """

    def __init__(self, target: Callable[..., Any], *, max_memory_mb: int | None) -> None:
        self._target = target
        self._max_memory_mb = max_memory_mb
        self._child: tuple[multiprocessing.process.BaseProcess, Connection] | None = None

    def __enter__(self) -> Self:
        return self

    def __exit__(self, error: type[BaseException] | None, *_: object) -> None:
        if self._child is None:
            return
        process, conn = self._child
        self._child = None
        conn.close()  # con thấy EOF và tự thoát
        if error is None:
            process.join(_JOIN_GRACE_S)
        _kill(process)

    def call(self, *args: object, timeout_s: float) -> Any:
        """`timeout_s` gồm cả thời gian khởi động khi phải tạo tiến trình mới."""
        process, conn = self._child or self._start()
        failure: ChildFailed
        try:
            conn.send(args)
            if conn.poll(timeout_s):
                kind, value = conn.recv()
                if kind == "ok":
                    return value
                failure = ChildMemoryError() if kind == "memory" else ChildRaised(value)
            else:
                failure = ChildTimeout()
        except (EOFError, OSError) as err:
            failure = ChildDied()
            failure.__cause__ = err
        self._child = None
        conn.close()
        process.terminate()
        process.join(_JOIN_GRACE_S)
        _kill(process)
        raise failure

    def _start(self) -> tuple[multiprocessing.process.BaseProcess, Connection]:
        context = multiprocessing.get_context("spawn")
        parent_conn, child_conn = context.Pipe()
        process = context.Process(
            target=_serve, args=(child_conn, self._target, self._max_memory_mb)
        )
        process.start()
        child_conn.close()
        self._child = (process, parent_conn)
        return self._child


def _kill(process: multiprocessing.process.BaseProcess) -> None:
    if process.is_alive():
        process.kill()
        process.join()
