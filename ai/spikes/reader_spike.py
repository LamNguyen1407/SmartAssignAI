"""Spike chọn thư viện đọc PDF và DOCX (M1a Task 4).

Chạy trong venv của từng ứng viên (venv nằm ngoài repo, xem README kết quả):

    python ai/spikes/reader_spike.py --candidates pypdf --site-packages-baseline <venv-empty> \
        --fixtures ai/evaluation/fixtures/sample-spec \
        --out ai/spikes/results/2026-12-11-reader-spike

Script chỉ dùng `pipelines.readers.markdown` và `evaluation.coverage` của repo (thư viện chuẩn),
nên venv của ứng viên chỉ cần gói ứng viên. `report.json` đã có thì được cập nhật đúng các ứng
viên vừa chạy.
"""

import argparse
import importlib
import io
import json
import re
import resource
import statistics
import subprocess
import sys
import time
import unicodedata
from importlib import metadata
from pathlib import Path

AI_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(AI_DIR))

from evaluation.coverage import measure_coverage, normalize_text
from pipelines.readers.markdown import split_markdown
from pipelines.readers.types import ReaderLimits, Unit

# ứng viên -> các định dạng nó được đo
CANDIDATE_FORMATS = {
    "pypdf": ("pdf",),
    "python-docx": ("docx",),
    "markitdown": ("docx",),
    "docling": ("pdf", "docx"),
}
RECALL_FLOOR = 0.98
SPIKE_LIMITS = ReaderLimits(max_units=10_000, max_chars=50_000_000)
NUMBERED_HEADING = re.compile(r"^\s*\d{1,2}(?:\.\d{1,2}){0,3}\.?\s")
_HEADING_STYLE = re.compile(r"Heading ([1-9])")
_MONO_FONTS = {"Courier New", "Consolas", "Courier", "Menlo", "Monaco"}


def _nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


# ---------------------------------------------------------------- adapters


def read_pypdf(fmt: str, data: bytes) -> list[Unit]:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    units = []
    for number, page in enumerate(reader.pages, start=1):
        units.append(Unit(f"p{number}", number, (), _nfc(page.extract_text() or "")))
    return units


def _docx_markdown_python_docx(data: bytes) -> str:
    from docx import Document

    document = Document(io.BytesIO(data))
    out: list[str] = []
    code: list[str] = []

    def flush_code() -> None:
        if code:
            out.append("```\n" + "\n".join(code) + "\n```")
            code.clear()

    for item in document.iter_inner_content():
        if hasattr(item, "rows"):
            flush_code()
            rows = [
                [c.text.replace("|", r"\|").replace("\n", " ") for c in r.cells] for r in item.rows
            ]
            lines = ["| " + " | ".join(row) + " |" for row in rows]
            lines.insert(1, "|" + "---|" * len(rows[0]))
            out.append("\n".join(lines))
            continue
        name = item.style.name
        fonts = {r.font.name for r in item.runs if r.text.strip()}
        if fonts and fonts <= _MONO_FONTS:
            code.append(item.text)
            continue
        if not item.text.strip():
            if not code:
                continue
            code.append("")
            continue
        flush_code()
        if name == "Title":
            out.append(f"# {item.text}")
        elif match := _HEADING_STYLE.fullmatch(name):
            out.append("#" * (int(match[1]) + 1) + f" {item.text}")
        elif name.startswith("List Bullet"):
            out.append(("  " if name.endswith("2") else "") + f"- {item.text}")
        elif name.startswith("List Number"):
            out.append(("  " if name.endswith("2") else "") + f"1. {item.text}")
        else:
            out.append(item.text)
    flush_code()
    return "\n\n".join(out)


def read_python_docx(fmt: str, data: bytes) -> list[Unit]:
    return list(split_markdown(_docx_markdown_python_docx(data), SPIKE_LIMITS).units)


def read_markitdown(fmt: str, data: bytes) -> list[Unit]:
    from markitdown import MarkItDown, StreamInfo

    result = MarkItDown().convert_stream(
        io.BytesIO(data), stream_info=StreamInfo(extension=".docx")
    )
    return list(split_markdown(result.markdown, SPIKE_LIMITS).units)


def read_docling(fmt: str, data: bytes) -> list[Unit]:
    from docling.datamodel.base_models import DocumentStream
    from docling.document_converter import DocumentConverter

    result = DocumentConverter().convert(
        DocumentStream(name=f"spec.{fmt}", stream=io.BytesIO(data))
    )
    document = result.document
    if fmt == "pdf":
        pages = sorted(document.pages)
        return [Unit(f"p{n}", n, (), _nfc(document.export_to_markdown(page_no=n))) for n in pages]
    return list(split_markdown(document.export_to_markdown(), SPIKE_LIMITS).units)


ADAPTERS = {
    "pypdf": read_pypdf,
    "python-docx": read_python_docx,
    "markitdown": read_markitdown,
    "docling": read_docling,
}

# ---------------------------------------------------------------- measuring


def numbered_titles_of_source(markdown: str) -> set[str]:
    titles: set[str] = set()
    in_fence = False
    for line in markdown.split("\n"):
        if line.startswith("```"):
            in_fence = not in_fence
        elif (
            not in_fence
            and (match := re.match(r"^#{1,6}\s+(\S.*)$", line))
            and NUMBERED_HEADING.match(match.group(1))
        ):
            titles.add(normalize_text(match.group(1)))
    return titles


