"""Đo độ phủ của bốn bản đề mẫu (md, txt, docx, pdf) và ghi JSON để đưa vào báo cáo M1."""

import argparse
import json
import sys
from pathlib import Path

from evaluation.coverage import measure_coverage
from pipelines.readers import read_document

FORMATS = ("md", "txt", "docx", "pdf")


def measure_all(fixtures: Path) -> dict[str, dict]:
    source = (fixtures / "spec.md").read_text(encoding="utf-8")
    report: dict[str, dict] = {}
    for fmt in FORMATS:
        result = read_document(fmt, (fixtures / f"spec.{fmt}").read_bytes())
        coverage = measure_coverage(source, result.units)
        report[fmt] = {
            "sentence_recall": coverage.sentence_recall,
            "table_rate": coverage.table_rate,
            "code_rate": coverage.code_rate,
            "unitCount": len(result.units),
            "warnings": [{"code": w.code, "count": w.count} for w in result.warnings],
        }
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.coverage_report")
    parser.add_argument("--fixtures", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    report = measure_all(args.fixtures)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
