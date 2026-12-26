import multiprocessing
import resource
import sys

import isolated_targets
import pytest

from pipelines import isolation
from pipelines.isolation import (
    ChildDied,
    ChildMemoryError,
    ChildRaised,
    ChildTimeout,
    IsolatedCalls,
)

LINUX_ONLY = pytest.mark.skipif(sys.platform != "linux", reason="RLIMIT_AS chỉ đặt trên Linux")


def test_calls_share_one_child_until_closed() -> None:
    with IsolatedCalls(isolated_targets.child_pid, max_memory_mb=None) as child:
        assert multiprocessing.active_children() == []
        first = child.call("a", timeout_s=30)
        second = child.call(b"x" * 300_000, timeout_s=30)
        assert [process.pid for process in multiprocessing.active_children()] == [first[0]]
    assert (first[0], first[1], second[1]) == (second[0], "a", b"x" * 300_000)
    assert multiprocessing.active_children() == []


@pytest.mark.parametrize(
    ("how", "timeout_s", "error"),
    [
        ("hang", 0.2, ChildTimeout),
        ("exit", 30, ChildDied),
        ("abort", 30, ChildDied),
        ("memory", 30, ChildMemoryError),
        ("raise", 30, ChildRaised),
    ],
)
def test_failed_child_is_killed_and_replaced(
    how: str, timeout_s: float, error: type[Exception]
) -> None:
    with IsolatedCalls(isolated_targets.misbehave, max_memory_mb=None) as child:
        old_pid = child.call("ok", timeout_s=30)
        with pytest.raises(error):
            child.call(how, timeout_s=timeout_s)
        assert multiprocessing.active_children() == []
        assert child.call("ok", timeout_s=30) != old_pid


def test_raised_error_carries_only_the_type_name() -> None:
    with (
        IsolatedCalls(isolated_targets.misbehave, max_memory_mb=None) as child,
        pytest.raises(ChildRaised) as caught,
    ):
        child.call("raise", timeout_s=30)
    assert str(caught.value) == "RuntimeError"


def test_memory_limit_is_set_on_linux_only(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[int, tuple[int, int]]] = []
    monkeypatch.setattr(resource, "setrlimit", lambda kind, value: calls.append((kind, value)))
    monkeypatch.setattr(sys, "platform", "darwin")
    isolation.limit_memory(256)
    assert calls == []
    monkeypatch.setattr(sys, "platform", "linux")
    isolation.limit_memory(None)
    isolation.limit_memory(256)
    assert calls == [(resource.RLIMIT_AS, (256 * 1024**2, 256 * 1024**2))]


@LINUX_ONLY
def test_child_runs_under_the_limit() -> None:
    with IsolatedCalls(isolated_targets.address_space_limit, max_memory_mb=256) as child:
        assert child.call(timeout_s=30) == 256 * 1024**2
    with (
        IsolatedCalls(isolated_targets.allocate, max_memory_mb=256) as child,
        pytest.raises(ChildMemoryError),
    ):
        child.call(1024**3, timeout_s=30)


@LINUX_ONLY
def test_memory_error_is_reported_even_when_the_failed_call_still_holds_all_memory() -> None:
    with (
        IsolatedCalls(isolated_targets.fill_memory, max_memory_mb=256) as child,
        pytest.raises(ChildMemoryError),
    ):
        child.call(timeout_s=60)


def test_result_that_cannot_be_sent_is_reported_not_a_crash() -> None:
    with (
        IsolatedCalls(isolated_targets.unsendable, max_memory_mb=None) as child,
        pytest.raises(ChildRaised),
    ):
        child.call(timeout_s=30)


@LINUX_ONLY
def test_running_out_of_memory_while_sending_the_result_is_reported() -> None:
    # Kết quả vừa trần, nhưng bản pickle của nó thì không.
    with (
        IsolatedCalls(isolated_targets.large_result, max_memory_mb=256) as child,
        pytest.raises(ChildMemoryError),
    ):
        child.call(150 * 1024**2, timeout_s=30)


@LINUX_ONLY
def test_first_request_is_received_before_the_limit_applies() -> None:
    # Nhận yêu cầu mà hết RAM thì con sập không kèm lý do; dữ liệu này do cha gửi, đã có trần cỡ.
    with IsolatedCalls(isolated_targets.size_of, max_memory_mb=64) as child:
        assert child.call(bytes(100 * 1024**2), timeout_s=30) == 100 * 1024**2
