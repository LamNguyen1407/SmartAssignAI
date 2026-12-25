"""Thống kê của giai đoạn 2 (chỉ mục M6 P13). Cần extra `eval`: scikit-learn, scipy."""

import math
import warnings
from collections.abc import Callable, Sequence
from typing import Literal

import numpy as np
from scipy import stats
from sklearn.metrics import cohen_kappa_score

from evaluation.metrics import wilson_ci

LEVELS = (0, 1, 2, 3)


def weighted_kappa(
    a: Sequence[int], b: Sequence[int], *, weights: Literal["quadratic", "linear"] | None
) -> float | None:
    """`None`: dưới hai bài, hoặc mọi nhãn của cả hai bên trùng một mức nên mẫu số bằng 0."""
    if len(a) != len(b):
        raise ValueError(f"hai dãy mức khác độ dài: {len(a)} và {len(b)}")
    used = set(a) | set(b)
    if unknown := sorted(used - set(LEVELS)):
        raise ValueError(f"mức ngoài thang {LEVELS}: {unknown}")
    if len(a) < 2 or len(used) < 2:
        return None
    # `labels` đủ bốn mức: thiếu nó thì trọng số tính theo thứ hạng của các mức có mặt
    return float(cohen_kappa_score(a, b, labels=list(LEVELS), weights=weights))


def paired_bootstrap_ci(
    columns: Sequence[Sequence[float]],
    statistic: Callable[..., float | None],
    *,
    n_resamples: int = 2000,
    seed: int = 42,
    confidence: float = 0.95,
) -> tuple[float, float] | None:
    """Khoảng percentile, lấy mẫu lại theo bài: các cột đi cùng nhau.

    `None` khi dưới hai bài, hoặc có mẫu lại mà `statistic` không xác định.
    """
    if len(columns[0]) < 2:
        return None

    def wrapped(*sample: Sequence[float]) -> float:
        value = statistic(*sample)
        return math.nan if value is None else value

    with warnings.catch_warnings():
        # biên `nan` được trả thành `None` ở dưới
        warnings.simplefilter("ignore", stats.DegenerateDataWarning)
        interval = stats.bootstrap(
            tuple(columns),
            wrapped,
            paired=True,
            vectorized=False,
            method="percentile",
            n_resamples=n_resamples,
            confidence_level=confidence,
            rng=np.random.default_rng(seed),
        ).confidence_interval
    low, high = float(interval.low), float(interval.high)
    return (low, high) if math.isfinite(low) and math.isfinite(high) else None


def rate_ci(successes: int, n: int) -> tuple[float, float] | None:
    return wilson_ci(successes / n, n) if n else None
