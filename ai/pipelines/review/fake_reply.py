"""Kịch bản S5 của `LLM_PROVIDER=fake`: mọi tiêu chí mức 2, trích dòng đầu tiên có nội dung và không bị ẩn."""

import json
import re

from pipelines.llm.fake import FakeReply
from pipelines.llm.types import Prompt
from pipelines.review.code_view import REDACTED_LINE_VI
from pipelines.review.prompt import EXPLAIN_HEADING_VI, GRADE_HEADING_VI

_CRITERION = re.compile(r"^### ([A-Za-z0-9._-]{1,20}) — ", re.MULTILINE)
_FIRST_FILE = re.compile(r'<tep ten="([^"\n]+)">\n(.*?)\n</tep>', re.DOTALL)
_VISIBLE_LINE = re.compile(rf"^ *(\d+)\| (?!{re.escape(REDACTED_LINE_VI)}$)(.*\w.*)$", re.MULTILINE)


def fake_review_reply(model: str, prompt: Prompt) -> FakeReply:
    message = prompt.messages[0].content
    graded = message.split(GRADE_HEADING_VI, 1)[1].split(EXPLAIN_HEADING_VI, 1)[0]
    citations = []
    file = _FIRST_FILE.search(message)
    line = _VISIBLE_LINE.search(file[2]) if file else None
    if file and line:
        citations.append({"file": file[1], "line": int(line[1]), "quote": line[2]})
    items = [
        {
            "code": code,
            "level": 2,
            "comment": "Nhận xét mẫu của bộ chấm giả.",
            "citations": citations,
        }
        for code in _CRITERION.findall(graded)
    ]
    reply = {"items": items, "suggestions": ["Tách phần đọc dữ liệu thành hàm riêng."]}
    return FakeReply([json.dumps(reply, ensure_ascii=False)], model="fake-review")
