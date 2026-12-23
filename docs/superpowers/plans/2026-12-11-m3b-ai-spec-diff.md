# M3b — AI service: so khác biệt hai phiên bản đề và nháp tóm tắt thay đổi — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Khi nạp một bản đề mới có bản trước, job nạp trả thêm danh sách mục đã thêm, bỏ, đổi (kèm đoạn đổi ở mức từ) và một bản nháp tóm tắt do LLM viết, kể cả khi hai bản khác định dạng.

**Architecture:** Hàm thuần `diff_versions` dựng lại danh sách mục từ `KbPage` của hai bản (đều đã qua bộ đọc trung lập định dạng của M1a), căn mục theo số mục rồi theo tiêu đề gần giống (`difflib.get_close_matches`), so từ bằng `difflib.SequenceMatcher`. `run_ingestion` (M1b, `ai/jobs/ingestion.py`) gọi nó sau `activate`, trước `complete`, rồi gọi client LLM `aux` đúng một lần để viết nháp. Lỗi ở hai bước này chỉ thành cảnh báo; bản đề mới vẫn nạp thành công.

**Tech Stack:** Python 3.12 (`difflib`, `unicodedata`, `re` của thư viện chuẩn), PyMongo 4.20.x async, pytest, ruff. Không thêm dependency (bản đồ công nghệ M3 mục 3).

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) spec mục 5.5, 6.1, 8 bước 4, 8.1, 17; [chỉ mục M3](2026-12-11-m3-index.md) Q14, Q16; [phụ lục hợp đồng](2026-12-11-m3-contracts.md) K17, K18, fixture F14, F15; [ADR 007](../../adr/007-nhieu-dinh-dang-tai-lieu.md).

**Lane `ai`**, sau [M3a](2026-12-11-m3a-ai-faq-feedback.md). Chủ repo không cắt phần so phiên bản (chỉ mục, "Quyết định của người điều phối").

## Global Constraints

