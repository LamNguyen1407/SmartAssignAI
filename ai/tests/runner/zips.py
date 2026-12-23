"""Dựng zip trong bộ nhớ cho test, kể cả zip hỏng hoặc cố ý sai."""

import io
import struct
import zipfile
from collections.abc import Collection, Mapping

_CENTRAL_SIGNATURE = b"PK\x01\x02"
_CENTRAL_FLAGS_OFFSET = 8
_CENTRAL_FILE_SIZE_OFFSET = 24


def make_zip(
    entries: Mapping[str, bytes],
    *,
    symlinks: Collection[str] = (),
    method: int = zipfile.ZIP_DEFLATED,
) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, data in entries.items():
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = (0o120777 if name in symlinks else 0o100644) << 16
            archive.writestr(info, data, compress_type=method)
    return buffer.getvalue()


def patch_central_sizes(data: bytes, name: str, size: int) -> bytes:
    return _patch_central(data, name, _CENTRAL_FILE_SIZE_OFFSET, struct.pack("<L", size))


def set_encrypted_flag(data: bytes, name: str) -> bytes:
    return _patch_central(data, name, _CENTRAL_FLAGS_OFFSET, struct.pack("<H", 0x1))


def _patch_central(data: bytes, name: str, offset: int, value: bytes) -> bytes:
    name_at = data.rindex(name.encode())
    header = data.rindex(_CENTRAL_SIGNATURE, 0, name_at)
    start = header + offset
    return data[:start] + value + data[start + len(value) :]
