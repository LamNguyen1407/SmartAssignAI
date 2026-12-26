"""Hàm cấp module để tiến trình `spawn` của test import được."""

import os
import sys
import time


def child_pid(value: object = None) -> tuple[int, object]:
    return os.getpid(), value


def misbehave(how: str) -> int:
    if how == "hang":
        time.sleep(3600)
    if how == "exit":
        os._exit(1)
    if how == "abort":
        os.abort()  # như tree-sitter khi malloc trả NULL
    if how == "memory":
        raise MemoryError
    if how == "raise":
        raise RuntimeError("boom")
    return os.getpid()


def address_space_limit() -> int:
    assert sys.platform == "linux"
    import resource

    return resource.getrlimit(resource.RLIMIT_AS)[0]


def allocate(size: int) -> int:
    return len(bytearray(size))


def size_of(data: bytes) -> int:
    return len(data)


def fill_memory() -> None:
    """Giữ mọi khối đã cấp trong biến cục bộ cho tới khi khối nhỏ cũng không cấp được nữa."""
    held = []
    for size in (1024**2, 64 * 1024, 4096, 512, 64):
        try:
            while True:
                held.append(bytearray(size))
        except MemoryError:
            pass
    raise MemoryError


def unsendable() -> object:
    return lambda: None


def large_result(size: int) -> bytes:
    return bytes(size)
