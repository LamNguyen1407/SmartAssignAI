"""Proxy unix socket đứng trước Docker thật: làm hỏng riêng phản hồi đọc log, không đụng daemon."""

import contextlib
import os
import shutil
import socket
import tempfile
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Literal

# Đủ để qua header HTTP và vài khung log đầu.
_PASS_BYTES = 6000


@contextmanager
def broken_log_proxy(mode: Literal["cut", "stall"]) -> Iterator[str]:
    """Trả `DOCKER_HOST` của proxy. `cut`: đóng kết nối giữa chừng; `stall`: im lặng, không đóng."""
    host = os.environ.get("DOCKER_HOST") or "unix:///var/run/docker.sock"
    upstream_path = host.removeprefix("unix://")
    released = threading.Event()
    # Đường socket của macOS tối đa 104 byte nên không dùng tmp_path.
    folder = tempfile.mkdtemp(prefix="dp")
    listener = socket.socket(socket.AF_UNIX)
    listener.bind(f"{folder}/s")
    listener.listen()

    def serve(client: socket.socket) -> None:
        upstream = socket.socket(socket.AF_UNIX)
        upstream.connect(upstream_path)
        reading_log = threading.Event()

        def requests() -> None:
            with contextlib.suppress(OSError):
                while data := client.recv(65536):
                    if b"/logs?" in data:
                        reading_log.set()
                    upstream.sendall(data)
                upstream.shutdown(socket.SHUT_WR)

        threading.Thread(target=requests, daemon=True).start()
        passed = 0
        with contextlib.suppress(OSError), client, upstream:
            while data := upstream.recv(4096):
                client.sendall(data)
                passed += len(data) if reading_log.is_set() else 0
                if passed > _PASS_BYTES:
                    if mode == "stall":
                        released.wait()
                    client.shutdown(socket.SHUT_RDWR)
                    return

    def accept() -> None:
        with contextlib.suppress(OSError):
            while True:
                threading.Thread(target=serve, args=(listener.accept()[0],), daemon=True).start()

    threading.Thread(target=accept, daemon=True).start()
    try:
        yield f"unix://{folder}/s"
    finally:
        released.set()
        listener.close()
        shutil.rmtree(folder, ignore_errors=True)
