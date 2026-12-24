import json
from pathlib import Path

import pytest

from pipelines.assessment.aggregate import (
    ScoredCriterion,
    aggregate_outcomes,
    effective_score,
)
from pipelines.assessment.scoring import passed_of
from runner.models import OutcomeSnapshot

VECTORS = json.loads(
    (
        Path(__file__).parents[2] / "contracts" / "v1" / "examples" / "aggregation-cases.json"
    ).read_text("utf-8")
)


def outcome(code: str, *course_codes: str) -> OutcomeSnapshot:
    return OutcomeSnapshot(
        code=code, description=f"Mô tả {code}", course_outcome_codes=list(course_codes)
    )


def test_every_vector_is_present() -> None:
    assert [case["name"] for case in VECTORS["cases"]] == [f"V{i}" for i in range(1, 12)]


@pytest.mark.parametrize("case", VECTORS["cases"], ids=lambda case: case["name"])
def test_shared_vectors(case: dict) -> None:
    def close(value: float | None) -> object:
        return None if value is None else pytest.approx(value, abs=VECTORS["tolerance"], rel=0)

    scores = {
        raw["code"]: effective_score(raw["score"], raw["lecturerScore"], raw["lecturerLevel"])
        for raw in case["criteria"]
    }
    thresholds = {raw["code"]: raw["threshold"] for raw in case["criteria"]}
    for expected in case["expected"]["criteria"]:
        score = scores[expected["code"]]
        assert score == close(expected["effectiveScore"])
        assert passed_of(score, thresholds[expected["code"]]) == expected["passed"]

    rows = aggregate_outcomes(
        [
            ScoredCriterion(
                raw["code"], raw["weight"], tuple(raw["outcomeCodes"]), scores[raw["code"]]
            )
            for raw in case["criteria"]
        ],
        [OutcomeSnapshot.model_validate(raw) for raw in case["outcomes"]],
        case["threshold"],
    )
    expected_rows = case["expected"]["outcomes"]
    assert [(r.level, r.code, r.met) for r in rows] == [
        (e["level"], e["code"], e["met"]) for e in expected_rows
    ]
    for row, expected in zip(rows, expected_rows, strict=True):
        assert row.attainment == close(expected["attainment"])


def test_lecturer_zero_is_a_score() -> None:
    assert effective_score(0.5, None, 0) == 0
    assert effective_score(0.5, 0, None) == 0


def test_output_order() -> None:
    outcomes = [outcome("O2", "L.O.3", "L.O.1"), outcome("O1", "L.O.2", "L.O.3")]
    rows = aggregate_outcomes([], outcomes, 0.6)
    assert [(row.level, row.code) for row in rows] == [
        ("assignment", "O2"),
        ("assignment", "O1"),
        ("course", "L.O.3"),
        ("course", "L.O.1"),
        ("course", "L.O.2"),
    ]


def test_criterion_linked_to_two_outcomes_counts_in_both() -> None:
    criteria = [
        ScoredCriterion("A", 1, ("O1", "O2"), 1.0),
        ScoredCriterion("B", 3, ("O2",), 0.0),
    ]
    rows = aggregate_outcomes(criteria, [outcome("O1"), outcome("O2")], 0.6)
    assert [(row.attainment, row.met) for row in rows] == [(1.0, True), (0.25, False)]
