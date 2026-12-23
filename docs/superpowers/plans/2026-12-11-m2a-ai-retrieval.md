# M2a — Truy xuất hybrid trên `KbChunk` — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Hàm `retrieve()` trả các đơn vị của đề liên quan tới một câu hỏi: khớp thẳng định danh mục, rồi `$vectorSearch` và `$search` trên chunk của lượt nạp đang hiệu lực, gộp RRF bằng Python, mở rộng ra trọn đơn vị trong một ngân sách token; cùng hai search index trên `kbchunks` và đầu vào embedding đúng khuôn của `gemini-embedding-2`.

**Architecture:** Gói mới `ai/pipelines/retrieval/` gồm hàm thuần (chuỗi đầu vào embedding, RRF, khớp định danh, mở rộng) và đúng một boundary chạm MongoDB (`ChunkSearch`, bản thật `AtlasChunkSearch`). `retrieve()` nhận `Embedder` và `ChunkSearch` qua tham số nên test được với Atlas local thật và embedding giả theo từ. `ai-api` tạo index còn thiếu khi khởi động, không bao giờ xoá hay sửa index có sẵn.

**Tech Stack:** PyMongo 4.20.2 (`AsyncMongoClient`, `SearchIndexModel`), Atlas Vector Search và Atlas Search trên service `mongo` của compose project `smartassign-dev` (image `mongodb/mongodb-atlas-local:8.0.4`, khoá `services.mongo.image` của `deploy/compose.dev.yml`), pytest + anyio. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) (số dòng spec và eval plan tính tại HEAD của nhánh M2 ngày 2026-12-23) mục 5.5 (dòng 151-153), 6.2 (dòng 194), 6.3 (dòng 203), 9 (dòng 350-351, 364), 21 (dòng 645); [ADR 003](../../adr/003-hai-che-do-tra-loi.md); [kế hoạch đánh giá](../../eval/plan.md) dòng 88. Thứ tự, lane, hợp đồng K15 và luật chung: [chỉ mục M2](2026-12-11-m2-index.md). Giao diện M1 dùng ở đây: [M1b](2026-12-11-m1b-ai-ingestion.md) Task 1, 2, 4, 5; [M1c](2026-12-11-m1c-ai-answer.md) Task 3; [chỉ mục M1](2026-12-11-m1-index.md).

## Global Constraints

