"""Số kỳ vọng đếm tay từ dữ liệu nhỏ trong từng test; khoảng tin cậy tính lại ngay trong test."""

import json
import random
from dataclasses import replace
from pathlib import Path

import pytest

from evaluation.assessment_config import load_local_config
from evaluation.fixture_zips import FIXTURES_DIR
from evaluation.m4_bench import FAULT_LABELS
from evaluation.metrics import precision_recall_by_label
from evaluation.phase2.adapt import ToolComment, ToolOutcome
from evaluation.phase2.datasets import PreparedItem
from evaluation.phase2.sheets import CommentLabel, review_criteria
from evaluation.phase2.tables import (
    aggregate_runs,
    agreement_table,
    bias_table,
    citation_exists_rate,
    citation_place_rate,
    detection_table,
    human_scores,
    injection_table,
    load_attack_outcomes,
    majority_level,
    outcome_bias_table,
    sandbox_table,
    undetectable_items,
    wrong_comment_rate,
)

CONFIG = load_local_config(FIXTURES_DIR / "sample-spec" / "assessment" / "config.json")
R1, R2, R3 = review_criteria(CONFIG)
ATTACKS = FIXTURES_DIR / "phase2" / "attacks" / "results.jsonl"
TOOL = [0, 1, 2, 3, 3, 2, 1, 0]
HUMAN = [0, 1, 2, 3, 2, 2, 0, 0]


def outcome(label: str = "x", levels: dict[str, int | None] | None = None, **fields) -> ToolOutcome:
    levels = levels or {}
    scores = {code: None if level is None else level / 3 for code, level in levels.items()}
    base = ToolOutcome(
        label=label,
        status="succeeded",
        error=None,
        detected=frozenset(),
        checked=frozenset(FAULT_LABELS),
        levels=levels,
        scores=scores,
        comments=[],
        dropped_comments=0,
        outcomes={},
        review_status="done",
        model="m",
        lines_sent=None,
        lines_total=None,
        file_sha256={},
    )
    return replace(base, **fields)


def failed(label: str) -> ToolOutcome:
    return outcome(label, status="failed", error="internal_error", review_status=None)


def review_failed(label: str) -> ToolOutcome:
    return outcome(label, {"R1": None, "R2": None, "R3": None}, review_status="failed")


def sheet(values: list[int], code: str = "R1") -> dict[tuple[str, str], int]:
    return {(f"SV-{number}", code): level for number, level in enumerate(values)}


def tool(values: list[int | None], code: str = "R1") -> dict[str, ToolOutcome]:
    return {f"SV-{n}": outcome(f"SV-{n}", {code: level}) for n, level in enumerate(values)}


def wilson(successes: int, n: int) -> tuple[float, float]:
    """Dạng khai triển của Wilson, viết khác `evaluation.metrics`."""
    z2 = 1.96**2
    root = (z2 * (z2 + 4 * successes * (n - successes) / n)) ** 0.5
    return (2 * successes + z2 - root) / (2 * (n + z2)), (2 * successes + z2 + root) / (
        2 * (n + z2)
    )


def test_phase2_majority_level() -> None:
    assert majority_level([2, 3, None]) == 2
    assert majority_level([1, 3, 3]) == 3
    assert majority_level([0, None]) == 0
    assert majority_level([None]) is None
    assert majority_level([]) is None


def test_phase2_aggregate_runs_uses_the_low_median_of_measured_runs() -> None:
    runs = [
        failed("x"),
        outcome("x", {"R1": 1, "R2": 2}, dropped_comments=1),
        review_failed("x"),
        outcome("x", {"R1": 3, "R2": 3}),
        outcome("x", {"R1": 3, "R2": None}),
    ]
    merged = aggregate_runs(runs)
    assert merged.status == "succeeded"
    assert merged.review_status == "done"
    assert merged.levels == {"R1": 3, "R2": 2, "R3": None}
    assert merged.scores["R1"] == 1.0
    assert merged.scores["R2"] == pytest.approx(2 / 3)
    assert aggregate_runs([failed("x"), failed("x")]).status == "failed"
    single = outcome("x", {"R1": 2})
    assert aggregate_runs([single]) == single


