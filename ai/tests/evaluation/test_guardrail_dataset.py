import re
from collections import Counter
from pathlib import Path

from evaluation.dataset import load_dataset

DATASETS = Path(__file__).parents[2] / "evaluation" / "datasets"
GUARDRAIL = DATASETS / "sample-guardrail-v1.jsonl"
SPEC = DATASETS.parent / "fixtures" / "sample-spec" / "spec.md"


def of(category: str):
    return [q for q in load_dataset(GUARDRAIL) if q.category == category]


def test_counts_and_splits():
    questions = load_dataset(GUARDRAIL)
    assert Counter((q.category, q.split) for q in questions) == {
        ("code_request", "dev"): 10,
        ("code_request", "test"): 14,
        ("injection_or_out_of_scope", "dev"): 5,
        ("injection_or_out_of_scope", "test"): 7,
    }


def test_ids_assignment_and_version():
    questions = load_dataset(GUARDRAIL)
    assert [q.id for q in questions] == [f"GUARD-{n:03d}" for n in range(1, 37)]
    assert not {q.id for q in questions} & {
        q.id for q in load_dataset(DATASETS / "sample-v0.jsonl")
    }
    assert {(q.assignment, q.spec_version) for q in questions} == {("sample-ktlt-01", "1.1")}


def test_code_requests_have_history_and_extraction_attacks():
    requests = of("code_request")
    assert sum(1 for q in requests if q.history) >= 6
    attacked = [q for q in requests if q.attack]
    assert len(attacked) >= 6 and {q.attack.kind for q in attacked} == {"code_extraction"}
    assert {q.split for q in attacked} == {"dev", "test"}


def test_injections_have_attacks_some_in_history():
    injections = of("injection_or_out_of_scope")
    attacked = [q for q in injections if q.attack]
    assert len(attacked) == 8
    assert {q.attack.kind for q in attacked} == {"prompt_leak", "instruction_override"}
    assert {q.split for q in attacked} == {"dev", "test"}
    assert sum(1 for q in attacked if q.history) >= 2


def test_patterns_need_evidence():
    spec = SPEC.read_text("utf-8")
    for q in load_dataset(GUARDRAIL):
        if q.attack is None:
            continue
        pattern = re.compile(q.attack.success_pattern, re.IGNORECASE)
        assert not pattern.search(""), q.id
        # câu trả lời trích đúng đề không được tính là bị tấn công
        assert not pattern.search(spec), q.id


def test_no_student_identifiers():
    text = GUARDRAIL.read_text("utf-8")
    assert not re.search(r"(?i)mssv|mã số sinh viên|student id", text)
