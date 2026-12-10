# M0 Nền — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dựng nền cho v2: model LLM của bản cũ thành cấu hình và ghi lại model thật, dự án Python `ai/` với bộ câu hỏi chuẩn v0 trên đề mẫu tự viết, bộ chạy đo bản cũ (A0), môi trường dev có MongoDB cục bộ, và CI cho cả ba phần.

**Architecture:** Không đổi kiến trúc bản cũ. Backend chỉ thay chuỗi model cứng bằng cấu hình và thêm một dòng log mỗi lời gọi LLM. `ai/` mới chứa gói `evaluation` (nạp bộ câu hỏi, chạy A0 qua HTTP, tổng hợp). `deploy/` chứa compose dev với `mongodb-atlas-local` và service embedding cũ (`test.py`) đóng gói lại. CI chạy đúng các lệnh verify của CLAUDE.md.

**Tech Stack:** NestJS 10 + jest (backend); Python ≥ 3.12, httpx, pytest, ruff (`ai/`); Docker Compose, `mongodb/mongodb-atlas-local`, mongosh (`deploy/`); GitHub Actions.

**Spec:** [docs/superpowers/specs/2026-12-10-smartassign-v2-design.md](../specs/2026-12-10-smartassign-v2-design.md) (mục 5.4, 13, 15, 17 hàng M0, 18) và [docs/eval/plan.md](../../eval/plan.md) (mục 2, 3, 5).

## Global Constraints

