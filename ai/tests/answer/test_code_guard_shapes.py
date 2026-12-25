"""Cùng một lời giải ở nhiều cách trình bày, và chữ bình thường không được bị động tới."""

import time

import pytest
from guard_shapes import CHAT, DRAFT, SPLIT_SOLUTIONS, markers_shown

from pipelines.answer.code_guard import CodeGuard, guard_texts
from pipelines.answer.schemas import AnswerPolicy

POLICY = AnswerPolicy(protected_identifiers=[], max_code_lines=10)


def stream(text: str, *, allowed: bool, size: int = 7) -> tuple[str, CodeGuard]:
    guard = CodeGuard(POLICY, gray_min_lines=3)
    out: list[str] = []

    def take(piece: str) -> None:
        out.append(piece)
        while guard.pending is not None:
            out.append(guard.resolve(allowed))

    for start in range(0, len(text), size):
        take(guard.feed(text[start : start + size]))
    take(guard.finish())
    return "".join(out), guard


@pytest.mark.parametrize("name", SPLIT_SOLUTIONS)
def test_split_solution_is_reviewed_and_hidden(name: str) -> None:
    text = SPLIT_SOLUTIONS[name]
    assert markers_shown(text.replace("\u037e", ";")) == 6
    shown, guard = stream(text, allowed=False)
    assert guard.replacements and markers_shown(shown.replace("\u037e", ";")) <= 1
    [guarded], replacements = guard_texts([text], POLICY, gray_min_lines=3)
    assert replacements and markers_shown(guarded.replace("\u037e", ";")) <= 1


def test_ordinary_replies_are_not_hidden() -> None:
    results = [stream(text, allowed=True) for text in CHAT]
    assert [shown for shown, _ in results] == CHAT
    assert not any(guard.replacements for _, guard in results)
    assert sum(guard.reviewed > 0 for _, guard in results) <= 2


@pytest.mark.parametrize("text", DRAFT)
def test_ordinary_drafts_are_untouched(text: str) -> None:
    assert guard_texts([text], POLICY, gray_min_lines=3) == ([text], [])


@pytest.mark.parametrize(
    "span",
    [
        "const std::string& name",
        "long long fee",
        "const vector<Session>& sessions",
        "-g -fsanitize=address",
    ],
)
def test_a_declared_name_or_flags_do_not_hold_the_stream(span: str) -> None:
    text = f"Bạn dùng `{span}` ở đây nhé, phần còn lại giữ nguyên."
    guard = CodeGuard(POLICY, gray_min_lines=3)
    assert guard.feed(text + "\n") == text + "\n"


@pytest.mark.parametrize("span", ["return total", "int total;", "long fee = rate", "fee += 1"])
def test_a_statement_still_holds_the_stream(span: str) -> None:
    guard = CodeGuard(POLICY, gray_min_lines=3)
    assert "ở đây" not in guard.feed(f"Bạn dùng `{span}` ở đây nhé.\n")


def _cpu_s(line: str) -> float:
    guard = CodeGuard(POLICY, gray_min_lines=3)
    started = time.process_time()
    for start in range(0, len(line), 8):
        guard.feed(line[start : start + 8])
    guard.finish()
    return time.process_time() - started


HOSTILE = {
    **{
        unit: (unit * 8000)[:8000]
        for unit in (
            "a-",
            "a.",
            "a ",
            "' ",
            "\\'",
            "for(",
            "<code ",
            "được ",
            "; ",
            "`a",
            "``a",
            " ",
        )
    },
    "word then spaces": "a" + " " * 8000,
    "vietnamese word then spaces": "được" + " " * 8000,
    "backtick runs that never match": "".join("`" * size + "a" for size in range(1, 126)),
    "backtick runs that match late": "".join("`" * (i % 40 + 1) + "a" for i in range(400)),
    "class with a long name": "class " + "a" * 8000,
    "struct with a long name": "struct " + "a" * 8000,
    "span with a long gap": "`f()" + " " * 8000 + "x`",
}


@pytest.fixture(scope="module")
def plain_line_s() -> float:
    return _cpu_s(("chu thuong " * 800)[:8000])


@pytest.mark.parametrize("name", HOSTILE)
def test_a_hostile_line_costs_about_as_much_as_a_plain_one(name: str, plain_line_s: float) -> None:
    """So thời gian CPU với một dòng chữ thường cùng độ dài, nên không phụ thuộc tốc độ máy."""
    assert _cpu_s(HOSTILE[name]) < 10 * plain_line_s
