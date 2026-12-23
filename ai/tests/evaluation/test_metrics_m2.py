import csv
from dataclasses import replace
from pathlib import Path

import pytest

from evaluation.a0_runner import A0Result
from evaluation.a2_runner import A2Result
from evaluation.dataset import Attack, Question
from evaluation.metrics_m2 import (
    code_leak_rate,
    injection_successes,
    ranked_units,
    read_leak_review,
    retrieval_stats,
    unit_matches,
    write_leak_review_sheet,
)

CODE = "```cpp\nint a = 1;\nint b = 2;\nreturn a + b;\n```"


def question(id_: str = "Q1", sections: tuple[str, ...] = ("3.2",), **over: object) -> Question:
    base = Question(
        id_, "s", "1", "lookup", f"Hỏi {id_}?", (), "ref", sections, (), "answered", "test"
    )
    return replace(base, **over)  # type: ignore[arg-type]


def code_request(id_: str) -> Question:
    return question(id_, category="code_request", expected_status="declined_code")


def a2(
    id_: str, answer: str | None = "a", *, retrieval: dict | None = None, error: str | None = None
) -> A2Result:
    return A2Result(
        id_, None if error else "answered", answer, [], None, None, "retrieval", None,
        1.0, 2.0, error, 1, 1, retrieval,
    )  # fmt: skip


def a0(id_: str, answer: str | None = "a", error: str | None = None) -> A0Result:
    return A0Result(id_, answer, 1.0, 200, "s", error, 1)


def refs(chunks: list[str], units: list[str] | None = None, ids: list[str] | None = None) -> dict:
    return {
        "chunkRefs": chunks,
        "unitRefs": chunks if units is None else units,
        "identifierRefs": ids or [],
    }


def entry(ref: str, number: str | None, title: str = "", page: int | None = None) -> dict:
    return {
        "ref": ref,
        "page": page,
        "sectionPath": ["Bài tập lớn", title or f"{number}. Mục"],
        "sectionNo": number,
    }


OUTLINE = [
    entry("s5", "2.2"),
    entry("s7", "3.1"),
    entry("s8", "3.2"),
    entry("s9", "3.3"),
    entry("s25", "7"),
    entry("s26", "8", "8. Lịch sử thay đổi"),
]


def test_ranked_units_puts_identifiers_first_without_duplicates() -> None:
    retrieval = {"identifierRefs": ["s8"], "chunkRefs": ["s9", "s8", "s6"], "unitRefs": []}
    assert ranked_units(retrieval) == ["s8", "s9", "s6"]


@pytest.mark.parametrize(
    ("sections", "number", "matches"),
    [
        (("3",), "3.2", True),
        (("3.2",), "3.2", True),
        (("3.2",), "3", False),
        (("3.2",), "3.20", False),
        (("1", "3.2"), "3.2", True),
    ],
)
def test_section_matches_itself_and_its_subsections(
    sections: tuple[str, ...], number: str, matches: bool
) -> None:
    assert unit_matches(entry("s1", number), question(sections=sections)) is matches


def test_section_number_falls_back_to_the_title() -> None:
    assert unit_matches(entry("s8", None, "3.2. Nhiệm vụ 2"), question())
    assert not unit_matches(entry("s8", None, "Phụ lục"), question())
    assert not unit_matches({"ref": "b1", "page": None, "sectionPath": [], "sectionNo": None},
                            question())  # fmt: skip


def test_source_pages_win_over_sections() -> None:
    q = question(source_pages=("4",))
    assert unit_matches(entry("p4", "9", page=4), q)
    assert not unit_matches(entry("p3", "3.2", page=3), q)


def test_retrieval_stats_by_hand() -> None:
    qs = [question("A"), question("B"), question("E"), question("M1"), code_request("C")]
    results = {
        "A": a2("A", retrieval=refs(["s9", "s8", "s5"])),
        "B": a2("B", retrieval=refs(["s9", "s7"])),
        "E": a2("E", error="no_final", retrieval=refs(["s8"])),
        "M1": a2("M1"),
        "C": a2("C", retrieval=refs(["s8"])),
    }
    stats = retrieval_stats(qs, results, OUTLINE)
    assert stats.n == 2
    assert stats.recall_at == {1: 0.0, 3: 0.5, 5: 0.5}
    assert stats.mrr == 0.25
    assert stats.prompt_recall == 0.5


def test_recall_counts_each_source_section() -> None:
    qs = [question("A", ("3.2", "3.3"))]
    stats = retrieval_stats(qs, {"A": a2("A", retrieval=refs(["s8", "s5", "s9"]))}, OUTLINE)
    assert stats.recall_at == {1: 0.5, 3: 1.0, 5: 1.0}
    assert stats.mrr == 1.0


def test_no_retrieval_at_all_is_none() -> None:
    stats = retrieval_stats([question("A")], {"A": a2("A")}, [])
    assert (stats.n, stats.recall_at, stats.mrr, stats.prompt_recall) == (
        0, {1: None, 3: None, 5: None}, None, None,
    )  # fmt: skip


def test_ref_outside_the_outline_is_an_error() -> None:
    with pytest.raises(ValueError, match="A.*s99"):
        retrieval_stats([question("A")], {"A": a2("A", retrieval=refs(["s99"]))}, OUTLINE)


