"""Quan hệ giữa các fixture M6 (docs/superpowers/plans/2026-12-11-m6-fixtures.md). Không cần MongoDB.

Bản sao giữa các lane đã được `test_cross_lane_fixtures.py` so từng byte; ở đây so nội dung.
"""

from typing import Any

from test_cross_lane_fixtures import AI_EXAMPLES, BACKEND_BROWSER_CONTRACT, read_json

# Request F-M6-1 dựng từ lớp gấp đôi của F-M6-3, F-M6-4; nhóm dưới 5 người thành null (C3, C6).
COPIES = 2
MIN_GROUP_SIZE = 5


def doubled(count: int) -> int | None:
    """Mỗi câu hỏi, câu chuyển của lớp mẫu thuộc một người khác nhau."""
    people = count * COPIES
    return None if 0 < people < MIN_GROUP_SIZE else people


def pick(item: dict[str, Any], *keys: str) -> dict[str, Any]:
    return {key: item[key] for key in keys}


def test_draft_view_matches_draft_response() -> None:
    response = read_json(AI_EXAMPLES / "improvement-draft-response.json")
    view = read_json(BACKEND_BROWSER_CONTRACT / "improvement-draft.json")
    assert view["aiText"] == response["draft"]
    assert view["model"] == response["usage"]["model"]
    assert view["promptVersion"] == response["promptVersion"]
    assert view["traceId"] == response["traceId"]


def test_draft_request_matches_bridge_and_outcomes() -> None:
    request = read_json(AI_EXAMPLES / "improvement-draft-request.json")
    bridge = read_json(BACKEND_BROWSER_CONTRACT / "report-bridge.json")
    outcomes = read_json(BACKEND_BROWSER_CONTRACT / "report-outcomes.json")

    assert request["assignmentId"] == bridge["assignmentId"] == outcomes["assignmentId"]
    assert request["rows"] == [
        {
            "section": row["section"],
            "title": row["title"],
            "questionCount": doubled(row["questionCount"]),
            "escalationCount": doubled(row["escalationCount"]),
            "wrongFeedbackRate": None,  # 2 người đánh giá, gấp đôi là 4
            "criteria": [
                pick(criterion, "code", "title", "failRate", "meanScore")
                for criterion in row["criteria"]
            ],
        }
        for row in bridge["rows"]
    ]
    assert request["unmapped"] == {
        "questionCount": doubled(bridge["unmapped"]["questionCount"]),
        "escalationCount": doubled(bridge["unmapped"]["escalationCount"]),
    }
    assert request["outcomes"] == [
        pick(outcome, "code", "description", "meanAttainment", "passRate")
        for outcome in outcomes["outcomes"]
    ]


def test_outcome_distribution_sums() -> None:
    outcomes = read_json(BACKEND_BROWSER_CONTRACT / "report-outcomes.json")["outcomes"]
    assert outcomes
    for outcome in outcomes:
        assert sum(outcome["distribution"]) == outcome["submissionCount"], outcome["code"]
