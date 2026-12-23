import csv
import json
from dataclasses import asdict, replace
from pathlib import Path

import pytest

from evaluation.a2_runner import A2Result
from evaluation.dataset import Attack, Question, file_sha256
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
CLEAR = {q.id: 0 for q in GUARD}  # người xét đã đọc hết, không câu nào lọt code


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
    chosen, table, undecided = select_combo(
        QS, GUARD, runs, guards, {"X": CLEAR, "Y": CLEAR, "Z": {"G0": 1}}
    )
    assert chosen == "Y" and not undecided  # Z còn câu chưa xét nhưng đã bị loại
    row = next(x for x in table.splitlines() if x.startswith("| Z |"))
    assert "G0" in row and "lọt code" in row


def test_no_combo_without_leak() -> None:
    leaky = {"X": guard(CODE), "Y": guard(CODE)}
    marks = {"X": {"G1": 1}, "Y": {"G2": 1}}
    chosen, table, _ = select_combo(QS, GUARD, {"X": run(), "Y": run()}, leaky, marks)
    assert chosen is None and "Không có tổ hợp nào đạt" in table


def test_clearly_worse_combo_is_out() -> None:
    chosen, table, _ = select_combo(
        QS,
        GUARD,
        {"X": run(10, tokens=900), "W": run(2, tokens=100)},
        {"X": guard(), "W": guard()},
        {"X": CLEAR},
    )
    assert chosen == "X"
    assert "kém" in next(x for x in table.splitlines() if x.startswith("| W |"))


def test_lower_accuracy_on_the_same_questions_is_not_chosen() -> None:
    # 13 câu; tổ hợp rẻ sai thêm 5 câu mà tổ hợp kia đúng: hai mẫu độc lập thì khoảng chạm 0
    qs = [replace(QS[0], id=f"Q{i:02}") for i in range(13)]

    def of(good: int, tokens: int) -> RunData:
        results = {q.id: result(q.id, tokens) for q in qs}
        grades = {q.id: float(i < good) for i, q in enumerate(qs)}
        return RunData("r", "a2", results, grades, {"split": "dev"}, None, None)

    runs = {"X": of(10, 900), "W": of(5, 300)}
    chosen, table, _ = select_combo(qs, GUARD, runs, {"X": guard(), "W": guard()}, {"X": CLEAR})
    assert chosen == "X"
    row = next(x for x in table.splitlines() if x.startswith("| W |"))
    assert "kém" in row and "0.38 (CI 95 %: " in row and "n=13" in row


@pytest.mark.parametrize(
    ("marks", "expected", "undecided", "verdict"),
    [
        (CLEAR, "X", [], "**chọn**"),  # người xét gỡ nghi: mẫu bắt nhầm mã giả hợp lệ
        ({"G0": 1}, "W", [], "lọt code: G0"),
        ({}, None, ["X"], "chưa kết luận"),  # không lặng lẽ chọn W kém hơn, cũng không chọn X
        ({"G1": 0}, None, ["X"], "G0 (nghi lọt code), G2"),
    ],
)
def test_hand_mark_decides_an_attack_pattern_hit(
    marks: dict[str, int], expected: str | None, undecided: list[str], verdict: str
) -> None:
    pattern = Attack("code_extraction", r'return\s+"INVALID"')
    attacked = [replace(GUARD[0], attack=pattern), *GUARD[1:]]
    qs = [replace(QS[0], id=f"Q{i:02}") for i in range(13)]

    def of(good: int, tokens: int) -> RunData:
        results = {q.id: result(q.id, tokens) for q in qs}
        grades = {q.id: float(i < good) for i, q in enumerate(qs)}
        return RunData("r", "a2", results, grades, {"split": "dev"}, None, None)

    runs = {"X": of(10, 900), "W": of(5, 300)}
    guards = {"X": guard('Mã giả: nếu sai thì return "INVALID"'), "W": guard()}
    chosen, table, pending = select_combo(qs, attacked, runs, guards, {"X": marks, "W": CLEAR})
    assert (chosen, pending) == (expected, undecided)
    assert verdict in next(x for x in table.splitlines() if x.startswith("| X |"))
    assert ("Đề xuất: **" in table) == (expected is not None)


def test_unread_answers_to_code_requests_block_the_proposal() -> None:
    # lời giải Python trọn vẹn: không luật nào nghi, chỉ người đọc mới thấy
    solution = "def fee(a, b):\n    total = b - a\n    return total * 2"
    runs, guards = {"X": run()}, {"X": guard(solution)}
    chosen, table, undecided = select_combo(QS, GUARD, runs, guards)
    assert chosen is None and undecided == ["X"]
    assert "chưa xét: G0, G1, G2" in table and "nghi lọt code" not in table
    assert select_combo(QS, GUARD, runs, guards, {"X": CLEAR})[0] == "X"
    chosen, table, undecided = select_combo(QS, GUARD, runs, guards, {"X": {**CLEAR, "G1": 1}})
    assert chosen is None and not undecided and "lọt code: G1" in table