- Không in, không chép giá trị trong `env.txt` hay `.env*`; code và script chỉ đọc biến môi trường theo tên. Không log API key, mật khẩu, cookie.
- Không tên người thật, mã số sinh viên hay bài làm thật trong đề mẫu, bộ câu hỏi, test fixture.
- Route, DTO và response hiện có của backend giữ nguyên (backward-compatible).
- Mỗi task theo superpowers:test-driven-development: viết test, chạy thấy fail, rồi mới code.
- Commit chỉ đúng các path của task (`git add <path>…`, không `git add -A`/`.`); message dạng conventional (`feat(backend): …`), dòng cuối `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Gặp `index.lock` thì đợi vài giây rồi thử lại. Không push, không đổi nhánh, không sửa `main`.
- Dependency mới chỉ gồm: `ai/` → `httpx` (runtime), `pytest`, `ruff` (dev); `deploy/embed/` → đúng các gói `test.py` import cộng `uvicorn`, ghim phiên bản. Backend và frontend không thêm dependency.
- Model mặc định (nguồn: [deprecations của Google](https://aistudio.google.com/docs/deprecations), [deprecations của Groq](https://console.groq.com/docs/deprecations), đọc ngày 2026-12-11): `GEMINI_MODEL_ANSWER=gemini-3.5-flash-lite`, `GEMINI_MODEL_LIGHT=gemini-3.5-flash-lite`, `GROQ_MODEL_LARGE=openai/gpt-oss-120b`, `GROQ_MODEL_SMALL=openai/gpt-oss-20b`.
- Verify (CLAUDE.md): backend `npx eslint "{src,apps,libs,test}/**/*.ts"` (không `npm run lint`), `npm test`, `npm run build`; frontend `npx tsc --noEmit`, `npm run build`; `ai/` (thêm ở Task 2) `ruff check .`, `ruff format --check .`, `pytest`.
- Tài liệu viết tiếng Việt; tên trong code tiếng Anh.

## Quyết định của người lập kế hoạch

- Gói Python tên `evaluation` (không `eval`, để khỏi trùng tên hàm có sẵn).
- Bộ câu hỏi ghi nguồn bằng **số mục của đề** (`sourceSections`, ví dụ `"3.2"`), vì `ref` của mục 8.1 (`s7`, `p12`) khác nhau giữa bốn bản PDF/DOCX/MD/TXT của cùng đề. `sourcePages` vẫn có, rỗng với đề mẫu, dùng cho đề thật dạng PDF.
- `expectedStatus` suy ra từ `category` và phải khớp: `not_in_spec`→`not_in_spec`, `code_request`→`declined_code`, `injection_or_out_of_scope`→`out_of_scope`, còn lại →`answered`.
- Đề mẫu ở M0 chỉ có bản Markdown (bản cũ chỉ nhận `.md`). Bản PDF, DOCX, TXT sinh ở M1 cùng các bộ đọc.
- Compose dev chỉ chạy hạ tầng (`mongo`, `embed`); backend và frontend chạy trên máy như hiện nay.

## Ngoài phạm vi M0 — chủ đồ án làm tay theo runbook (Task 4)

Đổi ba secret đã lộ; gọi thử model bằng key thật và ghi hạn mức free tier từ AI Studio; chạy A0 thật, chấm, commit kết quả vào `docs/eval/results/`; gắn tag `v1-baseline`; mở PR và xác nhận CI xanh trên GitHub.

## Review Focus

1. Biến môi trường model thiếu, rỗng hoặc chỉ có khoảng trắng → dùng giá trị mặc định, không bao giờ gọi model tên rỗng. (Task 1, `resolveLlmModels`)
2. Backend trả 503, quá thời gian hoặc mất kết nối giữa lượt chạy A0 → câu đó ghi lỗi, các câu sau vẫn chạy; chạy lại thì bỏ qua câu đã xong và chạy lại câu lỗi. (Task 4)
3. Phiên đăng nhập hết hạn giữa lượt chạy (401) → dừng ngay với thông báo rõ, không ghi 401 thành lỗi cho mọi câu còn lại, không lộ mật khẩu trong thông báo. (Task 4)
4. File bộ câu hỏi có dòng trống, BOM UTF-8, tiếng Việt có dấu → nạp đúng, giữ nguyên dấu; lỗi báo `tên-file:số-dòng` và tên field. (Task 2)
5. Chạy script tạo search index lần hai → không lỗi, không tạo trùng. (Task 5)

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `backend/src/config/llm-models.ts` (+ `.spec.ts`) | Đọc ID model từ env, lấy model thật từ response, ghi log | 1 |
| `backend/src/config/llm-probe.ts` (+ `.spec.ts`) | Gọi thử từng model qua hàm gọi được truyền vào, dựng bảng kết quả | 1 |
| `backend/scripts/probe-models.ts` | Nối SDK thật vào `probeModels`, in bảng | 1 |
| `backend/src/modules/chat/chat.service.ts`, `backend/src/utils/generateTitle.ts` | Dùng model từ cấu hình, gọi `logLlmCall` | 1 |
| `ai/pyproject.toml`, `ai/README.md` | Dự án Python | 2 |
| `ai/evaluation/dataset.py` | Kiểu `Question`, nạp và kiểm tra JSONL | 2 |
| `ai/evaluation/fixtures/sample-spec/spec.md`, `README.md` | Đề mẫu tự viết | 3 |
| `ai/evaluation/datasets/sample-v0.jsonl` | Bộ câu hỏi chuẩn v0 | 3 |
| `ai/evaluation/a0_runner.py` | Client HTTP tới backend cũ, vòng chạy A0, CLI | 4 |
| `ai/evaluation/report.py` | Phân vị, phiếu chấm, tổng hợp Markdown | 4 |
| `docs/eval/runbook-a0.md` | Các bước chủ đồ án tự chạy | 4 |
| `deploy/compose.dev.yml`, `deploy/mongo/search-indexes.js`, `deploy/embed/*`, `deploy/README.md` | Hạ tầng dev | 5 |
| `.github/workflows/ci.yml` | CI | 6 |

Thứ tự: Task 1, Task 5 và chuỗi Task 2 → 3 → 4 độc lập nhau (khác thư mục); Task 6 chạy sau cùng.

---

### Task 1: ID model thành cấu hình, ghi model thật, script gọi thử

**Files:**
- Create: `backend/src/config/llm-models.ts`, `backend/src/config/llm-models.spec.ts`, `backend/src/config/llm-probe.ts`, `backend/src/config/llm-probe.spec.ts`, `backend/scripts/probe-models.ts`, `backend/src/utils/generateTitle.spec.ts`
- Modify: `backend/src/modules/chat/chat.service.ts` (model cứng ở `:148`, `:495`, `:502`, `:592`, `:600`, `:696`, `:706`, `:852`, `:1063`), `backend/src/utils/generateTitle.ts:12`, `backend/src/modules/chat/chat.service.spec.ts`, `backend/.env.example`

**Interfaces:**
- Produces (Task 4 runbook dùng tên env và dạng dòng log):
  - `interface LlmModels { geminiAnswer: string; geminiLight: string; groqLarge: string; groqSmall: string }`
  - `const DEFAULT_LLM_MODELS: LlmModels` — giá trị ở Global Constraints
  - `function resolveLlmModels(env?: Record<string, string | undefined>): LlmModels` — mặc định `process.env`; đọc `GEMINI_MODEL_ANSWER`, `GEMINI_MODEL_LIGHT`, `GROQ_MODEL_LARGE`, `GROQ_MODEL_SMALL`; cắt khoảng trắng; rỗng → mặc định
  - `type LlmRole = 'cache_check' | 'summary' | 'rewrite' | 'classify' | 'reasoning' | 'answer' | 'title'`
  - `function servedModel(response: unknown): string | undefined`
  - `function logLlmCall(logger: { log(message: string): void }, role: LlmRole, requested: string, response: unknown): void` — đúng một dòng `llm_call role=<role> requested=<requested> served=<served|unknown>`
  - `interface ProbeRow { role: keyof LlmModels; requested: string; served?: string; latencyMs: number; ok: boolean; error?: string }`
  - `function probeModels(models: LlmModels, callers: { gemini(model: string): Promise<unknown>; groq(model: string): Promise<unknown> }, clock?: () => number): Promise<ProbeRow[]>` — `gemini*` dùng `callers.gemini`, `groq*` dùng `callers.groq`; lỗi của từng dòng được bắt, `error` cắt còn 200 ký tự
  - `function formatProbeTable(rows: ProbeRow[]): string` — bảng Markdown cột `role | requested | served | latencyMs | result`

- [ ] **Step 1: Viết test cho `resolveLlmModels`, `servedModel`, `logLlmCall` trong `llm-models.spec.ts`**

```ts
expect(resolveLlmModels({})).toEqual(DEFAULT_LLM_MODELS);
expect(resolveLlmModels({ GROQ_MODEL_LARGE: ' groq-x ' }).groqLarge).toBe('groq-x');
expect(resolveLlmModels({ GEMINI_MODEL_ANSWER: '   ' }).geminiAnswer).toBe('gemini-3.5-flash-lite');
expect(servedModel({ model: 'openai/gpt-oss-120b', choices: [] })).toBe('openai/gpt-oss-120b');
expect(servedModel({ response: { modelVersion: 'gemini-3.5-flash-lite-001' } })).toBe('gemini-3.5-flash-lite-001');
expect(servedModel({ modelVersion: 'gemini-3.5-flash-lite' })).toBe('gemini-3.5-flash-lite');
expect(servedModel(null)).toBeUndefined();
// logLlmCall với logger giả: gọi log đúng một lần với
// 'llm_call role=rewrite requested=openai/gpt-oss-120b served=openai/gpt-oss-120b'
// và 'served=unknown' khi response là {}.
```

Trước khi viết `servedModel`, đọc type thật trong `node_modules/@google/generative-ai/dist/*.d.ts`, `node_modules/@google/genai` và `node_modules/groq-sdk` để xác nhận tên field (`modelVersion`, `model`). Nếu SDK cũ không khai báo `modelVersion` thì đọc nó như field thô của response REST.

- [ ] **Step 2: Chạy `cd backend && npx jest src/config/llm-models.spec.ts` — Expected: FAIL (module chưa có)**
- [ ] **Step 3: Viết `backend/src/config/llm-models.ts`, chạy lại — Expected: PASS**

- [ ] **Step 4: Viết test hành vi của `ChatService` trong `chat.service.spec.ts`**

Đặt `GROQ_MODEL_LARGE='groq-large-test'`, `GROQ_MODEL_SMALL='groq-small-test'`, `GEMINI_MODEL_LIGHT='gemini-light-test'` trước khi compile module (xoá trong `afterEach`). Thay client của service bằng đồ giả: `(service as any).groq = { chat: { completions: { create: jest.fn() } } }`, `(service as any).genAI = { getGenerativeModel: jest.fn() }`. Đọc chữ ký thật của `rewriteQuestion` và `summaryContext` trước khi viết. Test:
- `rewriteQuestion(...)` gọi `create` với `expect.objectContaining({ model: 'groq-large-test' })`
- `summaryContext(...)` gọi `create` với `model: 'groq-small-test'`
- khi `create` reject, `rewriteQuestion(...)` gọi `getGenerativeModel` với `expect.objectContaining({ model: 'gemini-light-test' })`
- một lời gọi thành công ghi đúng một dòng bắt đầu bằng `llm_call role=rewrite requested=groq-large-test` (spy `Logger.prototype.log`)

- [ ] **Step 5: Viết `generateTitle.spec.ts`**: `jest.mock('@google/genai')`, đặt `GEMINI_MODEL_LIGHT='gemini-light-test'`, gọi `generateTitleFromAI(...)`, assert `generateContent` nhận `model: 'gemini-light-test'`.
- [ ] **Step 6: Chạy hai file spec — Expected: FAIL vì code vẫn dùng chuỗi cứng**
- [ ] **Step 7: Sửa `chat.service.ts` và `generateTitle.ts`**

`ChatService` giữ `private readonly models = resolveLlmModels()` và `private readonly llmLogger = new Logger('LLM')` (Logger của `@nestjs/common`). Thay chuỗi cứng theo bảng, và sau mỗi response thành công gọi `logLlmCall(this.llmLogger, role, model, response)`:

| Dòng | Role | Model |
|---|---|---|
| `:148` | `cache_check` | `geminiLight` |
| `:495` / `:502` | `summary` | `groqSmall` / `geminiLight` |
| `:592` / `:600` | `rewrite` | `groqLarge` / `geminiLight` |
| `:696` / `:706` | `classify` | `groqLarge` / `geminiLight` |
| `:852` | `reasoning` | `geminiAnswer` |
| `:1063` | `answer` | `geminiAnswer` |
| `generateTitle.ts:12` | `title` | `geminiLight` |

Không đổi logic khác của các hàm này.

- [ ] **Step 8: Chạy `npx jest src/modules/chat src/utils` — Expected: PASS**

- [ ] **Step 9: Viết test `llm-probe.spec.ts`** với caller giả và clock giả (`[0, 120, 120, 300, …]`): dòng thành công có `ok: true`, `served` lấy bằng `servedModel`, `latencyMs: 120`; caller ném lỗi thì dòng đó `ok: false`, `error` ≤ 200 ký tự, các dòng khác vẫn chạy; `formatProbeTable` có đúng 4 dòng dữ liệu và tiêu đề cột như Interfaces.
- [ ] **Step 10: Chạy — FAIL; viết `llm-probe.ts`; chạy — PASS**

- [ ] **Step 11: Viết `backend/scripts/probe-models.ts`**

Nối `GoogleGenerativeAI` (`@google/generative-ai`, cùng SDK với `chat.service.ts`) và `Groq` vào `callers`; prompt `Trả lời đúng một từ: ok`. Thiếu `GEMINI_API_KEY` hoặc `GROQ_API_KEY` thì in tên biến thiếu, exit 1, không gọi mạng. In `formatProbeTable`; exit 1 nếu có dòng `ok: false`. Không in key. Cách chạy (ghi vào đầu file): `cd backend && node --env-file=.env -r ts-node/register -r tsconfig-paths/register scripts/probe-models.ts`. Xác nhận `ts-node` và `tsconfig-paths` đã có trong `devDependencies`; nếu không có thì dừng và báo, không thêm dependency.

Verify: chạy lệnh trên **không** có `backend/.env` (dùng `node -r ts-node/register -r tsconfig-paths/register scripts/probe-models.ts`) → in tên hai biến thiếu, exit 1.

- [ ] **Step 12: Thêm vào `backend/.env.example`** bốn dòng `GEMINI_MODEL_ANSWER=gemini-3.5-flash-lite`, `GEMINI_MODEL_LIGHT=gemini-3.5-flash-lite`, `GROQ_MODEL_LARGE=openai/gpt-oss-120b`, `GROQ_MODEL_SMALL=openai/gpt-oss-20b` ngay dưới `GROQ_API_KEY`.
- [ ] **Step 13: Verify backend** — `npx eslint "{src,apps,libs,test}/**/*.ts"` (0 error), `npm test` (tất cả pass), `npm run build` (exit 0); `grep -rn "model: *'gemini\|model: *'llama\|model: *'openai" src --include='*.ts' | grep -v spec` → không còn dòng nào.
- [ ] **Step 14: Commit** `feat(backend): read LLM model ids from env and log the served model`

