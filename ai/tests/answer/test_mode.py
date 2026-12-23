import pytest
from answer_fixtures import sample_doc

from pipelines.answer.mode import select_mode


@pytest.mark.parametrize(
    ("spec_tokens", "override", "expected"),
    [
        (100, "retrieval", "retrieval"),
        (100_000, "full_context", "full_context"),
        (60_000, None, "full_context"),
        (60_001, None, "retrieval"),
    ],
)
def test_select_mode(spec_tokens: int, override: str | None, expected: str) -> None:
    doc = sample_doc(spec_tokens=spec_tokens)
    assert select_mode(doc, override, budget_tokens=60_000) == expected  # type: ignore[arg-type]
