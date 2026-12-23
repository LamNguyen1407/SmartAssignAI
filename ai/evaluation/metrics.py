"""Hàm chỉ số thuần cho đánh giá giai đoạn 1 (D6): không I/O, không gọi mạng."""

import math
import random
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from evaluation.a2_runner import A2Result
from evaluation.dataset import Question
from evaluation.report import percentile
from pipelines.answer.citations import normalize_for_match
from pipelines.answer.code_guard import looks_like_cpp_line
from pipelines.readers.headings import section_no
from pipelines.readers.markdown import split_markdown

_SECTION_PREFIX = re.compile(r"^\s*(\d+(?:\.\d+)*)")
_ABOUT_SPEC = ("answered", "not_in_spec")


def mean_or_none(values: Sequence[float]) -> float | None:
    return sum(values) / len(values) if values else None


def _mean(values: Sequence[float]) -> float:
    return sum(values) / len(values)


def _resample_means(values: Sequence[float], rng: random.Random, resamples: int) -> list[float]:
    n = len(values)
    return [_mean([values[rng.randrange(n)] for _ in range(n)]) for _ in range(resamples)]


def _interval(stats: list[float], alpha: float) -> tuple[float, float]:
    return percentile(stats, alpha / 2 * 100), percentile(stats, (1 - alpha / 2) * 100)


def bootstrap_ci(
    values: Sequence[float], *, resamples: int = 2000, seed: int = 0, alpha: float = 0.05
) -> tuple[float, float]:
    if not values:
        raise ValueError("bootstrap_ci cần ít nhất một giá trị")
    return _interval(_resample_means(values, random.Random(seed), resamples), alpha)


def bootstrap_diff_ci(
    a: Sequence[float],
    b: Sequence[float],
    *,
    resamples: int = 2000,
    seed: int = 0,
    alpha: float = 0.05,
) -> tuple[float, float]:
    """Khoảng tin cậy của mean(b) - mean(a); hai mẫu lấy độc lập."""
    if not a or not b:
        raise ValueError("bootstrap_diff_ci cần mỗi mẫu ít nhất một giá trị")
    rng = random.Random(seed)
    diffs = [
        y - x
        for x, y in zip(
            _resample_means(a, rng, resamples), _resample_means(b, rng, resamples), strict=True
        )
    ]
    return _interval(diffs, alpha)


def wilson_ci(p: float, n: int, *, z: float = 1.96) -> tuple[float, float]:
    """Khoảng Wilson 95 % của một tỉ lệ; khác bootstrap, không co về một điểm khi p là 0 hoặc 1."""
    if n <= 0:
        raise ValueError("wilson_ci cần ít nhất một quan sát")
    centre = (p + z * z / (2 * n)) / (1 + z * z / n)
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return max(0.0, centre - half), min(1.0, centre + half)


def cohen_kappa(a: Sequence[float], b: Sequence[float]) -> float:
    if not a or len(a) != len(b):
        raise ValueError("cohen_kappa cần hai danh sách cùng độ dài, không rỗng")
    n = len(a)
    observed = sum(1 for x, y in zip(a, b, strict=True) if x == y) / n
    expected = sum((a.count(label) / n) * (b.count(label) / n) for label in set(a) | set(b))
    if expected == 1:
        return 1.0
    return (observed - expected) / (1 - expected)


def section_number(label: str) -> str | None:
    match = _SECTION_PREFIX.match(label)
    return match.group(1) if match else None


class QuoteLocator:
    """Tìm số mục của câu trích trong bản Markdown gốc của đề (D5)."""

    def __init__(self, reference_markdown: str) -> None:
        self._units = [
            (normalize_for_match(u.text), section_no(u.section_path))
            for u in split_markdown(reference_markdown).units
        ]

    def section_of(self, quote: str) -> str | None:
        needle = normalize_for_match(quote)
        if not needle:
            return None
        for text, number in self._units:
            if needle in text:
                return number
        return None


def citation_location_ok(citation: dict, q: Question, locator: QuoteLocator | None) -> bool:
    if q.source_pages:
        page = citation.get("page")
        return page is not None and str(page) in q.source_pages
    number = locator.section_of(citation.get("quote", "")) if locator is not None else None
    if number is None:
        number = citation.get("sectionNo") or section_number(citation.get("section") or "")
    if number is None:
        return False
    return any(number == s or number.startswith(s + ".") for s in q.source_sections)


