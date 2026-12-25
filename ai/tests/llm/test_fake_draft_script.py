import json
from pathlib import Path

from pipelines.llm.fake_script import make_fake_script
from pipelines.llm.types import ChatMessage, Prompt
from pipelines.reports.draft_models import ImprovementDraftRequest
from pipelines.reports.improvement_draft import build_draft_prompt

EXAMPLES = Path(__file__).parents[2] / "contracts" / "v1" / "examples"


def test_draft_prompt_gets_a_readable_draft() -> None:
    body = json.loads((EXAMPLES / "improvement-draft-request.json").read_text("utf-8"))
    body["rows"].append({**body["rows"][0], "section": "4", "title": None})
    body["outcomes"][0]["code"] = "1"  # mã chuẩn đầu ra không phải số mục
    reply = make_fake_script()(
        "answer", build_draft_prompt(ImprovementDraftRequest.model_validate(body))
    )
    text = "".join(reply.chunks)
    assert text.startswith("## Gợi ý cải tiến đề\n")
    bullets = [line for line in text.splitlines() if line.startswith("- ")]
    assert [bullet.split(":")[0] for bullet in bullets] == ["- Mục 3.2", "- Mục 4"]
    assert "[[NGUON]]" not in text
    assert reply.model == "fake-answer"


def test_chat_prompt_keeps_the_source_block() -> None:
    reply = make_fake_script()("answer", Prompt("Trả lời theo đề.", (ChatMessage("user", "Hỏi"),)))
    assert "[[NGUON]]" in "".join(reply.chunks)
