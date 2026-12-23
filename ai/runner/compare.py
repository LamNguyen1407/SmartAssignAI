"""So output của chương trình với `expected` của giảng viên (spec mục 11.1)."""

from itertools import zip_longest
from os.path import commonprefix

from runner.models import CaseDiff, CompareMode

MAX_DIFF_CHARS = 200


def outputs_match(expected: bytes, actual: bytes, mode: CompareMode) -> bool:
    return _lines(expected, mode) == _lines(actual, mode)


def first_difference(expected: bytes, actual: bytes, mode: CompareMode) -> CaseDiff | None:
    pairs = zip_longest(_lines(expected, mode), _lines(actual, mode))
    for number, (left, right) in enumerate(pairs, start=1):
        if left != right:
            return _case_diff(number, _decode(left), _decode(right))
    return None


def _lines(output: bytes, mode: CompareMode) -> list[bytes]:
    lines = output.split(b"\n")
    if mode == "exact":
        return lines
    lines = [line.rstrip(b" \t\r\f\v") for line in lines]
    while lines and not lines[-1]:
        lines.pop()
    return lines


def _decode(line: bytes | None) -> str | None:
    return None if line is None else line.decode("utf-8", errors="replace")


def _case_diff(number: int, expected: str | None, actual: str | None) -> CaseDiff:
    """Dòng dài thì cắt quanh ký tự khác đầu tiên, để hai phía không hiện giống hệt nhau."""
    start = 0
    if expected is not None and actual is not None:
        same = len(commonprefix([expected, actual]))
        if same >= MAX_DIFF_CHARS:
            start = same - MAX_DIFF_CHARS // 2
    return CaseDiff(line=number, expected=_cut(expected, start), actual=_cut(actual, start))


def _cut(line: str | None, start: int) -> str | None:
    if line is None or start == 0:
        return line and line[:MAX_DIFF_CHARS]
    return "…" + line[start : start + MAX_DIFF_CHARS - 1]