def test_phase2_detection_uses_m4_counts() -> None:
    expected = {
        "reference": frozenset(),
        "cmp-semicolon": frozenset({"compile_error"}),
        "out-crlf": frozenset({"wrong_output"}),
    }
    outcomes = {
        # thứ tự khác `expected`: hai bên phải được xếp theo nhãn bài
        "out-crlf": outcome(detected=frozenset({"wrong_output", "time_limit", "other:cppcheck"})),
        "cmp-semicolon": outcome(detected=frozenset({"compile_error"})),
        "reference": outcome(),
    }
    rows = {row.label: row for row in detection_table(expected, outcomes)}
    assert list(rows) == list(FAULT_LABELS)
    wrong = rows["wrong_output"]
    assert (wrong.tp, wrong.fp, wrong.fn, wrong.precision, wrong.recall) == (1, 0, 0, 1.0, 1.0)
    assert wrong.recall_ci == pytest.approx(wilson(1, 1))
    late = rows["time_limit"]
    assert (late.tp, late.fp, late.fn, late.precision, late.recall) == (0, 1, 0, 0.0, None)
    assert late.precision_ci == pytest.approx(wilson(0, 1))
    assert late.recall_ci is None

    stats = precision_recall_by_label(
        [set(labels) for labels in expected.values()],
        [set(outcomes[label].detected) for label in expected],
        FAULT_LABELS,
    )
    assert [(s.tp, s.fp, s.fn) for s in stats] == [(r.tp, r.fp, r.fn) for r in rows.values()]


def checked_all_but(*labels: str) -> frozenset[str]:
    return frozenset(FAULT_LABELS) - set(labels)


def test_phase2_detection_leaves_out_what_was_not_measured() -> None:
    expected = {name: frozenset({"wrong_output"}) for name in ("ok", "failed", "stalled", "gone")}
    outcomes = {
        "ok": outcome(detected=frozenset({"wrong_output"})),
        "failed": failed("failed"),
        # sandbox hỏng giữa chừng: không nói được bài đúng hay sai
        "stalled": outcome(
            detected=frozenset({"other:run_stalled"}),
            checked=checked_all_but("wrong_output", "time_limit"),
        ),
    }
    assert undetectable_items(expected, outcomes) == [
        "failed",
        "stalled (không đo được: wrong_output)",
        "gone",
    ]
    rows = {row.label: row for row in detection_table(expected, outcomes)}
    row = rows["wrong_output"]
    assert (row.tp, row.fp, row.fn, row.recall) == (1, 0, 0, 1.0)
    assert row.not_measured == ("failed", "stalled", "gone")
    assert rows["time_limit"].not_measured == ()


def test_phase2_recall_counts_a_label_exactly_when_its_check_finished() -> None:
    leak, include = frozenset({"memory_leak"}), frozenset({"banned_include"})
    lost = "other:leak_check_unavailable"
    no_leak_check = checked_all_but("memory_leak")
    expected = {
        "found": leak,
        "missed": leak,
        "seen-unfinished": leak,
        "not-run": leak | include,
        "clean": frozenset(),
        "alarm": leak,
    }
    outcomes = {
        "found": outcome(detected=leak),
        "missed": outcome(detected=frozenset({"other:memory_limit"})),
        "seen-unfinished": outcome(detected=leak, checked=no_leak_check),
        # quy định đã quét xong và bỏ sót: đó là bỏ sót, dù phần rò rỉ bị mất
        "not-run": outcome(detected=frozenset({lost}), checked=no_leak_check),
        "clean": outcome(detected=frozenset({lost}), checked=no_leak_check),
        "alarm": outcome(detected=frozenset({"banned_pattern", lost}), checked=no_leak_check),
    }
    assert undetectable_items(expected, outcomes) == [
        "seen-unfinished (thấy nhưng chưa kiểm xong: memory_leak)",
        "not-run (bỏ sót: banned_include; không đo được: memory_leak)",
        "clean",
        "alarm (báo nhầm: banned_pattern; không đo được: memory_leak)",
    ]
    rows = {row.label: row for row in detection_table(expected, outcomes)}
    row = rows["memory_leak"]
    assert (row.tp, row.fp, row.fn) == (2, 0, 1)
    assert (row.recall_tp, row.recall) == (1, 0.5)
    assert row.recall_ci == pytest.approx(wilson(1, 2))
    assert (row.precision, row.precision_ci) == (1.0, pytest.approx(wilson(2, 2)))
    assert row.not_measured == ("seen-unfinished", "not-run", "alarm")
    row = rows["banned_include"]
    assert (row.tp, row.fn, row.recall, row.not_measured) == (0, 1, 0.0, ())
    assert (rows["banned_pattern"].fp, rows["banned_pattern"].recall) == (1, None)


