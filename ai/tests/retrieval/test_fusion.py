import pytest

from pipelines.retrieval.fusion import rrf


def test_scores_add_up_across_rankings() -> None:
    fused = rrf([["a", "b", "c"], ["b", "d"]])
    assert [i for i, _ in fused] == ["b", "a", "d", "c"]
    assert fused[0][1] == pytest.approx(1 / 62 + 1 / 61)


def test_tie_keeps_first_seen_order() -> None:
    assert [i for i, _ in rrf([["a"], ["b"]])] == ["a", "b"]


def test_repeated_id_counts_once_per_ranking() -> None:
    assert rrf([["a", "a"]]) == [("a", pytest.approx(1 / 61))]


def test_empty_rankings() -> None:
    assert rrf([[], []]) == []
    assert rrf([["x"], []]) == [("x", pytest.approx(1 / 61))]