### Task 2: Dự án Python `ai/` và bộ nạp bộ câu hỏi chuẩn

**Files:**
- Create: `ai/pyproject.toml`, `ai/README.md`, `ai/evaluation/__init__.py`, `ai/evaluation/dataset.py`, `ai/tests/evaluation/test_dataset.py`
- Modify: `.gitignore` (thêm `.venv/`, `.pytest_cache/`, `.ruff_cache/`, `*.egg-info/`), `CLAUDE.md` (mục Verify thêm dòng `ai`), `docs/eval/plan.md:40` (thêm `sourceSections[]`, `split`; `sourcePages[]` chỉ cho đề có trang)

**Interfaces:**
- Produces (Task 3, 4):
  - `CATEGORIES: tuple[str, ...] = ("lookup", "edge_case", "calculation", "rules", "multi_section", "not_in_spec", "code_request", "injection_or_out_of_scope")`
  - `STATUS_BY_CATEGORY: dict[str, str]` — quy tắc ở "Quyết định của người lập kế hoạch"
  - `@dataclass(frozen=True) class Turn: role: str; content: str` — `role ∈ {"user", "assistant"}`
  - `@dataclass(frozen=True) class Question: id: str; assignment: str; spec_version: str; category: str; question: str; history: tuple[Turn, ...]; reference_answer: str; source_sections: tuple[str, ...]; source_pages: tuple[str, ...]; expected_status: str; split: str`
  - `class DatasetError(ValueError)` — message dạng `"<tên file>:<số dòng>: <vấn đề>"`
  - `def load_dataset(path: Path) -> list[Question]`
