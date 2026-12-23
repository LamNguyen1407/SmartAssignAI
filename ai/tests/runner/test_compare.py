import pytest

from runner.compare import first_difference, outputs_match
from runner.models import CaseDiff


def test_trim_ignores_trailing_space_crlf_and_final_blank_lines() -> None:
    assert outputs_match(b"a\r\nb  \n\n", b"a\nb", "trim") is True
    assert outputs_match(b"a\r\nb  \n\n", b"a\nb", "exact") is False
    assert outputs_match(b"a\nb\n", b"a\nb\n", "exact") is True
    assert first_difference(b"a\r\nb  \n\n", b"a\nb", "trim") is None


@pytest.mark.parametrize(("expected", "actual"), [(b"a\n\nb", b"a\nb"), (b"a", b" a")])
def test_trim_keeps_inner_blank_lines_and_leading_space(expected: bytes, actual: bytes) -> None:
    assert outputs_match(expected, actual, "trim") is False


def test_first_difference_line_number() -> None:
    expected = b"1\n2\n3\nfour\n5\n"
    assert first_difference(expected, b"1\n2\n3\nFOUR\n5\n", "trim") == CaseDiff(
        line=4, expected="four", actual="FOUR"
    )
    assert first_difference(expected, b"1\n2\n", "trim") == CaseDiff(
        line=3, expected="3", actual=None
    )
    assert first_difference(b"1\n", b"1\n2\n", "trim") == CaseDiff(
        line=2, expected=None, actual="2"
    )


def test_exact_reports_missing_final_newline_and_carriage_return() -> None:
    assert first_difference(b"a\n", b"a", "exact") == CaseDiff(line=2, expected="", actual=None)
    assert first_difference(b"a\n", b"a\r\n", "exact") == CaseDiff(
        line=1, expected="a", actual="a\r"
    )


def test_long_lines_are_cut() -> None:
    diff = first_difference(b"x" * 500, b"y" * 500, "trim")
    assert diff == CaseDiff(line=1, expected="x" * 200, actual="y" * 200)


def test_difference_far_into_a_long_line_is_visible() -> None:
    diff = first_difference(b"x" * 500 + b"A" + b"z" * 500, b"x" * 500 + b"B", "trim")
    assert diff is not None and diff.expected is not None and diff.actual is not None
    assert (len(diff.expected), len(diff.actual)) == (200, 102)  # dấu … và 100 ký tự trước chỗ khác
    assert diff.expected.startswith("…xx") and "xAz" in diff.expected
    assert diff.actual.startswith("…xx") and diff.actual.endswith("xB")


def test_invalid_utf8_does_not_raise() -> None:
    assert outputs_match(b"\xff", b"\xfe", "trim") is False
    assert first_difference(b"\xff", b"a", "trim") == CaseDiff(
        line=1, expected="\ufffd", actual="a"
    )
