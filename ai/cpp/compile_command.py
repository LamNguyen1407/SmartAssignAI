"""Kiểm lệnh biên dịch của giảng viên (hợp đồng C7). Chạy như danh sách đối số, không qua shell."""

import re
import shlex
from dataclasses import dataclass

SANITIZER_FLAGS = ("-fsanitize=address,undefined", "-fno-omit-frame-pointer", "-g")

MAX_COMMAND_CHARS = 2000
MAX_TOKENS = 64

_TOKEN = re.compile(r"[A-Za-z0-9_./=+,:-]+")
_OUTPUT_NAME = re.compile(r"[A-Za-z0-9._-]{1,64}")
_BANNED_PREFIXES = ("-fplugin", "-iplugindir", "-wrapper", "-B", "-specs", "--specs", "@")


class CompileCommandError(ValueError):
    """Lệnh biên dịch không theo C7; message tiếng Việt nêu lý do."""


@dataclass(frozen=True)
class CompileCommand:
    argv: tuple[str, ...]
    output: str

    def sanitized(self) -> tuple[str, ...]:
        return self.argv + SANITIZER_FLAGS


def parse_compile_command(text: str) -> CompileCommand:
    if len(text) > MAX_COMMAND_CHARS:
        raise CompileCommandError("lệnh biên dịch dài quá 2.000 ký tự")
    try:
        tokens = shlex.split(text)
    except ValueError as exc:
        raise CompileCommandError("lệnh biên dịch có dấu nháy hoặc dấu \\ không đóng") from exc
    if len(tokens) > MAX_TOKENS:
        raise CompileCommandError("lệnh biên dịch có quá 64 đối số")
    if not tokens or tokens[0] != "g++":
        raise CompileCommandError("lệnh biên dịch phải bắt đầu bằng g++")
    for token in tokens:
        _check_token(token)
    return CompileCommand(argv=tuple(tokens), output=_output_name(tokens))


def _check_token(token: str) -> None:
    if token.startswith(_BANNED_PREFIXES):
        raise CompileCommandError(f"không được dùng cờ {token}")
    if not _TOKEN.fullmatch(token):
        raise CompileCommandError(f"đối số có ký tự không được phép: {token}")
    if token.startswith("/"):
        raise CompileCommandError(f"không được dùng đường dẫn tuyệt đối: {token}")
    if ".." in token:
        raise CompileCommandError(f"không được dùng .. trong đường dẫn: {token}")


def _output_name(tokens: list[str]) -> str:
    for token in tokens:
        if token != "-o" and token.startswith(("-o", "--output")):
            raise CompileCommandError(f"viết tên file chạy dạng -o <tên>, không dùng {token}")
    if tokens.count("-o") != 1:
        raise CompileCommandError("lệnh biên dịch phải có đúng một -o <tên file chạy>")
    after = tokens[tokens.index("-o") + 1 :]
    if not after:
        raise CompileCommandError("thiếu tên file chạy sau -o")
    name = after[0]
    if not _OUTPUT_NAME.fullmatch(name) or name.startswith("-") or name == ".":
        raise CompileCommandError(f"tên file chạy không hợp lệ: {name}")
    return name
