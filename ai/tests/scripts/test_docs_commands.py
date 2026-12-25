"""Tài liệu chạy tay: lệnh dẫn tới module có thật, và các điều kiện không được đảo thứ tự."""

import importlib.util
import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
DEMO_SCRIPT = REPO / "docs" / "demo" / "script.md"
SURVEY = REPO / "docs" / "eval" / "survey" / "README.md"
PHASE2 = REPO / "docs" / "eval" / "runbook-phase2.md"
EVAL_RUNBOOKS = sorted({*PHASE2.parent.glob("runbook-*.md"), PHASE2})
RUNBOOKS = [DEMO_SCRIPT, SURVEY, *EVAL_RUNBOOKS]


def bash_commands(path: Path) -> list[str]:
    """Các dòng lệnh trong khối `bash`, đã nối dòng kết thúc bằng `\\`."""
    text = path.read_text("utf-8").replace("\\\n", " ")
    blocks = re.findall(r"^ *```bash\n(.*?)^ *```", text, re.DOTALL | re.MULTILINE)
    return [line.strip() for block in blocks for line in block.splitlines() if line.strip()]


@pytest.mark.parametrize("path", RUNBOOKS, ids=lambda path: str(path.relative_to(REPO)))
def test_runbook_modules_exist(path: Path) -> None:
    modules = set(re.findall(r"python -m ([\w.]+)", path.read_text("utf-8")))
    assert modules, "không tìm thấy lệnh `python -m` nào"
    assert [name for name in sorted(modules) if importlib.util.find_spec(name) is None] == []


def test_survey_starts_with_the_public_gate() -> None:
    text = SURVEY.read_text("utf-8")
    conditions = re.search(r"^## [^\n]*Điều kiện[^\n]*\n+([^\n]+)", text, re.MULTILINE)
    assert conditions, "thiếu mục Điều kiện"
    assert "VM công khai đã mở và `public_gate.py` thoát 0 (chủ repo)" in conditions[1]
    assert text.index("public_gate.py") < text.index("Google Form")


def test_demo_script_uses_the_demo_database() -> None:
    text = DEMO_SCRIPT.read_text("utf-8").replace("\\\n", " ")
    commands = [
        line
        for block in re.findall(r"```bash\n(.*?)```", text, re.DOTALL)
        for line in block.splitlines()
        if re.search(r"compose\b.* up |seed_demo\.py", line)
    ]
    assert any(" up " in line for line in commands)
    assert any("seed_demo.py" in line for line in commands)
    assert [line for line in commands if "MONGODB_DB=smartassign_demo " not in line] == []


def test_phase2_steps_are_in_order() -> None:
    commands = "\n".join(bash_commands(PHASE2))
    marks = (
        "thresholds/phase2.json",
        "phase2.sheets grader",
        "sheets.sha256",
        "SHEETS=",
        "--out-dir $R/agreement/",
        "--out-dir $R/injection/",
        "phase2.report",
    )
    positions = [commands.index(mark) for mark in marks]
    assert positions == sorted(positions)


def test_phase2_stops_stand_before_what_they_block() -> None:
    text = PHASE2.read_text("utf-8")
    marks = ("**DỪNG 1", "submissions.sha256", "**DỪNG 2", "--set injection", "**DỪNG 3")
    # bảng kiểm ở đầu tài liệu, rồi tới phần thân
    for part in (text, text[text.index("\n## 1. ") :]):
        positions = [part.index(mark) for mark in marks]
        assert positions == sorted(positions)


def test_phase2_results_are_copied_as_soon_as_they_exist() -> None:
    text = PHASE2.read_text("utf-8")
    blocks = re.findall(r"^```bash\n(.*?)^```", text, re.DOTALL | re.MULTILINE)
    measured = [x for x in blocks if "--out-dir $R/" in x or "--out $R/attacks" in x]
    assert len(measured) == 5
    assert [x for x in measured if x.splitlines()[-1] != "luu"] == []


def test_phase2_sheets_commit_is_read_from_history() -> None:
    [line] = [x for x in bash_commands(PHASE2) if x.startswith("SHEETS=")]
    assert "git log" in line and "HEAD" not in line


def test_phase2_checklist_names_every_step() -> None:
    text = PHASE2.read_text("utf-8")
    listed = re.findall(r"^\| (\d+)[a-d]? \|", text[: text.index("\n## 1. ")], re.MULTILINE)
    steps = re.findall(r"^## (\d+)\. ", text, re.MULTILINE)
    assert list(dict.fromkeys(listed)) == steps


def test_phase2_real_reviews_only_touch_the_trial_or_the_measured_sets() -> None:
    commands = [line for line in bash_commands(PHASE2) if "--review real" in line]
    assert commands
    trial = "--submissions evaluation/fixtures/phase2/agreement "
    measured = re.compile(r"--submissions \$W/(agreement|injection)/submissions ")
    assert [line for line in commands if trial not in line and not measured.search(line)] == []


@pytest.mark.parametrize("path", EVAL_RUNBOOKS, ids=lambda path: path.name)
def test_runbook_never_suggests_allow_fake(path: Path) -> None:
    sentences = re.split(r"(?<=[.;:|])\s", path.read_text("utf-8"))
    suggested = [text for text in sentences if "--allow-fake" in text]
    assert [text for text in suggested if "không" not in text.lower()] == []


@pytest.mark.parametrize("name", ["runbook-m1.md", "runbook-m2.md"])
def test_a2_runs_record_the_spec_file(name: str) -> None:
    runs = [line for line in bash_commands(PHASE2.with_name(name)) if "a2_runner run" in line]
    assert runs
    assert [line for line in runs if "--spec-file" not in line] == []