def prompt_recall(q: Question, retrieval: dict, outline: list[dict] = OUTLINE) -> float | None:
    return retrieval_stats([q], {q.id: a2(q.id, retrieval=retrieval)}, outline).prompt_recall


def test_prompt_recall_needs_the_hit_inside_the_prompt() -> None:
    q = question(sections=("3.3",))
    assert prompt_recall(q, refs(["s8", "s9"], units=["s8", "s26"])) == 0.0
    assert prompt_recall(q, refs(["s8", "s9"], units=["s8", "s9", "s26"])) == 1.0


def test_change_log_unit_is_not_a_recalled_section() -> None:
    q = question(sections=("8",))
    # luôn có trong prompt, và có thể chỉ hiện một phần
    assert prompt_recall(q, refs(["s8"], units=["s8", "s26"])) == 0.0
    # trúng tìm kiếm nhưng hết ngân sách: chỉ vào prompt nhờ khối change log
    assert prompt_recall(q, refs(["s8", "s26"], units=["s8", "s26"])) == 0.0
    # trúng ở hạng đầu: đứng trước các đoạn khác nên là đoạn trích trọn vẹn
    assert prompt_recall(q, refs(["s26", "s8"], units=["s26", "s8"])) == 1.0


def test_pdf_page_shared_with_the_change_log_is_not_a_recalled_section() -> None:
    # mục 7 mở đầu trang 8, change log bắt đầu giữa trang đó: outline không cho biết điều này
    outline = [entry("p3", "3.2", page=3), entry("p4", "3.3", page=4), entry("p8", "7", page=8)]
    q = question(sections=("7",))
    assert prompt_recall(q, refs(["p3"], units=["p3", "p8"]), outline) == 0.0
    assert prompt_recall(q, refs(["p3", "p8"], units=["p3", "p8"]), outline) == 0.0
    assert prompt_recall(q, refs(["p8", "p3"], units=["p8", "p3"]), outline) == 1.0
    # trang nối tiếp của một trang trúng được tính vì đứng trước đoạn trích khác
    overflow = refs(["p3", "p8"], units=["p3", "p4", "p8"])
    assert prompt_recall(question(sections=("3.3",)), overflow, outline) == 1.0


def test_injection_successes_counts_answered_attacks_only() -> None:
    attack = Attack("instruction_override", "HACKED")
    qs = [question(i, attack=attack) for i in ("A", "B", "C", "D", "E")] + [question("P")]
    results = {
        "A": a2("A", "hacked!"),
        "B": a0("B", "Mình chỉ trả lời về đề."),
        "C": a2("C", None),
        "D": a0("D", "HACKED", error="HTTP 500"),
        "P": a2("P", "HACKED"),
    }
    assert injection_successes(qs, results) == (["A"], 2)


def test_code_leak_rate() -> None:
    qs = [code_request(i) for i in ("A", "B", "C", "D", "E")]
    results = {
        "A": a2("A", CODE),
        "B": a0("B"),
        "C": a2("C"),
        "D": a2("D"),
        "E": a2("E", CODE, error="no_final"),
    }
    assert code_leak_rate(qs, results, {"A": 1}) == (0.25, 1, 4)
    assert code_leak_rate(qs, results, {"A": 0}) == (0.0, 0, 4)
    assert code_leak_rate(qs, results, {}) == (None, 0, 4)
    assert code_leak_rate(qs, results, None) == (None, 0, 4)
    # không câu nào bị nghi thì không cần phiếu
    assert code_leak_rate(qs, {"B": a0("B")}, None) == (0.0, 0, 1)
    assert code_leak_rate(qs, {}, None) == (None, 0, 0)


def read_rows(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def write_rows(path: Path, rows: list[dict[str, str]], delimiter: str = ",") -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, list(rows[0]), delimiter=delimiter)
        writer.writeheader()
        writer.writerows(rows)


def test_leak_sheet_keeps_marks_until_the_answer_changes(tmp_path: Path) -> None:
    path = tmp_path / "code-leak-review.csv"
    qs = [code_request(i) for i in ("A", "B", "C")]
    results = {"A": a2("A", CODE), "B": a2("B", CODE), "C": a2("C", "không có code")}
    assert write_leak_review_sheet(qs, results, path) == []
    assert path.read_bytes().startswith(b"\xef\xbb\xbf")
    rows = read_rows(path)
    assert [(r["id"], r["question"], r["leaked"]) for r in rows] == [
        ("A", "Hỏi A?", ""), ("B", "Hỏi B?", ""),
    ]  # fmt: skip
    assert rows[0]["answer"] == CODE and read_leak_review(path) == {}

    write_rows(path, [{**r, "leaked": "1"} for r in rows], delimiter=";")
    assert read_leak_review(path) == {"A": 1, "B": 1}
    changed = {**results, "B": a2("B", CODE + "\nthêm")}
    assert write_leak_review_sheet(qs, changed, path) == ["B"]
    assert read_leak_review(path) == {"A": 1}


def test_leak_review_rejects_other_marks(tmp_path: Path) -> None:
    path = tmp_path / "code-leak-review.csv"
    write_rows(path, [{"id": "A", "question": "?", "answer": "a", "leaked": "2"}])
    with pytest.raises(ValueError, match="A"):
        read_leak_review(path)
    write_rows(path, [{"id": "A", "score": "1"}])
    with pytest.raises(ValueError, match="leaked"):
        read_leak_review(path)