def numbered_titles_of_units(units: list[Unit]) -> set[str]:
    titles: set[str] = set()
    for unit in units:
        if unit.section_path and NUMBERED_HEADING.match(unit.section_path[-1]):
            titles.add(normalize_text(unit.section_path[-1]))
    return titles


def measure_once(candidate: str, fmt: str, fixtures: Path) -> dict:
    """Chạy trong tiến trình con: đo chất lượng, thời gian (trung vị 3 lần) và RSS cực đại."""
    data = (fixtures / f"spec.{fmt}").read_bytes()
    source = (fixtures / "spec.md").read_text(encoding="utf-8")
    exports = json.loads((fixtures / "exports.json").read_text(encoding="utf-8"))
    adapter = ADAPTERS[candidate]
    timings = []
    units: list[Unit] = []
    for _ in range(3):
        started = time.perf_counter()
        units = adapter(fmt, data)
        timings.append((time.perf_counter() - started) * 1000)
    report = measure_coverage(source, units)
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    rss_mb = rss / (1024 * 1024) if sys.platform == "darwin" else rss / 1024
    result = {
        "units": len(units),
        "sentence_recall": round(report.sentence_recall, 4),
        "table_rate": round(report.table_rate, 4),
        "code_rate": round(report.code_rate, 4),
        "time_ms_median": round(statistics.median(timings)),
        "rss_mb_max": round(rss_mb),
        "missing_sample": list(report.missing),
    }
    if fmt == "pdf":
        result["pages_ok"] = len(units) == exports["pdfPages"] and all(u.page for u in units)
    else:
        expected = numbered_titles_of_source(source)
        got = numbered_titles_of_units(units)
        result["headings_ok"] = expected == got
        result["headings_missing"] = sorted(expected - got)[:5]
        result["headings_extra"] = sorted(got - expected)[:5]
    return result


def dir_kb(path: Path) -> int:
    out = subprocess.run(["du", "-sk", str(path)], capture_output=True, text=True, check=True)
    return int(out.stdout.split()[0])


def site_packages(prefix: Path) -> Path:
    return next((prefix / "lib").glob("python*/site-packages"))


def license_of(dist: metadata.Distribution) -> str:
    meta = dist.metadata
    expression = meta.get("License-Expression")
    if expression:
        return expression
    license_field = (meta.get("License") or "").strip()
    if license_field and len(license_field) < 80:
        return license_field
    classifiers = [
        c.split("::")[-1].strip() for c in meta.get_all("Classifier") or [] if "License" in c
    ]
    return ", ".join(classifiers) or "không ghi"


def package_report(baseline: Path | None) -> dict:
    ignore = {"pip", "setuptools", "wheel", "smartassign-ai"}  # smartassign-ai: egg-info của repo
    dists = sorted(
        (d for d in metadata.distributions() if d.metadata["Name"] not in ignore),
        key=lambda d: d.metadata["Name"].lower(),
    )
    info: dict = {
        "python": sys.version.split()[0],
        "packages": [
            {"name": d.metadata["Name"], "version": d.version, "license": license_of(d)}
            for d in dists
        ],
    }
    if baseline is not None:
        own = site_packages(Path(sys.prefix))
        info["install_kb"] = dir_kb(own) - dir_kb(site_packages(baseline))
    return info


def run_candidate(candidate: str, fixtures: Path, baseline: Path | None) -> dict:
    module = {"python-docx": "docx"}.get(candidate, candidate)
    try:
        importlib.import_module(module)
    except ImportError:
        return {"status": "không cài"}
    result: dict = {"status": "đã chạy", **package_report(baseline), "formats": {}}
    for fmt in CANDIDATE_FORMATS[candidate]:
        child = subprocess.run(
            [sys.executable, __file__, "--child", candidate, fmt, "--fixtures", str(fixtures)],
            capture_output=True,
            text=True,
            timeout=1800,
            check=False,
        )
        if child.returncode != 0:
            tail = child.stderr.strip().splitlines()[-1:] or ["lỗi không rõ"]
            result["formats"][fmt] = {"error": tail[0][:300]}
            continue
        measured = json.loads(child.stdout.strip().splitlines()[-1])
        hard = [
            measured.get("pages_ok", measured.get("headings_ok")),
            measured["sentence_recall"] >= RECALL_FLOOR,
        ]
        measured["passes_hard_criteria"] = all(hard)
        result["formats"][fmt] = measured
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidates")
    parser.add_argument("--fixtures", required=True)
    parser.add_argument("--out")
    parser.add_argument("--site-packages-baseline")
    parser.add_argument("--child", nargs=2, metavar=("CANDIDATE", "FORMAT"))
    args = parser.parse_args()
    fixtures = Path(args.fixtures).resolve()

    if args.child:
        print(json.dumps(measure_once(args.child[0], args.child[1], fixtures)))
        return 0

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    report_path = out / "report.json"
    report = json.loads(report_path.read_text(encoding="utf-8")) if report_path.exists() else {}
    baseline = Path(args.site_packages_baseline).resolve() if args.site_packages_baseline else None
    for candidate in args.candidates.split(","):
        report[candidate] = run_candidate(candidate.strip(), fixtures, baseline)
    report_path.write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