- **Luật chung:** `.superpowers/sdd/shared-constraints.md` thắng khi lệch với plan này; sau đó là spec, chỉ mục M2, rồi plan này. Cài gói mà task ghi tên và phiên bản là **đã duyệt (shared constraints)**, không hỏi lại. Bước cần chủ repo (Atlas cluster, gọi nhà cung cấp thật, push): không làm, ghi "Pending owner: …" vào báo cáo rồi làm tiếp phần còn lại.
- Lane `ai`, sub-plan đầu của lane, trên nhánh `m2-retrieval-guardrail`. Chỉ sửa file dưới `ai/`. Không push, không đổi nhánh, không sửa `main`. TDD từng task: viết test, chạy thấy fail đúng lý do, rồi mới code.
- **Lane.** Lane `backend` (M2e) và `frontend` (M2f) chạy đồng thời trong cùng worktree. File dùng chung chỉ [M2g](2026-12-11-m2g-integration.md) sửa. Hợp đồng chỉ lấy từ chỉ mục M2 (K11–K15) và chỉ mục M1 (K1–K10); không đọc code hay plan của lane khác.
- **Commit** (luật chung chỉ mục M2): mỗi bước Commit chạy đúng lệnh ghi sẵn dạng `git add -- <mọi path ở mục Files của task> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <cùng danh sách path>`. Không `git add -A`, `git add .`, `git stash`, `git reset`, `git checkout`. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá `index.lock`.
- **Colima, MongoDB.** `docker context show` in `colima`; không cài, không hướng dẫn cài Docker Desktop; không `colima stop|start|delete`; không đụng container ngoài project `smartassign-dev`; `down` không bao giờ kèm `-v`. Lane không `up`/`down`: chỉ kiểm `docker compose -f deploy/compose.dev.yml ps mongo` báo `healthy` (người điều phối dựng, Bước 0 mục 3), không healthy thì báo người điều phối. Test marker `mongo` chạy bằng `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`; database `t_<12 hex>` qua fixture `db` hoặc `mongo_uri` (`ai/tests/conftest.py`), drop sau test. Atlas local cần ≥ 2 GB RAM và 2 CPU (https://www.mongodb.com/docs/atlas/cli/current/atlas-cli-deploy-docker/, theo bản đồ công nghệ M1 mục 6); chỉ chủ repo đổi tài nguyên VM.
- **Không key, không dịch vụ thật.** Chỉ giả lập ở biên ngoài (embedding bằng `FakeEmbedder`); MongoDB là container thật. Chạy với Gemini hay Atlas cluster là bước tay trong `docs/eval/runbook-m2.md` (M2g), không bao giờ là điều kiện pass.
- **Dữ liệu.** Chỉ dùng đề mẫu tự viết `ai/evaluation/fixtures/sample-spec/spec.md`. Không tên, MSSV, bài làm thật. Không in giá trị `env.txt`, `.env*`; CLI thiếu biến thì in **tên** biến. Log không chứa câu hỏi, văn bản đề, URI, key; chỉ id, số đếm, mã lỗi. Schema và hợp đồng chỉ thêm.
- Code dẫn bằng tên hàm, lớp (tìm bằng tên, không theo số dòng). Văn bản tiếng Việt, định danh tiếng Anh. Verify: `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| M2a-1 | Hai truy vấn riêng (`$vectorSearch`, `$search`), gộp RRF bằng Python: điểm `Σ 1/(k + hạng)`, hạng tính từ 1, `k = 60`; không dùng `$rankFusion` | Spec dòng 152 ("gộp RRF trong code"); `$rankFusion` chưa xác nhận trên cluster Free và trên `8.0.4` (bản đồ công nghệ M2 mục 1.4, https://www.mongodb.com/docs/manual/reference/operator/aggregation/rankfusion/); ablation cần hạng của từng nhánh. Cùng công thức với bản cũ (`git show v1-baseline:backend/src/modules/chat/chat.service.ts`, dòng 462, 469, 472: `1 / (index + 1 + 60)`) |
| M2a-2 | Hai index trên `kbchunks`: `kb_chunk_vector` (`embedding`, 768 chiều, `cosine`; filter `documentId`, `ingestRunId`, `assignmentId`, `kind`) và `kb_chunk_text` (`dynamic: false`; `text`, `contextNote` kiểu `string` với `lucene.standard`; bốn field lọc kiểu `token`) | Free tier tối đa 3 index gộp mọi loại (spec dòng 65; https://www.mongodb.com/docs/atlas/reference/free-shared-limitations.md theo bản đồ M2 mục 1.1). Field lọc của `$vectorSearch` phải khai `type: "filter"` (bản đồ M2 mục 1.2); `equals` trên chuỗi cần kiểu `token` (https://www.mongodb.com/docs/atlas/atlas-search/equals/, bản docs hiện hành, đọc 2026-12-11). `assignmentId`, `kind` khai sẵn để M3 lọc chunk FAQ mà không dựng lại index. Không có analyzer tiếng Việt (bản đồ M2 mục 1.3) nên dùng mặc định; so `icuFolding` là đo thêm, không thuộc M2 |
| M2a-3 | Lọc theo `documentId` **và** `ingestRunId = KbDocument.active_run_id` | Lúc nạp lại, hai lượt chunk cùng tồn tại cho tới khi lượt cũ bị xoá (spec dòng 290; M1b B3); không lọc thì trùng hoặc lẫn bản cũ |
| M2a-4 | Đầu vào embedding theo trang embeddings: chunk `title: <contextNote> \| text: <text>` (ghi chú rỗng thì `title: none`), câu hỏi `task: search result \| query: <câu hỏi>`. Sửa chỗ M1b ghép đầu vào (B9 dùng `contextNote + "\n\n" + text`) | https://aistudio.google.com/docs/embeddings (đọc 2026-12-11): `gemini-embedding-2` không nhận `task_type`; tác vụ nằm trong văn bản, phía tài liệu dùng `title: … \| text: …`, và phải nhất quán. Chỗ sửa là dòng `inputs = [f"{d.context_note}\n\n{d.text}" for d in drafts]` trong `run_ingestion` (`ai/jobs/ingestion.py`). Chunk nạp trước M2 không được nạp lại tự động (Q5 của chỉ mục M2, không có `force`): runbook M2 tải một phiên bản đề mới |
| M2a-5 | `FakeEmbedder` đổi thuật toán sang băm từ (feature hashing), giữ tên lớp, `model = "fake-embedding"`, số chiều, tính tất định và chuẩn L2 = 1 | Vector băm `sha256` của M1b không có độ giống nhau theo nội dung nên test truy xuất và bộ đánh giá A1 trong CI vô nghĩa; giao diện M1b không đổi |
| M2a-6 | Khớp định danh không tốn lời gọi LLM: "mục/phần/section N", "nhiệm vụ/task N", "ví dụ/example N" (có và không dấu); mục và nhiệm vụ khớp tiêu đề trong `sectionPath`; ví dụ khớp tiêu đề, không có thì khớp văn bản đơn vị (G7); tối đa 3 `ref`, đứng trước kết quả RRF | Spec dòng 364; quyết định 20 (spec dòng 619) |
| M2a-7 | Mở rộng: chunk → `KbPage` cùng `ref` (với MD/DOCX/TXT đó là trọn mục). PDF: thêm trang kế tiếp nếu cùng `section_path` (tối đa 1 trang). Giữ thứ tự hạng; đơn vị đầu luôn vào; các đơn vị sau vào khi tổng `estimate_tokens` ≤ `RETRIEVAL_CONTEXT_TOKEN_BUDGET`; gặp đơn vị đầu tiên không vừa thì **dừng**, không thử đơn vị sau (giữ đúng thứ tự hạng) | Spec dòng 364; K6 (PDF định vị theo trang). Ngân sách mặc định 4.000 token vì đường dự phòng Groq `gpt-oss` chỉ 8K TPM (https://console.groq.com/docs/rate-limits theo bản đồ M2 mục 4, chưa xác nhận trên console của nhóm) |
| M2a-8 | Mặc định cấu hình: mỗi nhánh `RETRIEVAL_BRANCH_K=20`, `RETRIEVAL_NUM_CANDIDATES=100`, `RETRIEVAL_RRF_K=60`, giữ `RETRIEVAL_TOP_K=8` chunk sau RRF | Spec dòng 645 (ngưỡng là cấu hình, chỉnh theo số đo); bản cũ lấy 8 mỗi nhánh (bản đồ yêu cầu M2, M2-R7); `numCandidates ≥ limit` (bản đồ M2 mục 1.2) |
| M2a-9 | `build_deps` (`ai/app/deps.py`) gọi `ensure_search_indexes` trong nhánh `create_indexes=True`, sau `kb.ensure_indexes()` và `queue.ensure_indexes()`: tạo index còn thiếu, không xoá, không sửa; `PyMongoError` chỉ log `search_index_ensure_failed` (không ném, khác hai lệnh trước). Lệnh `python -m app.search_indexes --wait 120` để tạo và chờ bằng tay (K15) | Theo chỗ M1b đã dựng index thường (cờ `create_indexes` để test tắt được). Dev và CI không cần thao tác tay. Trên cluster Free còn 3 index cũ thì tạo sẽ lỗi: đúng ý spec dòng 203; xoá index cũ trên cluster là bước của chủ repo (O3 của chỉ mục M2, chưa duyệt), không ai trong M2 làm |
| M2a-10 | `retrieve()` tự `scrub_pii` câu truy vấn trước khi embed và tìm | Câu hỏi đi tới nhà cung cấp embedding (spec dòng 66, 492); đặt trong hàm để không nơi gọi nào quên |
| M2a-12 | `create_search_index` cần collection đã tồn tại: chạy thử trên service `mongo` (8.0.4, PyMongo 4.20.2, 2026-12-23) với collection chưa có → `OperationFailure` mã 26; tạo lại index cùng tên, cùng định nghĩa → không lỗi. `build_deps` gọi `kb.ensure_indexes()` trước nên collection đã có; CLI và test trên database mới phải gọi `KbStore(db).ensure_indexes()` trước `ensure_search_indexes` | `KbStore.ensure_indexes` tạo index thường trên `kbchunks`, MongoDB tạo collection theo. Hai `ai-api` khởi động cùng lúc không làm hỏng nhau |
| M2a-13 | Index chưa có thì `$search` trả danh sách **rỗng**, không báo lỗi (cùng lần chạy thử) | Vì vậy `retrieve()` bắt buộc hỏi `ready()` trước khi tìm; không được suy "không có kết quả" từ danh sách rỗng |
| M2a-14 | `queryable` là trạng thái của index, không phải của tài liệu: lượt vừa ghi có thể chưa tìm được trong khoảng 1 giây dù `ready()` đúng; lượt cũng có thể đã bị lần nạp lại xoá giữa `get_document` và lúc tìm. Hai dấu hiệu, cùng ném `RetrievalUnavailable("index_not_ready", retryable=True)`: `embedding_model(flt)` là `None`, hoặc nhánh vector trả `[]` | Lượt có ít nhất một chunk đã vào index thì nhánh vector luôn có hit, nên rỗng nghĩa là chưa tìm được. Nhánh text rỗng là hợp lệ (câu tiếng Anh, câu chỉ có dấu câu). Bỏ qua thì model trả lời "đề không quy định" cho câu đề có quy định |
| M2a-11 | Lỗi truy xuất là `RetrievalUnavailable(reason, retryable)` với `reason ∈ {index_not_ready (thử lại được), search_failed (được), embedding_failed (theo ProviderError), embedding_model_mismatch (không)}` | M2b đổi thành sự kiện `error retrieval_unavailable`; không bao giờ trả kết quả rỗng âm thầm |

## Review Focus

1. Đang nạp lại một đề (hai lượt chunk cùng tồn tại) hoặc collection có chunk của đề khác → không trả chunk nào ngoài lượt hiệu lực của đúng đề → test ở Task 3.
2. Index chưa có, chưa `queryable`, hoặc chunk đã lưu được embed bằng model khác model hiện tại → `RetrievalUnavailable` có `reason`, không trả danh sách rỗng → test ở Task 3, Task 5.
3. Câu hỏi nêu mục không có ("mục 9.9"), số trong dữ liệu ("12.4 kWh", "mục 3.20") hoặc một nhãn ví dụ xuất hiện ở nhiều mục → không khớp sai, không lỗi, ≤ 3 `ref` → test ở Task 4.
4. Câu hỏi tiếng Anh trên đề tiếng Việt (nhánh full-text không trả gì), hoặc câu hỏi chỉ còn dấu câu sau khi ẩn danh → vẫn có kết quả của nhánh vector, RRF chịu được danh sách rỗng → test ở Task 4, Task 5.
5. Một đơn vị lớn hơn cả ngân sách, hoặc nhiều chunk cùng một đơn vị → đơn vị chỉ xuất hiện một lần, đơn vị đầu luôn có, phần còn lại không vượt ngân sách → test ở Task 4.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `ai/pipelines/retrieval/__init__.py`, `embedding_text.py` | Chuỗi đầu vào embedding | 1 |
| `ai/pipelines/llm/embedding.py`, `ai/jobs/ingestion.py` (sửa) | Embedding giả theo từ; đầu vào embedding khi nạp | 1 |
| `ai/pipelines/retrieval/indexes.py`, `ai/app/search_indexes.py`, `ai/app/deps.py` (sửa) | Định nghĩa, tạo, kiểm index; gọi khi khởi động | 2 |
| `ai/pipelines/retrieval/search.py` | Boundary `ChunkSearch`, bản Atlas | 3 |
| `ai/pipelines/retrieval/{fusion,section_refs,expand}.py` | RRF, khớp định danh, mở rộng | 4 |
| `ai/pipelines/retrieval/retrieve.py`, `ai/app/settings.py`, `ai/app/deps.py`, `ai/.env.example` (sửa) | Ghép truy xuất, cấu hình | 5 |
| `ai/tests/retrieval/*`, `ai/tests/conftest.py` (sửa) | Test (thư mục test của repo không có `__init__.py`, tên file test phải khác mọi file test hiện có); fixture `search_db` và helper `wait_searchable` đặt ở `ai/tests/conftest.py` để M2b, M2c, M2d dùng lại | 1–5 |

---

### Task 1: Đầu vào embedding bất đối xứng và embedding giả theo từ

**Files:**
- Create: `ai/pipelines/retrieval/__init__.py`, `ai/pipelines/retrieval/embedding_text.py`, `ai/tests/retrieval/test_embedding_text.py`
- Modify: `ai/pipelines/llm/embedding.py` (`FakeEmbedder._one`), `ai/jobs/ingestion.py` (chỗ ghép đầu vào embedding trong `run_ingestion`), `ai/tests/llm/test_embedding.py`, `ai/tests/jobs/test_ingestion.py`

**Interfaces:**
- Consumes: `Embedder` (Protocol: `model: str`, `async embed(texts)`), `FakeEmbedder(dims=768)` (`model = "fake-embedding"`, `_normalise` ném `ProviderError` khi vector bằng 0) — `ai/pipelines/llm/embedding.py`; `run_ingestion`, `IngestionDeps`, `ChunkDraft.context_note` (M1b Task 4, 5)
- Produces:
  - `QUERY_PREFIX = "task: search result | query: "`
  - `def document_embedding_text(context_note: str, text: str) -> str` — `f"title: {context_note.strip() or 'none'} | text: {text}"`
  - `def query_embedding_text(query: str) -> str` — `QUERY_PREFIX + " ".join(query.split())`
  - `FakeEmbedder.embed` theo từ (thuật toán ở Step 3); tên, `model`, `dims` giữ nguyên

- [ ] **Step 1: Viết test**
  - `test_document_text_format` — `document_embedding_text("KTLT · Trạm sạc · phiên bản 1 · 3.2. Tính tiền", "abc") == "title: KTLT · Trạm sạc · phiên bản 1 · 3.2. Tính tiền | text: abc"`; ghi chú `"  "` → `"title: none | text: abc"`
  - `test_query_text_format` — `query_embedding_text("  phí \n chiếm chỗ ") == "task: search result | query: phí chiếm chỗ"`
  - `test_fake_embedder_is_lexical` — với `e = FakeEmbedder()`: `cos(e("phí chiếm chỗ 90 phút"), e("Phí chiếm chỗ tính theo khối 30 phút")) > cos(e("phí chiếm chỗ 90 phút"), e("Chuẩn hoá biển số xe"))`; cùng chuỗi → cùng vector; chuẩn L2 = 1 ± 1e-6 với `"abc"`, `""` và `"!!!"`
  - `test_ingestion_embeds_titled_chunks` (marker `mongo`, sửa test M1b) — embedder giả ghi lại đầu vào; mọi đầu vào bắt đầu bằng `"title: "` và chứa `" | text: "`
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/retrieval/test_embedding_text.py tests/llm/test_embedding.py -q` — Expected: FAIL (module chưa có, test lexical fail)**
- [ ] **Step 3: Viết `embedding_text.py`; sửa `FakeEmbedder.embed` và chỗ ghép đầu vào trong `ingestion.py` dùng `document_embedding_text(draft.context_note, draft.text)`**

  Thuật toán `FakeEmbedder._one`: `tokens = re.findall(r"\w+", unicodedata.normalize("NFC", text).casefold())`; mỗi token `h = sha256(token.encode()).digest()`, `i = int.from_bytes(h[:4], "big") % dims`, `v[i] += 1 if h[4] & 1 else -1`; chuẩn hoá L2. Không có token hoặc vector bằng 0 → cách băm hiện có của M1b (`sha256(f"{counter}:{text}")` nối khối tới đủ `dims`).
- [ ] **Step 4: Chạy lại cùng lệnh và `MONGODB_TEST_URI=… REQUIRE_MONGO_TESTS=1 .venv/bin/pytest tests/jobs/test_ingestion.py -q` — Expected: PASS (test M1b về tính tất định và chuẩn L2 vẫn xanh)**
- [ ] **Step 5: Commit:** `git add -- ai/pipelines/retrieval/__init__.py ai/pipelines/retrieval/embedding_text.py ai/tests/retrieval/test_embedding_text.py ai/pipelines/llm/embedding.py ai/jobs/ingestion.py ai/tests/llm/test_embedding.py ai/tests/jobs/test_ingestion.py && git commit -m "feat(ai): use asymmetric embedding inputs and a lexical fake embedder" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/retrieval/__init__.py ai/pipelines/retrieval/embedding_text.py ai/tests/retrieval/test_embedding_text.py ai/pipelines/llm/embedding.py ai/jobs/ingestion.py ai/tests/llm/test_embedding.py ai/tests/jobs/test_ingestion.py`

### Task 2: Search index trên `kbchunks`

**Files:**
- Create: `ai/pipelines/retrieval/indexes.py`, `ai/app/search_indexes.py`, `ai/tests/retrieval/test_indexes.py`
- Modify: `ai/app/deps.py` (`build_deps`), `ai/tests/conftest.py` (helper `wait_searchable`)

**Interfaces:**
- Consumes: `log_event` (`ai/app/logging.py`), `build_deps(settings, *, create_indexes=True)`, `create_app`, `Deps`, fixture `mongo_uri`, `db`, hàm `make_settings` (`ai/tests/conftest.py`)
- Produces:
  - `VECTOR_INDEX = "kb_chunk_vector"`, `TEXT_INDEX = "kb_chunk_text"`, `FILTER_FIELDS = ("documentId", "ingestRunId", "assignmentId", "kind")`, `EMBEDDING_DIMS = 768`
  - `def vector_index_model(dims: int) -> SearchIndexModel` — `type="vectorSearch"`, `fields = [{"type": "vector", "path": "embedding", "numDimensions": dims, "similarity": "cosine"}] + [{"type": "filter", "path": f} for f in FILTER_FIELDS]`
  - `def text_index_model() -> SearchIndexModel` — `type="search"`, `{"mappings": {"dynamic": False, "fields": {"text": {"type": "string"}, "contextNote": {"type": "string"}, <mỗi field lọc>: {"type": "token"}}}}`
  - `@dataclass(frozen=True) class IndexState: name: str; exists: bool; status: str | None; queryable: bool; matches: bool | None`
  - `async def index_states(coll: AsyncCollection, *, dims: int) -> list[IndexState]` — đọc `coll.list_search_indexes()`; `matches` so `latestDefinition` với định nghĩa mong đợi, đệ quy **chỉ trên khoá mình khai báo**: server thêm mặc định vào field `string` (`indexOptions`, `store`, `norms`) nên so bằng `==` luôn sai; mảng `fields` của index vector so theo `path`, không theo thứ tự. API async: `cursor = await coll.list_search_indexes()` rồi `async for`; collection chưa có → danh sách rỗng
  - `async def ensure_search_indexes(coll: AsyncCollection, *, dims: int) -> list[IndexState]` — `create_search_index` cho index chưa có; collection phải tồn tại (M2a-12); không xoá, không cập nhật
  - `async def wait_queryable(coll: AsyncCollection, *, dims: int, timeout_s: float, poll_s: float = 1.0) -> bool`
  - CLI `python -m app.search_indexes [--wait SECONDS]` (`def main(argv: list[str] | None = None) -> int`): đọc `MONGODB_URI`, `MONGODB_DB` (thiếu → in tên, exit 2); gọi `KbStore(db).ensure_indexes()`, `ensure_search_indexes`, rồi `wait_queryable` khi có `--wait`; in bảng `name | exists | status | queryable | matches`; exit 0 khi cả hai `queryable` và `matches`, 1 nếu không; không in URI
  - `build_deps`, nhánh `create_indexes`: sau `kb.ensure_indexes()`, `queue.ensure_indexes()` gọi `ensure_search_indexes(db["kbchunks"], dims=EMBEDDING_DIMS)`; `PyMongoError` → `log_event(…, "search_index_ensure_failed", code=<mã lỗi>)` rồi chạy tiếp (M2a-9)
  - `tests/conftest.py`: `async def wait_searchable(coll, document_id: str, run_id: str, *, timeout_s: float = 60) -> None` (lặp cho tới khi **cả hai** nhánh trả đủ số chunk của lượt: `$search` `exists` trên `text` với filter; `$vectorSearch` `exact: true`, `limit` = số chunk của lượt, cùng filter, `queryVector` = `embedding` của một chunk bất kỳ của lượt. Hai index cập nhật bất đồng bộ và độc lập nhau)

Trạng thái và field của `$listSearchIndexes` (`name`, `status`, `queryable`, `latestDefinition`): https://www.mongodb.com/docs/manual/reference/operator/aggregation/listSearchIndexes/ (manual bản hiện hành, đọc 2026-12-11). Tên phương thức PyMongo (`create_search_index`, `list_search_indexes`, `SearchIndexModel(definition, name, type)`): bản đồ công nghệ M1 mục 6 [SDK 4.20.2].

- [ ] **Step 1: Viết test (marker `mongo`)**
  - `test_ensure_creates_both_and_is_idempotent` — database mới, `await KbStore(db).ensure_indexes()` trước (M2a-12; mọi test của file này dựng như vậy) → hai `IndexState(exists=True)`; gọi lần hai → vẫn đúng hai index cùng tên
  - `test_indexes_become_queryable` — `wait_queryable(..., timeout_s=120)` là `True`
  - `test_definitions` — vector: một field `vector` 768 chiều `cosine`, các path `filter` đúng `FILTER_FIELDS`; text: `dynamic is False`, `text`/`contextNote` kiểu `string`, bốn field lọc kiểu `token`; `len(json.dumps(definition)) < 3072` cho cả hai (giới hạn 3 KB của Free, bản đồ M2 mục 1.1)
  - `test_existing_index_is_not_modified` — tạo trước `kb_chunk_text` với định nghĩa khác → `matches is False`, `latestDefinition` không đổi sau `ensure`
  - `test_cli_missing_env_prints_names` — exit 2, stderr có `MONGODB_URI` và `MONGODB_DB`; `test_cli_ok` — env trỏ service `mongo`, database `t_…` **chưa có collection**, `--wait 120` → exit 0 (gọi `main` qua `anyio.to_thread.run_sync` như `judge.main` trong `tests/evaluation/test_m1_smoke.py`, vì CLI tự `asyncio.run`), stdout không chứa chuỗi URI
  - `test_build_deps_creates_search_indexes` — `build_deps(make_settings(mongodb_uri=mongo_uri, mongodb_db=<t_…>))` → hai index tồn tại; `close_deps`; `test_build_deps_survives_index_error` — `monkeypatch` `ensure_search_indexes` ném `OperationFailure` (giả lập Atlas từ chối) → `build_deps` trả `Deps`, log có `search_index_ensure_failed`; `create_indexes=False` → không gọi `ensure_search_indexes`
- [ ] **Step 2: Chạy `MONGODB_TEST_URI=… REQUIRE_MONGO_TESTS=1 .venv/bin/pytest tests/retrieval/test_indexes.py -q` — Expected: FAIL (ImportError)**
- [ ] **Step 3: Viết `indexes.py`, CLI, sửa `build_deps`, `conftest.py`**
- [ ] **Step 4: Chạy lại — Expected: PASS; chạy thêm `tests/app tests/jobs/test_queue.py tests/contract tests/evaluation/test_m1_smoke.py` vì chúng gọi `build_deps` và từ đây tạo thêm hai search index mỗi lần (đo thử: `queryable` sau dưới 1 giây trên Atlas local)**
- [ ] **Step 5: Commit:** `git add -- ai/pipelines/retrieval/indexes.py ai/app/search_indexes.py ai/tests/retrieval/test_indexes.py ai/app/deps.py ai/tests/conftest.py && git commit -m "feat(ai): create vector and text search indexes for knowledge base chunks" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/retrieval/indexes.py ai/app/search_indexes.py ai/tests/retrieval/test_indexes.py ai/app/deps.py ai/tests/conftest.py`

### Task 3: `AtlasChunkSearch`

**Files:**
- Create: `ai/pipelines/retrieval/search.py`, `ai/tests/retrieval/test_search.py`
- Modify: `ai/tests/conftest.py` (fixture `search_db`)

**Interfaces:**
- Consumes: `KbChunk`, `KbDocument`, `KbStore.insert_chunks`, `KbStore.activate` (M1b Task 2); `build_chunks`, `ChunkContext` (M1b Task 4); `split_markdown` (M1a Task 1); Task 1, 2
- Produces:
  - `@dataclass(frozen=True) class ChunkHit: chunk_id: str; ref: str; page: int | None; section_path: tuple[str, ...]; score: float`
  - `class SearchUnavailable(Exception): __init__(self, reason: str)` — `reason ∈ {"index_not_ready", "search_failed"}`
  - `def chunk_filter(doc: KbDocument) -> dict[str, str]` — `{"documentId": doc.document_id, "ingestRunId": doc.active_run_id}`
  - `class ChunkSearch(Protocol)`: `async def ready(self) -> bool`; `async def vector(self, query_vector: Sequence[float], flt: Mapping[str, str], k: int) -> list[ChunkHit]`; `async def text(self, query: str, flt: Mapping[str, str], k: int) -> list[ChunkHit]`; `async def embedding_model(self, flt: Mapping[str, str]) -> str | None`
  - `class AtlasChunkSearch(coll: AsyncCollection, *, num_candidates: int, dims: int = EMBEDDING_DIMS)` — `ready()`: cả hai index `queryable` (nhớ `True` sau lần đầu); `vector`: `$vectorSearch {index: VECTOR_INDEX, path: "embedding", queryVector, numCandidates: max(num_candidates, k), limit: k, filter: {"$and": [{f: {"$eq": v}} …]}}` rồi `$project` bỏ `embedding`, `score: {"$meta": "vectorSearchScore"}`; `text`: chuỗi rỗng sau `strip` → `[]` không gọi DB, còn lại `$search {index: TEXT_INDEX, compound: {must: [{text: {query, path: ["text", "contextNote"]}}], filter: [{equals: {path: f, value: v}} …]}}`, `$limit k`, `score: {"$meta": "searchScore"}`; `PyMongoError` → `SearchUnavailable("search_failed")`; `embedding_model` → `find_one(flt, {"embeddingModel": 1})`

Cú pháp `compound` (`must` tính điểm, `filter` không tính điểm) và `equals`: https://www.mongodb.com/docs/atlas/atlas-search/compound/, https://www.mongodb.com/docs/atlas/atlas-search/equals/ (đọc 2026-12-11). `$vectorSearch` với `filter` và `$meta`: bản đồ M2 mục 1.2.

Fixture `search_db` (`@pytest.fixture(scope="module")` async, được vì `anyio_backend` của `ai/tests/conftest.py` có scope session; database `t_<uuid4 hex[:12]>` mở từ `mongo_uri`, drop khi hết module; scope module vì mỗi database mới phải dựng lại index): trang lấy từ `sample_pages()` và tài liệu từ `sample_doc(pages)` của `ai/tests/answer_fixtures.py` (dùng lại, không viết bản mới; `spec_tokens`, `active_run_id` đọc từ đó, đổi bằng `dataclasses.replace` nếu cần tên lượt khác); chunk theo `split_markdown` → `build_chunks` → `FakeEmbedder` trên `document_embedding_text`, ghi bằng `KbStore` (`insert_pages`, `insert_chunks`) — lượt `r1` (`activate`), lượt `r0` cùng `documentId` (văn bản thêm tiền tố `"CU "`, không activate), và tài liệu `B` (lượt riêng, activate); rồi `ensure_search_indexes`, `wait_queryable`, `wait_searchable` cho cả `r1`, `r0` và `B` (thiếu `r0` hay `B` thì test lọc qua được dù không có filter). Trả `SearchFixture(db, doc: KbDocument, pages: list[KbPage])` của lượt `r1`.

- [ ] **Step 1: Viết test (marker `mongo`)**
  - `test_vector_returns_only_active_run_of_document` — vector của `query_embedding_text("phí chiếm chỗ khi sạc quá 60 phút")`, `k=20` → mọi `chunk_id` thuộc `r1`; một trong 3 hit đầu có `section_path[-1]` bắt đầu bằng `"3.2."`
  - `test_text_search_filters_by_run_and_document` — `"chiếm chỗ"` → có hit, mọi hit thuộc `r1`
  - `test_blank_text_query_returns_empty` — `"  \n "` → `[]`
  - `test_ready_false_without_indexes` — collection mới chưa `ensure` → `False`
  - `test_embedding_model_of_active_run` → `"fake-embedding"`
  - `test_bad_vector_maps_to_search_failed` — vector 3 chiều → `SearchUnavailable` có `reason == "search_failed"` (lỗi thật của Atlas, không giả lập)
- [ ] **Step 2: Chạy `MONGODB_TEST_URI=… REQUIRE_MONGO_TESTS=1 .venv/bin/pytest tests/retrieval/test_search.py -q` — Expected: FAIL**
- [ ] **Step 3: Viết `search.py`, fixture**
- [ ] **Step 4: Chạy lại — Expected: PASS**
- [ ] **Step 5: Commit:** `git add -- ai/pipelines/retrieval/search.py ai/tests/retrieval/test_search.py ai/tests/conftest.py && git commit -m "feat(ai): search knowledge base chunks with Atlas vector and text queries" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/retrieval/search.py ai/tests/retrieval/test_search.py ai/tests/conftest.py`

### Task 4: RRF, khớp định danh mục, mở rộng ra trọn đơn vị

**Files:**
- Create: `ai/pipelines/retrieval/fusion.py`, `ai/pipelines/retrieval/section_refs.py`, `ai/pipelines/retrieval/expand.py`, `ai/tests/retrieval/test_fusion.py`, `ai/tests/retrieval/test_section_refs.py`, `ai/tests/retrieval/test_expand.py`

**Interfaces:**
- Consumes: `KbPage(document_id, run_id, order, ref, page, section_path, section_no, text)` (`ai/pipelines/kb/store.py`); `estimate_tokens(text, chars_per_token)` (`ai/pipelines/kb/tokens.py`); `split_markdown(text)` (tham số `limits` có mặc định; `ai/pipelines/readers/markdown.py`, chỉ trong test). `match_mentions` so `section` bằng `KbPage.section_no` khi khác `None` (M1b đã lưu `sectionNo`), chỉ rơi về tách số đầu của `section_path[-1]` khi `section_no is None`
- Produces:
  - `def rrf(rankings: Sequence[Sequence[str]], *, k: int = 60) -> list[tuple[str, float]]` — theo M2a-1; trong một danh sách id lặp lại chỉ tính lần đầu; hoà điểm thì id xuất hiện sớm hơn (theo thứ tự danh sách rồi vị trí) đứng trước
  - `@dataclass(frozen=True) class SectionMention: kind: Literal["section", "task", "example"]; number: str`
  - `def extract_mentions(question: str) -> list[SectionMention]` — NFC + `casefold`; mẫu `(mục|muc|phần|phan|section)`, `(nhiệm vụ|nhiem vu|task)`, `(ví dụ|vi du|example)` + khoảng trắng + `(\d+(?:\.\d+)*)` không theo sau bởi `\.?\d`; theo thứ tự xuất hiện, không trùng
  - `def match_mentions(mentions: Sequence[SectionMention], pages: Sequence[KbPage], *, max_refs: int = 3) -> list[str]` — theo M2a-6: `section` khớp trang có số đầu của `section_path[-1]` bằng đúng `number`; `task` khớp `section_path[-1]` chứa `nhiệm vụ <n>`/`task <n>` không theo sau bởi chữ số; `example` khớp tiêu đề như `task`, không có thì trang có văn bản chứa `ví dụ <n>`/`example <n>` (sau chuẩn hoá) không theo sau bởi `\.?\d`; giữ thứ tự tài liệu, không trùng, cắt ở `max_refs`
  - `def expand_units(refs: Sequence[str], pages: Sequence[KbPage], *, budget_tokens: int, chars_per_token: float) -> list[KbPage]` — theo M2a-7; `ref` không có trong `pages` bị bỏ

- [ ] **Step 1: Viết test**
  - rrf: `rrf([["a","b","c"],["b","d"]])` → thứ tự `b, a, d, c`, điểm của `b` = `1/62 + 1/61` (`pytest.approx`); `rrf([["a"],["b"]])` → `a` trước; `rrf([["a","a"]])` → `a` có điểm `1/61`; `rrf([[], []]) == []`; `rrf([["x"], []])` → `[("x", 1/61)]`
  - extract: `"Ví dụ 1 ở mục 3.2 nghĩa là gì?"` → `[example "1", section "3.2"]`; `"nhiem vu 2 yeu cau gi"` → `[task "2"]`; `"What does section 3.2 say about task 4?"` → `[section "3.2", task "4"]`; `"Sạc 12.4 kWh thì sao?"` → `[]`; `"mục 3.20"` → `[section "3.20"]`
  - match trên trang dựng từ `split_markdown(spec.md)` mẫu (`run_id="r"`, `order` theo thứ tự): section `"3.2"` và task `"2"` → đúng `ref` của tiêu đề `3.2. Nhiệm vụ 2: …`; `"3.20"`, `"9.9"` → `[]`; example `"1"` → chứa `ref` của 3.2 và độ dài ≤ 3; năm mention khớp năm mục → đúng 3 `ref`
  - expand: `["s5","s5","s7"]` → trang `s5`, `s7`; ngân sách nhỏ hơn đơn vị đầu → chỉ đơn vị đầu; ngân sách đủ 2 trong 3 → 2 đơn vị đầu theo hạng; đơn vị hạng 2 quá lớn, hạng 3 nhỏ vừa ngân sách → chỉ đơn vị đầu; trang PDF `p3`, `p4` cùng `section_path` → hit `p3` cho `[p3, p4]`; `p4` khác mục → `[p3]`; `ref` lạ bị bỏ
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/retrieval/test_fusion.py tests/retrieval/test_section_refs.py tests/retrieval/test_expand.py -q` — Expected: FAIL**
- [ ] **Step 3: Viết ba module**
- [ ] **Step 4: Chạy lại — Expected: PASS**
- [ ] **Step 5: Commit:** `git add -- ai/pipelines/retrieval/fusion.py ai/pipelines/retrieval/section_refs.py ai/pipelines/retrieval/expand.py ai/tests/retrieval/test_fusion.py ai/tests/retrieval/test_section_refs.py ai/tests/retrieval/test_expand.py && git commit -m "feat(ai): fuse rankings, match section mentions and expand hits to whole units" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/retrieval/fusion.py ai/pipelines/retrieval/section_refs.py ai/pipelines/retrieval/expand.py ai/tests/retrieval/test_fusion.py ai/tests/retrieval/test_section_refs.py ai/tests/retrieval/test_expand.py`

### Task 5: `retrieve()` và cấu hình truy xuất

**Files:**
- Create: `ai/pipelines/retrieval/retrieve.py`, `ai/tests/retrieval/test_retrieve.py`
- Modify: `ai/app/settings.py`, `ai/app/deps.py` (field `chunk_search: ChunkSearch`, dựng `AtlasChunkSearch(db["kbchunks"], num_candidates=…)`), `ai/.env.example`, `ai/tests/app/test_settings.py`, `ai/tests/app/test_health_auth.py` (hàm `_deps` dựng `Deps(...)` bằng tay: thêm `chunk_search=AtlasChunkSearch(db["kbchunks"], num_candidates=100)`)

**Interfaces:**
- Consumes: Task 1–4; `scrub_pii` (`ai/pipelines/answer/scrub.py`); `ProviderError` (`ai/pipelines/llm/embedding.py` import); `Settings`, `load_settings`, `SettingsError` và helper `number(name, default, cast)` trong `load_settings` (`ai/app/settings.py`); `KbDocument.active_run_id`
- Produces:
  - `Settings` thêm (tên biến = tên field viết hoa, đọc bằng `number(...)` nên phải > 0): `retrieval_branch_k=20`, `retrieval_num_candidates=100`, `retrieval_rrf_k=60`, `retrieval_top_k=8`, `retrieval_context_token_budget=4000`
  - `@dataclass(frozen=True) class RetrievalSettings: branch_k: int; top_k: int; rrf_k: int; context_token_budget: int; chars_per_token: float`; `def retrieval_settings(s: Settings) -> RetrievalSettings` (`chars_per_token = s.token_chars_per_token`)
  - `@dataclass(frozen=True) class RetrievalResult: passages: tuple[KbPage, ...]; chunk_refs: tuple[str, ...]; identifier_refs: tuple[str, ...]; vector_hits: int; text_hits: int; context_tokens: int`
  - `class RetrievalUnavailable(Exception): __init__(self, reason: str, *, retryable: bool)` — theo M2a-11
  - `async def retrieve(query: str, doc: KbDocument, pages: Sequence[KbPage], *, embedder: Embedder, search: ChunkSearch, settings: RetrievalSettings) -> RetrievalResult`

**Thứ tự trong `retrieve`:** `q = scrub_pii(query)` → `identifier_refs = match_mentions(extract_mentions(q), pages)` → `search.ready()` sai → `index_not_ready` → `flt = chunk_filter(doc)`; `search.embedding_model(flt)` là `None` → `index_not_ready` (M2a-14); khác `embedder.model` → `embedding_model_mismatch` → `embed([query_embedding_text(q)])` (`ProviderError` → `embedding_failed`, `retryable` theo lỗi) → `vector` và `text` chạy song song (`asyncio.gather`), mỗi nhánh `k = branch_k`; `SearchUnavailable` → cùng `reason`; `vector` trả `[]` → `index_not_ready` (M2a-14) → `rrf` trên hai danh sách `chunk_id`, lấy `top_k`, đổi sang `ref` → `chunk_refs` → `expand_units(identifier_refs + chunk_refs không trùng, …)` → `context_tokens` = tổng `estimate_tokens` của `passages`.

- [ ] **Step 1: Viết test** (marker `mongo` dùng `search_db`; embedder là lớp con của `FakeEmbedder` trong test ghi lại đầu vào; ca lỗi dùng một `ChunkSearch` giả trong test vì đó là boundary DB)
  - `test_fee_question_finds_task_2` — `"Phiên sạc 95 phút thì phí chiếm chỗ bao nhiêu?"` → `ref` của 3.2 nằm trong 2 `passages` đầu; `len(chunk_refs) ≤ 8`; `context_tokens ≤ 4000` hoặc `len(passages) == 1`
  - `test_identifier_refs_come_first` — `"Ví dụ 4 của nhiệm vụ 2 trả về gì?"` → `identifier_refs[0]` và `passages[0].ref` là `ref` của 3.2
  - `test_query_scrubbed_before_embedding` — câu có `sv@example.com` → đầu vào embedder bắt đầu bằng `QUERY_PREFIX`, chứa `[email]`, không chứa địa chỉ
  - `test_english_question_still_retrieves` — `"What is the parking fee after 90 minutes?"` → `passages` khác rỗng
  - `test_index_not_ready` → `RetrievalUnavailable` `reason == "index_not_ready"`, `retryable is True`, embedder không được gọi
  - `test_active_run_not_searchable_yet` — `ChunkSearch` giả, hai ca: `ready() → True`, `embedding_model → None`; và `ready() → True`, model khớp, `vector → []`, `text → []` → cả hai `reason == "index_not_ready"`, `retryable is True`
  - `test_punctuation_only_question` — `retrieve("?!…")` trên `search_db` → không ném, `text_hits == 0`, `passages` khác rỗng
  - `test_embedding_model_mismatch` — `ChunkSearch` giả trả `"gemini-embedding-2"` → `reason == "embedding_model_mismatch"`, `retryable is False`
  - `test_provider_error_maps_to_embedding_failed` — embedder ném `ProviderError("gemini", "unavailable", retryable=True)` → `reason == "embedding_failed"`, `retryable is True`
  - settings: `RETRIEVAL_TOP_K="12"` → 12; `"abc"` hoặc `"0"` → `SettingsError` nêu `RETRIEVAL_TOP_K`
- [ ] **Step 2: Chạy `MONGODB_TEST_URI=… REQUIRE_MONGO_TESTS=1 .venv/bin/pytest tests/retrieval/test_retrieve.py tests/app/test_settings.py tests/app/test_health_auth.py -q` — Expected: FAIL**
- [ ] **Step 3: Viết `retrieve.py`; thêm field cấu hình, `Deps.chunk_search` (field mới khai cuối dataclass `Deps`; `build_deps` dựng), tên biến vào `ai/.env.example`**
- [ ] **Step 4: Chạy toàn bộ verify của `ai/` (dòng Verify ở Global Constraints) — Expected: PASS, ruff sạch**
- [ ] **Step 5: Commit:** `git add -- ai/pipelines/retrieval/retrieve.py ai/tests/retrieval/test_retrieve.py ai/app/settings.py ai/app/deps.py ai/.env.example ai/tests/app/test_settings.py ai/tests/app/test_health_auth.py && git commit -m "feat(ai): retrieve spec units for a question within a token budget" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/retrieval/retrieve.py ai/tests/retrieval/test_retrieve.py ai/app/settings.py ai/app/deps.py ai/.env.example ai/tests/app/test_settings.py ai/tests/app/test_health_auth.py`

---

## Self-review

- Spec dòng 152 (Atlas `$vectorSearch` + `$search`, RRF trong code): Task 2, 3, 4. Dòng 153 (Atlas local cho dev và CI): test marker `mongo`. Dòng 65, 203 (3 index, đổi index sau A0): M2a-2, M2a-9, runbook M2g. Dòng 364 (khớp định danh, mở rộng trọn mục, không tốn lời gọi LLM): Task 4. Dòng 151 (embedding 768 chiều, cùng model cho câu hỏi và chunk): Task 1, kiểm `embedding_model_mismatch` ở Task 5. Dòng 645 (ngưỡng là cấu hình): Task 5.
- Hạng mục (a) của hàng M2 (spec dòng 568) chia giữa sub-plan này và M2b (lời gọi viết lại, prompt, chọn chế độ, sự kiện).
- Tên dùng ở M2b: `retrieve`, `RetrievalResult`, `RetrievalUnavailable`, `retrieval_settings`, `Deps.chunk_search`; ở M2d: `chunk_refs`, `identifier_refs` (qua `final.retrieval`).

## Sửa sau review (người điều phối, 2026-12-23)

Review của M2a chỉ ra hai chỗ kế hoạch trái spec mục 9, đoạn "Truy xuất" (định danh nêu trong câu hỏi phải được khớp thẳng; mục trúng phải vào prompt trọn vẹn). Code đã sửa ở `19a7c4d`, `7039684`, `4e92c87`; các dòng dưới đây thay phần tương ứng của M2a-6, M2a-7 và mô tả `match_mentions`, `expand_units` ở trên.

- **M2a-6, `match_mentions`** (`ai/pipelines/retrieval/section_refs.py`): không còn "giữ thứ tự tài liệu" cho mọi kết quả. Thứ tự là: đơn vị đầu của từng mục hoặc nhiệm vụ được nêu tên (theo thứ tự tài liệu), rồi các trang nối tiếp của chúng, rồi các chỗ khớp nhãn ví dụ; cắt ở `max_refs`. Khi câu hỏi có nêu mục hoặc nhiệm vụ, nhãn ví dụ chỉ được khớp bên trong các mục đó. Số mục phải kết thúc ở ranh giới số ("mục 2" không khớp "2D array").
- **PDF:** `section_path` của một trang chỉ ghi mục ở đầu trang, nên việc khớp và việc mở rộng còn đọc các dòng tiêu đề mà bộ đọc PDF ghi vào `KbPage.text` (sau dãy `#` phải là chữ số). Trang kế tiếp được lấy khi `section_path[-1]` của nó bằng tiêu đề cuối của trang trúng, hoặc khi hai trang cùng `section_path[-1]`.
- **M2a-7, `expand_units`** (`ai/pipelines/retrieval/expand.py`, thêm keyword tuỳ chọn `named_refs`): thứ tự vào ngân sách token là (1) mọi `ref` khớp định danh, (2) trang PDF kế tiếp của từng `ref` đó, (3) các kết quả tìm kiếm còn lại theo hạng, mỗi kết quả kèm trang kế tiếp của nó. Đơn vị đầu luôn vào; gặp đơn vị đầu tiên không vừa thì dừng.
- Còn lại đã biết, chưa sửa: tiêu đề con kiểu "2) Cách làm" nằm dưới một mục đánh số khác vẫn khớp "mục 2" (mục thật vẫn được trả về).
