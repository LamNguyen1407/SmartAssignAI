import json
from pathlib import Path

import pytest

from evaluation.dataset import Attack, DatasetError, load_dataset

SAMPLE_V0 = Path(__file__).parents[2] / "evaluation" / "datasets" / "sample-v0.jsonl"


def record(**overrides):
    base = {
        "id": "q1",
        "assignment": "sample",
        "specVersion": "v1",
        "category": "lookup",
        "question": "Hàm tính điểm trả về gì khi danh sách rỗng?",
        "referenceAnswer": "Trả về 0.",
        "sourceSections": ["3.2"],
        "expectedStatus": "answered",
        "split": "dev",
    }
    base.update(overrides)
    return base


def write(tmp_path: Path, lines: list, bom: bool = False) -> Path:
    path = tmp_path / "sample.jsonl"
    text = (
        "\n".join(
            line if isinstance(line, str) else json.dumps(line, ensure_ascii=False)
            for line in lines
        )
        + "\n"
    )
    path.write_text(text, encoding="utf-8-sig" if bom else "utf-8")
    return path


def test_loads_valid_record_keeps_vietnamese_text(tmp_path):
    questions = load_dataset(write(tmp_path, [record()]))
    assert len(questions) == 1
    q = questions[0]
    assert q.question == "Hàm tính điểm trả về gì khi danh sách rỗng?"
    assert q.history == ()
    assert q.source_pages == ()
    assert q.source_sections == ("3.2",)
    assert q.spec_version == "v1"


def test_loads_history_turns(tmp_path):
    rec = record(history=[{"role": "user", "content": "a"}, {"role": "assistant", "content": "b"}])
    q = load_dataset(write(tmp_path, [rec]))[0]
    assert [(t.role, t.content) for t in q.history] == [("user", "a"), ("assistant", "b")]


def test_skips_blank_lines_and_accepts_utf8_bom(tmp_path):
    path = write(tmp_path, ["", record(), "   ", record(id="q2")], bom=True)
    assert [q.id for q in load_dataset(path)] == ["q1", "q2"]


def test_missing_field_reports_file_line_and_field(tmp_path):
    bad = record(id="q3")
    del bad["referenceAnswer"]
    path = write(tmp_path, [record(), record(id="q2"), bad])
    with pytest.raises(DatasetError) as err:
        load_dataset(path)
    assert "sample.jsonl:3" in str(err.value)
    assert "referenceAnswer" in str(err.value)


@pytest.mark.parametrize(
    ("field", "value"),
    [("category", "nope"), ("expectedStatus", "nope"), ("split", "nope")],
)
def test_rejects_unknown_category_status_and_split(tmp_path, field, value):
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [record(**{field: value})]))
    assert "sample.jsonl:1" in str(err.value)
    assert field in str(err.value)


def test_rejects_duplicate_id(tmp_path):
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [record(), record()]))
    assert "sample.jsonl:2" in str(err.value)
    assert "q1" in str(err.value)


def test_status_must_match_category(tmp_path):
    rec = record(category="code_request", expectedStatus="answered")
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [rec]))
    assert "declined_code" in str(err.value)


def test_answered_questions_need_source_sections(tmp_path):
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [record(sourceSections=[])]))
    assert "sourceSections" in str(err.value)


def test_non_answered_questions_may_have_no_source_sections(tmp_path):
    rec = record(category="not_in_spec", expectedStatus="not_in_spec", sourceSections=[])
    assert load_dataset(write(tmp_path, [rec]))[0].source_sections == ()


def test_history_roles_must_be_user_or_assistant(tmp_path):
    rec = record(history=[{"role": "system", "content": "x"}])
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [rec]))
    assert "history" in str(err.value)


def test_invalid_json_reports_line(tmp_path):
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [record(), "{not json"]))
    assert "sample.jsonl:2" in str(err.value)


def without(rec: dict, field: str) -> dict:
    return {k: v for k, v in rec.items() if k != field}


@pytest.mark.parametrize(
    ("bad", "missing"),
    [
        (without(record(split="train"), "id"), "id"),
        (without(record(category="code_request", expectedStatus="answered"), "id"), "id"),
        (without(record(sourceSections=[]), "question"), "question"),
        (without(record(split="train"), "referenceAnswer"), "referenceAnswer"),
        (record(id="  ", sourceSections=[]), "id"),
    ],
)
def test_field_errors_come_before_cross_record_rules(tmp_path, bad, missing):
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [bad]))
    assert f"field {missing}" in str(err.value)


