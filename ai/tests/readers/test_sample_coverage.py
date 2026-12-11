import json
import re
from pathlib import Path

import pytest

from evaluation.coverage import measure_coverage, normalize_text
from pipelines.readers import read_document

SAMPLE = Path(__file__).resolve().parents[2] / "evaluation" / "fixtures" / "sample-spec"
THRESHOLDS = json.loads((Path(__file__).parent / "coverage_thresholds.json").read_text("utf-8"))
NUMBERED = re.compile(r"^\d{1,2}(?:\.\d{1,2}){0,3}\.?\s")


def numbered_titles_in_spec() -> set[str]:
    titles = set()
    in_fence = False
    for line in (SAMPLE / "spec.md").read_text(encoding="utf-8").split("\n"):
        if line.startswith("```"):
            in_fence = not in_fence
        elif not in_fence and (m := re.match(r"^#{1,6}\s+(\S.*)$", line)) and NUMBERED.match(m[1]):
            titles.add(normalize_text(m[1]))
    return titles


@pytest.mark.parametrize("fmt", ["md", "txt", "docx", "pdf"])
def test_reader_keeps_the_sample_spec_content(fmt):
    source = (SAMPLE / "spec.md").read_text(encoding="utf-8")
    result = read_document(fmt, (SAMPLE / f"spec.{fmt}").read_bytes())
    report = measure_coverage(source, result.units)
    measured = {
        "sentence_recall": report.sentence_recall,
        "table_rate": report.table_rate,
        "code_rate": report.code_rate,
    }
    print(f"\ncoverage[{fmt}] {measured} missing={report.missing}")
    for name, value in measured.items():
        threshold = THRESHOLDS[fmt][name]
        assert value >= threshold, (
            f"{fmt} {name}: đo {value:.4f} < ngưỡng {threshold}; thiếu {report.missing}"
        )


@pytest.mark.parametrize("fmt", ["txt", "docx"])
def test_numbered_headings_match_the_spec(fmt):
    result = read_document(fmt, (SAMPLE / f"spec.{fmt}").read_bytes())
    got = {
        normalize_text(u.section_path[-1])
        for u in result.units
        if u.section_path and NUMBERED.match(u.section_path[-1])
    }
    assert got == numbered_titles_in_spec()