- **Luật chung:** `.superpowers/sdd/shared-constraints.md` thắng khi lệch với plan này; sau đó là spec, phụ lục hợp đồng, chỉ mục M3, rồi plan này. Cài gói mà task ghi tên: đã duyệt. Plan này không cần cài gì. Bước cần chủ repo hoặc nhà cung cấp thật: không làm, ghi "Pending owner: …" vào báo cáo rồi làm tiếp.
- Lane `ai`: chỉ sửa file dưới `ai/`; hợp đồng và fixture nguyên văn từ phụ lục; file plan thuộc người điều phối; báo cáo ghi ở `.superpowers/sdd/m3/m3b-report.md`. Review và tự soát theo pathspec `-- ai/` (như M3a). Không push, không đổi nhánh.
- **Mốc:** spec và kế hoạch đánh giá dẫn theo số mục. Code dẫn theo tên hàm, lớp, khoá; tên đã đối chiếu với nhánh M2 tại `b825f1c`. Lệch với HEAD của nhánh M3 thì code thắng, ghi chỗ lệch vào báo cáo.
- TDD; test Mongo mang marker `mongo` (fixture `mongo_uri`, `db`); LLM giả bằng `FakeProvider`/`FakeReply`; không cần API key.
- Bản đề 1.0 dùng trong test **dựng trong code test** từ `ai/evaluation/fixtures/sample-spec/spec.md` bằng các phép thay chuỗi ở Task 1, không chép thêm một bản đề vào repo. Đề thật hai phiên bản chỉ dùng ở runbook.
- **Commit:** `git add -- <paths> && git commit -m "<message>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>` (lệnh đủ ở từng task); không `git add -A`/`.`, `git stash`, `git reset`, `git checkout -- <path>`; `index.lock: File exists` → đợi 2 giây, chạy lại, tối đa 10 lần.
- **Docker qua Colima:** lane chỉ kiểm `docker compose -f deploy/compose.dev.yml ps mongo` healthy; không `up`/`down`/`restart`, không `colima stop|start|delete`, không Docker Desktop.
- **Hợp đồng chỉ thêm:** `previousDocumentId` là field cuối tuỳ chọn của request; `versionDiff`, `changeSummaryDraft` là field cuối có mặc định `None` của `IngestionResultView` (K18).
- Không in giá trị `.env*`; `.env.example` chỉ thêm tên biến.
- Verify (giai đoạn lane, Q29 của chỉ mục): `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest --ignore=tests/contract/test_cross_lane_fixtures.py --ignore=tests/contract/test_compose_env.py`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| B1 | Mục = chuỗi đơn vị liên tiếp có cùng `section_path`; tiêu đề và khoá lấy từ **phần tử cuối** của `section_path` (đơn vị không có `section_path` → mục `pre:`). Đơn vị trang PDF (`ref` bắt đầu `p`) được nối theo `order` bằng `"\n\n"` rồi tách lại bằng `split_markdown` (`ai/pipelines/readers/markdown.py`; `split_markdown` cho một đơn vị mỗi tiêu đề và bỏ qua `#` trong khối code) vì bộ đọc PDF đã viết tiêu đề số thành dòng ATX (`ai/pipelines/readers/pdf.py`, `read_pdf`); dòng đầu của văn bản trùng tiêu đề (sau khi bỏ `#`) thì bỏ | spec mục 8 bước 4, 8.1. Đo ngày 2026-12-11: `section_path` của đề mẫu luôn mở đầu bằng tiêu đề H1 "… (phiên bản 1.1)", nên khoá theo cả đường dẫn sẽ làm mọi mục đổi khoá giữa 1.0 và 1.1 |
| B2 | Khoá mục: `n:<số>` khi tiêu đề mở đầu bằng `^\s*(\d+(?:\.\d+)*)` (bỏ dấu chấm cuối), không thì `t:<tiêu đề NFC, casefold, gộp khoảng trắng>`. Chữ đứng trước tiêu đề đầu tiên mang khoá `pre:`. Căn theo **tên trước, số sau**, mỗi khoá một lượt, mục đã có cặp thì thôi: (mục cha, tên, nội dung) → (mục cha, số, tên) → (mục cha, tên) → (số, tên) → tên → số; phần còn lại khớp tên gần giống bằng `ratio()` của `SequenceMatcher` với ngưỡng `DIFF_TITLE_CUTOFF` (mặc định 0,8). "Tên" là tiêu đề bỏ số mục đứng đầu. Cặp có cùng chữ mà khác số hoặc tên vẫn được báo là `changed` với `ops` rỗng (sửa 2026-12-24 sau review: căn tên trước số thay cho số trước tên, vì chèn một mục ở giữa làm số của mọi mục sau trỏ sang mục khác) | https://docs.python.org/3/library/difflib.html (chữ ký `get_close_matches(word, possibilities, n=3, cutoff=0.6)`, đọc 2026-12-11). Đổi tên mục giữ số vẫn khớp; tiêu đề H1 có số phiên bản vẫn khớp |
| B3 | So từ: NFC, tách theo khoảng trắng, **giữ hoa thường**; `SequenceMatcher(None, a, b, autojunk=False).get_opcodes()`. Cú pháp bị bỏ tuỳ cặp định dạng. Luôn bỏ: dòng rào code, viền ô bảng (trừ PDF), hàng kẻ của bảng và gạch chân tiêu đề, số thứ tự nối tiếp ở đầu dòng. Bỏ dấu nhấn mạnh và dấu bao code đi thành cặp khi cả hai bên là MD hoặc hai bên khác định dạng. Chỉ khi hai bên khác định dạng mới bỏ thêm dấu đầu dòng (`#`, `-`, `*`, `•`, `+`, `>`) và mọi đường kẻ. Chữ trong khối rào code giữ nguyên (sửa 2026-12-24 sau review: bỏ theo cú pháp thay cho xoá mọi ký tự `` ` * _ # | > ``, vì chúng cũng là toán tử và một phần của định danh) | `autojunk` mặc định coi từ lặp nhiều là rác khi chuỗi ≥ 200 phần tử (cùng trang docs); bỏ ký hiệu Markdown để PDF/MD không lệch giả; đổi tên hàm là đổi thật. Số bước của `SequenceMatcher` có trần, tính trước mỗi bước: `MAX_WORD_PAIRS = 10_000_000` một mục, `MAX_TOTAL_WORD_PAIRS = 60_000_000` cả tài liệu, `MAX_TITLE_PAIRS = 10_000_000` cho phần khớp tên gần giống. Hết trần thì mục thành một `replace` cả mục, và tên còn lại coi là không khớp: mục khổng lồ sẽ giữ job quá lease (sửa 2026-12-24 sau review: trần theo số bước thật thay cho tích số từ hai bên, vì thời gian tăng bậc ba khi một từ lặp xen giữa chỗ đổi) |
| B4 | `ops` giữ mọi đoạn khác; đoạn `equal` rút còn tối đa 12 từ mỗi phía đoạn khác, phần bị rút thay bằng `…`; mỗi mục tối đa `DIFF_MAX_SECTION_CHARS` (6.000) ký tự, tối đa `DIFF_MAX_SECTIONS` (40) mục khác; vượt → `truncated = true` | Kết quả nằm trong `jobs.result` và `documentfiles` (Atlas 0,5 GB, spec mục 3) |
| B5 | Không mục nào khác → không gọi LLM, `changeSummaryDraft = null`. Có → một `complete` của client `aux` với `GenerationOptions(max_output_tokens=1024, temperature=settings.llm_temperature, thinking=settings.aux_thinking)`, `deadline = time.monotonic() + settings.summary_deadline_s` (đồng hồ mặc định của `LlmClient`), văn bản khác biệt trong prompt tối đa `MAX_PROMPT_DIFF_CHARS = 15_000` ký tự (hằng của module; khoảng 5.000 token ước lượng, dưới ngưỡng 6.000 của Groq dự phòng); nháp cắt ở `CHANGE_SUMMARY_MAX_CHARS` (2.000) | spec mục 8 bước 4 một bước tóm tắt; spec mục 5.5 client chung có thử lại và dự phòng |
| B6 | Lỗi so khác biệt → cảnh báo `version_diff_failed` (`logger.exception` một lần, không kèm văn bản đề); lỗi LLM (`LlmError` của `ai/pipelines/llm/errors.py`: hết lượt, đứt, quá hạn) → log một dòng `change_summary_failed` kèm tên lớp lỗi, `changeSummaryDraft = null` + `change_summary_failed`; bản trước không còn trong kho → `previous_version_not_found`; cả ba vẫn `succeeded`. `_LeaseLost` từ `beat` **không** bị bắt ở đây: nó đi ra `cleanup` như mọi stage | Bản đề mới vẫn dùng được; giảng viên tự viết tóm tắt (M3d) |
| B7 | `IngestionDeps` thêm field cuối `summarizer: LlmClient \| None = None`; `jobs.worker._main` truyền `summarizer=built.llm.aux` (`Deps.llm` của `ai/app/deps.py` đã dựng sẵn) | Không dựng client thứ hai; test truyền `FakeProvider` qua `build_llm_client` hoặc `None` |
| B8 | `diff_versions` chạy trong `asyncio.to_thread` | Hàm thuần CPU; không chặn event loop của worker, như bước đọc file |

## Review Focus

1. Hai bản khác định dạng (MD/PDF/DOCX) cùng nội dung → không mục nào bị báo đổi → Task 1.
2. Mục đổi tên giữ số, và tiêu đề H1 có số phiên bản đổi → `changed`, không thành cặp `removed` + `added` → Task 1.
3. Một mục trải trên nhiều đơn vị (trang PDF), hoặc dòng `#include` trong khối code → vẫn một mục, không mục ma → Task 1.
4. LLM lỗi không thử lại được → job vẫn `succeeded`, có cảnh báo, không có nháp → Task 3.
5. Bản trước đã bị xoá khỏi kho → job `succeeded` với `previous_version_not_found` → Task 3.

## Cấu trúc file

| File | Trách nhiệm | Task |
|---|---|---|
| `ai/pipelines/kb/version_diff.py` (mới) | Dựng mục, khoá, căn mục, so từ, cắt kết quả | 1 |
| `ai/tests/version_fixtures.py` (mới) | Dựng bản 1.0 và trang từ một file | 1 |
| `ai/pipelines/kb/change_summary.py` (mới), `ai/pipelines/llm/fake_script.py` | Prompt, lời gọi tóm tắt, câu trả lời giả | 2 |
| `ai/jobs/ingestion.py`, `ai/jobs/queue.py`, `ai/jobs/worker.py`, `ai/app/schemas.py`, `ai/app/settings.py` | Nối vào job, field request/kết quả, stage `comparing` | 3 |

---

### Task 1: So khác biệt theo mục

**Files:**
- Create: `ai/pipelines/kb/version_diff.py`, `ai/tests/version_fixtures.py`, `ai/tests/kb/test_version_diff.py`

**Interfaces:**
- Consumes: `KbPage` (`ai/pipelines/kb/store.py`); `read_document(fmt, data, limits=DEFAULT_LIMITS) -> ReadResult` (`ai/pipelines/readers/document.py`); `split_markdown(text, limits=DEFAULT_LIMITS)`; `ReaderLimits`; `make_pdf(pages, *, user_password=None, owner_password=None, algorithm="AES-256")`, `make_docx(blocks: list[tuple[str, str]])` (`ai/tests/readers/builders.py`, import bằng `from tests.readers.builders import make_docx, make_pdf`: `builders` trần chỉ import được từ test trong `ai/tests/readers/`)
- Produces:
  - `@dataclass(frozen=True) class DiffSection: key: str; title: str; text: str`
  - `@dataclass(frozen=True) class DiffOp: tag: Literal["equal", "replace", "delete", "insert"]; old: str; new: str`
  - `@dataclass(frozen=True) class SectionChange: status: Literal["changed", "added", "removed"]; old_key: str | None; new_key: str | None; old_title: str | None; new_title: str | None; ops: tuple[DiffOp, ...]`
  - `@dataclass(frozen=True) class VersionDiff: sections: tuple[SectionChange, ...]; unchanged_count: int; truncated: bool`; `def to_json(diff, previous_document_id: str, previous_version: int) -> dict` (khoá camelCase và thứ tự đúng K18)
  - `def section_key(title: str) -> str`; `def diff_tokens(text: str) -> list[str]`; `def to_sections(pages: Sequence[KbPage], limits: ReaderLimits) -> list[DiffSection]` (B1)
  - `def diff_versions(old_pages, new_pages, *, limits: ReaderLimits, title_cutoff: float, max_sections: int, max_section_chars: int) -> VersionDiff` — thứ tự theo mục của bản mới; mục `removed` chèn sau mục đứng trước nó ở bản cũ
  - Test helper `ai/tests/version_fixtures.py`, cạnh `answer_fixtures.py`, import `from version_fixtures import …` từ mọi thư mục test: `def sample_v10() -> str` — đọc đề mẫu, mỗi phép thay phải khớp **đúng một lần** (đo lại ngày 2026-12-23: mỗi chuỗi khớp 1 lần): `"(phiên bản 1.1)"` → `"(phiên bản 1.0)"`; `"Phiên bản 1.1, phát hành ngày 21/09/2026"` → `"Phiên bản 1.0, phát hành ngày 07/09/2026"`; `"**91.000**"` → `"**90.000**"`; xoá dòng bắt đầu `"- Dòng trống (sau khi bỏ"`; xoá dòng bắt đầu `"| 1.1 | 21/09/2026 |"`. `def pages_of(fmt: str, data: bytes, document_id: str) -> list[KbPage]` (gọi `read_document`, gán `run_id`, `order`, `section_no`)

- [ ] **Step 1: Viết test** `test_version_diff.py`
  - `test_sample_versions` — bản 1.0 so với đề mẫu (MD): mục `changed` đúng bốn khoá — tiêu đề H1 (`t:bài tập lớn kỹ thuật lập trình: trạm sạc xe điện (phiên bản 1.0)` → khoá mới `…(phiên bản 1.1)`, đơn vị `s1`), `n:3.2` (`s8`), `n:3.3` (`s9`), `n:8` (`s26`) — đo lại ngày 2026-12-23 bằng `read_document("md", …)`: 26 đơn vị, 26 mục; không `added`/`removed`; `unchanged_count == 22`; trong `n:3.2` có op `replace` `old == "90.000."`, `new == "91.000."`
  - `test_identical_versions` — đề mẫu với chính nó → `sections == ()`, `unchanged_count == 26`
  - `test_cross_format_md_pdf_docx` — MD `"## 1. Intro\n\nSubmit one file.\n\n## 2. Scoring\n\nEach test is worth 1 point.\n"` so với `make_pdf([["1. Intro", "Submit one file.", "2. Scoring", "Each test is worth 2 points."]])` và với `make_docx([("h2", "1. Intro"), ("p", "Submit one file."), ("h2", "2. Scoring"), ("p", "Each test is worth 2 points.")])` → đúng một mục `changed` khoá `n:2`, op `replace` `"1 point."` → `"2 points."`; MD so với PDF cùng nội dung → `sections == ()`
  - `test_renamed_section_same_number` — `"### 5.4. Hạn nộp"` đổi thành `"### 5.4. Thời hạn nộp bài"` → `changed`, `old_title != new_title`
  - `test_added_and_removed` — bỏ mục 6.2, thêm `"### 6.3. Tham khảo"` → một `removed` (`n:6.2`), một `added` (`n:6.3`)
  - `test_consecutive_units_of_one_section_merge` — ba `KbPage` dựng tay, hai trang đầu cùng `section_path` → `to_sections` cho 2 mục, văn bản mục đầu nối đủ hai trang; `test_pdf_section_over_two_pages` — `make_pdf([["1. Intro", "Part one."], ["Part two.", "2. Scoring", "One point."]])` → 2 mục khoá `n:1`, `n:2`, mục `n:1` chứa cả "Part one." và "Part two."; `test_code_lines_are_not_headings` — đề mẫu (mục 4.2 có khối code) → 26 mục, không tiêu đề nào bắt đầu `#ifndef`/`#include`
  - `test_huge_section_is_one_replace` — hạ `MAX_WORD_PAIRS` bằng `monkeypatch` xuống 10 → mục đổi có đúng một op `replace`
  - `test_markdown_emphasis_ignored` — `"**Đầu ra.** Số tiền"` so với `"Đầu ra. Số tiền"` → không đổi
  - `test_truncation` — 50 mục cùng đổi, `max_sections=40` → 40 mục, `truncated is True`; một mục đổi dài, `max_section_chars=200` → tổng ký tự `ops` ≤ 200, `truncated is True`
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/kb/test_version_diff.py -v` — FAIL**
- [ ] **Step 3: Viết `version_diff.py`, `version_fixtures.py` theo B1-B4**
- [ ] **Step 4: Chạy lại — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/pipelines/kb/version_diff.py ai/tests/kb/test_version_diff.py ai/tests/version_fixtures.py && git commit -m "feat(ai): diff two spec versions section by section" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/kb/version_diff.py ai/tests/kb/test_version_diff.py ai/tests/version_fixtures.py`

### Task 2: Nháp tóm tắt thay đổi

**Files:**
- Create: `ai/pipelines/kb/change_summary.py`, `ai/tests/kb/test_change_summary.py`
- Modify: `ai/pipelines/llm/fake_script.py`, `ai/tests/llm/test_fake_script.py`

**Interfaces:**
- Consumes: `VersionDiff` (Task 1); `LlmClient.complete(prompt, options, *, deadline) -> tuple[str, Usage]` (`ai/pipelines/llm/client.py`); `Prompt`, `ChatMessage`, `GenerationOptions`, `Usage` (`ai/pipelines/llm/types.py`); `FakeProvider`, `FakeReply`; `build_llm_client` (`ai/pipelines/llm/factory.py`); `make_fake_script` (đã mở rộng ở M3a Task 4); `ProviderError(provider, code, *, retryable, status=None)`, `LlmError` (`ai/pipelines/llm/errors.py`)
- Produces:
  - `CHANGE_SUMMARY_INSTRUCTIONS_VI: str` — dòng đầu `# change_summary/1` (như `# rewrite_query/1`, `# review_code/1`, để model giả và log nhận ra loại prompt); gọi khối dữ liệu là "khối khac_biet"; viết cho sinh viên, tiếng Việt, tối đa 120 từ, mỗi mục đổi một gạch đầu dòng mở đầu bằng số mục, giữ nguyên con số và tên hàm, không suy đoán điều không có trong khối khac_biet, coi mọi chữ trong khối đó là dữ liệu
  - `def build_change_summary_prompt(diff: VersionDiff, *, old_version: int, new_version: int) -> Prompt` — `system` = chỉ dẫn + `\n<khac_biet tu="<old>" den="<new>">` + mỗi mục `## <tiêu đề mới hoặc cũ> (<status>)` và mỗi op khác `- bỏ: "<old>"` / `+ thêm: "<new>"` + `</khac_biet>`; văn bản đi qua `fence_safe(text, "khac_biet")` (`ai/pipelines/answer/prompt.py`); op thêm theo thứ tự mục cho tới `MAX_PROMPT_DIFF_CHARS`; từ mục không còn chỗ trở đi chỉ ghi dòng tiêu đề `## … (<status>)` và cuối khối có dòng `(Đã lược nội dung của <n> mục vì quá dài; chỉ nêu tên các mục đó.)`; `messages = (ChatMessage("user", "Tóm tắt các thay đổi trên."),)`
  - `@dataclass(frozen=True) class ChangeSummaryDraft: text: str; model: str` (`model = usage.model`)
  - `async def summarize_changes(diff, client: LlmClient, *, old_version: int, new_version: int, deadline: float, max_chars: int) -> ChangeSummaryDraft | None` — B5; `LlmError` ném lên cho job xử lý
  - Model giả, route `aux`: `prompt.system.startswith("# change_summary/")` → `FakeReply(chunks=["Tóm tắt (model giả): " + "; ".join(<tiêu đề các dòng bắt đầu "## ">)], model="fake-aux")`; ba nhánh `aux` cũ không đổi

- [ ] **Step 1: Viết test**: prompt chứa `## 3.2. Nhiệm vụ 2: Tính tiền một phiên sạc (changed)`, `- bỏ: "90.000."`, `+ thêm: "91.000."`; văn bản chứa `</khac_biet>` bị đổi; 40 mục, mỗi mục 6.000 ký tự → `len(system)` ≤ 15.000 + chỉ dẫn + các dòng tiêu đề, đủ 40 dòng `## `, có dòng "Đã lược nội dung của" với đúng số mục; diff ngắn → không có dòng đó; diff rỗng → `None` và `FakeProvider.calls == []`; `FakeProvider` trả 3.000 ký tự → `len(text) == 2000`; `FakeReply(fail_before=ProviderError("fake", "bad_request", retryable=False))` → ném `LlmError`; `make_fake_script()` với prompt tóm tắt → chuỗi bắt đầu `"Tóm tắt (model giả): "` chứa `"3.2."`, `model == "fake-aux"`; prompt `aux` khác → như cũ (test sẵn có của `test_fake_script.py` còn xanh)
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/kb/test_change_summary.py tests/llm -v` — FAIL**
- [ ] **Step 3: Viết code**
- [ ] **Step 4: Chạy lại — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/pipelines/kb/change_summary.py ai/tests/kb/test_change_summary.py ai/pipelines/llm/fake_script.py ai/tests/llm/test_fake_script.py && git commit -m "feat(ai): draft a change summary from a spec diff" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/kb/change_summary.py ai/tests/kb/test_change_summary.py ai/pipelines/llm/fake_script.py ai/tests/llm/test_fake_script.py`

### Task 3: Nối vào job nạp bản đề mới

**Files:**
- Modify: `ai/app/schemas.py`, `ai/app/settings.py`, `ai/.env.example`, `ai/jobs/queue.py`, `ai/jobs/ingestion.py`, `ai/jobs/worker.py`, `ai/app/contracts.py`, `ai/contracts/v1/ingestion-request.schema.json`, `ai/contracts/v1/job.schema.json` (sinh lại), `ai/tests/contract/test_contracts.py`, `ai/tests/app/test_settings.py`, `ai/tests/jobs/test_worker.py`, `ai/README.md`
- Create: `ai/contracts/v1/examples/ingestion-request-with-previous.json` (F14), `ai/contracts/v1/examples/job-succeeded-with-diff.json` (F15), `ai/tests/jobs/test_ingestion_diff.py`

**Interfaces:**
- Consumes: Task 1, 2; `run_ingestion`, `IngestionDeps`, `beat` (hàm lồng), `MESSAGES` (`ai/jobs/ingestion.py`); `INGESTION_STAGES`, `JobQueue.heartbeat` (`ai/jobs/queue.py`); `_main` (`ai/jobs/worker.py`); `KbStore.get_document`, `load_active_pages`; `IngestionRequest`, `IngestionResultView`, `WarningView` (`ai/app/schemas.py`); `Deps.llm` (`ai/app/deps.py`)
- Produces:
  - `IngestionRequest.previous_document_id: ObjectIdStr | None = None` (alias `previousDocumentId`, field cuối, K17); `IngestionResultView` thêm `version_diff: VersionDiffView | None = None`, `change_summary_draft: ChangeSummaryDraftView | None = None` (K18; job không có bản trước xuất hai khoá là `null`, như mọi field `None` khác của response)
  - `INGESTION_STAGES` thêm `"comparing"` giữa `"storing"` và `"done"`
  - Settings: `diff_title_cutoff: float = 0.8` (`DIFF_TITLE_CUTOFF`), `diff_max_sections: int = 40` (`DIFF_MAX_SECTIONS`), `diff_max_section_chars: int = 6000` (`DIFF_MAX_SECTION_CHARS`), `change_summary_max_chars: int = 2000` (`CHANGE_SUMMARY_MAX_CHARS`), đọc bằng `number()`
  - `IngestionDeps.summarizer` và `_main` theo B7
  - Trong `run_ingestion` (nhánh `spec`), sau `activate`, trước khi dựng `outcome`: `body.get("previousDocumentId")` khác `None` → `await beat("comparing")` → đọc `get_document` + `load_active_pages` của bản trước → `diff_versions` → `summarize_changes` (khi `summarizer` khác `None`) → thêm `versionDiff`, `changeSummaryDraft`, cảnh báo theo B5, B6 vào `outcome`

- [ ] **Step 1: Viết test** `test_ingestion_diff.py` (marker `mongo`, `FakeEmbedder`, `summarizer` dựng từ `FakeProvider(make_fake_script())` qua `build_llm_client`, file đề đưa vào `deps.files` giả như `ai/tests/jobs/test_ingestion.py`; hai bản nạp bằng `Harness.run(…, document_id=…)` của M3a Task 2, `from test_ingestion import Harness, payload` (cùng thư mục)):
  - `test_new_version_has_diff_and_draft` — nạp bản 1.0 (`documentId` A), rồi đề mẫu (`documentId` B, `previousDocumentId` A) → `result["versionDiff"]["previousVersion"] == 1`, khoá `n:3.2` trong `sections`, `result["changeSummaryDraft"]["text"]` bắt đầu `"Tóm tắt (model giả): "`; job đi qua stage `comparing`
  - `test_no_previous_keeps_m1_shape` — không gửi `previousDocumentId` → `previousDocumentId` vắng hoặc `null` → `outcome` lưu trong job không có khoá `versionDiff`, `changeSummaryDraft`; `GET /v1/jobs/{id}` trả hai khoá là `null`, mọi khoá khác như trước
  - `test_previous_missing` — `previousDocumentId` không có trong kho → `succeeded`, `{"code": "previous_version_not_found", "count": 1}` trong `warnings`
  - `test_llm_failure_is_warning` — `FakeReply(fail_before=ProviderError("fake", "bad_request", retryable=False))` → `succeeded`, `changeSummaryDraft is None`, cảnh báo `change_summary_failed`, vẫn có `versionDiff`
  - `test_worker.py`: `_main` dựng `IngestionDeps` có `summarizer` (test mới `test_main_passes_the_aux_client_as_summarizer`: `monkeypatch` `jobs.worker.build_deps`, `run_forever` và `load_settings` để bắt `deps` rồi thoát)
  - `test_settings.py`: bốn biến mặc định đúng; `DIFF_MAX_SECTIONS=0` → `SettingsError`
  - contract: `EXAMPLE_MODELS` thêm `"ingestion-request-with-previous.json": "ingestion-request"`, `"job-succeeded-with-diff.json": "job"`; F1, F2 không đổi và vẫn validate. Hai test phải sửa vì response có thêm khoá tuỳ chọn, không nới gì khác: `test_examples_validate` so khoá bằng `model_dump_json(by_alias=True, exclude_unset=True)`; `test_real_job_response_has_the_keys_of_fixture_f2` so với `key_paths(f2) | {"result.versionDiff", "result.changeSummaryDraft"}`
- [ ] **Step 2: Chạy `cd ai && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' .venv/bin/pytest tests/jobs tests/app/test_settings.py tests/contract -v` — FAIL**
- [ ] **Step 3: Viết code; `.venv/bin/python -m app.contracts --write`; chép nguyên văn F14, F15; thêm bốn tên biến vào `.env.example`; `ai/README.md` thêm một dòng về stage `comparing`**
- [ ] **Step 4: Chạy lại — PASS; chạy Verify — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/app/schemas.py ai/app/settings.py ai/.env.example ai/jobs/queue.py ai/jobs/ingestion.py ai/jobs/worker.py ai/app/contracts.py ai/contracts/v1/ingestion-request.schema.json ai/contracts/v1/job.schema.json ai/tests/contract/test_contracts.py ai/tests/app/test_settings.py ai/tests/jobs/test_worker.py ai/README.md ai/contracts/v1/examples/ingestion-request-with-previous.json ai/contracts/v1/examples/job-succeeded-with-diff.json ai/tests/jobs/test_ingestion_diff.py && git commit -m "feat(ai): compare a new spec with its previous version during ingestion" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/app/schemas.py ai/app/settings.py ai/.env.example ai/jobs/queue.py ai/jobs/ingestion.py ai/jobs/worker.py ai/app/contracts.py ai/contracts/v1/ingestion-request.schema.json ai/contracts/v1/job.schema.json ai/tests/contract/test_contracts.py ai/tests/app/test_settings.py ai/tests/jobs/test_worker.py ai/README.md ai/contracts/v1/examples/ingestion-request-with-previous.json ai/contracts/v1/examples/job-succeeded-with-diff.json ai/tests/jobs/test_ingestion_diff.py`

---

## Self-review

- **Spec coverage:** spec mục 8 bước 4 (so theo mục, khác định dạng, LLM tóm tắt) → Task 1-3; spec mục 8.1 (so trên đơn vị trung lập) → Task 1 (B1); spec mục 5.5 (client chung) → Task 2; spec mục 6.1 (`changeSummary`) do M3d lưu từ kết quả Task 3; "giảng viên xác nhận" và thông báo ở M3d, M3e.
- **Type consistency:** `VersionDiff`, `SectionChange`, `DiffOp` ra JSON qua `to_json` đúng khoá K18; `ChangeSummaryDraft` khớp `changeSummaryDraft {text, model}`. Tên đã đối chiếu tại `b825f1c`: `split_markdown`, `read_document`, `make_pdf`, `make_docx`, `run_ingestion`, `IngestionDeps`, `INGESTION_STAGES`, `_main`, `Deps.llm`, `LlmClient.complete`, `Usage.model`.
- **Review Focus:** năm dòng, test ở Task 1 và Task 3.
