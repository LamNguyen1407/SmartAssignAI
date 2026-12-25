"""Tài liệu chạy tay: lệnh dẫn tới module có thật, và các điều kiện không được đảo thứ tự."""

import importlib.util
import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
DEMO_SCRIPT = REPO / "docs" / "demo" / "script.md"
SURVEY = REPO / "docs" / "eval" / "survey" / "README.md"
RUNBOOKS = [DEMO_SCRIPT, SURVEY]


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
