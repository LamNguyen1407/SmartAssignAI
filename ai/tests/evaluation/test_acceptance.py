import csv
import json
from dataclasses import asdict
from pathlib import Path

import pytest

from evaluation.a2_runner import A2Result
from evaluation.acceptance import Check, evaluate_m1, main
from evaluation.coverage_report import main as coverage_main
from evaluation.dataset import Question
from evaluation.report import read_grades
from evaluation.report_m1 import RunData, load_run

SHA = "a" * 64
THRESHOLDS = {
    "split": "test",
    "citationValidRateMin": 0.8,
    "setFromRun": "docs/eval/results/dev-run",
    "correctnessVsA0": "a2_mean_ge_a0_mean",
}
DEV_META = {"split": "dev", "servedModels": ["gemini-test"]}
COVERAGE_OK = {
    fmt: {
        "sentence_recall": 1.0,
        "table_rate": 1.0,
        "code_rate": 1.0,
        "unitCount": 5,
        "warnings": [],
    }
    for fmt in ("md", "txt", "docx", "pdf")
}
COVERAGE_THRESHOLDS = {
    fmt: {"sentence_recall": 0.98, "table_rate": 0.98, "code_rate": 0.98}
    for fmt in ("md", "txt", "docx", "pdf")
}
QS = [
    Question(f"Q{i}", "s", "1", "lookup", "?", (), "ref", ("1",), (), "answered", "test")
    for i in range(10)
]


def a2_result(id_: str, cited: bool = True) -> A2Result:
    citations = [{"ref": "s1", "page": None, "section": "1.", "sectionNo": "1", "quote": "q"}]
    return A2Result(id_, "answered", "a", citations if cited else [], None, None, None, None,
                    1.0, 2.0, None, 1, 1)  # fmt: skip


def write_grades(path: Path, grades: dict[str, float]) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["id", "score"])
        writer.writerows(grades.items())


def a2_dir(
    base: Path,
    name: str = "a2",
    *,
    good: int = 8,
    cited: int = 10,
    meta: dict | None = None,
    judge: dict | None = None,
) -> Path:
    d = base / name
    d.mkdir()
    (d / "results.jsonl").write_text(
        "".join(json.dumps(asdict(a2_result(q.id, i < cited))) + "\n" for i, q in enumerate(QS)),
        encoding="utf-8",
    )
    run = {"split": "test", "datasetSha256": SHA, "servedModels": ["gemini-test"]}
    run.update(meta or {})
    (d / "run.json").write_text(json.dumps(run), encoding="utf-8")
    write_grades(d / "grades.llm.csv", {q.id: 1.0 if i < good else 0.0 for i, q in enumerate(QS)})
    (d / "judge.json").write_text(
        json.dumps(judge or {"judgeModelsServed": ["judge-1"], "fakeScore": None}), "utf-8"
    )
    return d


def a0_dir(base: Path, *, good: int = 7, sha: str | None = SHA, judge: dict | None = None) -> Path:
    d = base / "a0"
    d.mkdir()
    lines = [
        {"id": q.id, "answer": "a", "latency_ms": 1.0, "http_status": 200,
         "chat_session_id": "s", "error": None, "requests": 1}
        for q in QS
    ]  # fmt: skip
    (d / "results.jsonl").write_text("".join(json.dumps(x) + "\n" for x in lines), "utf-8")
    write_grades(d / "grades.llm.csv", {q.id: 1.0 if i < good else 0.0 for i, q in enumerate(QS)})
    (d / "README.md").write_text(
        "# A0\n" + (f"datasetSha256: {sha}\n" if sha else "mã băm: không ghi\n"), "utf-8"
    )
    (d / "judge.json").write_text(
        json.dumps(judge or {"judgeModelsServed": ["judge-1"], "fakeScore": None}), "utf-8"
    )
    return d


def evaluate(
    a0: RunData,
    a2_runs: list[RunData],
    *,
    thresholds: dict | None = None,
    meta: dict | None = DEV_META,
    a0_sha: str | None = None,
    coverage: dict | None = None,
) -> dict[str, Check]:
    checks = evaluate_m1(
        thresholds or THRESHOLDS,
        QS,
        a0,
        a2_runs,
        coverage or COVERAGE_OK,
        COVERAGE_THRESHOLDS,
        threshold_run_meta=meta,
        a0_dataset_sha256=a0_sha,
    )
    return {c.name: c for c in checks}


def runs(tmp_path: Path, **kwargs: object) -> tuple[RunData, list[RunData]]:
    a0_args = {k[3:]: v for k, v in kwargs.items() if k.startswith("a0_")}
    a2_args = {k: v for k, v in kwargs.items() if not k.startswith("a0_")}
    a0 = load_run(a0_dir(tmp_path, **a0_args), "A0", "a0")  # type: ignore[arg-type]
    a2 = load_run(a2_dir(tmp_path, **a2_args), "A2", "a2")  # type: ignore[arg-type]
    return a0, [a2]


