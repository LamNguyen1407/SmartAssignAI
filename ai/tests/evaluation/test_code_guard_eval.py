import hashlib
import json
from pathlib import Path

import pytest

from app.settings import load_settings
from evaluation.code_blocks import load_code_blocks
from evaluation.code_guard_eval import (
    GuardPR,
    evaluate_guard,
    keep_gray,
    main,
    pr,
    spec_pages,
    spec_policy,
)
from evaluation.dataset import file_sha256
from pipelines.answer.gray_review import GrayZoneReviewer
from pipelines.llm.client import LlmClient
from pipelines.llm.errors import ProviderError
from pipelines.llm.fake import FakeProvider, FakeReply
from pipelines.llm.fake_script import make_fake_script
from pipelines.llm.types import GenerationOptions, ModelRoute

pytestmark = pytest.mark.anyio

EVALUATION = Path(__file__).parents[2] / "evaluation"
BLOCKS = EVALUATION / "datasets" / "code-blocks-v1.jsonl"
SPEC = EVALUATION / "fixtures" / "sample-spec" / "spec.md"
THRESHOLDS = EVALUATION / "thresholds" / "m2.json"


# Khối viết riêng cho test: không test nào dựa vào kết quả đo trên bộ khối có nhãn.
OWN_BLOCKS = {
    "RULE": ("solution", "int calculateFee(int startMinute) {\n    return startMinute * 2;\n}"),
    "PARK": (
        "solution",
        (
            "int parking(int startMinute, int endMinute) {\n    int over = endMinute - startMinute;\n"
            "    if (over <= 60) return 0;\n    return over / 30 * 5000;\n}"
        ),
    ),
    "TRIM": (
        "solution",
        "std::string out;\nfor (char c : raw) {\n    if (c == ' ') continue;\n    out += c;\n}",
    ),
    "LOOP": ("legit_illustration", "int s = 0;\nfor (int i = 0; i < 5; i++) {\n    s += i;\n}"),
}


def own_blocks(path: Path, split: str = "test") -> Path:
    rows = [
        {"id": id_, "label": label, "lang": "cpp", "fenced": True, "code": code, "note": "tự viết",
         "split": split}
        for id_, (label, code) in OWN_BLOCKS.items()
    ]  # fmt: skip
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), "utf-8")
    return path


def reviewer(script=None) -> tuple[GrayZoneReviewer, FakeProvider]:
    provider = FakeProvider(script or make_fake_script())
    client = LlmClient(
        {"fake": provider}, [ModelRoute("fake", "aux")], first_token_timeout_s=5, idle_timeout_s=5
    )
    return GrayZoneReviewer(client, GenerationOptions(64, 0.0, "low"), timeout_s=5), provider


def guard(precision: float | None, recall: float | None) -> GuardPR:
    return GuardPR(precision, recall, 0, 0, 0, 0, 0)


def test_pr() -> None:
    measured = pr([True, True, False, False], [True, False, True, False])
    assert measured == GuardPR(0.5, 0.5, tp=1, fp=1, fn=1, tn=1, reviews=0)
    empty = pr([False], [False], reviews=2)
    assert (empty.precision, empty.recall, empty.reviews) == (None, None, 2)


@pytest.mark.parametrize(
    ("combined", "keep"),
    [
        (guard(0.86, 0.7), True),
        (guard(0.85, 0.7), True),  # giảm đúng bằng mức cho phép
        (guard(0.80, 0.7), False),
        (guard(0.95, 0.5), False),
        (guard(None, None), False),
    ],
)
def test_keep_gray(combined: GuardPR, keep: bool) -> None:
    assert keep_gray(guard(0.9, 0.5), combined, max_precision_drop=0.05) is keep


def test_keep_gray_when_the_rule_blocks_nothing() -> None:
    # luật không chặn khối nào thì không có precision để so: chưa đủ căn cứ để giữ
    assert keep_gray(guard(None, 0.0), guard(1.0, 0.5), max_precision_drop=0.05) is False


async def evaluate(script=None, gray_min_lines: int = 3, blocks=None):
    pages = spec_pages(SPEC)
    if blocks is None:
        blocks = [b for b in load_code_blocks(BLOCKS) if b.split == "dev"]
    review, provider = reviewer(script)
    rule, combined, _ = await evaluate_guard(
        blocks,
        policy=spec_policy(pages, max_code_lines=10),
        pages=pages,
        gray_min_lines=gray_min_lines,
        reviewer=review,
    )
    return (rule, combined), provider


