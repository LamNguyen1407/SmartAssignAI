import io
import zipfile
from collections.abc import Mapping
from typing import Literal

import pytest
from zips import make_zip, patch_central_sizes, set_encrypted_flag

from runner.archive import (
    GroupFiles,
    LayoutError,
    TestCaseSpec,
    ZipLimits,
    ZipRejected,
    load_starter,
    load_test_group,
    safe_unzip,
)

LIMITS = ZipLimits()
THIRTY_MIB = bytes(30 * 1024 * 1024)


def rejection(data: bytes, limits: ZipLimits = LIMITS) -> str:
    with pytest.raises(ZipRejected) as caught:
        safe_unzip(data, limits)
    return caught.value.code


@pytest.mark.parametrize(
    "path", ["../x", "/etc/x", "a\\..\\x", "a/../../x", "a//x", "./x", "a/é.txt", "a" * 101]
)
def test_rejects_unsafe_paths(path: str) -> None:
    assert rejection(make_zip({"ok.txt": b"1", path: b"2"})) == "unsafe_path"


def test_name_is_checked_before_zipfile_cuts_it_at_nul() -> None:
    # `ZipInfo` cắt tên ở byte NUL cả khi ghi, nên phải sửa thẳng byte.
    data = make_zip({"a_b.txt": b"1"}).replace(b"a_b.txt", b"a\0b.txt")
    assert rejection(data) == "unsafe_path"


def test_rejects_symlink() -> None:
    assert rejection(make_zip({"link": b"/etc/passwd"}, symlinks=["link"])) == "symlink"


def test_rejects_encrypted() -> None:
    assert rejection(set_encrypted_flag(make_zip({"a.txt": b"1"}), "a.txt")) == "encrypted"


def test_rejects_other_compression() -> None:
    data = make_zip({"a.txt": b"1" * 100}, method=zipfile.ZIP_BZIP2)
    assert rejection(data) == "unsupported_compression"


def test_rejects_zip64_entry() -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        info = zipfile.ZipInfo("a.txt")
        info.extra = b"\x01\x00\x08\x00" + (1).to_bytes(8, "little")
        archive.writestr(info, b"1")
    assert rejection(patch_central_sizes(buffer.getvalue(), "a.txt", 0xFFFFFFFF)) == (
        "unsupported_compression"
    )


@pytest.mark.filterwarnings("ignore:Duplicate name")
def test_rejects_duplicate() -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("a.txt", b"1")
        archive.writestr("a.txt", b"2")
    assert rejection(buffer.getvalue()) == "duplicate_path"


@pytest.mark.parametrize("data", [b"", b"PK", b"PK\x03\x04", b"hello"])
def test_rejects_not_a_zip(data: bytes) -> None:
    assert rejection(data) == "not_a_zip"


def test_central_directory_with_wild_offset_is_not_a_zip() -> None:
    # Offset của central directory trong EOCD (4 byte ở vị trí -6) lớn hơn chỗ thật: `zipfile`
    # tính ra vị trí âm và ném ValueError chứ không phải BadZipFile.
    data = make_zip({"a.txt": b"1"})
    assert rejection(data[:-6] + (60_000).to_bytes(4, "little") + data[-2:]) == "not_a_zip"


def test_bomb_counted_by_real_bytes() -> None:
    assert rejection(make_zip({"zeros": THIRTY_MIB})) == "too_large"


def test_lying_size_header_still_rejected() -> None:
    data = patch_central_sizes(make_zip({"zeros": THIRTY_MIB}), "zeros", 10)
    assert rejection(data) == "too_large"


def test_total_is_summed_over_entries() -> None:
    data = make_zip({"a": bytes(60), "b": bytes(60)})
    assert rejection(data, ZipLimits(max_total_bytes=119)) == "too_large"
    assert len(safe_unzip(data, ZipLimits(max_total_bytes=120))) == 2


