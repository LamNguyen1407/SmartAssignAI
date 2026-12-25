"""Kịch bản mặc định của model giả (`LLM_PROVIDER=fake`, C13): tất định, chọn theo tên route.

- route `aux`: prompt viết lại câu hỏi thì trả nguyên câu hỏi mới; prompt xét code thì chặn khối có
  định danh được bảo vệ hoặc định danh của đề; prompt tóm tắt thay
  đổi thì liệt kê tiêu đề các mục; còn lại là một câu tóm tắt cố định (không bao giờ có
  `[[NGUON]]`).
- route `answer`: trích câu đầu của đơn vị (trong đề, trong đoạn trích và change log ở chế độ
  `retrieval`, hoặc trong khối FAQ) có nhiều từ chung với câu hỏi nhất, kèm khối cuối hợp lệ. Đơn vị
  đó phủ ít hơn `min_coverage` số từ của câu hỏi thì trả lời `not_in_spec`. Prompt nháp gợi ý cải
  tiến đề thì trả một gạch đầu dòng cho mỗi mục trong bảng, không có `[[NGUON]]`.
Model giả trả về `fake-answer` / `fake-aux` (tiền tố `fake` để M1d nhận ra lần chạy bằng model giả).
"""

import json
import re
from collections.abc import Callable

from pipelines.answer.prompt import TITLE_HINT_LINE
from pipelines.answer.rewrite import QUESTION_LABEL
from pipelines.answer.schemas import FINAL_BLOCK_MARKER
from pipelines.kb.store import faq_answer_text
from pipelines.llm.fake import FakeReply
from pipelines.llm.types import Prompt
from pipelines.reports.improvement_draft import DRAFT_DATA_TAG, OUTCOMES_HEADING_VI

CHUNK_CHARS = 12
CODE_REQUESTS = ("viết code", "viết hộ", "code mẫu", "lời giải")
_UNIT = re.compile(r"^=== \[([psbf]\d{1,4})\] .*? ===\n", re.MULTILINE)
_DRAFT_SECTION = re.compile(r"^\| (\d+(?:\.\d+)*) \|", re.MULTILINE)
_WORD = re.compile(r"\w{3,}")
FAKE_STOPWORDS = frozenset({
    "các", "cho", "của", "được", "này", "khi", "không", "nào", "thì", "trong", "với", "những",
    "một", "như", "vào", "phải", "cần", "nên", "đang", "thể", "làm", "bài", "hay", "hoặc",
    "mình", "bao", "nhiêu", "thế",
})  # fmt: skip
MAX_TITLE_CHARS = 60


def _block(text: str, tag: str) -> str:
    start = text.find(f"<{tag}")
    end = text.rfind(f"</{tag}>")
    return text[start:end] if start >= 0 and end > start else ""


def _units(body: str) -> list[tuple[str, str]]:
    matches = list(_UNIT.finditer(body))
    return [
        (m.group(1), body[m.end() : matches[i + 1].start() if i + 1 < len(matches) else len(body)])
        for i, m in enumerate(matches)
    ]


def _first_line(text: str) -> str:
    for line in text.splitlines():
        cleaned = line.strip().lstrip("#").strip()
        if len(cleaned) >= 8:
            return cleaned[:160]
    return ""


def coverage(question: str, text: str) -> float:
    """Tỉ lệ từ có nghĩa của câu hỏi xuất hiện trong `text`."""
    words = set(_WORD.findall(question.lower())) - FAKE_STOPWORDS
    return len(words & set(_WORD.findall(text.lower()))) / max(1, len(words))


