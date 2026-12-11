import pytest

from pipelines.answer.scrub import scrub_pii


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("mssv 2012345 hỏi", "mssv [mã số] hỏi"),
        ("MSSV: 20123456 hỏi", "MSSV: [mã số] hỏi"),
        ("mã số sinh viên 2054321", "mã số sinh viên [mã số]"),
        ("student id 99887", "student id [mã số]"),
        ("input 2012345", "input 2012345"),
        ("gọi 0912345678 nhé", "gọi [số điện thoại] nhé"),
        ("mail a.b@example.com gấp", "mail [email] gấp"),
        ("số 0212345678 và 123456789012", "số 0212345678 và 123456789012"),
    ],
)
def test_scrub_pii(raw: str, expected: str) -> None:
    assert scrub_pii(raw) == expected
