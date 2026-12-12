"""Gợi ý `protectedIdentifiers` từ khối code C/C++ của chính đề (B11)."""

import re
from collections.abc import Sequence

from pipelines.readers import Unit
from pipelines.readers.markdown import _fence_states

_TYPE_TOKEN = r"[A-Za-z_][\w:]*(?:<[^<>()]*>)?"
_FUNCTION = re.compile(rf"^\s*(?:{_TYPE_TOKEN}[\s*&]+)+([A-Za-z_]\w*)\s*\(")
_CONST = re.compile(r"^\s*const\s+(?:[\w:]+(?:<[^<>()]*>)?[\s*&]+)+([A-Za-z_]\w*)\s*(?:=|;)")
_DEFINE = re.compile(r"^\s*#\s*define\s+([A-Za-z_]\w*)")
_GUARD = re.compile(r"^[A-Z0-9_]+_H(?:PP)?$")
_SKIP = {
    "main", "if", "else", "for", "while", "switch", "return", "do", "case", "sizeof", "catch",
    "new", "delete", "throw", "using", "namespace", "typedef", "struct", "class", "include",
    "cout", "cin", "cerr", "endl", "string", "vector", "printf", "scanf", "ifstream",
    "ofstream", "getline",
}  # fmt: skip
_STATEMENT_START = {"return", "else", "delete", "throw", "case", "goto", "using", "typedef"}
# K7: form xác nhận chỉ nhận tên ASCII tối đa 64 ký tự và tối đa 200 tên
_ACCEPTED = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,63}")
MAX_SUGGESTIONS = 200


def suggest_identifiers(units: Sequence[Unit]) -> list[str]:
    found: dict[str, None] = {}
    for unit in units:
        lines = unit.text.split("\n")
        in_fence = _fence_states(lines)
        for i, line in enumerate(lines):
            if not in_fence[i] or line.strip().startswith(("```", "~~~")):
                continue
            name = _identifier(line)
            if name and name not in _SKIP and _ACCEPTED.fullmatch(name):
                found.setdefault(name)
    return list(found)[:MAX_SUGGESTIONS]


def _identifier(line: str) -> str | None:
    match = _DEFINE.match(line)
    if match:
        return None if _GUARD.match(match.group(1)) else match.group(1)
    if line.lstrip().startswith("#"):
        return None
    match = _CONST.match(line)
    if match:
        return match.group(1)
    match = _FUNCTION.match(line)
    if match and line.split()[0] not in _STATEMENT_START:
        return match.group(1)
    return None
