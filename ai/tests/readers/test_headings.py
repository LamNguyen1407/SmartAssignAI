import pytest

from pipelines.readers.headings import NumberedHeadingDetector, section_no

SEEDS = ("1. Aa", "2. Bb", "3. Cc", "3.1. Dd")


def seeded_detector() -> NumberedHeadingDetector:
    detector = NumberedHeadingDetector()
    for seed in SEEDS:
        assert detector.feed(seed) is not None
    return detector


@pytest.mark.parametrize("line", ["3.1.1. Con", "3.2. Muc ke", "4. Chuong ke"])
def test_accepts_valid_successors_of_3_1(line):
    assert seeded_detector().feed(line) is not None


@pytest.mark.parametrize("line", ["1. Lap lai", "3.3. Nhay coc", "5. Nhay coc"])
def test_rejects_non_successors_of_3_1(line):
    assert seeded_detector().feed(line) is None


def test_returns_level_and_stripped_line():
    detector = NumberedHeadingDetector()
    assert detector.feed("  1. Gioi thieu  ") == (1, "1. Gioi thieu")
    assert detector.feed("1.1. Boi canh") == (2, "1.1. Boi canh")


def test_first_heading_must_be_one():
    assert NumberedHeadingDetector().feed("2. Khong phai muc dau") is None


def test_heading_ending_with_period_or_comma_is_rejected():
    detector = NumberedHeadingDetector()
    assert detector.feed("1. Day la mot cau hoan chinh.") is None
    assert detector.feed("1. Danh sach cac muc,") is None
    assert detector.feed("1. Tieu de that") is not None


def test_list_run_does_not_become_heading_even_when_number_fits():
    detector = NumberedHeadingDetector()
    assert detector.feed("1. Mo dau") is not None
    assert detector.feed("2. Nhiem vu") is not None
    # a list inside section 2: "1." is rejected and opens a run, "2." and "3." follow it
    assert detector.feed("1. Bo moi dau cach (x).") is None
    assert detector.feed("2. Doi chu thuong.") is None
    assert detector.feed("3. Kiem tra chuoi:") is None  # would fit as heading 3 otherwise
    assert detector.feed("text between") is None
    assert detector.feed("3. Ket luan") is not None  # run cleared by prose


def test_indented_and_blank_lines_keep_list_run():
    detector = NumberedHeadingDetector()
    assert detector.feed("1. Aa") is not None
    assert detector.feed("1. Muc danh sach.") is None
    assert detector.feed("") is None
    assert detector.feed("   tiep tuc muc danh sach") is None
    assert detector.feed("2. Muc danh sach hai:") is None


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        (("3. Nhiệm vụ", "3.1. Nhiệm vụ 1: Chuẩn hoá biển số xe"), "3.1"),
        (("1. Chuẩn đầu ra",), "1"),
        (("3.1. X", "Ghi chú"), "3.1"),
        (("T", "1. A", "1.1. B"), "1.1"),
        ((), None),
        (("Giới thiệu",), None),
        (("Bài 2. Mảng",), None),
    ],
)
def test_section_no(path, expected):
    assert section_no(path) == expected
