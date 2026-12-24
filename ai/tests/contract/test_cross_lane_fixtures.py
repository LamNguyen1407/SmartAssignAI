"""Bản sao fixture hợp đồng giữa các lane phải trùng nhau (chỉ mục M1: I2, K6 "Khung SSE", K7).

Lặp qua mọi file của thư mục bản sao, không liệt kê cứng tên: fixture mốc sau thêm vào
cùng hai cặp thư mục được kiểm mà không phải sửa test. Không cần MongoDB.
"""

import json
from pathlib import Path
from typing import Any

import pytest

from evaluation.sse import SseParser
from pipelines.answer.schemas import DeltaEvent, FinalEvent, StepEvent

REPO = Path(__file__).resolve().parents[3]
AI_EXAMPLES = REPO / "ai" / "contracts" / "v1" / "examples"
BACKEND_AI_CONTRACT = REPO / "backend" / "test" / "fixtures" / "ai-contract"
BACKEND_BROWSER_CONTRACT = REPO / "backend" / "test" / "fixtures" / "browser-contract"
FRONTEND_BROWSER_CONTRACT = REPO / "frontend" / "src" / "test" / "fixtures" / "browser-contract"

# Bản `ai` → bản trình duyệt nhận, kèm `messageId`, `userMessageId` NestJS thêm vào `final`
# (chỉ mục M1 K9): F6 từ F5, F10 từ F9, F19 từ F18 (M3).
DERIVED = [
    (
        "answer-stream.sse",
        "chat-stream.sse",
        "665f00000000000000000704",
        "665f00000000000000000703",
    ),
    (
        "answer-stream-retrieval.sse",
        "chat-stream-retrieval.sse",
        "665f00000000000000000706",
        "665f00000000000000000705",
    ),
    (
        "answer-stream-faq.sse",
        "chat-stream-faq.sse",
        "665f00000000000000000704",
        "665f00000000000000000703",
    ),
]
derived_streams = pytest.mark.parametrize(
    ("source", "derived", "message_id", "user_message_id"),
    DERIVED,
    ids=[derived for _, derived, _, _ in DERIVED],
)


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
    assert {
        "chat-stream.sse",
        "chat-stream-retrieval.sse",
        "chat-stream-faq.sse",
        "spec-version-detail.json",
        "assignment-view.json",
        "quota-exceeded.json",
        "ip-rate-limited.json",
    } <= set(backend)
    assert set(backend) == set(frontend), sorted(set(backend) ^ set(frontend))
    for name, path in backend.items():
        assert path.read_bytes() == frontend[name].read_bytes(), (
            f"{name}: bản backend và bản frontend lệch nhau"
        )


@derived_streams
def test_browser_stream_is_derived_from_answer_stream(
    source: str, derived: str, message_id: str, user_message_id: str
) -> None:
    upstream = sse_frames((AI_EXAMPLES / source).read_text("utf-8"))
    expected = ""
    for name, data in upstream:
        if name == "memory":
            continue
        if name == "final":
            data = {**data, "messageId": message_id, "userMessageId": user_message_id}
        payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        expected += f"event: {name}\ndata: {payload}\n\n"
        if name == "final":
            break
    actual = (BACKEND_BROWSER_CONTRACT / derived).read_text("utf-8")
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


def test_limit_fixtures_follow_k13() -> None:
    quota = read_json(BACKEND_BROWSER_CONTRACT / "quota-exceeded.json")
    assert set(quota) == {"statusCode", "code", "message", "limit", "resetAt"}
    assert quota["statusCode"] == 429
    assert quota["code"] == "daily_quota_exceeded"
    # 00:00 giờ Việt Nam là 17:00 UTC của ngày trước.
    assert quota["resetAt"].endswith("T17:00:00.000Z")

    ip_limit = read_json(BACKEND_BROWSER_CONTRACT / "ip-rate-limited.json")
    assert set(ip_limit) == {"statusCode", "code", "message"}
    assert ip_limit["statusCode"] == 429
    assert ip_limit["code"] == "ip_rate_limited"


