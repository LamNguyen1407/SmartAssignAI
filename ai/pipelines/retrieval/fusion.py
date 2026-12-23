"""Gộp hạng của nhiều nhánh tìm kiếm bằng Reciprocal Rank Fusion (M2a-1)."""

from collections.abc import Sequence


def rrf(rankings: Sequence[Sequence[str]], *, k: int = 60) -> list[tuple[str, float]]:
    scores: dict[str, float] = {}
    for ranking in rankings:
        seen: set[str] = set()
        for rank, item in enumerate(ranking, start=1):
            if item in seen:
                continue
            seen.add(item)
            scores[item] = scores.get(item, 0.0) + 1 / (k + rank)
    # sort ổn định: hoà điểm thì giữ thứ tự xuất hiện
    return sorted(scores.items(), key=lambda pair: -pair[1])
