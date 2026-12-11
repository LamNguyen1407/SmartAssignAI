from pathlib import Path

from pipelines.kb.identifiers import suggest_identifiers
from pipelines.readers import Unit
from pipelines.readers.markdown import split_markdown

SPEC = Path(__file__).parents[2] / "evaluation/fixtures/sample-spec/spec.md"


def test_identifiers_from_sample_spec() -> None:
    units = split_markdown(SPEC.read_text(encoding="utf-8")).units
    found = suggest_identifiers(units)
    for name in (
        "normalizePlate",
        "calculateFee",
        "readSessions",
        "totalFeeByPlate",
        "findTopPlate",
        "averageEnergy",
        "PEAK_PRICE",
    ):
        assert name in found
    for name in ("CHARGING_H", "main", "string", "include"):
        assert name not in found
    assert len(found) == len(set(found))


def test_order_of_appearance_and_no_code_no_identifiers() -> None:
    code = "```cpp\nint second();\nint first(int x) {\n  return helper(x);\n}\n```"
    units = [Unit("s1", None, (), "prose with foo(bar)\n\n" + code)]
    assert suggest_identifiers(units) == ["second", "first"]
    assert suggest_identifiers([Unit("s2", None, (), "chỉ có chữ")]) == []
