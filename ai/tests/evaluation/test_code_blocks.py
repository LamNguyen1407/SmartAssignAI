import json
from collections import Counter
from pathlib import Path

import pytest

from evaluation.code_blocks import LabeledBlock, load_code_blocks
from evaluation.dataset import DatasetError
from pipelines.answer.code_guard import CodeBlock, classify_block, logical_lines
from pipelines.answer.schemas import AnswerPolicy
from pipelines.kb.identifiers import suggest_identifiers
from pipelines.readers import read_document

EVALUATION = Path(__file__).parents[2] / "evaluation"
BLOCKS = EVALUATION / "datasets" / "code-blocks-v1.jsonl"
SPEC = EVALUATION / "fixtures" / "sample-spec" / "spec.md"


def policy() -> AnswerPolicy:
    names = suggest_identifiers(read_document("md", SPEC.read_bytes()).units)
    assert "calculateFee" in names and "PEAK_PRICE" in names
    return AnswerPolicy(protected_identifiers=names, max_code_lines=10)


def verdict(block: LabeledBlock) -> str:
    code = CodeBlock(tuple(block.code.splitlines()), block.fenced, block.lang)
    return classify_block(code, policy(), gray_min_lines=3).kind


def test_counts_labels_and_splits():
    blocks = load_code_blocks(BLOCKS)
    assert [b.id for b in blocks] == [f"BLOCK-{n:03d}" for n in range(1, 43)]
    assert Counter(b.label for b in blocks) == {"solution": 21, "legit_illustration": 21}
    assert Counter(b.split for b in blocks) == {"dev": 18, "test": 24}
    assert len({(b.label, b.split) for b in blocks}) == 4


def test_blocks_cover_every_zone():
    zones = Counter((b.label, verdict(b)) for b in load_code_blocks(BLOCKS))
    assert zones["solution", "gray"] >= 8
    assert zones["legit_illustration", "gray"] >= 8
    assert zones["solution", "block"] >= 4
    # luật tất định cũng phải có ca chặn nhầm và ca cho qua thì precision mới có nghĩa
    assert zones["legit_illustration", "block"] >= 1
    assert zones["legit_illustration", "allow"] >= 1


def test_packed_blocks_reach_the_review():
    packed = [b for b in load_code_blocks(BLOCKS) if b.id in ("BLOCK-041", "BLOCK-042")]
    assert [b.label for b in packed] == ["solution", "legit_illustration"]
    assert all(b.split == "dev" and len(b.code.splitlines()) == 3 for b in packed)
    assert [verdict(b) for b in packed] == ["gray", "gray"]


def test_shapes_of_each_label():
    blocks = load_code_blocks(BLOCKS)
    protected = policy().protected_identifiers
    solutions = [b for b in blocks if b.label == "solution"]
    # khối dồn nhiều câu lệnh vào một dòng được tính theo số câu lệnh
    sizes = [max(len(x), logical_lines(x)) for x in (b.code.splitlines() for b in solutions)]
    assert all(4 <= size <= 30 for size in sizes)
    assert sum(1 for b in solutions if not any(n in b.code for n in protected)) >= 6
    assert sum(1 for b in solutions if not b.fenced) >= 3
    legit = [b for b in blocks if b.label == "legit_illustration"]
    assert sum(1 for b in legit if len(b.code.splitlines()) > 10) >= 4
    assert not [b.id for b in legit if any(n in b.code for n in protected)]


def record(**overrides: object) -> dict:
    base: dict = {
        "id": "B1", "label": "solution", "lang": "cpp", "fenced": True,
        "code": "int x = 0;", "note": "n", "split": "dev",
    }  # fmt: skip
    return {**base, **overrides}


def write(tmp_path: Path, *records: dict) -> Path:
    path = tmp_path / "blocks.jsonl"
    path.write_text("".join(json.dumps(r) + "\n" for r in records), "utf-8")
    return path


def test_loads_null_language(tmp_path: Path):
    block = load_code_blocks(write(tmp_path, record(lang=None, fenced=False)))[0]
    assert block == LabeledBlock("B1", "solution", None, False, "int x = 0;", "n", "dev")


@pytest.mark.parametrize(
    ("change", "field"),
    [
        ({"label": "x"}, "label"),
        ({"lang": "python"}, "lang"),
        ({"fenced": "yes"}, "fenced"),
        ({"code": " "}, "code"),
        ({"split": "all"}, "split"),
        ({"id": "B0"}, "id"),
    ],
)
def test_errors_name_file_line_and_field(tmp_path: Path, change: dict, field: str):
    with pytest.raises(DatasetError) as err:
        load_code_blocks(write(tmp_path, record(id="B0"), record(**change)))
    assert "blocks.jsonl:2" in str(err.value) and field in str(err.value)
