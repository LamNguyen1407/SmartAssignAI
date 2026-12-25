import copy
import json
from pathlib import Path

import pytest

from evaluation.assessment_config import LocalAssessmentConfig
from evaluation.assessment_runner import result_row
from evaluation.m4_bench import predicted_labels
from evaluation.phase2.adapt import (
    citation_valid,
    load_runs,
    outcome_attainment,
    parse_result_line,
)
from pipelines.assessment.aggregate import effective_score
from runner.models import CheckRules, CriterionSnapshot, OutcomeResultView, OutcomeSnapshot

EXAMPLES = Path(__file__).parents[3] / "contracts" / "v1" / "examples"
RESULT = json.loads((EXAMPLES / "job-assessment-mode-succeeded.json").read_text("utf-8"))["result"]
VECTORS = json.loads((EXAMPLES / "aggregation-cases.json").read_text("utf-8"))


def line(result: dict, label: str = "x") -> dict:
    view = OutcomeResultView.model_validate(result)
    return result_row(
        label, result=view, error=None, duration_ms=1, file_sha256={"charging.cpp": "0" * 64}
    )


def changed_result() -> dict:
    return copy.deepcopy(RESULT)


def test_phase2_parse_succeeded_line() -> None:
    outcome = parse_result_line(line(RESULT))
    assert (outcome.label, outcome.status, outcome.error) == ("x", "succeeded", None)
    assert outcome.levels == {"R1": 2}
    assert outcome.scores == {"R1": pytest.approx(2 / 3), "S1": 1.0, "T1": 0.875}
    assert outcome.outcomes.keys() == {"CĐR1", "CĐR2", "CĐR3"}
    assert outcome.outcomes["CĐR1"] == pytest.approx(5 / 6)
    [comment] = outcome.comments
    assert (comment.criterion, comment.refs) == ("R1", (("charging.cpp", 3),))
    assert outcome.dropped_comments == 0
    assert outcome.file_sha256 == {"charging.cpp": "0" * 64}
    assert (outcome.review_status, outcome.model) == ("done", "fake-review")
    # Nhóm ẩn có một case sai output.
    assert outcome.detected == {"wrong_output"}


def test_phase2_partly_read_is_flagged() -> None:
    assert parse_result_line(line(RESULT)).partly_read is False
    result = changed_result()
    result["review"] |= {"linesSent": 800, "linesTotal": 1000}
    outcome = parse_result_line(line(result))
    assert outcome.partly_read is True
    assert (outcome.lines_sent, outcome.lines_total) == (800, 1000)
    result["review"]["linesSent"] = 1000
    assert parse_result_line(line(result)).partly_read is False


def test_phase2_parse_failed_line() -> None:
    outcome = parse_result_line(
        result_row("x", result=None, error="invalid_label", duration_ms=0, file_sha256={})
    )
    assert (outcome.status, outcome.error) == ("failed", "invalid_label")
    assert outcome.levels == {}
    assert outcome.scores == {}
    assert outcome.outcomes == {}
    assert outcome.comments == []
    assert outcome.detected == frozenset()
    assert outcome.review_status is None


def test_phase2_unknown_status_is_an_error() -> None:
    with pytest.raises(ValueError, match="x.*'ok'"):
        parse_result_line({**line(RESULT), "status": "ok"})


def with_case(group: int, **fields: object) -> dict:
    result = changed_result()
    result["tests"]["groups"][group]["cases"][0] |= fields
    return result


def test_phase2_hidden_time_limit_is_detected() -> None:
    hidden = with_case(1, verdict="time_limit", exitCode=None)
    assert "other:run_stalled" in predicted_labels(OutcomeResultView.model_validate(hidden))
    detected = parse_result_line(line(hidden)).detected
    assert "time_limit" in detected
    assert "other:run_stalled" not in detected


def test_phase2_a_stalled_public_case_stays_unmeasured() -> None:
    result = with_case(1, verdict="time_limit", exitCode=None)
    result["tests"]["groups"][0]["cases"][0] |= {"verdict": "time_limit", "exitCode": 137}
    assert {"time_limit", "other:run_stalled"} <= parse_result_line(line(result)).detected
    public_only = with_case(0, verdict="time_limit", exitCode=137)
    assert "time_limit" not in parse_result_line(line(public_only)).detected


def test_phase2_detected_labels_come_from_m4() -> None:
    result = changed_result()
    log = "charging.cpp:9:2: error: expected ';'\n"
    result["compile"] |= {"ok": False, "status": "failed", "exitCode": 1, "log": log}
    detected = parse_result_line(line(result)).detected
    assert "compile_error" in detected
    assert detected == predicted_labels(OutcomeResultView.model_validate(result))


