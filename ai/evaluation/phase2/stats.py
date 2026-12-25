"""Thống kê của giai đoạn 2 (chỉ mục M6 P13). Cần extra `eval`: scikit-learn, scipy."""

import math
import warnings
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Literal

import numpy as np
from scipy import stats
from sklearn.metrics import cohen_kappa_score

from evaluation.metrics import wilson_ci

LEVELS = (0, 1, 2, 3)
# Chốt trước lần đo đầu tiên (`evaluation/thresholds/README.md`); không đổi sau khi đã có số liệu.
MAX_UNDEFINED_SHARE = 0.05


@dataclass(frozen=True)
class BootstrapInterval:
    """`undefined` trong `n_resamples` mẫu lại không tính được và không vào phân vị."""

    ci: tuple[float, float] | None
    undefined: int
    n_resamples: int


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
) -> BootstrapInterval:
    """Khoảng percentile, lấy mẫu lại theo bài: các cột đi cùng nhau.

    Mẫu lại mà `statistic` không xác định bị bỏ ra và được đếm. `ci` là `None` khi dưới hai bài,
    hoặc khi phần bị bỏ ra quá `MAX_UNDEFINED_SHARE`.
    """
    if len(columns[0]) < 2:
        return BootstrapInterval(None, 0, 0)

    def wrapped(*sample: Sequence[float]) -> float:
        value = statistic(*sample)
        return math.nan if value is None else value

    with warnings.catch_warnings():
        # scipy cảnh báo khi có `nan`; chúng được bỏ ra và đếm ở dưới
        warnings.simplefilter("ignore", stats.DegenerateDataWarning)
        values = stats.bootstrap(
            tuple(columns),
            wrapped,
            paired=True,
            vectorized=False,
            method="percentile",
            n_resamples=n_resamples,
            rng=np.random.default_rng(seed),
        ).bootstrap_distribution
    defined = values[~np.isnan(values)]
    undefined = n_resamples - len(defined)
    if undefined / n_resamples > MAX_UNDEFINED_SHARE:
        return BootstrapInterval(None, undefined, n_resamples)
    tail = (1 - confidence) / 2
    low, high = np.quantile(defined, [tail, 1 - tail])
    return BootstrapInterval((float(low), float(high)), undefined, n_resamples)


def rate_ci(successes: int, n: int) -> tuple[float, float] | None:
    return wilson_ci(successes / n, n) if n else None
