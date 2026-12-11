from pathlib import Path

import pytest

from evaluation.sse import SseFrame, SseParser

EXAMPLE = Path(__file__).parents[2] / "contracts" / "v1" / "examples" / "answer-stream.sse"


def parse_all(chunks: list[str]) -> list[SseFrame]:
    parser = SseParser()
    frames: list[SseFrame] = []
    for chunk in chunks:
        frames += parser.feed(chunk)
    return frames + parser.finish()


RAW = EXAMPLE.read_text("utf-8")
WHOLE = parse_all([RAW])


def test_example_has_the_expected_frames() -> None:
    assert [f.event for f in WHOLE] == [
        "step",
        "step",
        "delta",
        "delta",
        "step",
        "final",
        "memory",
    ]


@pytest.mark.parametrize("newline", ["\n", "\r\n", "\r"])
def test_every_split_point_gives_the_same_frames(newline: str) -> None:
    raw = RAW.replace("\n", newline)
    assert parse_all([raw]) == WHOLE
    for cut in range(len(raw) + 1):
        assert parse_all([raw[:cut], raw[cut:]]) == WHOLE, cut


def test_comment_lines_are_dropped() -> None:
    assert parse_all([": ping\n\n"]) == []
    assert parse_all([": ping\nevent: a\ndata: 1\n\n"]) == [SseFrame("a", "1")]


def test_multiple_data_lines_join_with_newline() -> None:
    assert parse_all(["data: a\ndata: b\n\n"]) == [SseFrame("message", "a\nb")]


def test_one_space_after_colon_is_removed() -> None:
    assert parse_all(["data:x\n\ndata: x\n\ndata:  x\n\n"]) == [
        SseFrame("message", "x"),
        SseFrame("message", "x"),
        SseFrame("message", " x"),
    ]


def test_frame_without_data_is_dropped() -> None:
    assert parse_all(["event: step\n\nevent: b\ndata: 1\n\n"]) == [SseFrame("b", "1")]


def test_id_retry_and_unknown_fields_are_ignored() -> None:
    assert parse_all(["id: 5\nretry: 100\nfoo: bar\nevent: a\ndata: 1\n\n"]) == [SseFrame("a", "1")]


def test_unterminated_last_frame_is_dropped_by_finish() -> None:
    assert parse_all(["event: a\ndata: 1\n\nevent: b\ndata: 2\n"]) == [SseFrame("a", "1")]


def test_event_name_does_not_leak_into_the_next_frame() -> None:
    assert parse_all(["event: a\ndata: 1\n\ndata: 2\n\n"]) == [
        SseFrame("a", "1"),
        SseFrame("message", "2"),
    ]