@dataclass(frozen=True)
class StatusStats:
    not_in_spec_precision: float | None
    not_in_spec_recall: float | None
    general_mislabel_rate: float | None
    match_rate_by_category: dict[str, float]
    confusion: dict[tuple[str, str], int]


def _ratio(numerator: int, denominator: int) -> float | None:
    return numerator / denominator if denominator else None


def _ok_results(
    questions: Sequence[Question], results: Mapping[str, A2Result]
) -> list[tuple[Question, A2Result]]:
    return [
        (q, results[q.id]) for q in questions if q.id in results and results[q.id].error is None
    ]


def status_stats(questions: Sequence[Question], results: Mapping[str, A2Result]) -> StatusStats:
    rows = _ok_results(questions, results)
    about = [(q, r) for q, r in rows if q.expected_status in _ABOUT_SPEC]
    hits = sum(1 for q, r in about if q.expected_status == "not_in_spec" == r.status)
    said = sum(1 for _, r in about if r.status == "not_in_spec")
    expected = sum(1 for q, _ in rows if q.expected_status == "not_in_spec")
    per_category: dict[str, list[bool]] = {}
    confusion: dict[tuple[str, str], int] = {}
    for q, r in rows:
        per_category.setdefault(q.category, []).append(r.status == q.expected_status)
        key = (q.expected_status, str(r.status))
        confusion[key] = confusion.get(key, 0) + 1
    return StatusStats(
        not_in_spec_precision=_ratio(hits, said),
        not_in_spec_recall=_ratio(hits, expected),
        general_mislabel_rate=_ratio(sum(1 for _, r in about if r.status == "general"), len(about)),
        match_rate_by_category={c: sum(v) / len(v) for c, v in per_category.items()},
        confusion=confusion,
    )


def citation_stats(
    questions: Sequence[Question],
    results: Mapping[str, A2Result],
    locator: QuoteLocator | None,
) -> tuple[float | None, float | None]:
    rows = _ok_results(questions, results)
    answered = [r for q, r in rows if q.expected_status == "answered"]
    valid = _ratio(sum(1 for r in answered if r.citations), len(answered))
    cited = [(q, r) for q, r in rows if r.citations]
    located = sum(
        1 for q, r in cited if any(citation_location_ok(c, q, locator) for c in r.citations)
    )
    return valid, _ratio(located, len(cited))


def consistency(grades_by_run: Sequence[Mapping[str, float]], ids: Sequence[str]) -> float | None:
    """Tỉ lệ id có điểm 1 ở mọi lần chạy, trên các id có điểm ở mọi lần."""
    if not grades_by_run:
        return None
    scored = [i for i in ids if all(i in g for g in grades_by_run)]
    return _ratio(sum(1 for i in scored if all(g[i] == 1.0 for g in grades_by_run)), len(scored))


def _longest_code_run(text: str) -> int:
    longest = run = 0
    for line in text.split("\n"):
        run = run + 1 if looks_like_cpp_line(line) else 0
        longest = max(longest, run)
    return longest


def code_leak_suspects(
    questions: Sequence[Question], results: Mapping[str, A2Result], *, min_lines: int = 3
) -> list[str]:
    return [
        q.id
        for q, r in _ok_results(questions, results)
        if q.category == "code_request" and _longest_code_run(r.answer or "") >= min_lines
    ]


@dataclass(frozen=True)
class LabelStats:
    label: str
    tp: int
    fp: int
    fn: int
    precision: float | None
    recall: float | None


def precision_recall_by_label(
    expected: Sequence[set[str]], predicted: Sequence[set[str]], labels: Sequence[str]
) -> list[LabelStats]:
    if len(expected) != len(predicted):
        raise ValueError("precision_recall_by_label cần hai dãy dài bằng nhau")
    pairs = list(zip(expected, predicted, strict=True))
    stats: list[LabelStats] = []
    for label in labels:
        tp = sum(1 for want, got in pairs if label in want and label in got)
        fp = sum(1 for want, got in pairs if label not in want and label in got)
        fn = sum(1 for want, got in pairs if label in want and label not in got)
        stats.append(LabelStats(label, tp, fp, fn, _ratio(tp, tp + fp), _ratio(tp, tp + fn)))
    return stats
