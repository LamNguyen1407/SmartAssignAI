import json

import pytest

from pipelines.review.parse import ReviewParseError, parse_review_output
from pipelines.review.schemas import CodeCitationOut, ReviewItemOut, ReviewOutput

BODY = {
    "items": [
        {
            "code": "R1",
            "level": 2,
            "comment": "Hàm đọc file làm nhiều việc.",
            "citations": [{"file": "charging.cpp", "line": 3, "quote": "int x3;"}],
        }
    ],
    "suggestions": ["Tách phần kiểm tra định dạng."],
}
RAW = json.dumps(BODY, ensure_ascii=False, indent=1)
EXPECTED = ReviewOutput(
    items=[
        ReviewItemOut(
            code="R1",
            level=2,
            comment="Hàm đọc file làm nhiều việc.",
            citations=[CodeCitationOut(file="charging.cpp", line=3, quote="int x3;")],
        )
    ],
    suggestions=["Tách phần kiểm tra định dạng."],
)


def test_plain_json() -> None:
    assert parse_review_output(RAW) == EXPECTED


def test_fenced_json() -> None:
    text = f"Kết quả {{nháp}}:\n```json\n{RAW}\n```\nHết {{}}."
    assert parse_review_output(text) == EXPECTED


def test_prose_then_json() -> None:
    assert parse_review_output(f"Đây là kết quả:\n{RAW}\nHết.") == EXPECTED


def test_extra_keys_ignored() -> None:
    item = {**BODY["items"][0], "confidence": 0.5}
    text = json.dumps({**BODY, "items": [item], "score": 10})
    assert parse_review_output(text) == EXPECTED


def test_missing_lists_are_empty() -> None:
    item = {key: value for key, value in BODY["items"][0].items() if key != "citations"}
    output = parse_review_output(json.dumps({"items": [item, BODY["items"][0]]}))
    assert output.suggestions == [] and output.items[0].citations == []
    assert output.items[1] == EXPECTED.items[0]


def test_null_lists_are_empty() -> None:
    item = {**BODY["items"][0], "citations": None}
    text = json.dumps({"items": [item, BODY["items"][0]], "suggestions": None})
    output = parse_review_output(text)
    assert output.suggestions == [] and output.items[0].citations == []
    assert output.items[1] == EXPECTED.items[0]


@pytest.mark.parametrize("level", [True, False])
def test_a_boolean_level_is_no_level(level: bool) -> None:
    item = {**BODY["items"][0], "level": level}
    output = parse_review_output(json.dumps({"items": [item, BODY["items"][0]]}))
    assert [found.level for found in output.items] == [None, 2]


@pytest.mark.parametrize(
    "text", ["", "không có JSON", '{"items": "x"}', "{}", "[1]", '```json\n{"items": [\n```']
)
def test_garbage_raises(text: str) -> None:
    with pytest.raises(ReviewParseError):
        parse_review_output(text)


def test_error_carries_no_model_text() -> None:
    with pytest.raises(ReviewParseError) as caught:
        parse_review_output('{"items": "nội dung của model"}')
    assert "nội dung" not in str(caught.value)
    assert caught.value.__cause__ is None and caught.value.__context__ is None


def test_long_fields_cut() -> None:
    citations = [{"file": "charging.cpp", "line": n} for n in range(1, 9)]
    item = {"code": "R1", "level": None, "comment": "a" * 3000, "citations": citations}
    output = parse_review_output(json.dumps({"items": [item], "suggestions": ["b" * 900] * 8}))
    assert len(output.items[0].comment) == 1000
    assert [c.line for c in output.items[0].citations] == [1, 2, 3, 4, 5]
    assert [len(s) for s in output.suggestions] == [500] * 5


def test_too_many_items_is_invalid() -> None:
    item = BODY["items"][0]
    assert len(parse_review_output(json.dumps({**BODY, "items": [item] * 50})).items) == 50
    with pytest.raises(ReviewParseError):
        parse_review_output(json.dumps({**BODY, "items": [item] * 51}))