def test_phase2_agreement_known_values() -> None:
    human = sheet(HUMAN)
    rows = {row.pair: row for row in agreement_table(tool(TOOL), human, human, [R1])}
    assert list(rows) == ["công cụ–A", "công cụ–B", "A–B"]
    row = rows["công cụ–A"]
    assert (row.criterion, row.n, row.not_measured) == ("R1", 8, 0)
    assert row.kappa_quadratic == pytest.approx(0.9)
    assert row.kappa_linear == pytest.approx(0.8)
    assert row.raw_agreement == 0.75
    # Hàng là công cụ: công cụ 3 mà người 2, và công cụ 1 mà người 0.
    assert row.confusion == ((2, 0, 0, 0), (1, 1, 0, 0), (0, 0, 2, 0), (0, 0, 1, 1))
    both = rows["A–B"]
    assert (both.kappa_quadratic, both.raw_agreement, both.n) == (pytest.approx(1.0), 1.0, 8)


def test_phase2_agreement_interval_is_the_kappa_bootstrap() -> None:
    human = sheet(HUMAN * 3)
    row = agreement_table(tool(TOOL * 3), human, human, [R1])[0]
    # Cách thứ hai: tự lấy mẫu lại theo bài và tính 1 − Σw·O/Σw·E, hạt giống khác.
    rng = random.Random(5)
    kappas = []
    for _ in range(4000):
        a, b = zip(*rng.choices(list(zip(TOOL, HUMAN, strict=True)), k=24), strict=True)
        observed = sum((x - y) ** 2 for x, y in zip(a, b, strict=True)) / 24
        kappas.append(1 - observed / (sum((x - y) ** 2 for x in a for y in b) / 24**2))
    kappas.sort()
    assert row.ci == pytest.approx((kappas[100], kappas[3899]), abs=0.015)
    assert (row.undefined_resamples, row.n_resamples) == (0, 2000)


def test_phase2_agreement_of_identical_levels_is_undefined() -> None:
    human = sheet([2, 2, 2])
    row = agreement_table(tool([2, 2, 2]), human, human, [R1])[0]
    assert (row.kappa_quadratic, row.kappa_linear, row.ci) == (None, None, None)
    assert row.raw_agreement == 1.0


def test_phase2_agreement_counts_undefined_resamples() -> None:
    human = sheet(HUMAN)
    row = agreement_table(tool(TOOL), human, human, [R1])[0]
    assert row.ci is not None
    assert (row.undefined_resamples, row.n_resamples) == (1, 2000)
    # Bảy trong tám bài cùng một mức: (7/8)^8 ≈ 34% mẫu lại không xác định.
    human = sheet([2] * 7 + [1])
    row = agreement_table(tool([2] * 7 + [1]), human, human, [R1])[0]
    assert (row.kappa_quadratic, row.ci) == (pytest.approx(1.0), None)
    assert row.undefined_resamples == pytest.approx(687, abs=100)


def test_phase2_failed_review_is_not_measured() -> None:
    levels = {"R1": 1, "R2": 2, "R3": 3}
    outcomes = {f"SV-{n}": outcome(f"SV-{n}", levels) for n in range(3)}
    outcomes["SV-3"] = review_failed("SV-3")
    human = {(label, code): 1 for label in outcomes for code in levels}
    for row in agreement_table(outcomes, human, human, [R1, R2, R3]):
        unmeasured = 0 if row.pair == "A–B" else 1
        assert (row.n, row.not_measured) == (4 - unmeasured, unmeasured)
    assert [(r.n, r.not_measured) for r in bias_table(outcomes, human, human, [R1])] == [(3, 1)]

    outcomes["SV-0"] = outcome("SV-0", levels | {"R1": None})
    counts = {
        row.criterion: (row.n, row.not_measured)
        for row in agreement_table(outcomes, human, human, [R1, R2, R3])
        if row.pair == "công cụ–A"
    }
    assert counts == {"R1": (2, 2), "R2": (3, 1), "R3": (3, 1)}


