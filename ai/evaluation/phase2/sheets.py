"""Phiếu cho người chấm: mức theo rubric, nhãn lỗi, và phiếu soát nhận xét của AI.

`python -m evaluation.phase2.sheets grader --config PATH --items DIR/agreement/items.json --out DIR`
`python -m evaluation.phase2.sheets comments --config PATH --set-dir DIR/agreement --out PATH`

Phiếu chấm mức không có cột nào từ công cụ để người chấm độc lập. Lệnh không ghi đè phiếu đã có.
"""

import argparse
import csv
import hashlib
import io
import sys
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from itertools import zip_longest
from pathlib import Path
from typing import Literal

from evaluation.assessment_config import LocalAssessmentConfig, load_local_config
from evaluation.m4_bench import FAULT_LABELS
from evaluation.phase2.adapt import ToolOutcome, load_results, run_folders
from evaluation.phase2.datasets import load_items
from evaluation.phase2.stats import LEVELS

GRADER_SHEETS = ("grader-a.csv", "grader-b.csv")
FAULTS_SHEET = "faults.csv"
COMMENTS_SHEET = "comments.csv"
RUBRIC = "rubric.md"
NO_FAULT = "none"

_GRADER_COLUMNS = ("submission_id", "criterion", "level", "note")
_FAULTS_COLUMNS = ("submission_id", "faults")
_COMMENT_COLUMNS = (
    "submission_id",
    "criterion",
    "ai_level",
    "comment",
    "refs",
    "label",
    "ref_label",
)
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


class SheetError(ValueError):
    """Phiếu điền sai hoặc thiếu; message liệt kê số dòng như bảng tính hiển thị."""


@dataclass(frozen=True)
class ReviewCriterion:
    code: str
    title: str
    levels: tuple[str, ...]


@dataclass(frozen=True)
class CommentLabel:
    submission_id: str
    criterion: str
    label: Literal["correct", "wrong"]
    ref_label: Literal["right", "wrong"] | None


def review_criteria(config: LocalAssessmentConfig) -> list[ReviewCriterion]:
    return [
        ReviewCriterion(item.code, item.title, tuple(item.levels))
        for item in config.criteria
        if item.evidence == "review"
    ]


def _write(path: Path, columns: Sequence[str], rows: Iterable[Sequence[object]]) -> None:
    # "x": phiếu đã có thể đang chứa công chấm tay. BOM: Excel cần nó để đọc đúng tiếng Việt
    with path.open("x", encoding="utf-8-sig", newline="") as target:
        writer = csv.writer(target)
        writer.writerow(columns)
        writer.writerows(rows)


def _read(path: Path, columns: Sequence[str]) -> Iterator[tuple[int, dict[str, str]]]:
    try:
        text = path.read_bytes().decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise SheetError(f"{path}: không phải UTF-8; lưu lại dạng CSV UTF-8") from exc
    reader = csv.reader(io.StringIO(text, newline=""))
    header = [cell.strip() for cell in next(reader, [])]
    if missing := [name for name in columns if name not in header]:
        hint = " (cột phải cách nhau bằng dấu phẩy)" if ";" in "".join(header) else ""
        raise SheetError(f"{path}: thiếu cột {', '.join(missing)}{hint}")
    if repeated := [name for name in columns if header.count(name) > 1]:
        raise SheetError(f"{path}: cột {', '.join(repeated)} có hơn một lần")
    for number, cells in enumerate(reader, start=2):
        if not any(cell.strip() for cell in cells):
            continue
        named = zip_longest(header, (cell.strip() for cell in cells), fillvalue="")
        row = dict.fromkeys(columns, "")
        for name, cell in named:
            if name:
                row[name] = cell
            elif cell:
                raise SheetError(f"{path}: dòng {number} có ô nằm ngoài các cột có tên")
        yield number, row


def _raise_if(path: Path, problems: Sequence[str]) -> None:
    if problems:
        raise SheetError(f"{path}: " + "; ".join(problems))


def write_grader_sheet(
    path: Path, item_ids: Sequence[str], criteria: Sequence[ReviewCriterion]
) -> None:
    _write(path, _GRADER_COLUMNS, [(i, item.code, "", "") for i in item_ids for item in criteria])


def read_grader_sheet(
    path: Path, *, item_ids: Sequence[str], criteria: Sequence[ReviewCriterion]
) -> dict[tuple[str, str], int]:
    wanted = [(item_id, item.code) for item_id in item_ids for item in criteria]
    allowed = {str(level): level for level in LEVELS}
    levels: dict[tuple[str, str], int] = {}
    seen: set[tuple[str, str]] = set()
    problems: list[str] = []
    for number, row in _read(path, _GRADER_COLUMNS):
        pair = (row["submission_id"], row["criterion"])
        if pair not in wanted:
            problems.append(f"dòng {number}: không có bài và tiêu chí {pair[0]}/{pair[1]}")
        elif pair in seen:
            problems.append(f"dòng {number}: {pair[0]}/{pair[1]} đã có ở trên")
        elif row["level"] not in allowed:
            problems.append(f"dòng {number}: level {row['level']!r} phải là 0, 1, 2 hoặc 3")
        else:
            levels[pair] = allowed[row["level"]]
        seen.add(pair)
    problems += [f"thiếu {pair[0]}/{pair[1]}" for pair in wanted if pair not in seen]
    _raise_if(path, problems)
    return {pair: levels[pair] for pair in wanted}


def write_rubric(path: Path, criteria: Sequence[ReviewCriterion]) -> None:
    lines = ["# Rubric chấm tay", ""]
    for item in criteria:
        lines += [f"## {item.code}: {item.title}", ""]
        lines += [f"- Mức {level}: {text}" for level, text in enumerate(item.levels)]
        lines.append("")
    with path.open("x", encoding="utf-8") as target:
        target.write("\n".join(lines))