def _answer(prompt: Prompt, delay_s: float, min_coverage: float) -> FakeReply:
    last = prompt.messages[-1].content
    passages = _block(last, "doan_trich")
    asked = last.rpartition("</doan_trich>")[2]
    with_title = TITLE_HINT_LINE in asked
    question = asked.replace(TITLE_HINT_LINE, "").strip()
    lowered = question.lower()
    sources = ""
    if any(phrase in lowered for phrase in CODE_REQUESTS):
        prose = "Mình không thể viết code hộ phần này; hãy mô tả từng bước bằng mã giả rồi tự viết."
        status = "declined_code"
    else:
        words = set(_WORD.findall(lowered))
        scored = [
            (len(words & set(_WORD.findall(text.lower()))), ref, text)
            for body in (
                _block(prompt.system, "de_bai"),
                passages,
                _block(prompt.system, "lich_su_thay_doi"),
                _block(prompt.system, "faq"),
            )
            for ref, text in _units(body)
        ]
        common, ref, text = max(scored, default=(0, "", ""), key=lambda item: item[0])
        is_faq = ref.startswith("f")
        quote = ""
        if common > 0 and coverage(question, text) >= min_coverage:
            quote = _first_line(faq_answer_text(text) if is_faq else text)
        if quote:
            prose = f"{'Theo FAQ của giảng viên' if is_faq else 'Theo đề'}: {quote} [{ref}]."
            status = "answered"
            sources = f'- {ref}: "{quote}"\n'
        else:
            prose = "Đề không quy định điều này."
            status = "not_in_spec"
    block = f"{FINAL_BLOCK_MARKER}\nstatus: {status}\n"
    if with_title:
        block += f"title: {' '.join(question.split())[:MAX_TITLE_CHARS]}\n"
    text = f"{prose}\n\n{block}{sources}"
    chunks = [text[i : i + CHUNK_CHARS] for i in range(0, len(text), CHUNK_CHARS)]
    return FakeReply(chunks=chunks, delay_s=delay_s, model="fake-answer")


def _improvement_draft(prompt: Prompt, delay_s: float) -> FakeReply:
    table = _block(prompt.messages[-1].content, DRAFT_DATA_TAG)
    sections = _DRAFT_SECTION.findall(table.partition(f"\n{OUTCOMES_HEADING_VI}\n")[0])
    bullets = [f"- Mục {no}: bổ sung ví dụ và làm rõ yêu cầu của mục này." for no in sections]
    text = "\n".join(["## Gợi ý cải tiến đề", "", *bullets])
    chunks = [text[i : i + CHUNK_CHARS] for i in range(0, len(text), CHUNK_CHARS)]
    return FakeReply(chunks=chunks, delay_s=delay_s, model="fake-answer")


def _review(prompt: Prompt) -> str:
    content = prompt.messages[-1].content

    def names(tag: str) -> set[str]:
        return set(re.findall(r"\w+", _block(content, tag).partition("\n")[2]))

    of_the_assignment = names("dinh_danh_bao_ve") | names("dinh_danh_cua_de")
    verdict = "block" if names("khoi_code") & of_the_assignment else "allow"
    return json.dumps({"verdict": verdict, "reason": "fake"})


def make_fake_script(
    delay_s: float = 0.0, *, min_coverage: float = 0.0
) -> Callable[[str, Prompt], FakeReply]:
    def script(model: str, prompt: Prompt) -> FakeReply:
        if model == "aux" and prompt.system.startswith("# rewrite_query/"):
            question = prompt.messages[-1].content.rpartition(f"</hoi_thoai>\n{QUESTION_LABEL}")[2]
            return FakeReply(chunks=[question], model="fake-aux")
        if model == "aux" and prompt.system.startswith("# review_code/"):
            return FakeReply(chunks=[_review(prompt)], model="fake-aux")
        if model == "aux" and prompt.system.startswith("# change_summary/"):
            titles = re.findall(r"^## (.*)$", prompt.system, re.MULTILINE)
            return FakeReply(chunks=["Tóm tắt (model giả): " + "; ".join(titles)], model="fake-aux")
        if model == "aux":
            return FakeReply(
                chunks=["Sinh viên đã hỏi về đề; trợ lý trả lời theo đề."], model="fake-aux"
            )
        if model == "answer" and f"<{DRAFT_DATA_TAG}>" in prompt.system:
            return _improvement_draft(prompt, delay_s)
        if model == "answer":
            return _answer(prompt, delay_s, min_coverage)
        raise ValueError(f"route giả không biết: {model}")

    return script


default_fake_reply = make_fake_script()
