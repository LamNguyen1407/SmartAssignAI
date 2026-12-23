import unicodedata
from pathlib import Path

import pytest

from pipelines.kb.outcomes import OutcomeSuggestion, suggest_outcomes
from pipelines.readers import Unit, read_document
from pipelines.readers.markdown import split_markdown

SAMPLE = Path(__file__).parents[2] / "evaluation" / "fixtures" / "sample-spec"


def from_markdown(text: str) -> list[OutcomeSuggestion]:
    return suggest_outcomes(split_markdown(text).units)


@pytest.mark.parametrize("fmt", ["md", "txt", "docx", "pdf"])
def test_sample_spec_all_formats(fmt: str) -> None:
    units = read_document(fmt, (SAMPLE / f"spec.{fmt}").read_bytes()).units
    found = suggest_outcomes(units)
    assert [s.code for s in found] == ["CĐR1", "CĐR2", "CĐR3"]
    for suggestion, start in zip(found, ("Phân rã", "Dùng mảng", "Đọc dữ liệu"), strict=True):
        assert suggestion.description.startswith(start)


def test_no_outcome_section() -> None:
    assert from_markdown("# Đề\n\n## 1. Nhiệm vụ\n\n- LO1. Viết hàm.\n") == []
    assert from_markdown("Bài này đánh giá các chuẩn đầu ra sau:\n\n- LO1. Viết hàm.\n") == []


def test_plain_bullets_ignored() -> None:
    assert from_markdown("## Chuẩn đầu ra\n\n- Sinh viên hiểu hàm.\n") == []


@pytest.mark.parametrize(
    "line",
    [
        "1. Đọc được tệp.",
        "2.1. Viết hàm.",
        "- 3: Dùng mảng.",
        "- main1.cpp chứa hàm main.",
        "- Mục 3: nộp bài.",
        "- LO1:",
    ],
)
def test_lines_without_a_code_are_not_outcomes(line: str) -> None:
    assert from_markdown(f"## Chuẩn đầu ra\n\n{line}\n") == []


def test_accepted_line_shapes() -> None:
    text = (
        "## Learning Outcomes\n\n"
        "- **LO1.** Phân rã.\n* **LO2**: Dùng mảng.\n+ L.O.3: Đọc tệp.\n• G1.2. Kiểm thử.\nLO5: Gỡ lỗi.\n"
    )
    assert from_markdown(text) == [
        OutcomeSuggestion("LO1", "Phân rã."),
        OutcomeSuggestion("LO2", "Dùng mảng."),
        OutcomeSuggestion("L.O.3", "Đọc tệp."),
        OutcomeSuggestion("G1.2", "Kiểm thử."),
        OutcomeSuggestion("LO5", "Gỡ lỗi."),
    ]


def test_section_inside_pages_ends_at_the_next_heading() -> None:
    # đơn vị PDF là trang: mục bắt đầu giữa trang, sang trang sau rồi mới hết
    pages = [
        Unit(
            "p1", 1, ("1. Giới thiệu",), "# 1. Giới thiệu\nA1. không\n# 2. Chuẩn đầu ra\nLO1. một"
        ),
        Unit("p2", 2, ("2. Chuẩn đầu ra",), "LO2. hai\n# 3. Nhiệm vụ\nNV1. không phải"),
        Unit("p3", 3, ("3. Nhiệm vụ",), "NV2. không phải"),
    ]
    assert [s.code for s in suggest_outcomes(pages)] == ["LO1", "LO2"]


def test_numbered_heading_without_sections() -> None:
    block = "Đề bài\n1. Chuẩn đầu ra\nLO1. một.\n2. Nhiệm vụ\nNV1. không phải."
    assert [s.code for s in suggest_outcomes([Unit("b1", None, (), block)])] == ["LO1"]


def test_limit_and_dedup() -> None:
    lines = [f"- LO{number}. Mô tả {number}" for number in range(1, 26)]
    text = "## Chuẩn đầu ra\n\n" + "\n".join([lines[0], "- LO1. Lặp lại", *lines[1:]])
    found = from_markdown(text)
    assert [s.code for s in found] == [f"LO{number}" for number in range(1, 21)]
    assert found[0].description == "Mô tả 1"
    assert len(suggest_outcomes(split_markdown(text).units, max_items=3)) == 3


def test_description_is_cut_and_text_is_normalized() -> None:
    raw = unicodedata.normalize("NFD", "# 1. Chuẩn đầu ra\nCĐỘ1. " + "ạ" * 1200)
    [found] = suggest_outcomes([Unit("p1", 1, (), raw)])
    assert found == OutcomeSuggestion("CĐỘ1", "ạ" * 1000)