def write_faults_sheet(path: Path, item_ids: Sequence[str]) -> None:
    _write(path, _FAULTS_COLUMNS, [(item_id, "") for item_id in item_ids])


def read_faults_sheet(path: Path, *, item_ids: Sequence[str]) -> dict[str, frozenset[str]]:
    faults: dict[str, frozenset[str]] = {}
    seen: set[str] = set()
    problems: list[str] = []
    for number, row in _read(path, _FAULTS_COLUMNS):
        item_id = row["submission_id"]
        labels = [label.strip() for label in row["faults"].split(";")]
        if item_id not in item_ids:
            problems.append(f"dòng {number}: không có bài {item_id}")
        elif item_id in seen:
            problems.append(f"dòng {number}: {item_id} đã có ở trên")
        elif labels == [NO_FAULT]:
            faults[item_id] = frozenset()
        elif set(labels) <= set(FAULT_LABELS):
            faults[item_id] = frozenset(labels)
        else:
            problems.append(
                f"dòng {number}: faults {row['faults']!r} phải là {NO_FAULT} hoặc các nhãn "
                f"{', '.join(FAULT_LABELS)} cách nhau bằng ;"
            )
        seen.add(item_id)
    problems += [f"thiếu {item_id}" for item_id in item_ids if item_id not in seen]
    _raise_if(path, problems)
    return {item_id: faults[item_id] for item_id in item_ids}


def _plain(text: str) -> str:
    """Bảng tính chạy ô bắt đầu bằng các ký tự này như công thức."""
    return f"'{text}" if text.startswith(_FORMULA_PREFIXES) else text


def write_comments_sheet(path: Path, outcomes: Mapping[str, ToolOutcome]) -> None:
    rows = []
    for label, outcome in outcomes.items():
        for comment in outcome.comments:
            refs = "; ".join(f"{file}:{line}" for file, line in comment.refs)
            level = outcome.levels.get(comment.criterion)
            shown = "" if level is None else level
            rows.append(
                (label, comment.criterion, shown, _plain(comment.text), _plain(refs), "", "")
            )
    _write(path, _COMMENT_COLUMNS, rows)


def read_comments_sheet(path: Path) -> list[CommentLabel]:
    labels: list[CommentLabel] = []
    seen: set[tuple[str, str]] = set()
    problems: list[str] = []
    for number, row in _read(path, _COMMENT_COLUMNS):
        pair = (row["submission_id"], row["criterion"])
        label, ref_label = row["label"], row["ref_label"]
        if pair in seen:
            problems.append(f"dòng {number}: {pair[0]}/{pair[1]} đã có ở trên")
        elif label not in ("correct", "wrong"):
            problems.append(f"dòng {number}: label {label!r} phải là correct hoặc wrong")
        elif row["refs"] and ref_label not in ("right", "wrong"):
            problems.append(f"dòng {number}: ref_label {ref_label!r} phải là right hoặc wrong")
        elif not row["refs"] and ref_label:
            problems.append(f"dòng {number}: nhận xét không có refs thì để trống ref_label")
        else:
            labels.append(CommentLabel(*pair, label, ref_label or None))
        seen.add(pair)
    _raise_if(path, problems)
    return labels


def sheet_digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _write_grader_files(config: LocalAssessmentConfig, items: Path, out: Path) -> None:
    item_ids = [item.label for item in load_items(items)]
    criteria = review_criteria(config)
    for name in (*GRADER_SHEETS, FAULTS_SHEET, RUBRIC):
        if (out / name).exists():
            raise SheetError(f"{out / name} đã có; không ghi đè phiếu có thể đã chấm")
    out.mkdir(parents=True, exist_ok=True)
    for name in GRADER_SHEETS:
        write_grader_sheet(out / name, item_ids, criteria)
    write_faults_sheet(out / FAULTS_SHEET, item_ids)
    write_rubric(out / RUBRIC, criteria)
    print(f"{len(item_ids)} bài, {len(criteria)} tiêu chí: {out}")
    print(f"Nhãn cho cột faults: {NO_FAULT}, {', '.join(FAULT_LABELS)}")


def _write_comments_file(config: LocalAssessmentConfig, set_dir: Path, out: Path) -> None:
    folders = run_folders(set_dir)
    if not folders:
        raise SheetError(f"{set_dir}: không có thư mục run-*")
    outcomes = {item.label: item for item in load_results(folders[0] / "results.jsonl")}
    # bước AI giải thích cả tiêu chí `tests`, `static` chưa đạt
    known = {item.code for item in config.criteria}
    for label, outcome in outcomes.items():
        if unknown := sorted({item.criterion for item in outcome.comments} - known):
            raise SheetError(f"{label}: tiêu chí {', '.join(unknown)} không có trong config")
    write_comments_sheet(out, outcomes)
    print(f"{sum(len(item.comments) for item in outcomes.values())} nhận xét: {out}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.phase2.sheets")
    commands = parser.add_subparsers(dest="command", required=True)
    grader = commands.add_parser("grader")
    grader.add_argument("--config", type=Path, required=True)
    grader.add_argument("--items", type=Path, required=True)
    grader.add_argument("--out", type=Path, required=True)
    comments = commands.add_parser("comments")
    comments.add_argument("--config", type=Path, required=True)
    comments.add_argument("--set-dir", type=Path, required=True)
    comments.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        config = load_local_config(args.config)
        if args.command == "grader":
            _write_grader_files(config, args.items, args.out)
        else:
            _write_comments_file(config, args.set_dir, args.out)
    except (OSError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
