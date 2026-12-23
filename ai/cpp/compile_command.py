"""Kiểm lệnh biên dịch của giảng viên (hợp đồng C7). Chạy như danh sách đối số, không qua shell."""

import re
import shlex
from dataclasses import dataclass

SANITIZER_FLAGS = ("-fsanitize=address,undefined", "-fno-omit-frame-pointer", "-g")
# UBSan không theo `log_path` khi đi cùng ASan; biến lỗi thành signal thì ASan ghi vào báo cáo.
TRAP_FLAG = "-fsanitize-undefined-trap-on-error"

MAX_COMMAND_CHARS = 2000
MAX_TOKENS = 64

_TOKEN = re.compile(r"[A-Za-z0-9_./=+,:-]+")
_OUTPUT_NAME = re.compile(r"[A-Za-z0-9._-]{1,64}")
# Token bắt đầu bằng `-` (ngoài cặp `-o <tên>`) phải khớp trọn một mẫu; đúng các mẫu của C7,
# cùng danh sách với `backend/src/modules/check-config/compile-command.ts`.
_ALLOWED_OPTIONS = tuple(
    re.compile(pattern)
    for pattern in (
        r"-std=(c|gnu)\+\+[0-9a-z]{2}",
        r"-O[0-3sg]?",
        r"-g[0-3]?",
        r"-w",
        r"-W[A-Za-z][A-Za-z0-9=+-]*",
        r"-pedantic(-errors)?",
        r"-pthread",
        r"-D[A-Za-z_][A-Za-z0-9_]*(=[A-Za-z0-9_.+-]*)?",
        r"-I[A-Za-z0-9_.][A-Za-z0-9_./-]*",
        r"-l[A-Za-z0-9_+-]+",
        r"-fno-elide-constructors",
        r"-fno-exceptions",
        r"-fno-rtti",
        r"-fpermissive",
    )
)


class CompileCommandError(ValueError):
    """Lệnh biên dịch không theo C7; message tiếng Việt nêu lý do."""


@dataclass(frozen=True)
class CompileCommand:
    argv: tuple[str, ...]
    output: str

    def sanitized(self, *, trap: bool = False) -> tuple[str, ...]:
        return self.argv + SANITIZER_FLAGS + ((TRAP_FLAG,) if trap else ())


def parse_compile_command(text: str) -> CompileCommand:
    if len(text) > MAX_COMMAND_CHARS:
        raise CompileCommandError("lệnh biên dịch dài quá 2.000 ký tự")
    if "\\" in text:
        raise CompileCommandError("lệnh biên dịch không được chứa dấu \\")
    try:
        tokens = shlex.split(text)
    except ValueError as exc:
        raise CompileCommandError("lệnh biên dịch có dấu nháy không đóng") from exc
    if len(tokens) > MAX_TOKENS:
        raise CompileCommandError("lệnh biên dịch có quá 64 đối số")
    if not tokens or tokens[0] != "g++":
        raise CompileCommandError("lệnh biên dịch phải bắt đầu bằng g++")
    for token in tokens:
        _check_token(token)
    return CompileCommand(argv=tuple(tokens), output=_output_name(tokens))


def _check_token(token: str) -> None:
    if not _TOKEN.fullmatch(token):
        raise CompileCommandError(f"đối số có ký tự không được phép: {token}")
    if token.startswith("/"):
        raise CompileCommandError(f"không được dùng đường dẫn tuyệt đối: {token}")
    if ".." in token:
        raise CompileCommandError(f"không được dùng .. trong đường dẫn: {token}")
    if (
        token.startswith("-")
        and token != "-o"
        and not any(pattern.fullmatch(token) for pattern in _ALLOWED_OPTIONS)
    ):
        raise CompileCommandError(f"tuỳ chọn {token} không nằm trong danh sách cho phép")


def _output_name(tokens: list[str]) -> str:
    if tokens.count("-o") != 1:
        raise CompileCommandError("lệnh biên dịch phải có đúng một -o <tên file chạy>")
    after = tokens[tokens.index("-o") + 1 :]
    if not after:
        raise CompileCommandError("thiếu tên file chạy sau -o")
    name = after[0]
    if not _OUTPUT_NAME.fullmatch(name) or name.startswith("-") or name == ".":
        raise CompileCommandError(f"tên file chạy không hợp lệ: {name}")
    return name