@derived_streams
def test_browser_final_validates_without_ids(
    source: str, derived: str, message_id: str, user_message_id: str
) -> None:
    frames = sse_frames((BACKEND_BROWSER_CONTRACT / derived).read_text("utf-8"))
    names = [name for name, _ in frames]
    assert names.count("final") == 1 and names[-1] == "final"
    for name, data in frames:
        if name == "step":
            StepEvent.model_validate(data)
        elif name == "delta":
            DeltaEvent.model_validate(data)
        elif name == "final":
            ids = {"messageId": data.pop("messageId"), "userMessageId": data.pop("userMessageId")}
            assert ids == {"messageId": message_id, "userMessageId": user_message_id}
            final = FinalEvent.model_validate(data)
            dumped = final.model_dump(mode="json", by_alias=True, exclude_unset=True)
            assert dumped.keys() == data.keys()
        else:
            raise AssertionError(f"sự kiện lạ trong {derived}: {name}")


def test_m3_fixture_ids_agree() -> None:
    request = read_json(AI_EXAMPLES / "faq-ingestion-request.json")
    job = read_json(AI_EXAMPLES / "job-succeeded-faq.json")
    final = dict(sse_frames((AI_EXAMPLES / "answer-stream-faq.sse").read_text("utf-8")))["final"]
    (citation,) = final["citations"]
    assert request["documentId"] == job["documentId"] == citation["documentId"]
    assert job["result"]["outline"][0]["ref"] == "f" + str(request["faq"]["seq"])
    assert citation["ref"] == job["result"]["outline"][0]["ref"]
    assert citation["version"] == request["version"]
    assert citation["kind"] == "faq"
    assert final["checks"]["faqUnits"] == 1

    with_previous = read_json(AI_EXAMPLES / "ingestion-request-with-previous.json")
    with_diff = read_json(AI_EXAMPLES / "job-succeeded-with-diff.json")
    diff = with_diff["result"]["versionDiff"]
    assert with_previous["documentId"] == with_diff["documentId"]
    assert with_previous["previousDocumentId"] == diff["previousDocumentId"]


def test_submission_view_carries_the_job_result() -> None:
    job = read_json(AI_EXAMPLES / "job-assessment-succeeded.json")
    view = read_json(BACKEND_BROWSER_CONTRACT / "submission-view-done.json")
    assert view["checkResult"] == job["result"]
    assert view["id"] == job["submissionId"]

    items = read_json(BACKEND_BROWSER_CONTRACT / "submission-list.json")
    [item] = [item for item in items if item["id"] == view["id"]]
    assert item["summary"] == job["result"]["summary"]

    config = read_json(BACKEND_BROWSER_CONTRACT / "check-config-view.json")
    groups = read_json(BACKEND_BROWSER_CONTRACT / "test-groups.json")
    assert groups
    for group in groups:
        assert group["effectiveCompileCommand"] == config["compileCommand"]


def test_assessment_views_carry_the_job_result() -> None:
    request = read_json(AI_EXAMPLES / "assessment-request-assessment-mode.json")
    result = read_json(AI_EXAMPLES / "job-assessment-mode-succeeded.json")["result"]
    draft = read_json(BACKEND_BROWSER_CONTRACT / "assessment-view-draft.json")
    released_text = (BACKEND_BROWSER_CONTRACT / "submission-view-released.json").read_text("utf-8")
    released = json.loads(released_text)
    [item] = read_json(BACKEND_BROWSER_CONTRACT / "submission-list-assessment.json")

    def scores(criteria: list[dict[str, Any]]) -> list[tuple[str, float | None]]:
        return [(criterion["code"], criterion["score"]) for criterion in criteria]

    def attainments(rows: list[dict[str, Any]]) -> list[tuple[str, str, float | None]]:
        return [(row["level"], row["code"], row["attainment"]) for row in rows]

    assert scores(draft["criteria"]) == scores(result["criteria"])
    assert attainments(draft["outcomes"]) == attainments(result["outcomes"])

    group_ids = {group["groupId"] for group in request["testGroups"]}
    refs = [ref for criterion in draft["criteria"] for ref in criterion["evidenceRefs"]]
    used = {ref["groupId"] for ref in refs if ref["kind"] == "test_group"}
    used |= {group["groupId"] for group in draft["evidence"]["tests"]["groups"]}
    assert used and used <= group_ids

    assert released["stage"] is None
    assert released["updatedAt"] == released["createdAt"]
    assert draft["submissionId"] == released["id"] == item["id"] == request["submissionId"]

    hidden = [group for group in result["tests"]["groups"] if group["visibility"] == "hidden"]
    names = [group["name"] for group in hidden]
    names += [case["name"] for group in hidden for case in group["cases"]]
    assert len(names) > len(hidden) > 0
    assert [name for name in names if name in released_text] == []
