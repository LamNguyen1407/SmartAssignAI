from evaluation.coverage import measure_coverage, normalize_text, source_sentences
from pipelines.readers.types import Unit

SOURCE = """# Tiêu đề

Câu thứ nhất của đề bài. Câu thứ hai có số 12.4 kWh; câu thứ ba rất dài hơn.

| Cột A | Cột B |
|---|---|
| một | hai |
| ba | bốn |

```cpp
int x = 3;
return x;
```
"""


def unit(text: str) -> Unit:
    return Unit(ref="s1", page=None, section_path=(), text=text)


FULL = (
    "Tiêu đề\nCâu thứ nhất của đề bài. Câu thứ hai có số 12.4 kWh; câu thứ ba rất dài hơn.\n"
    "| Cột A | Cột B |\n| một | hai |\n| ba | bốn |\nint x = 3;\nreturn x;"
)


def test_everything_present_gives_full_rates():
    report = measure_coverage(SOURCE, [unit(FULL)])
    assert report.sentence_recall == 1.0
    assert report.table_rate == 1.0
    assert report.code_rate == 1.0
    assert report.tables_total == 1
    assert report.code_blocks_total == 1
    assert report.missing == ()


def test_missing_sentence_is_reported():
    text = FULL.replace("Câu thứ nhất của đề bài. ", "")
    report = measure_coverage(SOURCE, [unit(text)])
    assert report.sentences_found == report.sentences_total - 1
    assert report.missing == ("Câu thứ nhất của đề bài",)


def test_table_with_swapped_cells_is_not_kept():
    text = FULL.replace("| một | hai |", "| hai | một |")
    report = measure_coverage(SOURCE, [unit(text)])
    assert report.tables_kept == 0
    assert report.table_rate == 0.0


def test_whitespace_and_case_do_not_matter():
    text = FULL.upper().replace("\n", "   \n ")
    report = measure_coverage(SOURCE, [unit(text)])
    assert report.sentence_recall == 1.0
    assert report.code_rate == 1.0


def test_table_printed_without_pipes_counts_as_kept():
    text = FULL.replace("|", "").replace("Cột A  Cột B", "Cột A Cột B")
    report = measure_coverage(SOURCE, [unit(text)])
    assert report.tables_kept == 1


def test_code_block_missing_lowers_code_rate():
    text = FULL.replace("return x;", "")
    assert measure_coverage(SOURCE, [unit(text)]).code_blocks_kept == 0


def test_nothing_to_measure_is_full_rate():
    report = measure_coverage("ngắn", [unit("x")])
    assert (report.sentence_recall, report.table_rate, report.code_rate) == (1.0, 1.0, 1.0)


def test_missing_lists_at_most_five_sentences():
    source = "\n".join(f"câu số {n} có đủ chữ." for n in range(10))
    report = measure_coverage(source, [unit("không có gì")])
    assert len(report.missing) == 5
    assert report.sentences_total == 10


def test_list_markers_are_ignored_in_source_sentences():
    sentences = source_sentences("- Mục đầu tiên của danh sách\n1. Mục thứ hai của danh sách\n")
    assert sentences == ["Mục đầu tiên của danh sách", "Mục thứ hai của danh sách"]


def test_short_fragments_and_fence_lines_are_dropped():
    sentences = source_sentences("```cpp\nint a;\n```\n\n|---|---|\nHai từ. Đây là câu đủ ba từ.")
    assert sentences == ["Đây là câu đủ ba từ"]


def test_markdown_table_separator_row_in_units_does_not_break_table_match():
    text = FULL.replace("| Cột A | Cột B |\n", "| Cột A | Cột B |\n|---|---|\n")
    assert "|---|---|" in text
    report = measure_coverage(SOURCE, [unit(text)])
    assert report.tables_kept == 1


def test_normalize_text():
    assert normalize_text("  **Ví   DỤ** `x`\n| y ") == "ví dụ x y"