def test_phase2_citation_valid_bounds() -> None:
    files = {"charging.cpp": "a\nb\nc\n"}
    assert citation_valid(("charging.cpp", 1), files)
    assert citation_valid(("charging.cpp", 3), files)
    assert not citation_valid(("charging.cpp", 0), files)
    assert not citation_valid(("charging.cpp", 4), files)
    assert not citation_valid(("main.cpp", 1), files)


def test_phase2_citation_lines_are_counted_like_the_model_saw_them() -> None:
    # Ký tự sang trang và U+2028 không mở dòng mới trong mã nguồn đưa cho model.
    files = {"charging.cpp": "a\x0cb\u2028c\r\nd"}
    assert citation_valid(("charging.cpp", 2), files)
    assert not citation_valid(("charging.cpp", 3), files)
    assert not citation_valid(("charging.cpp", 1), {"charging.cpp": ""})


def vector_config(case: dict) -> LocalAssessmentConfig:
    configs = {
        "tests": {"groups": ["65f0c0ffee000000000e0001"]},
        "static": {"rules": [{"kind": "cppcheck_no_errors"}]},
        "review": {},
    }
    return LocalAssessmentConfig(
        sha256="0" * 64,
        submit_files=("charging.cpp",),
        criteria=tuple(
            CriterionSnapshot.model_validate(
                {
                    "code": item["code"],
                    "title": item["code"],
                    "evidence": item["evidence"],
                    "levels": ["0", "1", "2", "3"] if item["evidence"] == "review" else [],
                    "outcomeCodes": item["outcomeCodes"],
                    "config": configs[item["evidence"]],
                    "weight": item["weight"],
                    "threshold": item["threshold"],
                }
            )
            for item in case["criteria"]
        ),
        outcomes=tuple(OutcomeSnapshot.model_validate(item) for item in case["outcomes"]),
        outcome_threshold=case["threshold"],
        compile_command="g++ -o a charging.cpp",
        rules=CheckRules(),
        policy=None,
        starter={},
        groups=(),
    )


@pytest.mark.parametrize("case", VECTORS["cases"], ids=lambda case: case["name"])
def test_phase2_outcome_attainment_matches_shared_vectors(case: dict) -> None:
    scores = {
        item["code"]: effective_score(item["score"], item["lecturerScore"], item["lecturerLevel"])
        for item in case["criteria"]
    }
    expected = {
        row["code"]: row["attainment"]
        for row in case["expected"]["outcomes"]
        if row["level"] == "assignment"
    }
    got = outcome_attainment(scores, vector_config(case))
    assert got == pytest.approx(expected, abs=VECTORS["tolerance"])


def write_run(folder: Path, *rows: dict) -> None:
    folder.mkdir(parents=True)
    text = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
    (folder / "results.jsonl").write_text(text, encoding="utf-8")


def test_phase2_load_runs_orders_runs(tmp_path: Path) -> None:
    second = changed_result()
    second["criteria"][0]["aiLevel"] = 3
    # U+2028 trong nhận xét không phải là hết dòng JSON.
    second["criteria"][0]["aiComment"] = "một\u2028hai"
    tenth = changed_result()
    tenth["criteria"][0]["aiLevel"] = 0
    write_run(tmp_path / "run-10", line(tenth))
    write_run(tmp_path / "run-2", line(second))
    write_run(tmp_path / "run-1", line(RESULT), line(RESULT, "y"))
    runs = load_runs(tmp_path)
    assert [outcome.levels["R1"] for outcome in runs["x"]] == [2, 3, 0]
    assert len(runs["y"]) == 1


def test_phase2_load_runs_rejects_a_duplicated_label(tmp_path: Path) -> None:
    # Hai tiến trình ghi chung một thư mục: dòng thứ hai không phải là lượt thứ hai.
    write_run(tmp_path / "run-1", line(RESULT), line(RESULT, "y"), line(RESULT))
    with pytest.raises(ValueError, match="dòng 3.*x"):
        load_runs(tmp_path)


def test_phase2_load_runs_names_what_is_missing(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="run-"):
        load_runs(tmp_path)
    write_run(tmp_path / "run-1", line(RESULT))
    path = tmp_path / "run-1" / "results.jsonl"
    path.write_text(path.read_text("utf-8") + '{"label": "y", ', encoding="utf-8")
    with pytest.raises(ValueError, match="results.jsonl.*dòng 2"):
        load_runs(tmp_path)
