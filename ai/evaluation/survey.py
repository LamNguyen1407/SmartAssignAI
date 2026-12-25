"""Chấm khảo sát SUS: `python -m evaluation.survey --csv PATH --columns Q1,…,Q10 --out DIR`.

Chỉ đọc đúng mười cột được nêu và chỉ ghi số gộp vào `DIR/summary.md`: file khảo sát có thể có email
hay góp ý tự do, và kết quả nằm trong repo công khai.
"""

import argparse
import csv
import statistics
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from evaluation.phase2.stats import paired_bootstrap_ci

QUESTIONS = 10
_ANSWERS = {str(value): value for value in range(1, 6)}
# Ít người hơn thì trung bình và khoảng tin cậy để lộ điểm của từng người.
MIN_PUBLISHED = 5
_TOO_FEW = "quá ít người trả lời để công bố"


@dataclass(frozen=True)
class SusSummary:
    n: int
    excluded: int
    mean: float | None
    ci: tuple[float, float] | None


def sus_score(answers: Sequence[int]) -> float:
    if len(answers) != QUESTIONS:
        raise ValueError(f"SUS cần đúng {QUESTIONS} câu, đang có {len(answers)}")
    if not all(answer in _ANSWERS.values() for answer in answers):
        raise ValueError("mỗi câu SUS phải từ 1 đến 5")
    # câu lẻ là câu khen, câu chẵn là câu chê
    return 2.5 * sum(x - 1 if i % 2 == 0 else 5 - x for i, x in enumerate(answers))


def summarize_sus(csv_path: Path, columns: Sequence[str]) -> SusSummary:
    if len(columns) != QUESTIONS or len(set(columns)) != QUESTIONS:
        raise ValueError(f"cần đúng {QUESTIONS} cột khác nhau, theo thứ tự câu 1 đến {QUESTIONS}")
    scores: list[float] = []
    excluded = 0
    with csv_path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        header = reader.fieldnames or ()
        if missing := [name for name in columns if name not in header]:
            raise ValueError(f"{csv_path}: thiếu cột {', '.join(missing)}")
        if repeated := [name for name in columns if header.count(name) > 1]:
            raise ValueError(f"{csv_path}: cột {', '.join(repeated)} có hơn một lần")
        for number, row in enumerate(reader, start=2):
            if any(row.get(None, ())):
                raise ValueError(f"{csv_path}: dòng {number} có ô nằm ngoài các cột có tên")
            answers = [_ANSWERS.get((row[name] or "").strip()) for name in columns]
            valid = [answer for answer in answers if answer is not None]
            if len(valid) == QUESTIONS:
                scores.append(sus_score(valid))
            else:
                excluded += 1
    return SusSummary(
        n=len(scores),
        excluded=excluded,
        mean=statistics.fmean(scores) if scores else None,
        ci=paired_bootstrap_ci([scores], statistics.fmean).ci,
    )


def render_sus(summary: SusSummary) -> str:
    mean = ci = _TOO_FEW
    if summary.n >= MIN_PUBLISHED and summary.mean is not None and summary.ci is not None:
        mean = f"{summary.mean:.1f}"
        ci = f"[{summary.ci[0]:.1f}; {summary.ci[1]:.1f}]"
    return "\n".join(
        [
            "# Kết quả khảo sát SUS",
            "",
            "| Số người | Bị loại | Điểm SUS trung bình (0–100) | Khoảng tin cậy 95% |",
            "| --- | --- | --- | --- |",
            f"| {summary.n} | {summary.excluded} | {mean} | {ci} |",
            "",
            (
                "Giới hạn: khoảng tin cậy bằng bootstrap percentile, lấy mẫu lại 2.000 lần theo người, "
                "seed 42; ít người thì khoảng này hẹp hơn thực tế. Dòng có câu trống hoặc ngoài 1–5 bị "
                "loại. Điểm SUS không phải phần trăm người hài lòng. "
                f"Dưới {MIN_PUBLISHED} người thì không in điểm, để không lộ điểm của từng người."
            ),
            "",
        ]
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.survey")
    parser.add_argument("--csv", type=Path, required=True)
    parser.add_argument("--columns", required=True, help="mười tên cột, cách nhau bằng dấu phẩy")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        summary = summarize_sus(args.csv, [name.strip() for name in args.columns.split(",")])
        args.out.mkdir(parents=True, exist_ok=True)
        (args.out / "summary.md").write_text(render_sus(summary), encoding="utf-8")
    except (OSError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    print(args.out / "summary.md")
    return 0


if __name__ == "__main__":
    sys.exit(main())