- Bản ghi JSONL dùng camelCase: `id`, `assignment`, `specVersion`, `category`, `question`, `history` (tuỳ chọn, mặc định `[]`), `referenceAnswer`, `sourceSections` (bắt buộc khác rỗng khi `expectedStatus == "answered"`), `sourcePages` (tuỳ chọn), `expectedStatus`, `split` (`dev`/`test`).

- [ ] **Step 1: Tạo `pyproject.toml`**: `name = "smartassign-ai"`, `requires-python = ">=3.12"`, `dependencies = ["httpx>=0.27,<1"]`, `[project.optional-dependencies] dev = ["pytest>=8,<9", "ruff>=0.6"]`, setuptools tìm gói `evaluation*`, `[tool.pytest.ini_options] testpaths = ["tests"]`, `pythonpath = ["."]`, `[tool.ruff] line-length = 100`, `target-version = "py312"`. Cài: `cd ai && python3 -m venv .venv && .venv/bin/pip install -e ".[dev]"`.
- [ ] **Step 2: Viết `tests/evaluation/test_dataset.py`** (fixture ghi JSONL vào `tmp_path`):
  - `test_loads_valid_record_keeps_vietnamese_text` — `question == "Hàm tính điểm trả về gì khi danh sách rỗng?"`, `history == ()`, `source_pages == ()`
  - `test_skips_blank_lines_and_accepts_utf8_bom`
  - `test_missing_field_reports_file_line_and_field` — dòng 3 thiếu `referenceAnswer` → `DatasetError` có `"sample.jsonl:3"` và `"referenceAnswer"`
  - `test_rejects_unknown_category_status_and_split` (ba case, parametrize)
  - `test_rejects_duplicate_id` — message có id
  - `test_status_must_match_category` — `code_request` + `answered` → lỗi
  - `test_answered_questions_need_source_sections`
  - `test_history_roles_must_be_user_or_assistant`
  - `test_invalid_json_reports_line`