@pytest.mark.parametrize("method", [zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED])
def test_honest_entries_read_in_full(method: int) -> None:
    content = b"0123456789abcdef" * 20_000
    data = make_zip({"src/a.cpp": content, "empty": b""}, method=method)
    assert safe_unzip(data, LIMITS) == {"src/a.cpp": content, "empty": b""}

    # Byte dữ liệu đầu tiên của mục đầu: sau 30 byte header cục bộ và tên.
    at = 30 + len("src/a.cpp") + 40
    corrupted = data[:at] + bytes([data[at] ^ 0xFF]) + data[at + 1 :]
    assert rejection(corrupted) == "not_a_zip"


def test_too_many_entries() -> None:
    assert rejection(make_zip({f"f{i}": b"x" for i in range(2001)})) == "too_many_entries"
    assert len(safe_unzip(make_zip({f"f{i}": b"x" for i in range(2000)}), LIMITS)) == 2000


def test_skips_macos_junk_and_directories() -> None:
    data = make_zip({"x/": b"", "x/a": b"1", "__MACOSX/._a": b"2", "x/.DS_Store": b"3"})
    assert safe_unzip(data, LIMITS) == {"x/a": b"1"}


def test_starter_strips_single_root() -> None:
    files = {"initial/main.cpp": b"1", "initial/charging.h": b"2"}
    assert load_starter(files) == {"main.cpp": b"1", "charging.h": b"2"}

    two_roots = {"a/main.cpp": b"1", "b/charging.h": b"2"}
    assert load_starter(two_roots) == two_roots
    flat = {"main.cpp": b"1"}
    assert load_starter(flat) == flat

    assert len(load_starter({f"f{i}": b"" for i in range(200)})) == 200
    with pytest.raises(LayoutError):
        load_starter({f"f{i}": b"" for i in range(201)})


def test_starter_file_that_is_also_a_folder_rejected() -> None:
    with pytest.raises(LayoutError, match="a/b"):
        load_starter({"a/b": b"1", "a/b/c": b"2", "x": b"3"})


def test_io_group_layout() -> None:
    group = load_test_group(
        {
            "cases/usage/expected": b"Usage\n",
            "cases/usage/exit_code": b"1\n",
            "cases/sample/args": b"input.txt\n",
            "cases/sample/input.txt": b"IN 1",
            "cases/sample/expected": b"out",
            "cases/piped/input": b"stdin bytes",
            "cases/piped/expected": b"",
        },
        "io",
    )
    assert group == GroupFiles(
        sources={},
        cases=(
            TestCaseSpec("piped", (), b"stdin bytes", {}, b"", 0),
            TestCaseSpec("sample", ("input.txt",), None, {"input.txt": b"IN 1"}, b"out", 0),
            TestCaseSpec("usage", (), None, {}, b"Usage\n", 1),
        ),
    )


@pytest.mark.parametrize("name", ["...", ".a", "a..b"])
def test_dots_inside_a_case_name_are_allowed(name: str) -> None:
    group = load_test_group({f"cases/{name}/expected": b""}, "io")
    assert [case.name for case in group.cases] == [name]


def test_io_args_are_split_like_a_shell_word_list() -> None:
    files = {"cases/a/args": b"'a b' c", "cases/a/expected": b"", "cases/a/exit_code": b"119"}
    case = load_test_group(files, "io").cases[0]
    assert (case.args, case.exit_code) == (("a b", "c"), 119)


@pytest.mark.parametrize("ending", [b"", b"\n", b"\r\n"])
def test_one_final_newline_is_optional(ending: bytes) -> None:
    files = {**CASE_A, "cases/a/args": b"x y" + ending, "cases/a/exit_code": b"007" + ending}
    case = load_test_group(files, "io").cases[0]
    assert (case.args, case.exit_code) == (("x", "y"), 7)


CASE_A = {"cases/a/expected": b""}


