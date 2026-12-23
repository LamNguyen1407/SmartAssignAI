"""So output của chương trình với `expected` của giảng viên (spec mục 11.1)."""

from itertools import zip_longest

from runner.models import CaseDiff, CompareMode

MAX_DIFF_CHARS = 200


def outputs_match(expected: bytes, actual: bytes, mode: CompareMode) -> bool:
    return _lines(expected, mode) == _lines(actual, mode)


def first_difference(expected: bytes, actual: bytes, mode: CompareMode) -> CaseDiff | None:
    pairs = zip_longest(_lines(expected, mode), _lines(actual, mode))
    for number, (left, right) in enumerate(pairs, start=1):
        if left != right:
            return CaseDiff(line=number, expected=_show(left), actual=_show(right))
    return None


def _lines(output: bytes, mode: CompareMode) -> list[bytes]:
    lines = output.split(b"\n")
    if mode == "exact":
        return lines
    lines = [line.rstrip(b" \t\r\f\v") for line in lines]
    while lines and not lines[-1]:
        lines.pop()
    return lines


def _show(line: bytes | None) -> str | None:
    return None if line is None else line.decode("utf-8", errors="replace")[:MAX_DIFF_CHARS]