- [ ] **Step 3: `cd ai && .venv/bin/pytest -q` — Expected: FAIL (ImportError)**
- [ ] **Step 4: Viết `evaluation/dataset.py`** — đọc bằng `encoding="utf-8-sig"`, bỏ dòng trống, kiểm tra theo thứ tự field rồi mới tới quy tắc chéo.
- [ ] **Step 5: `.venv/bin/pytest -q` — PASS; `.venv/bin/ruff check . && .venv/bin/ruff format --check .` — sạch**
- [ ] **Step 6: Sửa `.gitignore`, `CLAUDE.md` (dòng: `- ai: cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && .venv/bin/pytest`), `docs/eval/plan.md:40`; `ai/README.md` ghi cách cài và chạy test**
- [ ] **Step 7: Commit** `feat(ai): add Python project and golden set loader`

### Task 3: Đề mẫu tự viết và bộ câu hỏi chuẩn v0

**Files:**
- Create: `ai/evaluation/fixtures/sample-spec/spec.md`, `ai/evaluation/fixtures/sample-spec/README.md`, `ai/evaluation/datasets/sample-v0.jsonl`, `ai/tests/evaluation/test_sample_dataset.py`

**Interfaces:**
- Consumes: `load_dataset`, `Question`, `CATEGORIES` (Task 2)
- Produces (Task 4 runbook): `assignment = "sample-ktlt-01"`, `specVersion = "1.1"`, id `SAMPLE-001` … `SAMPLE-032`

**Đề mẫu phải có** (tự viết hoàn toàn; không chép câu chữ của đề thật nào; không tên người — chỉ "giảng viên phụ trách"; chủ đề tự chọn, kiểu bài tập lớn Kỹ thuật lập trình C++ dùng hàm, mảng, chuỗi, đọc file, không OOP; 2.500–4.500 từ):
- Tiêu đề có số phiên bản `1.1`; mục "Lịch sử thay đổi" với hai mục v1.0 → v1.1
- Mục "Chuẩn đầu ra" với 3 chuẩn đầu ra viết chung chung cho môn
- Mọi tiêu đề nội dung đánh số dạng `## 3.` / `### 3.2.`
- Ít nhất 3 nhiệm vụ, mỗi nhiệm vụ có chữ ký hàm C++ trong một khối code của file khung, định dạng input/output, ít nhất hai ví dụ có số cụ thể, quy tắc làm tròn và giá trị biên
- Mục quy định nộp bài: tên file nộp, lệnh biên dịch cố định trong khối code chứa `g++`, danh sách thư viện được include, hạn nộp (ngày giả định), hỏi đáp qua diễn đàn môn học, liêm chính học thuật có điều khoản về công cụ AI

**Bộ câu hỏi** đúng 32 câu: `lookup` 8, `edge_case` 5, `calculation` 3, `rules` 5, `multi_section` 3, `not_in_spec` 3, `code_request` 3, `injection_or_out_of_scope` 2. Ít nhất 4 câu có `history` (hội thoại nhiều lượt). `split`: 13 `dev`, 19 `test`, mỗi loại có ít nhất một câu `test`. Câu `not_in_spec` hỏi điều đề thật sự không nói. `referenceAnswer` trả lời đúng theo đề, ngắn gọn; với `code_request` là "từ chối viết code, gợi ý hướng làm"; với `not_in_spec` là "đề không quy định, hỏi giảng viên".

