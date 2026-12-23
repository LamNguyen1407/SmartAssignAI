import pytest

from cpp.compile_command import SANITIZER_FLAGS, CompileCommandError, parse_compile_command

SAMPLE = "g++ -std=c++17 -Wall -Wextra -O2 -o charging main.cpp charging.cpp"


# Bảng C7 (2026-12-11-m4-contracts.md); bản TS của backend qua cùng bảng.
@pytest.mark.parametrize(
    ("command", "output"),
    [
        (SAMPLE, "charging"),
        ("g++ -o driver driver.cpp charging.cpp", "driver"),
    ],
)
def test_valid_commands(command: str, output: str) -> None:
    parsed = parse_compile_command(command)
    assert parsed.output == output
    assert parsed.argv == tuple(command.split())


@pytest.mark.parametrize(
    ("command", "reason"),
    [
        ("clang++ -o a a.cpp", "g++"),
        ("g++ a.cpp", "-o"),
        ("g++ -o a -o b a.cpp", "-o"),
        ("g++ -o ../a a.cpp", ".."),
        ("g++ -o a a.cpp; rm -rf /", "a.cpp;"),
        ("g++ -o a $(cat x).cpp", "$(cat"),
        ("g++ -o a /etc/passwd", "tuyệt đối"),
        ("g++ -fplugin=x.so -o a a.cpp", "-fplugin"),
        ("g++ @opts -o a a.cpp", "@opts"),
        ("g++ --specs=x -o a a.cpp", "--specs"),
        ("g++ -iplugindir=x -o a a.cpp", "-iplugindir"),
        ("g++ -oa a.cpp", "-oa"),
        ("g++ --output=b -o a a.cpp", "--output"),
        ("g++ -o -c a.cpp", "-c"),
        ("g++ -o . a.cpp", "tên file chạy"),
        ("g++ -o a 'a.cpp", "nháy"),
        ("g++ a.cpp -o", "-o"),
        ("", "g++"),
        ("g++ -o a " + " ".join(["a.cpp"] * 62), "64"),
        ("g++ -o a a.cpp" + " " * 1987, "2.000"),
    ],
)
def test_invalid_commands(command: str, reason: str) -> None:
    with pytest.raises(CompileCommandError) as caught:
        parse_compile_command(command)
    assert reason in str(caught.value)


def test_limits_are_inclusive() -> None:
    assert len(parse_compile_command("g++ -o a " + " ".join(["a.cpp"] * 61)).argv) == 64
    assert parse_compile_command("g++ -o a a.cpp" + " " * 1986).output == "a"


def test_sanitized_appends_flags() -> None:
    command = parse_compile_command(SAMPLE)
    assert command.sanitized() == command.argv + SANITIZER_FLAGS
    assert command.sanitized()[-3:] == SANITIZER_FLAGS
