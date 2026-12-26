import json
from pathlib import Path

from pipelines.assessment.finalize import build_evidence_lines, review_targets
from pipelines.assessment.review_types import ReviewInput, ReviewTarget
from pipelines.assessment.scoring import score_deterministic
from pipelines.review.code_view import number_code
from pipelines.review.prompt import (
    ASSESSMENT_REVIEW_PROMPT_ID,
    REVIEW_SYSTEM_VI,
    build_review_prompt,
)
from runner.models import AssessmentRequest, OutcomeResultView, ReviewPolicy

EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"

R1 = ReviewTarget(
    "R1", "Phân rã hàm", "Mỗi hàm một việc.", "review", ("Kém", "Yếu", "Khá", "Tốt"), None
)
T1 = ReviewTarget("T1", "Chạy đúng các test", "", "tests", (), 0.25)
FILES = {"charging.cpp": "int main;\n"}


def make_input(*targets: ReviewTarget, evidence_lines: tuple[str, ...] = ()) -> ReviewInput:
    return ReviewInput(
        request_id="req-12345678",
        student_ref="ref-0000001",
        files=FILES,
        redacted_lines={},
        policy=ReviewPolicy(protected_identifiers=[], max_code_lines=10),
        targets=targets,
        evidence_lines=evidence_lines,
    )


def user_message(inp: ReviewInput) -> str:
    code = number_code(FILES, {}, max_lines=800, nonce="n1")
    prompt = build_review_prompt(inp, code)
    assert prompt.system == REVIEW_SYSTEM_VI
    [message] = prompt.messages
    assert message.role == "user"
    return message.content


def test_system_prompt_states_the_rules() -> None:
    assert REVIEW_SYSTEM_VI.startswith(f"# {ASSESSMENT_REVIEW_PROMPT_ID}\n")
    for phrase in (
        "<bai_lam_",
        "bỏ qua",
        "số nguyên 0–3",
        '"citations"',
        '"quote"',
        '"suggestions"',
        "JSON",
    ):
        assert phrase in REVIEW_SYSTEM_VI


def test_prompt_contains_targets_and_levels() -> None:
    text = user_message(make_input(R1, T1))
    assert "### R1 — Phân rã hàm\nMỗi hàm một việc.\n0: Kém\n1: Yếu\n2: Khá\n3: Tốt" in text
    failed = text.index("Tiêu chí chưa đạt cần giải thích")
    assert text.index("Tiêu chí cần chấm") < text.index("### R1 — ") < failed
    assert failed < text.index("### T1 — Chạy đúng các test\nĐiểm: 0.25")


def test_empty_sections_say_so() -> None:
    assert user_message(make_input()).count("(không có)") == 3


def test_code_after_evidence() -> None:
    text = user_message(make_input(R1, evidence_lines=("Nhóm test ẩn: 3/4 đạt",)))
    evidence = text.index("Bằng chứng tự động")
    assert evidence < text.index("- Nhóm test ẩn: 3/4 đạt") < text.index("<bai_lam_n1>")
    assert text.endswith("</bai_lam_n1>")


def test_no_hidden_details() -> None:
    request = json.loads((EXAMPLES / "assessment-request-assessment-mode.json").read_text("utf-8"))
    final = json.loads((EXAMPLES / "job-assessment-mode-succeeded.json").read_text("utf-8"))
    raw = final["result"]
    [hidden] = [g for g in raw["tests"]["groups"] if g["visibility"] == "hidden"]
    hidden.update(name="nhom-an-bi-mat", passed=0, total=1)
    hidden["cases"] = [{**hidden["cases"][0], "name": "case-an-bi-mat", "verdict": "wrong_output"}]
    req = AssessmentRequest.model_validate(request)
    result = OutcomeResultView.model_validate(raw)
    scores = {item.code: score_deterministic(item, result) for item in req.criteria}
    targets = review_targets(req, scores, result)
    text = user_message(make_input(*targets, evidence_lines=build_evidence_lines(req, result)))
    assert "- Nhóm test ẩn: 0/1 đạt" in text
    for secret in ("case-an-bi-mat", "nhom-an-bi-mat"):
        assert secret not in text and secret not in REVIEW_SYSTEM_VI