def test_all_pass_with_ci_next_to_the_verdict(tmp_path: Path) -> None:
    a0, a2 = runs(tmp_path)
    checks = evaluate(a0, a2)
    assert [c.passed for c in checks.values()] == [True, True, True]
    detail = checks["correctness_vs_a0"].detail
    assert "n=10" in detail and "CI 95 %" in detail


def test_a2_worse_than_a0_fails(tmp_path: Path) -> None:
    a0, a2 = runs(tmp_path, good=5, a0_good=8)
    assert evaluate(a0, a2)["correctness_vs_a0"].passed is False


def test_different_dataset_hash_fails(tmp_path: Path) -> None:
    a0, a2 = runs(tmp_path, a0_sha="b" * 64)
    assert evaluate(a0, a2)["correctness_vs_a0"].passed is False


def test_a0_without_hash_is_undetermined_unless_given(tmp_path: Path) -> None:
    a0, a2 = runs(tmp_path, a0_sha=None)
    check = evaluate(a0, a2)["correctness_vs_a0"]
    assert check.passed is None and "mã băm" in check.detail
    assert evaluate(a0, a2, a0_sha=SHA)["correctness_vs_a0"].passed is True


def test_a2_run_on_dev_makes_both_a2_checks_undetermined(tmp_path: Path) -> None:
    a0, a2 = runs(tmp_path, meta={"split": "dev"})
    checks = evaluate(a0, a2)
    assert checks["correctness_vs_a0"].passed is None
    assert checks["citation_valid_rate"].passed is None


def test_threshold_not_set_is_undetermined(tmp_path: Path) -> None:
    a0, a2 = runs(tmp_path)
    check = evaluate(a0, a2, thresholds={**THRESHOLDS, "citationValidRateMin": None})
    assert check["citation_valid_rate"].passed is None
    check = evaluate(a0, a2, thresholds={**THRESHOLDS, "setFromRun": None})
    assert check["citation_valid_rate"].passed is None


def test_threshold_from_a_test_run_is_undetermined(tmp_path: Path) -> None:
    a0, a2 = runs(tmp_path)
    check = evaluate(a0, a2, meta={"split": "test", "servedModels": ["gemini-test"]})
    assert check["citation_valid_rate"].passed is None
    assert evaluate(a0, a2, meta=None)["citation_valid_rate"].passed is None


def test_citation_rate_below_threshold_fails(tmp_path: Path) -> None:
    a0, a2 = runs(tmp_path, cited=7)
    check = evaluate(a0, a2)["citation_valid_rate"]
    assert check.passed is False and "0.70" in check.detail


def test_citation_rate_at_ninety_percent_passes(tmp_path: Path) -> None:
    a0, a2 = runs(tmp_path, cited=9)
    assert evaluate(a0, a2)["citation_valid_rate"].passed is True


def test_pdf_coverage_below_threshold_fails(tmp_path: Path) -> None:
    a0, a2 = runs(tmp_path)
    coverage = {**COVERAGE_OK, "pdf": {**COVERAGE_OK["pdf"], "table_rate": 0.5}}
    check = evaluate(a0, a2, coverage=coverage)["format_coverage"]
    assert check.passed is False and "pdf" in check.detail


def rewrite_row(run_dir: Path, id_: str, change: dict | None) -> None:
    """Đổi các khoá của dòng `id_` trong results.jsonl; `change=None` thì xoá dòng đó."""
    path = run_dir / "results.jsonl"
    rows = [json.loads(line) for line in path.read_text("utf-8").splitlines()]
    if change is None:
        rows = [r for r in rows if r["id"] != id_]
    else:
        rows = [{**r, **change} if r["id"] == id_ else r for r in rows]
    path.write_text("".join(json.dumps(r) + "\n" for r in rows), "utf-8")


def drop_grade(run_dir: Path, id_: str) -> None:
    path = run_dir / "grades.llm.csv"
    write_grades(path, {k: v for k, v in read_grades(path).items() if k != id_})


ERRORED = {"error": "deadline_exceeded: hết thời gian"}


@pytest.mark.parametrize("case", ["a2_error", "a2_not_run", "a2_ungraded", "a0_ungraded"])
def test_test_question_without_a_graded_answer_is_undetermined(tmp_path: Path, case: str) -> None:
    a0_path = a0_dir(tmp_path)
    r1, r2 = a2_dir(tmp_path, "r1"), a2_dir(tmp_path, "r2")
    if case == "a2_error":
        rewrite_row(r2, "Q3", ERRORED)
    elif case == "a2_not_run":
        rewrite_row(r2, "Q3", None)
    elif case == "a2_ungraded":
        drop_grade(r2, "Q3")
    else:
        drop_grade(a0_path, "Q3")
    a0 = load_run(a0_path, "A0", "a0")
    checks = evaluate(a0, [load_run(r1, "r1", "a2"), load_run(r2, "r2", "a2")])
    label = "A0" if case == "a0_ungraded" else "r2"
    for name in ("correctness_vs_a0", "citation_valid_rate"):
        check = checks[name]
        assert check.passed is None, (name, check.detail)
        assert f"{label}: Q3" in check.detail
    assert checks["format_coverage"].passed is True