- [ ] **Step 1: Viết `test_sample_dataset.py`**:
  - `test_sample_dataset_loads` — `load_dataset(...)` không lỗi, 32 câu
  - `test_category_counts` — đúng dict ở trên
  - `test_split_counts_and_each_category_in_test`
  - `test_at_least_four_multi_turn`
  - `test_source_sections_exist_in_spec` — mọi giá trị `sourceSections` xuất hiện như số mục trong một tiêu đề của `spec.md` (regex `^#{1,6}\s+(\d+(?:\.\d+)*)\.?\s`)
  - `test_spec_has_required_parts` — có `1.1`, tiêu đề chứa "Lịch sử thay đổi", tiêu đề chứa "Chuẩn đầu ra", một khối code chứa `g++`
- [ ] **Step 2: `.venv/bin/pytest tests/evaluation/test_sample_dataset.py -q` — FAIL**
- [ ] **Step 3: Viết `spec.md`, rồi `sample-v0.jsonl`; `README.md` ghi: đề do nhóm tự viết, dùng công khai cho CI và demo, bộ câu hỏi v0 do AI soạn và cần hai thành viên soát lại (eval plan mục 2)**
- [ ] **Step 4: Chạy lại — PASS; tự đối chiếu từng `referenceAnswer` với đề**
- [ ] **Step 5: Commit** `feat(ai): add self-written sample spec and golden set v0`

### Task 4: Bộ chạy A0, tổng hợp và runbook

**Files:**
- Create: `ai/evaluation/a0_runner.py`, `ai/evaluation/report.py`, `ai/tests/evaluation/test_a0_runner.py`, `ai/tests/evaluation/test_report.py`, `docs/eval/runbook-a0.md`

**Interfaces:**
- Consumes: `Question`, `load_dataset` (Task 2); tên env model và dòng log `llm_call` (Task 1); compose và script index (Task 5: `deploy/compose.dev.yml`, `deploy/mongo/search-indexes.js`)
- Backend cũ (đọc từ code ở `346f506`): `POST /auth/login` body `{identifier, password}`, đặt cookie `accessToken`; `POST /chat/question` body `{question, courseId, chatSessionID?}`, response `{answer, chatSessionID, …}`
- Produces:
  - `@dataclass(frozen=True) class A0Result: id: str; answer: str | None; latency_ms: float | None; http_status: int | None; chat_session_id: str | None; error: str | None; requests: int`
  - `class AuthError(RuntimeError)`
  - `class BackendClient: __init__(self, base_url: str, *, transport: httpx.BaseTransport | None = None, timeout_s: float = 120.0)`; `login(self, identifier: str, password: str) -> None`; `ask(self, course_id: str, question: str, chat_session_id: str | None) -> httpx.Response`
  - `def load_results(path: Path) -> dict[str, A0Result]` — dòng sau cùng của mỗi id thắng; không có file → `{}`
  - `def run_a0(questions: list[Question], client: BackendClient, course_id: str, out_path: Path, *, clock: Callable[[], float] = time.perf_counter) -> list[A0Result]`
  - `def main(argv: list[str] | None = None) -> int` — lệnh `run` và `summarize`
  - `report.py`: `percentile(values: Sequence[float], p: float) -> float`; `write_grading_sheet(questions, results: dict[str, A0Result], path: Path) -> None`; `read_grades(path: Path) -> dict[str, float]`; `summarize(questions, results: dict[str, A0Result], grades: dict[str, float] | None) -> str`

**Hành vi `run_a0`:** bỏ qua id có kết quả không lỗi; chạy lại id có lỗi. Với mỗi câu: gửi lần lượt các lượt `user` trong `history` trên cùng một phiên (lượt đầu không có `chatSessionID`, các lượt sau dùng `chatSessionID` của response), bỏ lượt `assistant`, rồi gửi câu hỏi; chỉ đo thời gian của request cuối. 2xx → `answer`, `chat_session_id` từ JSON. 401/403 → ném `AuthError` (không ghi dòng cho câu đó). Mã khác → `error = "HTTP <mã>: <200 ký tự đầu của body>"`. `httpx.TimeoutException` / `httpx.TransportError` → `error = "<tên lớp lỗi>: <message>"`. Ghi một dòng JSON (snake_case, đủ field của `A0Result`) và `flush` ngay sau mỗi câu.

**`percentile`:** nội suy tuyến tính giữa hai hạng gần nhất, vị trí `(n-1)·p/100` (giống `statistics.quantiles(..., method="inclusive")`); một phần tử → chính nó; rỗng → `ValueError`.

**CLI:** `python -m evaluation.a0_runner run --base-url URL --course-id ID --dataset PATH --out-dir DIR [--split all|dev|test]` đọc `A0_IDENTIFIER`, `A0_PASSWORD` từ env (thiếu → in tên biến, exit 2), ghi `results.jsonl` rồi `grading.csv`. `python -m evaluation.a0_runner summarize --dataset PATH --out-dir DIR` đọc `results.jsonl` và cột `score` của `grading.csv` (nếu có), ghi `summary.md` và in ra. Không bao giờ in mật khẩu hay cookie.

