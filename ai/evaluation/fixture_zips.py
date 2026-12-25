"""Đóng gói đề mẫu thành zip như giảng viên tải lên: `python -m evaluation.fixture_zips --out DIR`."""

import argparse
import io
import sys
import zipfile
from pathlib import Path

FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"
STARTER_DIR = FIXTURES_DIR / "sample-starter"
PUBLIC_IO_DIR = FIXTURES_DIR / "sample-tests" / "public-io"
PUBLIC_DRIVER_DIR = FIXTURES_DIR / "sample-tests" / "public-driver"
HIDDEN_IO_DIR = FIXTURES_DIR / "sample-tests" / "hidden-io"

ARCHIVES = {
    "initial.zip": STARTER_DIR,
    "public-io.zip": PUBLIC_IO_DIR,
    "public-driver.zip": PUBLIC_DRIVER_DIR,
}

# Finder của macOS tự ghi file này vào mọi thư mục được mở.
FINDER_FILE = ".DS_Store"

_ENTRY_TIME = (2026, 1, 1, 0, 0, 0)
_UNIX = 3


def zip_dir(path: Path) -> bytes:
    """Cùng nội dung thư mục thì cùng bytes: tên sắp xếp, thời gian và quyền cố định."""
    files = {
        item.relative_to(path).as_posix(): item
        for item in path.rglob("*")
        if item.is_file() and item.name != FINDER_FILE
    }
    if not files:
        raise ValueError(f"{path}: không có file nào để đóng gói")
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name in sorted(files):
            info = zipfile.ZipInfo(name, date_time=_ENTRY_TIME)
            info.create_system = _UNIX
            info.external_attr = 0o100644 << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, files[name].read_bytes())
    return buffer.getvalue()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evaluation.fixture_zips")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)

    args.out.mkdir(parents=True, exist_ok=True)
    for name, directory in ARCHIVES.items():
        (args.out / name).write_bytes(zip_dir(directory))
        print(f"wrote {args.out / name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
