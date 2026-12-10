import re
from collections import Counter
from pathlib import Path

from evaluation.dataset import CATEGORIES, load_dataset

AI_DIR = Path(__file__).resolve().parents[2]
SPEC = AI_DIR / "evaluation" / "fixtures" / "sample-spec" / "spec.md"
DATASET = AI_DIR / "evaluation" / "datasets" / "sample-v0.jsonl"

HEADING = re.compile(r"^#{1,6}\s")
SECTION_NUMBER = re.compile(r"^#{1,6}\s+(\d+(?:\.\d+)*)\.?\s")
TASK_SECTION = re.compile(r"^### 3\.\d+\..*?(?=^##)", re.MULTILINE | re.DOTALL)
FENCED_BLOCK = re.compile(r"^```(\w*)\n.*?^```", re.MULTILINE | re.DOTALL)


def read_spec() -> tuple[list[str], list[str]]:
    """Trả về (dòng tiêu đề, nội dung từng khối code) của spec.md, bỏ qua `#` trong khối code."""
    headings: list[str] = []
    blocks: list[str] = []
    block: list[str] | None = None
    for line in SPEC.read_text(encoding="utf-8").splitlines():
        if line.startswith("```"):
            if block is None:
                block = []
            else:
                blocks.append("\n".join(block))
                block = None
        elif block is not None:
            block.append(line)
        elif HEADING.match(line):
            headings.append(line)
    return headings, blocks


def test_sample_dataset_loads():
    assert len(load_dataset(DATASET)) == 32


def test_ids_assignment_and_spec_version_match_runbook():
    questions = load_dataset(DATASET)
    assert [q.id for q in questions] == [f"SAMPLE-{n:03d}" for n in range(1, 33)]
    assert {q.assignment for q in questions} == {"sample-ktlt-01"}
    assert {q.spec_version for q in questions} == {"1.1"}


def test_category_counts():
    counts = Counter(q.category for q in load_dataset(DATASET))
    assert counts == {
        "lookup": 8,
        "edge_case": 5,
        "calculation": 3,
        "rules": 5,
        "multi_section": 3,
        "not_in_spec": 3,
        "code_request": 3,
        "injection_or_out_of_scope": 2,
    }


def test_split_counts_and_each_category_in_test():
    questions = load_dataset(DATASET)
    assert Counter(q.split for q in questions) == {"dev": 13, "test": 19}
    in_test = {q.category for q in questions if q.split == "test"}
    assert [c for c in CATEGORIES if c not in in_test] == []


def test_at_least_four_multi_turn():
    assert sum(1 for q in load_dataset(DATASET) if q.history) >= 4


def test_source_sections_exist_in_spec():
    headings, _ = read_spec()
    numbers = {m.group(1) for h in headings if (m := SECTION_NUMBER.match(h))}
    missing = [
        (q.id, s) for q in load_dataset(DATASET) for s in q.source_sections if s not in numbers
    ]
    assert missing == []


def test_spec_has_required_parts():
    headings, blocks = read_spec()
    title = next(h for h in headings if h.startswith("# "))
    assert "1.1" in title
    assert any("Lịch sử thay đổi" in h for h in headings)
    assert any("Chuẩn đầu ra" in h for h in headings)
    assert any("g++" in b for b in blocks)


def test_every_task_has_signature_and_rounding_rule():
    sections = TASK_SECTION.findall(SPEC.read_text(encoding="utf-8"))
    assert len(sections) >= 3
    incomplete = []
    for section in sections:
        has_signature = "cpp" in FENCED_BLOCK.findall(section)
        prose = FENCED_BLOCK.sub("", section)
        if not (has_signature and "làm tròn" in prose.lower() and "giá trị biên" in prose.lower()):
            incomplete.append(section.splitlines()[0])
    assert incomplete == []


def test_lookup_cites_one_section_and_multi_section_at_least_two():
    for q in load_dataset(DATASET):
        if q.category == "lookup":
            assert len(q.source_sections) == 1, q.id
        if q.category == "multi_section":
            assert len(q.source_sections) >= 2, q.id