@pytest.mark.parametrize(
    "case",
    ["fake_served", "empty_served", "threshold_run", "a2_fake_score", "a0_fake_judge"],
)
def test_fake_models_never_pass(tmp_path: Path, case: str) -> None:
    kwargs: dict = {}
    meta: dict | None = DEV_META
    if case == "fake_served":
        kwargs["meta"] = {"servedModels": ["fake-answer"]}
    elif case == "empty_served":
        kwargs["meta"] = {"servedModels": []}
    elif case == "threshold_run":
        meta = {"split": "dev", "servedModels": ["fake-answer"]}
    elif case == "a2_fake_score":
        kwargs["judge"] = {"judgeModelsServed": ["fake-judge"], "fakeScore": 1}
    else:
        kwargs["a0_judge"] = {"judgeModelsServed": ["fake-judge"], "fakeScore": None}
    a0, a2 = runs(tmp_path, **kwargs)
    checks = evaluate(a0, a2, meta=meta)
    for name in ("correctness_vs_a0", "citation_valid_rate"):
        assert checks[name].passed is None and "model giả" in checks[name].detail
    assert checks["format_coverage"].passed is True


def cli(tmp_path: Path, a0: Path, a2: Path, thresholds: dict, coverage: dict) -> int:
    t = tmp_path / "t.json"
    t.write_text(json.dumps(thresholds), "utf-8")
    c = tmp_path / "c.json"
    c.write_text(json.dumps(coverage), "utf-8")
    ds = tmp_path / "d.jsonl"
    ds.write_text(
        "".join(
            json.dumps(
                {"id": q.id, "assignment": "s", "specVersion": "1", "category": "lookup",
                 "question": "?", "referenceAnswer": "ref", "sourceSections": ["1"],
                 "expectedStatus": "answered", "split": "test"}
            ) + "\n"
            for q in QS
        ),
        "utf-8",
    )  # fmt: skip
    return main(["--thresholds", str(t), "--dataset", str(ds), "--a0", str(a0), "--a2", str(a2),
                 "--coverage", str(c)])  # fmt: skip


def dev_run_dir(base: Path, meta: dict | None = None) -> Path:
    d = base / "devrun"
    d.mkdir()
    (d / "run.json").write_text(json.dumps(meta or DEV_META), "utf-8")
    return d


def test_cli_exit_codes(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    a0, a2 = a0_dir(tmp_path), a2_dir(tmp_path)
    thresholds = {**THRESHOLDS, "setFromRun": str(dev_run_dir(tmp_path))}
    assert cli(tmp_path, a0, a2, thresholds, COVERAGE_OK) == 0
    out = capsys.readouterr().out
    assert "correctness_vs_a0" in out and "format_coverage" in out
    bad = {**COVERAGE_OK, "pdf": {**COVERAGE_OK["pdf"], "sentence_recall": 0.1}}
    assert cli(tmp_path, a0, a2, thresholds, bad) == 1
    assert cli(tmp_path, a0, a2, {**thresholds, "citationValidRateMin": None}, COVERAGE_OK) == 3


def test_cli_missing_a0_hash_exits_3(tmp_path: Path) -> None:
    a0, a2 = a0_dir(tmp_path, sha=None), a2_dir(tmp_path)
    thresholds = {**THRESHOLDS, "setFromRun": str(dev_run_dir(tmp_path))}
    assert cli(tmp_path, a0, a2, thresholds, COVERAGE_OK) == 3


def test_cli_one_errored_test_row_exits_3_and_names_it(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    a0, a2 = a0_dir(tmp_path), a2_dir(tmp_path)
    rewrite_row(a2, "Q3", ERRORED)
    thresholds = {**THRESHOLDS, "setFromRun": str(dev_run_dir(tmp_path))}
    assert cli(tmp_path, a0, a2, thresholds, COVERAGE_OK) == 3
    assert "Q3" in capsys.readouterr().out


def test_cli_fake_model_exits_3_and_prints_the_reason(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    a0, a2 = a0_dir(tmp_path), a2_dir(tmp_path, meta={"servedModels": ["fake-answer"]})
    thresholds = {**THRESHOLDS, "setFromRun": str(dev_run_dir(tmp_path))}
    assert cli(tmp_path, a0, a2, thresholds, COVERAGE_OK) == 3
    assert "model giả" in capsys.readouterr().out


def test_coverage_report_has_the_four_formats(tmp_path: Path) -> None:
    fixtures = Path(__file__).parents[2] / "evaluation" / "fixtures" / "sample-spec"
    out = tmp_path / "coverage.json"
    assert coverage_main(["--fixtures", str(fixtures), "--out", str(out)]) == 0
    data = json.loads(out.read_text("utf-8"))
    assert set(data) == {"md", "txt", "docx", "pdf"}
    for report in data.values():
        assert {"sentence_recall", "table_rate", "code_rate", "unitCount", "warnings"} <= set(
            report
        )
        assert report["unitCount"] > 0