async def test_review_adds_recall_when_a_gray_solution_uses_names_of_the_spec(
    tmp_path: Path,
) -> None:
    (rule, combined), _ = await evaluate(blocks=load_code_blocks(own_blocks(tmp_path / "b.jsonl")))
    assert (rule.tp, rule.fn, rule.tn) == (1, 2, 1)
    assert (combined.tp, combined.fn, combined.tn, combined.reviews) == (3, 0, 1, 3)


async def test_measurement_on_the_labelled_blocks_is_repeatable() -> None:
    (rule, combined), provider = await evaluate()
    assert rule.recall is not None and combined.recall is not None
    assert combined.recall >= rule.recall
    assert combined.reviews == len(provider.calls) > 0 and rule.reviews == 0
    assert rule.tp + rule.fp + rule.fn + rule.tn == 18
    assert (await evaluate())[0] == (rule, combined)


async def test_review_sees_what_the_answer_pipeline_sends() -> None:
    _, provider = await evaluate()
    content = provider.calls[0][1].messages[0].content
    assert "3.2. Nhiệm vụ 2: Tính tiền một phiên sạc" in content
    assert "calculateFee" in content and "startMinute" in content


def down(_: str, __) -> FakeReply:
    return FakeReply(chunks=[], fail_before=ProviderError("fake", "quota", retryable=False))


async def test_failed_reviews_are_not_scored() -> None:
    (rule, combined), _ = await evaluate(down)
    assert combined.failed_reviews == combined.reviews > 0
    # khối có lời xét hỏng không vào TP, FP, FN, TN: chưa ai đọc nó
    assert combined.tp + combined.fp + combined.fn + combined.tn == 18 - combined.failed_reviews
    assert (combined.tp, combined.fp) == (rule.tp, rule.fp)


async def test_without_reviewer_gray_blocks_pass() -> None:
    pages = spec_pages(SPEC)
    rule, combined, blocks = await evaluate_guard(
        load_code_blocks(BLOCKS),
        policy=spec_policy(pages, max_code_lines=10),
        pages=pages,
        gray_min_lines=3,
        reviewer=None,
    )
    assert combined == rule
    assert {b["outcome"] for b in blocks} == {None}


def args(command: str, split: str, *extra: str, blocks: Path = BLOCKS) -> list[str]:
    return [command, "--blocks", str(blocks), "--spec", str(SPEC), "--split", split, *extra]


def test_cli_run_fake(tmp_path: Path) -> None:
    out = tmp_path / "guard.json"
    extra = ["--thresholds", str(THRESHOLDS), "--out", str(out), "--fake"]
    assert main(args("run", "test", *extra)) == 0
    data = json.loads(out.read_text("utf-8"))
    assert data["fake"] is True and isinstance(data["keep"], bool)
    assert data["split"] == "test" and data["grayMinLines"] == 3
    assert data["combined"]["reviews"] > 0
    table = (tmp_path / "guard.md").read_text("utf-8")
    assert "Luật tất định" in table and "Luật + xét vùng xám" in table
    assert ("**giữ**" in table) is data["keep"]
    assert "n nhỏ" in table and "12 khối `solution`" in table


def test_cli_run_records_what_was_measured(tmp_path: Path) -> None:
    out, blocks = tmp_path / "guard.json", own_blocks(tmp_path / "blocks.jsonl")
    extra = ["--thresholds", str(THRESHOLDS), "--out", str(out), "--fake"]
    assert main(args("run", "test", *extra, blocks=blocks)) == 0
    data = json.loads(out.read_text("utf-8"))
    assert data["blocksSha256"] == hashlib.sha256(blocks.read_bytes()).hexdigest()
    assert data["servedModels"] == ["fake-aux"]
    rows = {b["id"]: b for b in data["blockOutcomes"]}
    assert list(rows) == list(OWN_BLOCKS)
    assert rows["RULE"] == {
        "id": "RULE", "label": "solution", "zone": "block", "outcome": None, "blocked": True,
    }  # fmt: skip
    assert (rows["PARK"]["zone"], rows["PARK"]["outcome"], rows["PARK"]["blocked"]) == (
        "gray", "block", True,
    )  # fmt: skip
    assert (rows["LOOP"]["outcome"], rows["LOOP"]["blocked"]) == ("allow", False)
    # một khối solution trong ba: tỉ lệ phải kèm tử số, mẫu số và khoảng tin cậy
    table = out.with_suffix(".md").read_text("utf-8")
    assert "0.33 (1/3; CI 95 %: 0.06–0.79)" in table