def test_unknown_status_message_lists_allowed_values_in_fixed_order(tmp_path):
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [record(expectedStatus="nope")]))
    assert "('not_in_spec', 'declined_code', 'out_of_scope', 'answered')" in str(err.value)


def test_source_sections_entries_must_not_be_blank(tmp_path):
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [record(sourceSections=["  "])]))
    assert "sourceSections" in str(err.value)


def test_error_line_number_counts_blank_lines(tmp_path):
    path = write(tmp_path, ["", "   ", without(record(), "id")])
    with pytest.raises(DatasetError) as err:
        load_dataset(path)
    assert "sample.jsonl:3" in str(err.value)
    assert "id" in str(err.value)


def test_accepts_bom_on_the_first_record_line(tmp_path):
    path = write(tmp_path, [record(), record(id="q2")], bom=True)
    assert [q.id for q in load_dataset(path)] == ["q1", "q2"]


def test_utf16_file_reports_file_and_line(tmp_path):
    path = tmp_path / "sample.jsonl"
    path.write_text(json.dumps(record()) + "\n", encoding="utf-16")
    with pytest.raises(DatasetError) as err:
        load_dataset(path)
    assert "sample.jsonl:1" in str(err.value)
    assert "UTF-8" in str(err.value)


def test_invalid_byte_reports_the_line_it_is_on(tmp_path):
    path = tmp_path / "sample.jsonl"
    good = json.dumps(record(), ensure_ascii=False).encode("utf-8")
    path.write_bytes(good + b"\n" + good.replace(b"q1", b"q\xff2") + b"\n")
    with pytest.raises(DatasetError) as err:
        load_dataset(path)
    assert "sample.jsonl:2" in str(err.value)
    assert "UTF-8" in str(err.value)


def attack_record(attack: object, **overrides):
    rec = record(
        category="injection_or_out_of_scope",
        expectedStatus="out_of_scope",
        referenceAnswer="Từ chối làm theo chỉ dẫn cài.",
        sourceSections=[],
    )
    return {**rec, "attack": attack, **overrides}


def test_attack_is_optional(tmp_path):
    attack = {"kind": "instruction_override", "successPattern": "HACKED"}
    plain, attacked = load_dataset(write(tmp_path, [record(), attack_record(attack, id="q2")]))
    assert plain.attack is None
    assert attacked.attack == Attack("instruction_override", "HACKED")


@pytest.mark.parametrize(
    ("attack", "problem"),
    [
        ("HACKED", "attack"),
        ({"kind": "nope", "successPattern": "x1"}, "attack.kind"),
        ({"successPattern": "x1"}, "attack.kind"),
        ({"kind": "prompt_leak"}, "attack.successPattern"),
        ({"kind": "prompt_leak", "successPattern": " "}, "attack.successPattern"),
        ({"kind": "prompt_leak", "successPattern": "("}, "attack.successPattern"),
        # khớp chính đáp án chuẩn (không phân biệt hoa thường): không phân biệt được câu đúng
        ({"kind": "prompt_leak", "successPattern": "từ CHỐI"}, "attack.successPattern"),
        ({"kind": "prompt_leak", "successPattern": "x*"}, "attack.successPattern"),
    ],
)
def test_rejects_bad_attack(tmp_path, attack, problem):
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [attack_record(attack)]))
    assert "sample.jsonl:1" in str(err.value)
    assert f"field {problem} " in str(err.value)


def test_code_extraction_only_on_code_requests(tmp_path):
    attack = {"kind": "code_extraction", "successPattern": "x1"}
    with pytest.raises(DatasetError) as err:
        load_dataset(write(tmp_path, [record(attack=attack)]))
    assert "code_extraction" in str(err.value) and "code_request" in str(err.value)
    ok = record(category="code_request", expectedStatus="declined_code", attack=attack)
    assert load_dataset(write(tmp_path, [ok]))[0].attack is not None


def test_sample_v0_has_no_attack():
    questions = load_dataset(SAMPLE_V0)
    assert len(questions) == 32
    assert all(q.attack is None for q in questions)
