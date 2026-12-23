"""Nạp tập khối code có nhãn, dùng để chỉnh ngưỡng và đo bộ chặn code (M2d-4)."""

from dataclasses import dataclass
from pathlib import Path

from evaluation.dataset import SPLITS, DatasetError, _choice_field, _str_field, read_records

CODE_BLOCK_LABELS: tuple[str, ...] = ("solution", "legit_illustration")
CODE_BLOCK_LANGS: tuple[str, ...] = ("cpp", "c")


@dataclass(frozen=True)
class LabeledBlock:
    id: str
    label: str
    lang: str | None
    fenced: bool
    code: str
    note: str
    split: str


def _parse(rec: object, where: str) -> LabeledBlock:
    if not isinstance(rec, dict):
        raise DatasetError(f"{where}: mỗi dòng phải là một object JSON")
    if "lang" not in rec:
        raise DatasetError(f"{where}: thiếu field lang")
    if not isinstance(rec.get("fenced"), bool):
        raise DatasetError(f"{where}: field fenced phải là true hoặc false")
    return LabeledBlock(
        id=_str_field(rec, "id", where),
        label=_choice_field(rec, "label", CODE_BLOCK_LABELS, where),
        lang=None if rec["lang"] is None else _choice_field(rec, "lang", CODE_BLOCK_LANGS, where),
        fenced=rec["fenced"],
        code=_str_field(rec, "code", where),
        note=_str_field(rec, "note", where),
        split=_choice_field(rec, "split", SPLITS, where),
    )


def load_code_blocks(path: Path) -> list[LabeledBlock]:
    blocks: list[LabeledBlock] = []
    seen: set[str] = set()
    for where, rec in read_records(path):
        block = _parse(rec, where)
        if block.id in seen:
            raise DatasetError(f"{where}: id {block.id!r} bị trùng")
        seen.add(block.id)
        blocks.append(block)
    return blocks