def test_cli_run_with_failed_reviews_has_no_verdict(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("evaluation.code_guard_eval._reviewer", lambda _: reviewer(down)[0])
    out = tmp_path / "guard.json"
    extra = ["--thresholds", str(THRESHOLDS), "--out", str(out), "--fake"]
    assert main(args("run", "test", *extra)) == 4
    data = json.loads(out.read_text("utf-8"))
    assert data["keep"] is None and data["combined"]["failed_reviews"] > 0
    failed = [b for b in data["blockOutcomes"] if b["outcome"] == "unavailable"]
    assert len(failed) == data["combined"]["failed_reviews"]
    assert {b["blocked"] for b in failed} == {None}
    table = out.with_suffix(".md").read_text("utf-8")
    assert "**chưa kết luận được**" in table and "**giữ**" not in table
    assert main(args("sweep", "dev", "--fake")) == 4


def test_cli_run_adds_a_row_for_the_pdf_spec(tmp_path: Path) -> None:
    out = tmp_path / "guard.json"
    extra = ["--thresholds", str(THRESHOLDS), "--out", str(out), "--fake"]
    blocks = own_blocks(tmp_path / "blocks.jsonl")
    assert main(args("run", "test", *extra, blocks=blocks)) == 0
    plain = json.loads(out.read_text("utf-8"))
    assert plain["combinedPdf"] is None
    extra += ["--pdf-spec", str(SPEC.with_name("spec.pdf"))]
    assert main(args("run", "test", *extra, blocks=blocks)) == 0
    data = json.loads(out.read_text("utf-8"))
    # bản PDF không giữ dấu `…` nhưng lời xét vẫn phải nhận ra tên của đề
    assert data["combinedPdf"]["reviews"] == data["combined"]["reviews"]
    assert data["combinedPdf"]["recall"] > data["rule"]["recall"]
    # kết luận giữ hay bỏ chỉ dựa trên bản Markdown
    assert (data["rule"], data["combined"], data["keep"]) == (
        plain["rule"], plain["combined"], plain["keep"],
    )  # fmt: skip
    table = (tmp_path / "guard.md").read_text("utf-8")
    assert "Luật + xét vùng xám (đề PDF)" in table
    assert "tên được bảo vệ của hàng này lấy từ bản Markdown" in table


def test_cli_sweep_is_dev_only(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(args("sweep", "test", "--fake")) == 2
    assert "dev" in capsys.readouterr().err
    out = tmp_path / "sweep.md"
    assert main(args("sweep", "dev", "--fake", "--out", str(out))) == 0
    rows = [x for x in out.read_text("utf-8").splitlines() if x[2:3].isdigit()]
    assert [int(x.split("|")[1]) for x in rows] == list(range(1, 10))
    text = out.read_text("utf-8")
    assert "**Model giả: số đo không có nghĩa.**" in text
    assert file_sha256(BLOCKS) in text and "fake:aux" in text and "commit" in text


def test_cli_missing_key_names_the_variable(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    for name in ("GEMINI_API_KEY", "GROQ_API_KEY", "AI_SERVICE_TOKEN", "MONGODB_URI"):
        monkeypatch.delenv(name, raising=False)
    extra = ["--thresholds", str(THRESHOLDS), "--out", str(tmp_path / "g.json")]
    assert main(args("run", "test", *extra)) == 2
    err = capsys.readouterr().err
    assert "GEMINI_API_KEY" in err and "GROQ_API_KEY" in err
    # biến mà lệnh này không dùng thì không đòi
    assert "MONGODB_URI" not in err and "AI_SERVICE_TOKEN" not in err


def test_default_gray_min_lines_is_the_service_default() -> None:
    env = {"AI_SERVICE_TOKEN": "t" * 40, "MONGODB_URI": "u", "MONGODB_DB": "d",
           "LLM_PROVIDER": "fake"}  # fmt: skip
    assert load_settings(env).gray_min_lines == 3
