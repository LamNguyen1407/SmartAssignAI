"""Giải nén zip của giảng viên an toàn và đọc bố cục file khung, nhóm test (C6)."""

import copy
import io
import re
import shlex
import struct
import zipfile
import zlib
from collections.abc import Mapping
from dataclasses import dataclass

from runner.models import GroupKind

# Trần cho cả lượt, cộng mọi nhóm test của một bài (C6).
MAX_JOB_CASES = 200
MAX_JOB_UNCOMPRESSED_BYTES = 104_857_600

MAX_GROUP_CASES = 200
MAX_EXPECTED_BYTES = 1_048_576
MAX_ARGS_BYTES = 1024
MAX_ARGS = 16
MAX_EXIT_CODE = 119

_CHUNK = 65_536
_ZIP64_MARK = 0xFFFFFFFF
_ZIP64_EXTRA_ID = 0x0001
_SEGMENT = re.compile(r"[A-Za-z0-9._ -]{1,100}")
_FINAL_NEWLINE = re.compile(r"\r?\n\Z")
_EXIT_CODE = re.compile(rb"[0-9]{1,3}(\r?\n)?")
_CASE_NAME = re.compile(r"(?!\.{1,2}\Z)[A-Za-z0-9._-]{1,64}")


class ZipRejected(Exception):
    def __init__(self, code: str, detail: str) -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


class LayoutError(Exception):
    """Bố cục zip sai C6; message dạng `cases/<case>: <lý do>`."""


@dataclass(frozen=True)
class ZipLimits:
    max_entries: int = 2000
    max_total_bytes: int = 20_971_520


@dataclass(frozen=True)
class TestCaseSpec:
    __test__ = False  # pytest không coi đây là lớp test

    name: str
    args: tuple[str, ...]
    stdin: bytes | None
    inputs: Mapping[str, bytes]
    expected: bytes
    exit_code: int


@dataclass(frozen=True)
class GroupFiles:
    sources: Mapping[str, bytes]
    cases: tuple[TestCaseSpec, ...]


def safe_unzip(data: bytes, limits: ZipLimits) -> dict[str, bytes]:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            return _read_entries(archive, limits)
    except NotImplementedError as exc:
        raise ZipRejected("unsupported_compression", str(exc)) from exc
    except (zipfile.BadZipFile, zlib.error, EOFError, ValueError) as exc:
        raise ZipRejected("not_a_zip", f"không đọc được zip: {exc}") from exc


def _read_entries(archive: zipfile.ZipFile, limits: ZipLimits) -> dict[str, bytes]:
    entries = archive.infolist()
    if len(entries) > limits.max_entries:
        raise ZipRejected("too_many_entries", f"zip có quá {limits.max_entries} mục")
    # Kiểm mọi mục trước khi giải nén mục nào.
    wanted: dict[str, zipfile.ZipInfo] = {}
    for info in entries:
        path = info.orig_filename
        if path.startswith("__MACOSX/") or path.rsplit("/", 1)[-1] == ".DS_Store":
            continue
        _check_entry(info, path)
        if path.endswith("/"):
            continue
        if path in wanted:
            raise ZipRejected("duplicate_path", path)
        wanted[path] = info

    files: dict[str, bytes] = {}
    total = 0
    for path, info in wanted.items():
        files[path] = _read_entry(archive, info, limits.max_total_bytes, total)
        total += len(files[path])
    return files


def _check_entry(info: zipfile.ZipInfo, path: str) -> None:
    if info.flag_bits & 0x1:
        raise ZipRejected("encrypted", path)
    if info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) or _is_zip64(info):
        raise ZipRejected("unsupported_compression", path)
    for segment in path.removesuffix("/").split("/"):
        if segment in (".", "..") or not _SEGMENT.fullmatch(segment):
            raise ZipRejected("unsafe_path", path)
    if (info.external_attr >> 16) & 0o170000 == 0o120000:
        raise ZipRejected("symlink", path)


def _is_zip64(info: zipfile.ZipInfo) -> bool:
    """`zipfile` đã thay cỡ 0xFFFFFFFF bằng số trong extra field, nên phải xem cả extra field."""
    if info.file_size >= _ZIP64_MARK or info.compress_size >= _ZIP64_MARK:
        return True
    extra = info.extra
    while len(extra) >= 4:
        field_id, size = struct.unpack_from("<HH", extra)
        if field_id == _ZIP64_EXTRA_ID and size > 0:
            return True
        extra = extra[4 + size :]
    return False