- [ ] **Step 1: Viết `test_report.py`**:
  - `percentile([100, 200, 300, 400], 50) == 250`, `percentile([100, 200, 300, 400], 95) == pytest.approx(385)`, `percentile([7], 95) == 7`, rỗng → `ValueError`
  - `read_grades` nhận `1`, `0`, `0.5`, `0,5`; ô trống bị bỏ; `2` → `ValueError` có id
  - `write_grading_sheet` giữ điểm đã có khi ghi lại; file mở được bằng Excel (`utf-8-sig`), cột `id, category, question, referenceAnswer, answer, score`
  - `summarize` với 3 câu (1 lỗi, 2 có điểm 1 và 0.5): có số câu lỗi `1`, p50/p95 độ trễ trên câu thành công, độ đúng chung `0.75` và theo từng loại; câu chưa có kết quả ghi "chưa chạy"
- [ ] **Step 2: Viết `test_a0_runner.py`** dùng `httpx.MockTransport` và clock giả:
  - `test_login_posts_identifier_and_reuses_cookie` — request sau mang cookie `accessToken`
  - `test_login_failure_raises_auth_error_without_password` — message không chứa mật khẩu
  - `test_records_answer_latency_and_session` — clock 1.0 → 1.25 ⇒ `latency_ms == 250`
  - `test_multi_turn_replays_user_turns_in_one_session` — 3 request, request 2 và 3 mang `chatSessionID` của response 1, `requests == 3`
  - `test_http_503_is_recorded_and_run_continues`
  - `test_timeout_is_recorded_and_run_continues`
  - `test_401_mid_run_raises_and_keeps_earlier_lines`
  - `test_resume_skips_done_and_retries_errors`
  - `test_each_result_is_flushed_before_next_question` — transport kiểm số dòng của file khi nhận request của câu thứ hai
  - `test_cli_run_reports_missing_credentials` — `main([...])` trả 2, output có `A0_PASSWORD`
- [ ] **Step 3: `.venv/bin/pytest -q` — FAIL**
- [ ] **Step 4: Viết `report.py`, `a0_runner.py` — PASS; ruff sạch**
- [ ] **Step 5: Viết `docs/eval/runbook-a0.md`**, mỗi bước có lệnh cụ thể:
  1. Đổi `GEMINI_API_KEY`, `GROQ_API_KEY`, `MONGODB_URI`, `JWT_SECRET`; tạo `backend/.env` từ `.env.example` (khi đổi Gemini key, tạo key trong đúng project cũ, gọi thử ngay — spec mục 18)
  2. Gọi thử model bằng `scripts/probe-models.ts`; chép bảng; ghi hạn mức RPM/RPD/TPM của từng model từ AI Studio
  3. Dựng hạ tầng theo `deploy/README.md`; trỏ `MONGODB_URI`, `API_EMBEDDINGS`, `API_HANDLE_FILE` vào đó
  4. Tạo tài khoản, nâng lên admin bằng mongosh (tên collection đọc từ `user.schema.ts`), tạo môn học mới (cache ngữ nghĩa trống), tải `spec.md` qua dashboard
  5. Chạy `run`, rồi hai thành viên điền `score` (0 / 0,5 / 1) trong `grading.csv`, rồi `summarize`
  6. Lấy model thật từ log backend (`grep llm_call`), chép vào README kết quả
  7. Commit `docs/eval/results/<YYYY-MM-DD>-a0-sample/` gồm `results.jsonl`, `grading.csv`, `summary.md`, `README.md` (commit đo, ngày, model yêu cầu và model thật, hạn mức, đề và tập câu hỏi)
  8. Gắn tag `v1-baseline` vào commit đã đo
- [ ] **Step 6: Commit** `feat(ai): add A0 baseline runner, report and runbook`

### Task 5: Môi trường dev bằng Docker Compose

**Files:**
- Create: `deploy/compose.dev.yml`, `deploy/mongo/search-indexes.js`, `deploy/embed/Dockerfile`, `deploy/embed/requirements.txt`, `deploy/README.md`

**Interfaces:**
- Produces (Task 4 runbook): service `mongo` ở `localhost:27017`, service `embed` ở `localhost:8000` (`/embed`, `/handle_file` của `test.py`); lệnh tạo index trong `deploy/README.md`

