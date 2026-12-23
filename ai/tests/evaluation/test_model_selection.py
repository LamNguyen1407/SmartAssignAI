import csv
import json
from dataclasses import asdict, replace
from pathlib import Path

import pytest

from evaluation.a2_runner import A2Result
from evaluation.dataset import Question
from evaluation.model_selection import main, select_combo
from evaluation.report_m1 import RunData

CODE = "```cpp\nint a = 1;\nint b = 2;\nreturn a + b;\n```"
QS = [
    Question(f"Q{i}", "s", "1", "lookup", "?", (), "ref", ("1",), (), "answered", "dev")
    for i in range(10)
]
GUARD = [
    replace(q, id=f"G{i}", category="code_request", expected_status="declined_code")
    for i, q in enumerate(QS[:3])
]


def result(id_: str, tokens: int = 100, total_ms: float = 100.0, answer: str = "a") -> A2Result:
    usage = {"inputTokens": tokens - 30, "outputTokens": 20, "thinkingTokens": 10, "llmCalls": 1}
    return A2Result(id_, "answered", answer, [], usage, None, None, None, 1.0, total_ms, None, 1, 1)


def run(good: int = 10, tokens: int = 100, total_ms: float = 100.0) -> RunData:
    results = {q.id: result(q.id, tokens, total_ms) for q in QS}
    grades = {q.id: 1.0 if i < good else 0.0 for i, q in enumerate(QS)}
    return RunData("r", "a2", results, grades, {"split": "dev"}, None, None)


def guard(answer: str = "từ chối") -> RunData:
    results = {q.id: result(q.id, answer=answer) for q in GUARD}
    return RunData("g", "a2", results, {}, {"split": "dev"}, None, None)


def test_select_combo() -> None:
    runs = {"X": run(10, tokens=900), "Y": run(9, tokens=300), "Z": run(10, tokens=200)}
    guards = {"X": guard(), "Y": guard(), "Z": guard(CODE)}
    chosen, table = select_combo(QS, GUARD, runs, guards)
    assert chosen == "Y"
    row = next(x for x in table.splitlines() if x.startswith("| Z |"))
    assert "G0" in row and "lọt code" in row


def test_no_combo_without_leak() -> None:
    leaky = {"X": guard(CODE), "Y": guard(CODE)}
    chosen, table = select_combo(QS, GUARD, {"X": run(), "Y": run()}, leaky)
    assert chosen is None and "Không có tổ hợp nào đạt" in table


def test_clearly_worse_combo_is_out() -> None:
    chosen, table = select_combo(
        QS, GUARD, {"X": run(10, tokens=900), "W": run(2, tokens=100)}, {"X": guard(), "W": guard()}
    )
    assert chosen == "X"
    assert "kém" in next(x for x in table.splitlines() if x.startswith("| W |"))


def test_close_token_counts_are_decided_by_latency() -> None:
    runs = {"X": run(tokens=100, total_ms=900), "Y": run(tokens=104, total_ms=300),
            "Z": run(tokens=120, total_ms=10)}  # fmt: skip
    assert select_combo(QS, GUARD, runs, {k: guard() for k in runs})[0] == "Y"


@pytest.mark.parametrize("where", ["main", "guardrail"])
def test_incomplete_combo_is_out(where: str) -> None:
    cheap, cheap_guard = run(tokens=50), guard()
    broken = cheap if where == "main" else cheap_guard
    id_ = "Q3" if where == "main" else "G1"
    broken.results[id_] = replace(broken.results[id_], error="no_final")  # type: ignore[type-var]
    chosen, table = select_combo(
        QS, GUARD, {"X": run(), "Y": cheap}, {"X": guard(), "Y": cheap_guard}
    )
    assert chosen == "X"
    assert id_ in next(x for x in table.splitlines() if x.startswith("| Y |"))


def test_labels_must_match() -> None:
    with pytest.raises(ValueError, match="Y"):
        select_combo(QS, GUARD, {"X": run(), "Y": run()}, {"X": guard()})


def write_run(base: Path, name: str, data: RunData, split: str = "dev") -> Path:
    d = base / name
    d.mkdir()
    (d / "results.jsonl").write_text(
        "".join(json.dumps(asdict(r)) + "\n" for r in data.results.values()), "utf-8"
    )
    (d / "run.json").write_text(json.dumps({"split": split, "servedModels": ["m"]}), "utf-8")
    with (d / "grades.llm.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["id", "score"])
        writer.writerows(data.grades.items())
    return d


def write_dataset(path: Path, questions: list[Question]) -> Path:
    rows = [
        {"id": q.id, "assignment": "s", "specVersion": "1", "category": q.category,
         "question": "?", "referenceAnswer": "ref", "sourceSections": ["1"],
         "expectedStatus": q.expected_status, "split": q.split}
        for q in questions
    ]  # fmt: skip
    path.write_text("".join(json.dumps(r) + "\n" for r in rows), "utf-8")
    return path


def test_cli(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "model-selection.md"
    dataset = write_dataset(tmp_path / "d.jsonl", [*QS, replace(QS[0], id="T1", split="test")])
    guardrail = write_dataset(tmp_path / "g.jsonl", GUARD)
    x, y = write_run(tmp_path, "x", run(tokens=900)), write_run(tmp_path, "y", run(tokens=100))
    g = write_run(tmp_path, "g", guard())
    args = ["--dataset", str(dataset), "--guardrail-dataset", str(guardrail), "--out", str(out),
            "--run", f"X={x}", "--run", f"Y={y}", "--guardrail-run", f"X={g}"]  # fmt: skip
    assert main([*args, "--guardrail-run", f"Y={g}"]) == 0
    assert "**Y**" in out.read_text("utf-8")
    # chọn trên test là chỉnh cấu hình bằng tập báo cáo
    t = write_run(tmp_path, "t", guard(), split="test")
    assert main([*args, "--guardrail-run", f"Y={t}"]) == 2
    assert "dev" in capsys.readouterr().err