@pytest.mark.parametrize(
    ("files", "mentions"),
    [
        ({"cases/a/input": b""}, "cases/a"),
        ({**CASE_A, "cases/a/out": b""}, "cases/a"),
        ({**CASE_A, "cases/a/input/x": b""}, "cases/a"),
        ({"cases/a b/expected": b""}, "cases/a b"),
        ({"cases/./expected": b""}, "cases/."),
        ({"cases/../expected": b""}, "cases/.."),
        ({"cases/a/expected": bytes(1_048_577)}, "cases/a"),
        ({**CASE_A, "cases/a/args": b"x\ny\n"}, "cases/a"),
        ({**CASE_A, "cases/a/args": b"'x"}, "cases/a"),
        ({**CASE_A, "cases/a/args": b"x\x00y"}, "cases/a"),
        ({**CASE_A, "cases/a/args": b"\xff"}, "cases/a"),
        ({**CASE_A, "cases/a/args": b"x" * 1025}, "cases/a"),
        ({**CASE_A, "cases/a/args": b"x " * 17}, "cases/a"),
        ({**CASE_A, "cases/a/exit_code": b"abc"}, "cases/a"),
        ({**CASE_A, "cases/a/exit_code": b"-1"}, "cases/a"),
        ({**CASE_A, "cases/a/exit_code": b"120"}, "cases/a"),
        ({**CASE_A, "cases/a/exit_code": b"300"}, "cases/a"),
        ({**CASE_A, "cases/a/exit_code": b""}, "cases/a"),
        ({**CASE_A, "cases/a/exit_code": b" 1"}, "cases/a"),
        ({**CASE_A, "cases/a/exit_code": b"1 "}, "cases/a"),
        ({**CASE_A, "cases/a/exit_code": b"1\n\n"}, "cases/a"),
        ({**CASE_A, "cases/a/exit_code": b"1\r"}, "cases/a"),
        ({**CASE_A, "cases/a/exit_code": b"\xef\xbb\xbf1"}, "cases/a"),
        ({**CASE_A, "cases/a/args": b"x\r"}, "cases/a"),
        ({**CASE_A, "cases/a/args": b"x\n\n"}, "cases/a"),
        ({**CASE_A, "cases/a/args": b"a\\ b"}, "cases/a"),
        ({**CASE_A, "cases/a/args": b"'a\\b'"}, "cases/a"),
        ({**CASE_A, "src/driver.cpp": b""}, "src/driver.cpp"),
        ({**CASE_A, "README.md": b""}, "README.md"),
        ({**CASE_A, "cases/b": b""}, "cases/b"),
        ({}, "cases"),
        ({f"cases/c{i}/expected": b"" for i in range(201)}, "cases"),
    ],
)
def test_io_group_errors(files: Mapping[str, bytes], mentions: str) -> None:
    with pytest.raises(LayoutError) as caught:
        load_test_group(files, "io")
    assert str(caught.value).startswith(f"{mentions}: ")


def test_driver_group_layout() -> None:
    group = load_test_group({**CASE_A, "src/driver.cpp": b"D", "cases/a/input.txt": b"I"}, "driver")
    assert group.sources == {"driver.cpp": b"D"}
    assert [(case.name, case.inputs) for case in group.cases] == [("a", {"input.txt": b"I"})]


@pytest.mark.parametrize(
    ("files", "mentions"),
    [
        ({**CASE_A, "src/driver.cpp": b"", "cases/a/args": b"x"}, "cases/a"),
        (CASE_A, "src"),
        ({**CASE_A, "src/lib/driver.cpp": b""}, "src/lib/driver.cpp"),
    ],
)
def test_driver_group_errors(files: Mapping[str, bytes], mentions: str) -> None:
    kind: Literal["driver"] = "driver"
    with pytest.raises(LayoutError) as caught:
        load_test_group(files, kind)
    assert str(caught.value).startswith(f"{mentions}: ")