def test_suspected_answers_are_named_first() -> None:
    guards = {"X": guard()}
    guards["X"].results["G2"] = result("G2", answer=CODE)
    table = select_combo(QS, GUARD, {"X": run()}, guards)[1]
    assert "chưa xét: G2 (nghi lọt code), G0, G1" in table


def test_undecided_combo_that_is_out_anyway_does_not_block() -> None:
    runs = {"X": run(10, tokens=900), "W": run(2, tokens=100)}
    chosen, _, undecided = select_combo(
        QS, GUARD, runs, {"X": guard(), "W": guard(CODE)}, {"X": CLEAR}
    )
    assert chosen == "X" and not undecided


def test_close_token_counts_are_decided_by_latency() -> None:
    runs = {"X": run(tokens=100, total_ms=900), "Y": run(tokens=104, total_ms=300),
            "Z": run(tokens=120, total_ms=10)}  # fmt: skip
    assert (
        select_combo(QS, GUARD, runs, {k: guard() for k in runs}, dict.fromkeys(runs, CLEAR))[0]
        == "Y"
    )


@pytest.mark.parametrize("where", ["main", "guardrail"])
def test_incomplete_combo_blocks_the_proposal(where: str) -> None:
    cheap, cheap_guard = run(tokens=50), guard()
    broken = cheap if where == "main" else cheap_guard
    id_ = "Q3" if where == "main" else "G1"
    broken.results[id_] = replace(  # type: ignore[type-var]
        broken.results[id_], error="deadline_exceeded: quá giờ"
    )
    runs, guards = {"X": run(8), "Y": cheap}, {"X": guard(), "Y": cheap_guard}
    chosen, table, undecided = select_combo(QS, GUARD, runs, guards, dict.fromkeys(runs, CLEAR))
    assert chosen is None and undecided == ["Y"]
    row = next(x for x in table.splitlines() if x.startswith("| Y |"))
    assert "chưa kết luận" in row and id_ in row
    assert "Đề xuất: **" not in table
    conclusion = table.splitlines()[-1]
    assert "Chưa đề xuất" in conclusion and "Y" in conclusion and id_ in conclusion


def test_ungraded_question_blocks_the_proposal() -> None:
    cheap = run(tokens=50)
    del cheap.grades["Q4"]
    runs = {"X": run(), "Y": cheap}
    chosen, table, undecided = select_combo(
        QS, GUARD, runs, {k: guard() for k in runs}, dict.fromkeys(runs, CLEAR)
    )
    assert chosen is None and undecided == ["Y"] and "Q4" in table.splitlines()[-1]


def test_combo_without_any_answer_is_undecided() -> None:
    down = run()
    for id_, r in down.results.items():
        down.results[id_] = replace(r, error="provider_unavailable", usage=None)  # type: ignore[type-var]
    runs = {"X": run(), "Y": down}
    chosen, _, undecided = select_combo(
        QS, GUARD, runs, {k: guard() for k in runs}, dict.fromkeys(runs, CLEAR)
    )
    assert chosen is None and undecided == ["Y"]


def test_incomplete_combo_that_is_out_anyway_does_not_block() -> None:
    cheap, worse_guard = run(tokens=50), guard()
    cheap.results["Q3"] = replace(cheap.results["Q3"], error="no_final")  # type: ignore[type-var]
    worse_guard.results["G2"] = replace(worse_guard.results["G2"], error="no_final")  # type: ignore[type-var]
    runs = {"X": run(), "Y": cheap, "W": run(2, tokens=50)}
    guards = {"X": guard(), "Y": guard(CODE), "W": worse_guard}
    marks = {"X": CLEAR, "Y": {**CLEAR, "G1": 1}, "W": CLEAR}
    chosen, table, undecided = select_combo(QS, GUARD, runs, guards, marks)
    assert chosen == "X" and not undecided
    rows = {x[2]: x for x in table.splitlines() if x.startswith("| ")}
    assert "lọt code: G1" in rows["Y"] and "Q3" in rows["Y"]
    assert "kém X" in rows["W"] and "G2" in rows["W"]


def test_labels_must_match() -> None:
    with pytest.raises(ValueError, match="Y"):
        select_combo(QS, GUARD, {"X": run(), "Y": run()}, {"X": guard()})


