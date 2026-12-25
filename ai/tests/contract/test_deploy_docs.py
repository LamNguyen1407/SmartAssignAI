"""Runbook trong `docs/deploy/`: có nội dung, không sót dấu xung đột, trỏ tới file có thật.

Một lần merge từng để `backup.md` rỗng mà không test nào báo.
"""

import re
from pathlib import Path

import pytest
from test_compose_env import REPO

DOCS = REPO / "docs" / "deploy"
RUNBOOKS = sorted(DOCS.glob("*.md"))
CONFLICT = re.compile(r"^(<{7}|\|{7}|={7}|>{7})( |$)", re.MULTILINE)
# Các trang gọi nhau bằng tên trong dấu `…` hoặc bằng link Markdown.
REFERENCE = re.compile(r"`([\w./-]+\.md)`|\]\((?!https?:)([^)#\s]+)[^)]*\)")


def test_every_runbook_is_there() -> None:
    names = {"atlas-migration.md", "backup.md", "laptop.md", "vm.md"}
    assert names <= {path.name for path in RUNBOOKS}


@pytest.mark.parametrize("path", RUNBOOKS, ids=lambda path: path.name)
def test_a_runbook_is_whole(path: Path) -> None:
    text = path.read_text("utf-8")
    assert text.startswith("# ") and re.search(r"^## ", text, re.MULTILINE)
    assert not CONFLICT.search(text)


@pytest.mark.parametrize("path", RUNBOOKS, ids=lambda path: path.name)
def test_references_resolve(path: Path) -> None:
    names = [a or b for a, b in REFERENCE.findall(path.read_text("utf-8"))]
    missing = [n for n in names if not (DOCS / n).is_file() and not (REPO / n).is_file()]
    assert not missing
