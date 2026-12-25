"""Số kỳ vọng tính tay hoặc bằng cách thứ hai ngay trong test, không lấy từ đầu ra của `stats.py`."""

import itertools
import math
import random
from collections.abc import Sequence
from fractions import Fraction

import pytest

from evaluation.phase2.stats import (
    LEVELS,
    MAX_UNDEFINED_SHARE,
    BootstrapInterval,
    paired_bootstrap_ci,
    rate_ci,
    weighted_kappa,
)

A = [0, 1, 2, 3, 3, 2, 1, 0]
B = [0, 1, 2, 3, 2, 2, 0, 0]


def kappa_by_definition(a: Sequence[int], b: Sequence[int], power: int) -> float:
    """1 − Σ w·O / Σ w·E bằng phân số, w = |i − j|^power (0: chỉ trùng hay không)."""

    def cost(x: int, y: int) -> int:
        return 0 if x == y else abs(x - y) ** power

    observed = Fraction(sum(cost(x, y) for x, y in zip(a, b, strict=True)), len(a))
    expected = Fraction(sum(cost(x, y) for x in a for y in b), len(a) ** 2)
    return float(1 - observed / expected)


def test_weighted_kappa_known_values() -> None:
    # Tính tay: Σ w·O = 2; Σ w·E = 20 (bậc hai), 10 (tuyến tính), 6 (không trọng số).
    assert weighted_kappa(A, B, weights="quadratic") == pytest.approx(0.9, abs=1e-6)
    assert weighted_kappa(A, B, weights="linear") == pytest.approx(0.8, abs=1e-6)
    assert weighted_kappa(A, B, weights=None) == pytest.approx(0.666667, abs=1e-6)


def test_weighted_kappa_matches_the_definition_on_random_levels() -> None:
    rng = random.Random(7)
    for _ in range(30):
        # Chỉ dùng một phần thang: thiếu `labels` thì trọng số bị tính theo thứ hạng, sai số.
        levels = rng.sample(LEVELS, 3)
        a = [levels[0], levels[1], *(rng.choice(levels) for _ in range(10))]
        b = [rng.choice(levels) for _ in range(12)]
        for name, power in (("quadratic", 2), ("linear", 1), (None, 0)):
            expected = kappa_by_definition(a, b, power)
            assert weighted_kappa(a, b, weights=name) == pytest.approx(expected, abs=1e-9)


def test_weighted_kappa_can_be_negative() -> None:
    # Ngược hẳn nhau: Σ w·O = 9; Σ w·E = 4,5.
    assert weighted_kappa([0, 3], [3, 0], weights="quadratic") == pytest.approx(-1.0)


@pytest.mark.filterwarnings("error")
def test_weighted_kappa_undefined_returns_none() -> None:
    assert weighted_kappa([1, 1, 1], [1, 1, 1], weights="quadratic") is None
    assert weighted_kappa([0], [0], weights="quadratic") is None
    assert weighted_kappa([], [], weights="quadratic") is None


def test_weighted_kappa_rejects_bad_input() -> None:
    with pytest.raises(ValueError, match="độ dài"):
        weighted_kappa([0, 1, 2], [0, 1], weights="quadratic")
    with pytest.raises(ValueError, match="4"):
        weighted_kappa([0, 4], [0, 1], weights="quadratic")


@pytest.mark.parametrize(
    ("successes", "n", "expected"),
    [(7, 10, (0.396773, 0.892211)), (0, 12, (0.0, 0.242501)), (12, 12, (0.757499, 1.0))],
)
def test_rate_ci_known_values(successes: int, n: int, expected: tuple[float, float]) -> None:
    ci = rate_ci(successes, n)
    assert ci == pytest.approx(expected, abs=1e-6)
    # Cách thứ hai: biên Wilson là nghiệm của |p − p0| = z·√(p0(1 − p0)/n).
    for bound in ci:
        if 0 < bound < 1:
            distance = abs(successes / n - bound)
            assert distance == pytest.approx(1.96 * math.sqrt(bound * (1 - bound) / n), abs=1e-9)


def test_rate_ci_without_observations_is_none() -> None:
    assert rate_ci(0, 0) is None