def _read_entry(
    archive: zipfile.ZipFile, info: zipfile.ZipInfo, max_total_bytes: int, already_read: int
) -> bytes:
    # `ZipFile.open` dừng ở cỡ khai báo; nới số đó trên bản sao để đếm được byte thật.
    unbounded = copy.copy(info)
    unbounded.file_size = max_total_bytes + 2 * _CHUNK
    chunks: list[bytes] = []
    total = already_read
    with archive.open(unbounded) as stream:
        while chunk := stream.read(_CHUNK):
            total += len(chunk)
            if total > max_total_bytes:
                raise ZipRejected("too_large", f"giải nén ra quá {max_total_bytes} byte")
            chunks.append(chunk)
    return b"".join(chunks)


def load_starter(files: Mapping[str, bytes], *, max_files: int = 200) -> dict[str, bytes]:
    if len(files) > max_files:
        raise LayoutError(f"file khung: có quá {max_files} file")
    if clash := [name for name in files if any(path.startswith(f"{name}/") for path in files)]:
        raise LayoutError(f"file khung: {clash[0]} vừa là file vừa là thư mục")
    roots = {path.split("/", 1)[0] for path in files}
    if len(roots) == 1 and all("/" in path for path in files):
        return {path.split("/", 1)[1]: data for path, data in files.items()}
    return dict(files)


def load_test_group(files: Mapping[str, bytes], kind: GroupKind) -> GroupFiles:
    sources: dict[str, bytes] = {}
    cases: dict[str, dict[str, bytes]] = {}
    for path, data in files.items():
        match path.split("/"):
            case ["src", name] if kind == "driver":
                sources[name] = data
            case ["cases", case_name, name]:
                cases.setdefault(case_name, {})[name] = data
            case ["cases", case_name, _, *_]:
                raise LayoutError(f"cases/{case_name}: không nhận thư mục con")
            case _:
                raise LayoutError(f"{path}: không thuộc bố cục của nhóm {kind}")
    if kind == "driver" and not sources:
        raise LayoutError("src: nhóm driver cần ít nhất một file nguồn")
    if not 1 <= len(cases) <= MAX_GROUP_CASES:
        raise LayoutError(f"cases: cần 1 đến {MAX_GROUP_CASES} case, có {len(cases)}")
    return GroupFiles(
        sources=sources,
        cases=tuple(_load_case(name, cases[name], kind) for name in sorted(cases)),
    )


def _load_case(name: str, files: Mapping[str, bytes], kind: GroupKind) -> TestCaseSpec:
    where = f"cases/{name}"
    if not _CASE_NAME.fullmatch(name):
        raise LayoutError(f"{where}: tên case chỉ gồm chữ không dấu, số, . _ - (tối đa 64 ký tự)")
    if "expected" not in files:
        raise LayoutError(f"{where}: thiếu expected")
    if len(files["expected"]) > MAX_EXPECTED_BYTES:
        raise LayoutError(f"{where}: expected lớn quá {MAX_EXPECTED_BYTES} byte")
    if kind == "driver" and "args" in files:
        raise LayoutError(f"{where}: nhóm driver không nhận args")
    inputs = {key: data for key, data in files.items() if key.startswith("input")}
    if unknown := sorted(files.keys() - inputs.keys() - {"expected", "args", "exit_code"}):
        raise LayoutError(f"{where}: file không được nhận: {', '.join(unknown)}")
    stdin = inputs.pop("input", None)
    return TestCaseSpec(
        name=name,
        args=_parse_args(files.get("args", b""), where),
        stdin=stdin,
        inputs=inputs,
        expected=files["expected"],
        exit_code=_parse_exit_code(files.get("exit_code", b"0"), where),
    )


def _parse_args(data: bytes, where: str) -> tuple[str, ...]:
    if len(data) > MAX_ARGS_BYTES:
        raise LayoutError(f"{where}: args dài quá {MAX_ARGS_BYTES} byte")
    try:
        line = _FINAL_NEWLINE.sub("", data.decode("utf-8"))
        if any(char in line for char in "\n\r\0\\"):
            raise LayoutError(f"{where}: args phải nằm trên một dòng, không chứa \\ hay NUL")
        args = shlex.split(line)
    except ValueError as exc:
        raise LayoutError(f"{where}: args không đọc được (UTF-8, dấu nháy phải đóng)") from exc
    if len(args) > MAX_ARGS:
        raise LayoutError(f"{where}: args có quá {MAX_ARGS} đối số")
    return tuple(args)


def _parse_exit_code(data: bytes, where: str) -> int:
    if not _EXIT_CODE.fullmatch(data) or int(data) > MAX_EXIT_CODE:
        raise LayoutError(f"{where}: exit_code phải là số nguyên 0 đến {MAX_EXIT_CODE}")
    return int(data)