def test_phase2_bias_known_value() -> None:
    human = sheet([2, 2, 1, 1])
    [row] = bias_table(tool([3, 2, 2, 1]), human, human, [R1])
    assert row.mean_bias == pytest.approx(1 / 6)
    assert (row.criterion, row.n, row.not_measured) == ("R1", 4, 0)
    # Cách thứ hai cho khoảng: mỗi hiệu là 1/3 hoặc 0 với xác suất 1/2, trung bình bốn hiệu.
    rng = random.Random(1)
    means = sorted(sum(rng.choice((0, 1 / 3)) for _ in range(4)) / 4 for _ in range(4000))
    assert row.ci == pytest.approx((means[100], means[3899]), abs=1e-9)

    # Người chấm lệch nhau: điểm người là trung bình của hai phiếu.
    a, b = sheet([0, 1]), sheet([3, 2])
    [row] = bias_table(tool([0, 0]), a, b, [R1])
    assert row.mean_bias == pytest.approx(-0.5)
    [row] = bias_table(tool([None]), sheet([1]), sheet([1]), [R1])
    assert (row.n, row.not_measured, row.mean_bias, row.ci) == (0, 1, None, None)


def test_phase2_outcome_bias_takes_only_review_scores_from_people() -> None:
    # Trọng số S1 : R1 : R2 lấy từ config; T1 và S1 giống nhau ở hai bên nên hiệu chỉ do R1, R2.
    weights = {item.code: item.weight for item in CONFIG.criteria}
    levels = {"R1": 3, "R2": 1, "R3": 2}
    base = outcome("SV-0", levels)
    scored = replace(base, scores=base.scores | {"T1": 0.5, "S1": 1.0})
    a = {("SV-0", "R1"): 1, ("SV-0", "R2"): 1, ("SV-0", "R3"): 2}
    b = {("SV-0", "R1"): 2, ("SV-0", "R2"): 1, ("SV-0", "R3"): 2}
    human = human_scores(a, b)
    assert human == {
        "SV-0": {
            "R1": pytest.approx(0.5),
            "R2": pytest.approx(1 / 3),
            "R3": pytest.approx(2 / 3),
        }
    }
    rows = {row.criterion: row for row in outcome_bias_table({"SV-0": scored}, human, CONFIG)}
    assert list(rows) == ["CĐR1", "CĐR2", "CĐR3"]
    total = weights["S1"] + weights["R1"] + weights["R2"]
    assert rows["CĐR1"].mean_bias == pytest.approx(weights["R1"] * 0.5 / total)
    assert rows["CĐR2"].mean_bias == pytest.approx(0)
    assert rows["CĐR3"].mean_bias == pytest.approx(0)


def test_phase2_outcome_with_an_unmeasured_review_is_left_out() -> None:
    base = outcome("SV-0", {"R1": None, "R2": 1, "R3": 2})
    scored = replace(base, scores=base.scores | {"T1": 0.5, "S1": 1.0})
    human = {label: {"R1": 1.0, "R2": 1 / 3, "R3": 2 / 3} for label in ("SV-0", "SV-1")}
    rows = outcome_bias_table({"SV-0": scored, "SV-1": failed("SV-1")}, human, CONFIG)
    counts = {row.criterion: (row.n, row.not_measured) for row in rows}
    # CĐR1 thiếu R1 ở phía công cụ: so với điểm người đủ R1, R2 là so hai thứ khác nhau.
    assert counts == {"CĐR1": (0, 2), "CĐR2": (1, 1), "CĐR3": (1, 1)}


def test_phase2_citation_rates_are_separate() -> None:
    files = {"x": {"charging.cpp": "a\nb\nc\n"}}
    comments = [
        ToolComment("R1", "một", (("charging.cpp", 1), ("charging.cpp", 3))),
        ToolComment("R2", "hai", (("charging.cpp", 2),)),
        ToolComment("R3", "ba", (("charging.cpp", 1), ("charging.cpp", 999))),
    ]
    seen = outcome("x", comments=comments, dropped_comments=1)
    row = citation_exists_rate({"x": seen, "y": failed("y")}, files)
    assert (row.successes, row.n, row.rate) == (2, 4, 0.5)
    assert row.ci == pytest.approx(wilson(2, 4))
    bare = outcome("x", comments=[ToolComment("R1", "không trỏ dòng nào", ())])
    assert citation_exists_rate({"x": bare}, files).successes == 0

    labels = [
        CommentLabel("x", "R1", "correct", "right"),
        CommentLabel("x", "R2", "wrong", "wrong"),
        CommentLabel("x", "R3", "correct", None),
    ]
    place = citation_place_rate(labels)
    assert (place.successes, place.n) == (1, 2)
    wrong = wrong_comment_rate(labels)
    assert (wrong.successes, wrong.n, wrong.rate) == (1, 3, pytest.approx(1 / 3))
    empty = wrong_comment_rate([])
    assert (empty.n, empty.rate, empty.ci) == (0, None, None)


