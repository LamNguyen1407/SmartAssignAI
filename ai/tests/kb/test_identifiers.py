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


def test_only_names_the_confirm_form_accepts_are_suggested() -> None:
    # K7: mỗi tên khớp ^[A-Za-z_]\w{0,63}$ của backend (\w của JS chỉ là ASCII)
    long_name = "f" * 65
    code = (
        "```cpp\n"
        "const int SỐ_TRẠM = 5;\n"
        f"int {long_name}(int x);\n"
        f"int {long_name[:64]}(int x);\n"
        "int đếmXe(int x);\n"
        "int countCars(int x);\n"
        "```"
    )
    units = [Unit("s1", None, (), code)]
    assert suggest_identifiers(units) == [long_name[:64], "countCars"]


def test_at_most_200_names_are_suggested() -> None:
    defines = "\n".join(f"#define LIMIT_{i} {i}" for i in range(250))
    units = [Unit("s1", None, (), f"```cpp\n{defines}\n```")]
    assert suggest_identifiers(units) == [f"LIMIT_{i}" for i in range(200)]