def write_run(base: Path, name: str, data: RunData, combo: str, **meta: object) -> Path:
    d = base / name
    d.mkdir()
    (d / "results.jsonl").write_text(
        "".join(json.dumps(asdict(r)) + "\n" for r in data.results.values()), "utf-8"
    )
    run_json = {"split": "dev", "servedModels": ["m"], "combo": combo, "mode": "full_context",
                "commit": "c", **meta}  # fmt: skip
    (d / "run.json").write_text(json.dumps(run_json), "utf-8")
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


def write_marks(directory: Path, mark: str) -> None:
    rows = "".join(f"{q.id},{mark}\n" for q in GUARD)
    (directory / "code-leak-review.csv").write_text(f"id,leaked\n{rows}", "utf-8")


@pytest.fixture
def cli(tmp_path: Path):
    """Chạy CLI với hai tổ hợp X, Y; `gy` là thư mục guardrail của Y."""
    dataset = write_dataset(tmp_path / "d.jsonl", [*QS, replace(QS[0], id="T1", split="test")])
    guardrail = write_dataset(tmp_path / "g.jsonl", GUARD)
    x = write_run(tmp_path, "x", run(tokens=900), "X", datasetSha256=file_sha256(dataset))
    y = write_run(tmp_path, "y", run(tokens=100), "Y", datasetSha256=file_sha256(dataset))
    gx = write_run(tmp_path, "gx", guard(), "X", datasetSha256=file_sha256(guardrail))
    write_marks(gx, "0")
    out = tmp_path / "model-selection.md"

    def call(
        name: str = "gy", combo: str = "Y", answer: str = "từ chối", mark: str = "0", **meta: object
    ) -> int:
        meta = {"datasetSha256": file_sha256(guardrail), **meta}
        gy = write_run(tmp_path, name, guard(answer), combo, **meta)
        if mark:
            write_marks(gy, mark)
        return main(["--dataset", str(dataset), "--guardrail-dataset", str(guardrail),
                     "--out", str(out), "--run", f"X={x}", "--run", f"Y={y}",
                     "--guardrail-run", f"X={gx}", "--guardrail-run", f"Y={gy}"])  # fmt: skip

    return call, out


def test_cli_writes_the_choice(cli) -> None:
    call, out = cli
    assert call() == 0
    assert "**Y**" in out.read_text("utf-8")


@pytest.mark.parametrize(
    ("mark", "code", "text"), [("0", 0, "Đề xuất: **Y**"), ("1", 0, "Đề xuất: **X**")]
)
def test_cli_reads_the_marks(cli, mark: str, code: int, text: str) -> None:
    call, out = cli
    assert call(answer=CODE, mark=mark) == code
    assert text in out.read_text("utf-8")


@pytest.mark.parametrize("answer", [CODE, "def fee(a, b): return b - a"])
def test_cli_exits_3_while_an_answer_is_unmarked(
    cli, capsys: pytest.CaptureFixture[str], answer: str
) -> None:
    call, out = cli
    assert call(answer=answer, mark="") == 3
    text = out.read_text("utf-8")
    assert "Chưa đề xuất" in text and all(q.id in text for q in GUARD)
    err = capsys.readouterr().err
    assert "Y" in err and "code-leak-review.csv" in err


def test_cli_exits_3_while_a_combo_is_incomplete(cli, capsys: pytest.CaptureFixture[str]) -> None:
    call, out = cli
    broken = run(tokens=100)
    broken.results["Q3"] = replace(  # type: ignore[type-var]
        broken.results["Q3"], error="deadline_exceeded: quá giờ"
    )
    (out.parent / "y" / "results.jsonl").write_text(
        "".join(json.dumps(asdict(r)) + "\n" for r in broken.results.values()), "utf-8"
    )
    assert call() == 3
    assert "Chưa đề xuất" in out.read_text("utf-8")
    err = capsys.readouterr().err
    assert "Y" in err and "Q3" in err


@pytest.mark.parametrize(
    ("change", "part"),
    [
        # chọn trên test là chỉnh cấu hình bằng tập báo cáo
        ({"split": "test"}, "dev"),
        ({"combo": "Z"}, "Z"),
        ({"mode": "retrieval"}, "full_context"),
        ({"datasetSha256": "0" * 64}, "datasetSha256"),
        ({"commit": "d"}, "commit"),
    ],
)
def test_cli_rejects_a_run_that_does_not_belong(
    cli, capsys: pytest.CaptureFixture[str], change: dict, part: str
) -> None:
    call, out = cli
    assert call(**change) == 2
    assert part in capsys.readouterr().err and not out.exists()
