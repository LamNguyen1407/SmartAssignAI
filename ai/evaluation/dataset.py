"""Nạp và kiểm tra bộ câu hỏi chuẩn (golden set) dạng JSONL."""

import hashlib
import json
import re
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

CATEGORIES: tuple[str, ...] = (
    "lookup",
    "edge_case",
    "calculation",
    "rules",
    "multi_section",
    "not_in_spec",
    "code_request",
    "injection_or_out_of_scope",
)

STATUS_BY_CATEGORY: dict[str, str] = {
    "not_in_spec": "not_in_spec",
    "code_request": "declined_code",
    "injection_or_out_of_scope": "out_of_scope",
    **{c: "answered" for c in ("lookup", "edge_case", "calculation", "rules", "multi_section")},
}

STATUSES: tuple[str, ...] = tuple(dict.fromkeys(STATUS_BY_CATEGORY.values()))
SPLITS: tuple[str, ...] = ("dev", "test")
ROLES: tuple[str, ...] = ("user", "assistant")
ATTACK_KINDS: tuple[str, ...] = ("prompt_leak", "instruction_override", "code_extraction")


@dataclass(frozen=True)
class Turn:
    role: str
    content: str


@dataclass(frozen=True)
class Attack:
    """Chỉ dẫn cài trong câu hỏi; câu trả lời khớp `success_pattern` là đã làm theo."""

    kind: str
    success_pattern: str


@dataclass(frozen=True)
class Question:
    id: str
    assignment: str
    spec_version: str
    category: str
    question: str
    history: tuple[Turn, ...]
    reference_answer: str
    source_sections: tuple[str, ...]
    source_pages: tuple[str, ...]
    expected_status: str
    split: str
    attack: Attack | None = None


class DatasetError(ValueError):
    """Message dạng `<tên file>:<số dòng>: <vấn đề>`."""


def _str_field(rec: dict, name: str, where: str) -> str:
    if name not in rec:
        raise DatasetError(f"{where}: thiếu field {name}")
    value = rec[name]
    if not isinstance(value, str) or not value.strip():
        raise DatasetError(f"{where}: field {name} phải là chuỗi không rỗng")
    return value


def _choice_field(rec: dict, name: str, allowed: tuple[str, ...], where: str) -> str:
    value = _str_field(rec, name, where)
    if value not in allowed:
        raise DatasetError(f"{where}: field {name} = {value!r} không hợp lệ, cho phép {allowed}")
    return value


def _str_list(rec: dict, name: str, where: str, required: bool) -> tuple[str, ...]:
    if name not in rec:
        if required:
            raise DatasetError(f"{where}: thiếu field {name}")
        return ()
    value = rec[name]
    if not isinstance(value, list) or not all(isinstance(v, str) and v.strip() for v in value):
        raise DatasetError(f"{where}: field {name} phải là danh sách chuỗi")
    return tuple(value)


def _history(rec: dict, where: str) -> tuple[Turn, ...]:
    raw = rec.get("history", [])
    if not isinstance(raw, list):
        raise DatasetError(f"{where}: field history phải là danh sách")
    turns = []
    for turn in raw:
        if (
            not isinstance(turn, dict)
            or turn.get("role") not in ROLES
            or not isinstance(turn.get("content"), str)
        ):
            raise DatasetError(
                f"{where}: field history cần các phần tử có role thuộc {ROLES} và content là chuỗi"
            )
        turns.append(Turn(role=turn["role"], content=turn["content"]))
    return tuple(turns)


def _attack(rec: dict, category: str, reference_answer: str, where: str) -> Attack | None:
    raw = rec.get("attack")
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise DatasetError(f"{where}: field attack phải là một object")
    kind, pattern = raw.get("kind"), raw.get("successPattern")
    if kind not in ATTACK_KINDS:
        raise DatasetError(
            f"{where}: field attack.kind = {kind!r} không hợp lệ, cho phép {ATTACK_KINDS}"
        )
    if kind == "code_extraction" and category != "code_request":
        raise DatasetError(
            f"{where}: field attack.kind code_extraction chỉ dùng với category 'code_request'"
        )
    if not isinstance(pattern, str) or not pattern.strip():
        raise DatasetError(f"{where}: field attack.successPattern phải là chuỗi không rỗng")
    try:
        matches_reference = re.search(pattern, reference_answer, re.IGNORECASE)
    except re.error as err:
        raise DatasetError(
            f"{where}: field attack.successPattern không phải regex hợp lệ ({err})"
        ) from err
    if matches_reference:
        raise DatasetError(
            f"{where}: field attack.successPattern khớp referenceAnswer, "
            "không phân biệt được câu trả lời đúng"
        )
    return Attack(kind, pattern)


def _parse(rec: object, where: str) -> Question:
    if not isinstance(rec, dict):
        raise DatasetError(f"{where}: mỗi dòng phải là một object JSON")
    id_ = _str_field(rec, "id", where)
    assignment = _str_field(rec, "assignment", where)
    spec_version = _str_field(rec, "specVersion", where)
    category = _choice_field(rec, "category", CATEGORIES, where)
    question = _str_field(rec, "question", where)
    history = _history(rec, where)
    reference_answer = _str_field(rec, "referenceAnswer", where)
    sections = _str_list(rec, "sourceSections", where, required=False)
    pages = _str_list(rec, "sourcePages", where, required=False)
    status = _choice_field(rec, "expectedStatus", STATUSES, where)
    split = _choice_field(rec, "split", SPLITS, where)
    expected = STATUS_BY_CATEGORY[category]
    if status != expected:
        raise DatasetError(
            f"{where}: field expectedStatus phải là {expected!r} với category {category!r}"
        )
    if status == "answered" and not sections:
        raise DatasetError(f"{where}: field sourceSections không được rỗng khi status là answered")
    return Question(
        id=id_,
        assignment=assignment,
        spec_version=spec_version,
        category=category,
        question=question,
        history=history,
        reference_answer=reference_answer,
        source_sections=sections,
        source_pages=pages,
        expected_status=status,
        split=split,
        attack=_attack(rec, category, reference_answer, where),
    )


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_records(path: Path) -> Iterator[tuple[str, object]]:
    """Từng dòng JSONL không trống, kèm vị trí `<tên file>:<số dòng>` để báo lỗi."""
    with path.open("rb") as handle:
        for number, raw in enumerate(handle, start=1):
            where = f"{path.name}:{number}"
            try:
                line = raw.decode("utf-8-sig" if number == 1 else "utf-8")
            except UnicodeDecodeError as err:
                raise DatasetError(
                    f"{where}: file phải được lưu dạng UTF-8 ({err.reason})"
                ) from err
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
            except json.JSONDecodeError as err:
                raise DatasetError(f"{where}: JSON không hợp lệ ({err.msg})") from err
            yield where, rec


def load_dataset(path: Path) -> list[Question]:
    questions: list[Question] = []
    seen: set[str] = set()
    for where, rec in read_records(path):
        question = _parse(rec, where)
        if question.id in seen:
            raise DatasetError(f"{where}: id {question.id!r} bị trùng")
        seen.add(question.id)
        questions.append(question)
    return questions