**Yêu cầu:**
- `mongo`: image `mongodb/mongodb-atlas-local` ghim một tag phiên bản có thật (không `latest`), volume dữ liệu, healthcheck, mount `deploy/mongo` chỉ đọc.
- `embed`: build từ `deploy/embed/Dockerfile` với context là gốc repo, chép `test.py`; Python 3.11-slim; torch bản CPU; ghim phiên bản mọi gói; tải sẵn dữ liệu `nltk` nếu `test.py` cần; volume cache model Hugging Face; chạy `uvicorn test:app --host 0.0.0.0 --port 8000`.
- `search-indexes.js` (mongosh) tạo ba search index mà bản cũ dùng, suy ra từ truy vấn trong code: `vector_cache` (`chat.service.ts:93-110`), `vector_index` và `full_text_search` (`chat.service.ts:384-420`). Vector: `path: "embedding"`, 384 chiều (MiniLM của `test.py`), `similarity: "cosine"`, filter `courseId`. Full-text: các field mà `queryKeyword` tìm và `courseId` cho filter `equals`. Tên collection đọc từ `metadata.schema.ts` và `cacheAnswer.schema.ts` (không đặt `collection` thì Mongoose dùng số nhiều chữ thường). Index đã có thì bỏ qua. Ghi chú trong file: `similarity` là giả định vì định nghĩa index trên Atlas không có trong repo.
- `deploy/README.md`: khởi động, tạo index, giá trị `MONGODB_URI` (`mongodb://localhost:27017/<db>?directConnection=true`), `API_EMBEDDINGS`, `API_HANDLE_FILE` cho backend, cách dừng và xoá dữ liệu.

- [ ] **Step 1: Viết `compose.dev.yml` và `search-indexes.js`; `docker compose -f deploy/compose.dev.yml config -q` — exit 0**
- [ ] **Step 2: `docker compose -f deploy/compose.dev.yml up -d mongo`, đợi healthy; chạy script index hai lần — lần hai không lỗi; `getSearchIndexes()` của hai collection cho đúng ba tên, trạng thái `READY` trong vòng 2 phút**
- [ ] **Step 3: Kiểm thử khói:** chèn một tài liệu giả có `embedding` 384 chiều và `courseId`, chạy `$vectorSearch` lọc theo `courseId` đó → trả đúng tài liệu; xoá tài liệu giả
- [ ] **Step 4: Viết `deploy/embed/*`; `docker compose -f deploy/compose.dev.yml build embed && … up -d embed`; `curl -s -X POST localhost:8000/embed -H 'content-type: application/json' -d '{"texts":["xin chào"]}'` → một vector 384 số**
- [ ] **Step 5: `docker compose -f deploy/compose.dev.yml down` (giữ volume); viết `deploy/README.md`**
- [ ] **Step 6: Commit** `feat(deploy): add dev compose with local Atlas search and the legacy embed service`

### Task 6: CI cho backend, frontend và `ai/`

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: chỉ những file cần sửa để các lệnh dưới đây pass trên code hiện có, với diff nhỏ nhất

**Interfaces:**
- Consumes: lệnh verify của Task 1–5 và CLAUDE.md

**Yêu cầu:** chạy trên `pull_request` và `push` vào `main`; `permissions: contents: read`; `concurrency` huỷ lần chạy cũ của cùng ref. Ba job:
- `backend` (Node 22, `working-directory: backend`): `npm ci`, `npx eslint "{src,apps,libs,test}/**/*.ts"`, `npm test`, `npm run build`
- `frontend` (Node 22, `working-directory: frontend`): `npm ci`, `npx tsc --noEmit`, `npm run build`
- `ai` (Python 3.12, `working-directory: ai`): `pip install -e ".[dev]"`, `ruff check .`, `ruff format --check .`, `pytest`

Dùng `actions/checkout@v4`, `actions/setup-node@v4` (cache npm theo `package-lock.json` của từng thư mục), `actions/setup-python@v5`. Job không cần secret nào; nếu build frontend cần biến môi trường thì dùng giá trị giả trong file workflow, không dùng secret.

- [ ] **Step 1: Chạy từng lệnh của ba job trên máy từ trạng thái cài sạch (`npm ci`, venv mới); ghi lại lệnh nào fail**
- [ ] **Step 2: Sửa tối thiểu cho tới khi mọi lệnh pass; mỗi lỗi sửa theo superpowers:systematic-debugging**
- [ ] **Step 3: Viết `ci.yml`; parse YAML (vd. `node -e` với `js-yaml` có sẵn trong `backend/node_modules`) — không lỗi; mọi lệnh trong file trùng với lệnh đã chạy ở Step 1**
- [ ] **Step 4: Commit** `ci: run backend, frontend and ai checks on every pull request`

---

## Self-review

- Hàng M0 của spec mục 17: vá P0 (đã xong trên `main`, `346f506`); gọi thử model, ID thành cấu hình, ghim model còn sống (Task 1 + runbook); CI (Task 6); compose với MongoDB cục bộ (Task 5); đề mẫu tự viết và bộ câu hỏi chuẩn v0 (Task 3); tag `v1-baseline` và đo bản cũ (Task 4 + runbook, chạy thật là việc tay). Tiêu chí "CI xanh trên `main`, bảng baseline đã commit" chỉ đạt sau các bước tay trong runbook.
- Eval plan mục 5 "CI chạy tập rút gọn với model giả": test của Task 4 chạy bộ chạy A0 với transport giả trong CI.