def mean(values: Sequence[float]) -> float:
    return sum(values) / len(values)


def mean_difference(x: Sequence[float], y: Sequence[float]) -> float:
    return mean([a - b for a, b in zip(x, y, strict=True)])


def test_paired_bootstrap_is_deterministic_and_covers_estimate() -> None:
    x = [0.1, 0.9, 0.4, 0.7, 0.3, 0.8, 0.2, 0.6, 0.5, 1.0] * 2
    y = [0.2, 0.7, 0.4, 0.5, 0.3, 0.9, 0.1, 0.3, 0.5, 0.6] * 2
    ci = paired_bootstrap_ci([x, y], mean_difference).ci
    assert ci is not None
    assert paired_bootstrap_ci([x, y], mean_difference).ci == ci
    assert ci[0] < mean_difference(x, y) < ci[1]
    assert paired_bootstrap_ci([[0.5], [0.4]], mean_difference) == BootstrapInterval(None, 0, 0)


def test_paired_bootstrap_matches_every_possible_resample() -> None:
    # 5^5 mẫu lại có xác suất bằng nhau: phân vị 2,5 % và 97,5 % đếm được chính xác.
    values = [0.0, 1.0, 1.0, 2.0, 6.0]
    exact = sorted(mean(sample) for sample in itertools.product(values, repeat=5))
    low, high = exact[round(0.025 * len(exact))], exact[round(0.975 * len(exact))]
    ci = paired_bootstrap_ci([values], mean, n_resamples=20_000).ci
    assert ci == pytest.approx((low, high), abs=0.21)  # một nấc của trung bình là 0,2


def test_paired_bootstrap_keeps_pairs_together() -> None:
    # Hiệu của mọi cặp là 0,5 nên khoảng co về một điểm; lấy mẫu rời hai cột thì không.
    x = [0.0, 1.0, 2.0, 3.0]
    found = paired_bootstrap_ci([[v + 0.5 for v in x], x], mean_difference)
    assert found == BootstrapInterval((0.5, 0.5), 0, 2000)


def quadratic(a: Sequence[int], b: Sequence[int]) -> float | None:
    return weighted_kappa(a, b, weights="quadratic")


@pytest.mark.filterwarnings("error")
def test_paired_bootstrap_with_many_undefined_resamples_has_no_interval() -> None:
    # Hai bài: một nửa số mẫu lại lấy trùng một bài, kappa không xác định.
    found = paired_bootstrap_ci([[1, 2], [1, 2]], quadratic)
    assert found.ci is None
    assert found.n_resamples == 2000
    assert found.undefined == pytest.approx(1000, abs=100)


@pytest.mark.filterwarnings("error")
@pytest.mark.parametrize(
    ("undefined", "has_interval"), [(0, True), (1, True), (100, True), (101, False)]
)
def test_paired_bootstrap_undefined_share_limit(undefined: int, has_interval: bool) -> None:
    assert MAX_UNDEFINED_SHARE == 0.05
    calls = itertools.count()
    defined: list[float] = []

    def statistic(values: Sequence[float]) -> float | None:
        if next(calls) < undefined:
            return None
        defined.append(mean(values))
        return defined[-1]

    found = paired_bootstrap_ci([[0.0, 1.0, 2.0, 5.0, 9.0]], statistic)
    assert (found.undefined, found.n_resamples) == (undefined, 2000)
    assert len(defined) == 2000 - undefined
    if not has_interval:
        assert found.ci is None
        return
    # Phân vị của đúng các mẫu lại tính được, nội suy tuyến tính viết tay.
    defined.sort()

    def quantile(q: float) -> float:
        at = q * (len(defined) - 1)
        low = math.floor(at)
        return defined[low] + (at - low) * (defined[low + 1] - defined[low])

    assert found.ci == pytest.approx((quantile(0.025), quantile(0.975)))


@pytest.mark.filterwarnings("error")
def test_one_undefined_resample_keeps_the_kappa_interval() -> None:
    found = paired_bootstrap_ci([A, B], quadratic)
    assert (found.undefined, found.n_resamples) == (1, 2000)
    assert found.ci is not None
    assert found.ci[0] < 0.9 < found.ci[1]
