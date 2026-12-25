"""`deploy/scripts/export-db.sh`: chạy script thật trong thư mục tạm với `mongodump` giả trên PATH."""

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

SCRIPT = Path(__file__).parents[3] / "deploy" / "scripts" / "export-db.sh"
URI = "mongodb+srv://u:pw-secret@h/db"

FAKE_MONGODUMP = """#!/bin/bash
umask 022
printf '%s\\n' "$@" > '{root}/argv'
env > '{root}/env'
while [ $# -gt 0 ]; do
  case "$1" in
    --config) config=$2; shift ;;
    --archive=*) archive=${1#--archive=} ;;
  esac
  shift
done
cp "$config" '{root}/config'
echo "$config" > '{root}/config.path'
ls -l "$config" > '{root}/config.mode'
printf 'half' > "$archive"
[ "$MONGODUMP_CODE" = 0 ] || { echo 'Failed: connection reset' >&2; exit "$MONGODUMP_CODE"; }
printf ' whole' >> "$archive"
"""


class Host:
    def __init__(self, tmp: Path) -> None:
        self.root = tmp / "fake"
        self.home = tmp / "deploy"
        (self.root / "bin").mkdir(parents=True)
        (self.home / "scripts").mkdir(parents=True)
        shutil.copy(SCRIPT, self.home / "scripts" / SCRIPT.name)
        program = self.root / "bin" / "mongodump"
        program.write_text(FAKE_MONGODUMP.replace("{root}", str(self.root)))
        program.chmod(0o755)

    def export(self, uri: str | None = URI, code: int = 0) -> subprocess.CompletedProcess[str]:
        env = {
            "PATH": f"{self.root / 'bin'}:{os.environ['PATH']}",
            "HOME": str(self.home),
            "MONGODUMP_CODE": str(code),
        }
        if uri is not None:
            env["MONGODB_EXPORT_URI"] = uri
        return subprocess.run(
            [str(self.home / "scripts" / SCRIPT.name)],
            check=False,
            env=env,
            cwd="/",
            capture_output=True,
            text=True,
            timeout=30,
        )

    def seen(self, name: str) -> str:
        return (self.root / name).read_text()

    def files(self) -> list[Path]:
        return sorted(self.home.glob("backups/*"))


@pytest.fixture
def host(tmp_path: Path) -> Host:
    return Host(tmp_path)


def test_export_keeps_uri_out_of_argv_and_output(host: Host) -> None:
    result = host.export()
    assert result.returncode == 0, result.stderr
    for text in (host.seen("argv"), host.seen("env"), result.stdout, result.stderr):
        assert "pw-secret" not in text
    assert host.seen("config.mode").startswith("-rw-------")
    assert not Path(host.seen("config.path").strip()).exists()


@pytest.mark.parametrize("uri", [URI, "mongodb://u:it's%22x@h/?a=b&c=d", "mongodb://u:a#b: c\\d@h"])
def test_mongodump_reads_the_same_uri(host: Host, uri: str) -> None:
    assert host.export(uri).returncode == 0
    assert yaml.safe_load(host.seen("config")) == {"uri": uri}


def test_archive_is_private(host: Host) -> None:
    result = host.export()
    [archive] = host.files()
    assert re.fullmatch(r"\d{8}T\d{6}Z\.archive\.gz", archive.name)
    assert archive.read_text() == "half whole"
    assert archive.stat().st_mode & 0o777 == 0o600
    assert archive.parent.stat().st_mode & 0o777 == 0o700
    assert f"backups/{archive.name}" in result.stdout


def test_missing_uri_exits_2(host: Host) -> None:
    result = host.export(uri=None)
    assert result.returncode == 2 and "MONGODB_EXPORT_URI" in result.stderr
    assert host.files() == []


def test_a_failed_export_leaves_nothing_that_looks_whole(host: Host) -> None:
    result = host.export(code=3)
    assert result.returncode != 0
    assert host.files() == []
    assert not Path(host.seen("config.path").strip()).exists()
    assert "backups/" not in result.stdout


def test_a_failed_export_keeps_the_earlier_one(host: Host) -> None:
    assert host.export().returncode == 0
    before = host.files()
    assert host.export(code=3).returncode != 0
    assert host.files() == before
