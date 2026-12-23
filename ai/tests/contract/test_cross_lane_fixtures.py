"""Bản sao fixture hợp đồng giữa các lane phải trùng nhau (chỉ mục M1: I2, K6 "Khung SSE", K7).

Lặp qua mọi file của thư mục bản sao, không liệt kê cứng tên: fixture mốc sau thêm vào
cùng hai cặp thư mục được kiểm mà không phải sửa test. Không cần MongoDB.
"""

import json
from pathlib import Path
from typing import Any

from evaluation.sse import SseParser
from pipelines.answer.schemas import DeltaEvent, FinalEvent, StepEvent

REPO = Path(__file__).resolve().parents[3]
AI_EXAMPLES = REPO / "ai" / "contracts" / "v1" / "examples"
BACKEND_AI_CONTRACT = REPO / "backend" / "test" / "fixtures" / "ai-contract"
BACKEND_BROWSER_CONTRACT = REPO / "backend" / "test" / "fixtures" / "browser-contract"
FRONTEND_BROWSER_CONTRACT = REPO / "frontend" / "src" / "test" / "fixtures" / "browser-contract"

# Hai id NestJS thêm vào `final` của F6 (chỉ mục K9).
MESSAGE_ID = "665f00000000000000000704"
USER_MESSAGE_ID = "665f00000000000000000703"


def fixture_files(directory: Path) -> list[Path]:
    return sorted(
        (path for path in directory.iterdir() if path.is_file() and not path.name.startswith(".")),
        key=lambda path: path.name,
    )


def sse_frames(text: str) -> list[tuple[str, dict[str, Any]]]:
    parser = SseParser()
    frames = parser.feed(text) + parser.finish()
    return [(frame.event, json.loads(frame.data)) for frame in frames]


def read_json(path: Path) -> Any:
    return json.loads(path.read_text("utf-8"))


def test_ai_contract_copies_match_source() -> None:
    copies = fixture_files(BACKEND_AI_CONTRACT)
    assert len(copies) >= 5, [path.name for path in copies]
    for copy in copies:
        source = AI_EXAMPLES / copy.name
        assert source.is_file(), f"{copy.name}: không có bản chính trong ai/contracts/v1/examples"
        assert copy.read_bytes() == source.read_bytes(), (
            f"{copy.name}: bản sao backend lệch bản chính của ai"
        )


def test_browser_contract_copies_match() -> None:
    backend = {path.name: path for path in fixture_files(BACKEND_BROWSER_CONTRACT)}
    frontend = {path.name: path for path in fixture_files(FRONTEND_BROWSER_CONTRACT)}
    assert {"chat-stream.sse", "spec-version-detail.json", "assignment-view.json"} <= set(backend)
    assert set(backend) == set(frontend), sorted(set(backend) ^ set(frontend))
    for name, path in backend.items():
        assert path.read_bytes() == frontend[name].read_bytes(), (
            f"{name}: bản backend và bản frontend lệch nhau"
        )


def test_browser_stream_is_derived_from_answer_stream() -> None:
    upstream = sse_frames((AI_EXAMPLES / "answer-stream.sse").read_text("utf-8"))
    expected = ""
    for name, data in upstream:
        if name == "memory":
            continue
        if name == "final":
            data = {**data, "messageId": MESSAGE_ID, "userMessageId": USER_MESSAGE_ID}
        payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        expected += f"event: {name}\ndata: {payload}\n\n"
        if name == "final":
            break
    actual = (BACKEND_BROWSER_CONTRACT / "chat-stream.sse").read_text("utf-8")
    assert actual == expected


def test_browser_json_fixtures_follow_k7() -> None:
    for directory in (BACKEND_BROWSER_CONTRACT, FRONTEND_BROWSER_CONTRACT):
        for path in fixture_files(directory):
            if path.suffix == ".json":
                read_json(path)

    result = read_json(AI_EXAMPLES / "job-succeeded.json")["result"]
    detail = read_json(BACKEND_BROWSER_CONTRACT / "spec-version-detail.json")
    view = read_json(BACKEND_BROWSER_CONTRACT / "assignment-view.json")

    assert detail["ingestSummary"] == {
        "unitCount": result["unitCount"],
        "specTokens": result["specTokens"],
        "tokenEstimate": result["tokenEstimate"],
        "outline": result["outline"],
        "suggestedProtectedIdentifiers": result["suggestions"]["protectedIdentifiers"],
    }
    assert detail["ingestWarnings"] == result["warnings"]
    assert view["currentSpecId"] == view["currentSpec"]["documentId"] == detail["documentId"]
    assert view["protectedIdentifiers"] == detail["protectedIdentifiers"]


def test_browser_final_validates_without_ids() -> None:
    frames = sse_frames((BACKEND_BROWSER_CONTRACT / "chat-stream.sse").read_text("utf-8"))
    names = [name for name, _ in frames]
    assert names.count("final") == 1 and names[-1] == "final"
    for name, data in frames:
        if name == "step":
            StepEvent.model_validate(data)
        elif name == "delta":
            DeltaEvent.model_validate(data)
        elif name == "final":
            ids = {"messageId": data.pop("messageId"), "userMessageId": data.pop("userMessageId")}
            assert ids == {"messageId": MESSAGE_ID, "userMessageId": USER_MESSAGE_ID}
            final = FinalEvent.model_validate(data)
            dumped = final.model_dump(mode="json", by_alias=True, exclude_unset=True)
            assert dumped.keys() == data.keys()
        else:
            raise AssertionError(f"sự kiện lạ trong F6: {name}")
