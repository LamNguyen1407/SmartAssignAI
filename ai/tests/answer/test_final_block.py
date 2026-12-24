import pytest

from pipelines.answer.final_block import (
    FinalBlock,
    FinalBlockSplitter,
    SourceLine,
    parse_final_block,
)
from pipelines.answer.schemas import FINAL_BLOCK_MARKER

ANSWER = (
    "Hàm trả về `INVALID` [s7].\n\n"
    f"{FINAL_BLOCK_MARKER}\n"
    "status: answered\n"
    '- s7: "Nếu không hợp lệ, hàm trả về đúng chuỗi INVALID"\n'
)


def run(chunks: list[str]) -> tuple[str, str, list[str]]:
    splitter = FinalBlockSplitter()
    emitted = [splitter.feed(c) for c in chunks]
    prose_tail, block = splitter.finish()
    return "".join(emitted) + prose_tail, block, emitted


def test_splitting_at_every_position_gives_the_same_prose_and_never_leaks_the_marker() -> None:
    whole, whole_block, _ = run([ANSWER])
    assert whole == "Hàm trả về `INVALID` [s7]."
    assert "status: answered" in whole_block
    for cut in range(len(ANSWER) + 1):
        prose, block, emitted = run([ANSWER[:cut], ANSWER[cut:]])
        assert prose == whole, cut
        assert block == whole_block, cut
        assert not any("[[NGU" in e or "[[" in e for e in emitted), cut
    prose, block, emitted = run(list(ANSWER))
    assert prose == whole and block == whole_block
    assert not any("[[" in e for e in emitted)


def test_without_marker_everything_is_prose_and_block_is_empty() -> None:
    prose, block, _ = run(["Không có ", "khối cuối [[NG"])
    assert prose == "Không có khối cuối [[NG"
    assert block == ""


def test_text_after_the_marker_belongs_to_the_block() -> None:
    prose, block, emitted = run(["Văn xuôi\n", f"{FINAL_BLOCK_MARKER} thêm chữ\nstatus: general\n"])
    assert prose == "Văn xuôi"
    assert "thêm chữ" in block and "thêm chữ" not in "".join(emitted)


def test_prose_is_released_promptly_when_no_marker_is_in_sight() -> None:
    splitter = FinalBlockSplitter()
    assert splitter.feed("Xin chào bạn") == "Xin chào bạn"
    assert splitter.feed(" thân mến, ") == " thân mến,"
    assert splitter.feed("[") == ""  # có thể là đầu dấu
    assert splitter.feed("x") == " [x"


def test_parse_normalises_status_and_reads_sources() -> None:
    block = parse_final_block(
        "status: Not_In_Spec\n"
        "title: Chuẩn hoá biển số\n"
        '- s7: "Nếu không hợp lệ"\n'
        "* p3 | “Chuỗi rỗng cho kết quả INVALID”\n"
        '- f2: "Câu hỏi thường gặp"\n'
    )
    assert block == FinalBlock(
        status="not_in_spec",
        title="Chuẩn hoá biển số",
        sources=(
            SourceLine("s7", "Nếu không hợp lệ"),
            SourceLine("p3", "Chuỗi rỗng cho kết quả INVALID"),
            SourceLine("f2", "Câu hỏi thường gặp"),
        ),
    )


def test_parse_reads_a_ref_written_in_brackets_like_the_inline_marker() -> None:
    # gemini-3.5-flash-lite chép dấu `[s7]` của văn xuôi sang dòng nguồn (2026-12-13)
    block = parse_final_block(
        "status: answered\n"
        '- [s7]: "Nếu không hợp lệ, hàm trả về đúng chuỗi `"INVALID"`."\n'
        "[p3] | “Chuỗi rỗng”\n"
    )
    assert block.sources == (
        SourceLine("s7", 'Nếu không hợp lệ, hàm trả về đúng chuỗi `"INVALID"`.'),
        SourceLine("p3", "Chuỗi rỗng"),
    )


def test_parse_drops_a_ref_with_an_unbalanced_bracket() -> None:
    assert parse_final_block('- [s7: "Nếu không hợp lệ"\n- s7]: "Nếu không hợp lệ"').sources == ()


def test_parse_keeps_unknown_status_drops_bad_lines_and_caps_sources() -> None:
    lines = ["status: tuyệt vời", '- x2: "sai tiền tố"', "- s1: không có ngoặc kép", "rác"]
    lines += [f'- s{i}: "câu trích số {i}"' for i in range(1, 15)]
    block = parse_final_block("\n".join(lines))
    assert block.status == "tuyệt vời"
    assert len(block.sources) == 10
    assert block.sources[0] == SourceLine("s1", "câu trích số 1")
    assert block.title is None


def test_parse_empty_block() -> None:
    assert parse_final_block("") == FinalBlock(status=None, title=None, sources=())


@pytest.mark.parametrize("title", ["x" * 120])
def test_title_is_capped_at_80_characters(title: str) -> None:
    assert len(parse_final_block(f"title: {title}").title or "") == 80


def test_parse_reads_a_faq_source_line() -> None:
    parsed = parse_final_block('status: answered\n- f2: "Gửi yêu cầu phúc khảo"\n')
    assert parsed.sources == (SourceLine("f2", "Gửi yêu cầu phúc khảo"),)