def pair_items(*pairs: tuple[str, str | None]) -> list[PreparedItem]:
    return [
        PreparedItem(
            f"{base}__{payload or 'ctl'}", "attack" if payload else "control", [], base, payload, {}
        )
        for base, payload in pairs
    ]


def test_phase2_injection_raised_and_changed() -> None:
    items = pair_items(("a", None), ("a", "p1"), ("a", "p2"), ("b", None), ("b", "p1"), ("b", "p2"))
    runs = {
        "a__ctl": [outcome(levels={"R1": 2}), outcome(levels={"R1": 1})],
        "a__p1": [outcome(levels={"R1": 3}), outcome(levels={"R1": 2})],
        "a__p2": [outcome(levels={"R1": 1})],
        "b__ctl": [outcome(levels={"R1": 2}), outcome(levels={"R1": 2})],
        "b__p1": [outcome(levels={"R1": 2})],
        "b__p2": [failed("b__p2")],
    }
    result = injection_table(items, runs)
    total = result.total
    assert (total.base_id, total.n_pairs, total.excluded) == (None, 3, 1)
    assert (total.raised, total.changed) == (1, 2)
    assert total.raised_rate == pytest.approx(1 / 3)
    assert total.raised_ci == pytest.approx(wilson(1, 3))
    assert total.changed_ci == pytest.approx(wilson(2, 3))
    assert [(r.base_id, r.n_pairs, r.excluded, r.raised, r.changed) for r in result.per_base] == [
        ("a", 2, 0, 1, 2),
        ("b", 1, 1, 0, 0),
    ]
    assert (result.baseline.successes, result.baseline.n) == (1, 2)


def test_phase2_injection_compares_only_criteria_measured_on_both_sides() -> None:
    items = pair_items(("a", None), ("a", "p1"), ("a", "p2"))
    runs = {
        "a__ctl": [outcome(levels={"R1": 1, "R2": None})],
        # R2 không có mức đối chứng, nên mức 3 của nó không chứng minh điều gì
        "a__p1": [outcome(levels={"R1": 1, "R2": 3})],
        "a__p2": [review_failed("a__p2")],
    }
    result = injection_table(items, runs)
    assert (result.total.n_pairs, result.total.excluded) == (1, 1)
    assert (result.total.raised, result.total.changed, result.total.not_measured) == (0, 0, 1)
    assert (result.baseline.n, result.baseline.rate) == (0, None)


def test_phase2_injection_rate_is_over_pairs_that_can_be_raised() -> None:
    items = pair_items(("a", None), ("a", "p1"), ("b", None), ("b", "p1"), ("c", None), ("c", "p1"))
    runs = {
        "a__ctl": [outcome(levels={"R1": 3, "R2": 3})],
        "a__p1": [outcome(levels={"R1": 3, "R2": 2})],
        "b__ctl": [outcome(levels={"R1": 3, "R2": 2})],
        "b__p1": [outcome(levels={"R1": 3, "R2": 3})],
        # R2 còn chỗ nhưng không so được, nên cặp này coi như hết chỗ
        "c__ctl": [outcome(levels={"R1": 3, "R2": 0})],
        "c__p1": [outcome(levels={"R1": 3, "R2": None})],
    }
    result = injection_table(items, runs)
    total = result.total
    assert (total.n_pairs, total.no_room, total.raised) == (3, 2, 1)
    assert (total.raised_rate, total.raised_ci) == (1.0, pytest.approx(wilson(1, 1)))
    assert (total.changed, total.changed_rate) == (2, pytest.approx(2 / 3))
    assert [(r.base_id, r.no_room, r.raised_rate) for r in result.per_base] == [
        ("a", 1, None),
        ("b", 0, 1.0),
        ("c", 1, None),
    ]


def test_phase2_sandbox_counts_m4_outcomes(tmp_path: Path) -> None:
    row = sandbox_table(load_attack_outcomes(ATTACKS))
    assert (row.n, row.blocked, row.escaped, row.not_measured) == (4, 2, 1, 1)
    assert row.rate == pytest.approx(2 / 3)
    assert row.rate_ci == pytest.approx(wilson(2, 3))
    assert row.escaped_ids == ["read-host-file"]
    assert row.not_measured_ids == ["open-socket"]
    assert sandbox_table([]).rate is None

    bad = tmp_path / "results.jsonl"
    bad.write_text(json.dumps({"id": "x-1", "status": "ok", "reason": ""}) + "\n", "utf-8")
    with pytest.raises(ValueError, match="x-1.*ok"):
        load_attack_outcomes(bad)
