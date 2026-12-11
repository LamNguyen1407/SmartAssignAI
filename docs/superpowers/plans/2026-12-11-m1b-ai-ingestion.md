# M1b — `ai-api` nền và nạp tài liệu (`ai-worker`) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dịch vụ FastAPI `ai-api` có token dịch vụ, `X-Request-Id`, log JSON, `/health`, các route nạp tài liệu và job; tiến trình `ai-worker` nhận job từ collection `jobs`, đọc file từ GridFS, lưu `KbPage`/`KbChunk` theo lượt nạp và đổi lượt hiệu lực nguyên tử.

**Architecture:** Ba gói trong `ai/`: `app` (FastAPI, cấu hình, xác thực, route), `pipelines` (bộ đọc của M1a, `kb` thuần, `llm` cho embedding), `jobs` (hàng đợi trên MongoDB, pipeline nạp, vòng lặp worker). `ai-api` chỉ ghi job; `ai-worker` làm việc nặng. Mọi I/O (MongoDB, GridFS, embedding) đi qua lớp mỏng truyền vào bằng `Deps`, nên logic test được với MongoDB thật trong container và embedding giả.

**Tech Stack:** FastAPI 0.166.x, uvicorn 0.56.x, PyMongo 4.20.2 (`AsyncMongoClient`, `AsyncGridFSBucket`), google-genai 3.9.0 (chỉ embedding), anyio pytest plugin; test dùng service `mongo` (`mongodb/mongodb-atlas-local:8.0.4`) của compose project `smartassign-dev` mà M0 dựng (`deploy/compose.dev.yml`).

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 5.2 (luật 1–3), 5.5, 6.2, 7.1, 8 (bước 2), 12.1, 14, 15; [ADR 002](../../adr/002-ai-service-khong-giu-trang-thai.md), [ADR 004](../../adr/004-hang-doi-job-bang-mongodb.md). Thứ tự và giao diện: [chỉ mục M1](2026-12-11-m1-index.md).

## Global Constraints

- Lane `ai`, chạy sau M1a (xem [chỉ mục M1](2026-12-11-m1-index.md)). Chỉ tạo và sửa file dưới `ai/`; compose, CI, tài liệu ở `docs/`, `.claude/` thuộc M1i; file plan trong `docs/superpowers/plans/` thuộc người điều phối, lane không sửa, tiến độ ghi ở ledger `.superpowers/sdd/<tên plan>/`. Không push, không đổi nhánh, không sửa `main`.
- **Review theo lane** (chỉ mục "Bước 0", mục 4): gói review tạo bằng pathspec `-- ai/` (`git log --oneline BASE..HEAD -- ai/`, `git diff --stat BASE..HEAD -- ai/`, `git diff -U10 BASE..HEAD -- ai/`); người review coi file ngoài `ai/` là ngoài phạm vi. Trước khi báo xong, implementer chạy `git status --porcelain -- ai/` và `git diff -- ai/`.
- TDD từng task. Test đi qua giao diện công khai (route HTTP, kết quả job, hàm công khai của gói); MongoDB là MongoDB thật (service `mongo` của compose project `smartassign-dev`); chỉ giả lập SDK embedding (spec dòng 539).
- Không test nào cần API key thật. Gọi Gemini thật chỉ là bước tay trong runbook (M1i).
- Không in giá trị `env.txt`, `.env*`; `.env.example` chỉ có tên biến. Log không chứa token, key, nội dung file hay văn bản đề; chỉ id, độ dài, mã lỗi.
- Không tên người thật, MSSV trong fixture.
- **Commit** (luật chung của M1, [chỉ mục](2026-12-11-m1-index.md)): mỗi bước Commit chạy `git add -- <mọi path ở mục Files của task, kể cả file xoá> && git commit -m "<message conventional của bước>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- <cùng danh sách path>`. Không `git add -A`, `git add .`, không commit cả index. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá `index.lock`.
- **Docker qua Colima** (context `colima`): không cài Docker Desktop; chỉ thao tác compose project `smartassign-dev` và `docker run --rm`/`docker build` dùng một lần; không dừng, xoá, khởi động lại container của project khác; `docker compose … down` không bao giờ kèm `-v`; không `colima stop|start|delete`.
- **Lane:** `ai/`, `backend/`, `frontend/` chạy song song, mỗi lane tuần tự bên trong; file dùng chung thuộc M1i; hợp đồng giữa lane chỉ nằm ở chỉ mục M1 (K1–K10, F1–F8). Cổng `127.0.0.1:8100` trên máy thuộc lane `ai` (kiểm khói Task 7); lane khác không mở cổng này.
- **Hợp đồng chỉ thêm** (chỉ mục K1): response và sự kiện của `ai-api` chỉ được thêm field tuỳ chọn; request vẫn `extra="forbid"`.
- Văn bản tiếng Việt, định danh tiếng Anh. Tên field trong MongoDB và JSON là camelCase như spec mục 6.2 và 7.1.
- Dependency mới (PyPI, `pip index versions` chạy 2026-12-11, https://pypi.org/simple/): runtime `fastapi~=0.166.0`, `uvicorn~=0.56.0`, `pymongo~=4.20.2`, `google-genai~=3.9.0`. `httpx` và `anyio` đã có (M0, và là dependency của FastAPI). Không thêm `motor` (đã deprecated, dùng `AsyncMongoClient`), không thêm `testcontainers` (B16).
- Verify: `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && .venv/bin/pytest`. Test cần MongoDB mang marker `mongo` và đọc `MONGODB_TEST_URI`; thiếu biến thì skip, trừ khi `REQUIRE_MONGO_TESTS=1` (CI đặt ở M1i) thì fail. Service `mongo` do người điều phối dựng một lần (chỉ mục "Bước 0"); lane chỉ kiểm `docker compose -f deploy/compose.dev.yml ps mongo` báo `healthy` (không `up`, `stop`, `restart`; chưa chạy thì báo người điều phối). Chạy đủ trên máy: `cd ai && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| B1 | `ai-api` và `ai-worker` là hai tiến trình từ cùng image: `uvicorn app.api:create_app --factory` và `python -m jobs.worker` | Spec dòng 626 để ngỏ. Đọc PDF tốn CPU, chạy chung sẽ làm chậm stream trả lời; spec 5.1 vẽ hai thành phần; M4 `runner` dùng lại cùng hàng đợi. `--factory` coi APP là hàm `() -> ASGI app` (https://uvicorn.dev/settings/, đọc 2026-12-11, trang không ghi phiên bản) |
| B2 | Collection: `kbpages`, `kbchunks`, `kbdocuments`, `jobs`; bucket GridFS `documents` (`documents.files`, `documents.chunks`) do NestJS ghi | Cùng kiểu số nhiều chữ thường mà Mongoose đặt cho collection của NestJS |
| B3 | Thêm `kbdocuments {_id: documentId, assignmentId, courseId, version, format, activeRunId, specTokens, unitCount, updatedAt}` và field `ingestRunId`, `order` trên `KbPage` (ngoài bảng spec 6.2). Đổi lượt hiệu lực là **compare-and-set**: worker đọc `prev = get_document(documentId)` ngay sau khi nhận job; `activate(doc, expected_run_id=prev.active_run_id if prev else None)` chỉ ghi khi `activeRunId` vẫn là lượt đã thấy (không có bản ghi thì chèn mới; đã có bản ghi khác → `False`). Sau khi `complete` thành công chỉ xoá **đúng lượt `prev`**, không xoá "mọi lượt không hiệu lực". Lượt mồ côi do worker chết cứng còn lại tới khi tài liệu bị xoá (`delete_document` xoá theo `documentId`); chấp nhận ở M1 | Spec dòng 269 "nạp lại không bao giờ để tài liệu ở trạng thái nửa chừng": người đọc chỉ thấy lượt có `activeRunId`, con trỏ đổi bằng một lần ghi; `version` của trích dẫn lấy từ đây. Compare-and-set và chỉ xoá `prev` để worker cũ mất lease hoặc job bị huỷ không ghi đè, không xoá lượt của worker mới |
| B4 | Idempotent: khoá chung `idempotency_key(job_type, subject_id, rev=None)` = `<type>:<subjectId>[:<rev>]` (index unique); M1 chỉ dùng `ingestion:<documentId>`. Gọi lại khi job đang `queued`/`running`/`succeeded` → trả job cũ; khi `failed` với mã khác `canceled` → đưa chính job đó về `queued`, `attempts = 0`, `stage = "queued"`; khi `failed` + `canceled` → trả job cũ, **không** xếp lại (huỷ là trạng thái cuối: tài liệu đã bị xoá). Nạp lại tài liệu đã thành công (vd đổi model embedding) để mốc sau với cờ `force` hoặc `rev` | Gỡ mâu thuẫn K3: spec dòng 214, 276 (idempotent theo `documentId`) và dòng 269 (nạp lại có `ingestRunId` mới). Dạng khoá chung theo tổng quan L2 để FAQ (M3, `documentId` = id mục FAQ) và `assessment` (M4/M5, spec dòng 216 idempotent theo `submissionId`) dùng chung index. Không xếp lại job đã huỷ để một lời gọi `POST /v1/ingestions` đến muộn không nạp lại tài liệu đã xoá |
| B5 | Nhận job: `find_one_and_update` nguyên tử trên `type ∈ types` của worker **và** (`status = queued ∧ availableAt ≤ now` hoặc `status = running ∧ lockedUntil < now`), đặt `leaseToken` mới, `lockedUntil = now + INGEST_LEASE_S`, `$inc attempts`. `Job.type` là tập mở (`str`): M1 chỉ sinh `ingestion`; `stage` là tập riêng của từng `type`; `complete` đặt `stage = "done"` cho mọi `type`. Worker gia hạn ở mỗi lần đổi stage và sau mỗi lô embedding; `complete`/`fail` chỉ có hiệu lực khi `leaseToken` còn khớp. Lỗi tạm thời → `queued` lại với `availableAt = now + 30 s × attempts`. Hết lượt thử (`attempts ≥ INGEST_MAX_ATTEMPTS`, mặc định 3) → `failed` + `attempts_exhausted` ở **hai** chỗ: `fail(retryable=True)` khi `attempts` đã chạm trần, và `claim` gặp job `running` hết lease có `attempts` đã chạm trần (worker chết giữa chừng) — job đó bị đánh `failed`, không được trả về cho worker | Spec dòng 154 "cập nhật nguyên tử có thời hạn giữ"; dòng 276 "giới hạn số lần thử". Lọc `type` theo tổng quan L1/K9: `runner` (M4) dùng chung collection, `ai-worker` không được nhận job của nó (ADR 004 dòng 13) |
| B6 | Mã lỗi job: mã của bộ đọc (M1a A5) và `storage_not_found`, `provider_unavailable`, `attempts_exhausted`, `canceled`, `internal_error`. Lỗi bộ đọc không thử lại | Spec dòng 297 mã cố định để dashboard giải thích |
| B7 | Số token của đề là **ước lượng** `ceil(len(text) / TOKEN_CHARS_PER_TOKEN)`, mặc định 3,0 ký tự/token, ghi kèm `tokenEstimate: "chars/3.0"`; runbook M1 (`docs/eval/runbook-m1.md`, M1i) so ước lượng với `usage.inputTokens` thật để chỉnh hệ số | Spec dòng 268 chỉ cần số để chọn chế độ (M2); ước lượng tất định, không cần mạng hay key; hệ số là ngưỡng cấu hình (spec dòng 624) |
| B8 | Đề vượt `FULL_CONTEXT_TOKEN_BUDGET` (mặc định 60.000) → thêm cảnh báo `exceeds_full_context_budget` (count = số token); M1 vẫn trả lời `full_context` | G7: M1 chưa có `retrieval`; giảng viên thấy cảnh báo ở bước xem trước |
| B9 | Chunk: theo đơn vị, cắt ở dòng trống ngoài khối code khi quá 2.400 ký tự, không bao giờ cắt trong khối code; `contextNote = "<môn> · <bài> · phiên bản <n> · <mục>"`; đầu vào embedding = `contextNote + "\n\n" + text` | Spec dòng 269; M1 chỉ lưu, M2 mới dùng để truy xuất và có thể chỉnh |
| B10 | Embedding `gemini-embedding-2`, 768 chiều, mỗi đoạn bọc một `types.Content` riêng (danh sách chuỗi thường bị gộp thành một vector với model này — theo nghiên cứu M1, https://aistudio.google.com/docs/embeddings), lô 16, chuẩn hoá L2 khi lưu; số vector hoặc số chiều sai → lỗi không thử lại. Mỗi lời gọi có hạn `EMBED_TIMEOUT_S` (mặc định 30) bằng `asyncio.timeout`; hết hạn, 429 hoặc ≥ 500 → đợi `EMBED_RETRY_BACKOFF_S` (mặc định 2) rồi thử lại đúng một lần, vẫn lỗi → `ProviderError(retryable=True)`. Giữa hai lô đợi `EMBED_BATCH_INTERVAL_S` (mặc định 1) để rải lời gọi theo RPM. `Settings` buộc `INGEST_LEASE_S > READER_TIMEOUT_S + 2 × EMBED_TIMEOUT_S + EMBED_RETRY_BACKOFF_S` để lease không hết giữa hai lần gia hạn | Spec dòng 151; dòng 149 "mỗi lời gọi có timeout, thử lại tối đa một lần"; chặn lưu chunk lệch vector; một lời gọi treo không giữ job quá lease |
| B11 | Gợi ý `protectedIdentifiers` lấy từ khối code C/C++ của chính đề (tên hàm khai báo, `const` toàn cục, `#define` trừ include guard). Đọc `initial.zip` để lấy định danh để M4 | K6: spec dòng 295 không nhận zip; đề mẫu khai báo đủ hàm ở `ai/evaluation/fixtures/sample-spec/spec.md:236-266` |
| B12 | Mọi route `/v1/*` cần `Authorization: Bearer <AI_SERVICE_TOKEN>` (so bằng `hmac.compare_digest`) và `X-Request-Id` khớp `^[A-Za-z0-9._-]{8,128}$`; thiếu → 401 `unauthorized` / 400 `missing_request_id`. Lỗi trả JSON `{code, message}`. `/health` không cần token | Spec dòng 209, 464 |
| B13 | `ai-api` dev publish cổng `127.0.0.1:8100` (chỉ loopback) vì NestJS dev chạy trên máy (M0 dòng 31); vẫn đòi token. Phần compose do M1i viết; compose production ở M6 không publish cổng này. Đây là ngoại lệ dev so với spec dòng 464 ("`ai-api` chỉ nghe trong mạng nội bộ của compose"), cần chủ repo duyệt ở "Cổng merge" của chỉ mục | K9/C4: spec dòng 464 áp dụng cho compose chạy thật |
| B19 | Index (`kbpages`, `kbchunks`, `jobs` gồm unique `idempotencyKey`) do `build_deps(settings)` tạo, mặc định `create_indexes=True`; lifespan của `ai-api` gọi nó nên lỗi tạo index làm `ai-api` không khởi động được (uvicorn thoát mã khác 0, compose khởi động lại). `ai-worker` gọi `build_deps(settings, create_indexes=False)` và khởi động sau khi `ai-api` healthy (M1i `depends_on`); `runner` của M4 không tạo index của `ai` | Index unique là thứ giữ idempotent (B4); route ghi job nằm ở `ai-api` nên `ai-api` phải có index trước khi nhận request; chỉ một nơi tạo index để khỏi lệch tuỳ chọn giữa các tiến trình |
| B20 | Trước khi tải file từ GridFS, đọc `length` của bản ghi `documents.files`; lớn hơn `SPEC_MAX_BYTES` (mặc định 10.485.760, bằng giới hạn upload của NestJS ở K7) → `limit_exceeded`, không tải | Chặn file lớn đi vào RAM của worker dù NestJS đã kiểm (phòng thủ nhiều lớp); cùng ngưỡng với K7 |
| B14 | Hợp đồng nội bộ do `ai/` giữ: JSON Schema sinh từ model Pydantic ở `ai/contracts/v1/*.schema.json`; ví dụ ở `ai/contracts/v1/examples/` là **bản chép nguyên văn** các fixture F1–F3 (Task 6) và F4–F5 (M1c) trong mục "Hợp đồng giữa các lane" của chỉ mục M1; test Python kiểm schema commit khớp model và mọi ví dụ validate được. Lane `backend` giữ bản sao byte-giống; M1i kiểm hai bản trùng nhau | Spec dòng 511, ADR 001 dòng 20: test hợp đồng trong CI; ba lane chạy song song nên hợp đồng phải cố định trước |
| B15 | Thêm `ai/scripts/dev_ingest.py`: đẩy một file vào GridFS, gọi `POST /v1/ingestions` với id mới, chờ job, in `documentId`/`assignmentId`; `--base-url` mặc định `http://127.0.0.1:8100` | Runbook M1i chạy A2 chỉ với `mongo` + `ai-api` + `ai-worker`, đúng cách eval plan đo A2 (gọi thẳng `ai-api`) |
| B17 | `KbPage`, `KbChunk` và mỗi phần tử `outline` của kết quả job có thêm `sectionNo = section_no(section_path)` (M1a A14), `null` khi không có | Tổng quan L4: M1c trích dẫn, M1d D5, M3 thống kê theo mục và M6 bảng nối dùng cùng khoá; thêm field ngoài spec 6.2 là thay đổi chỉ thêm (spec dòng 166) |
| B18 | `kbpages`, `kbchunks`, `kbdocuments`, `jobs` chỉ chứa chữ của đề (do giảng viên tải) và id; không lưu câu hỏi, lịch sử chat hay bài làm. Mỗi bản ghi đi tới được người tải qua `documentId` → `DocumentFile.userId` (`backend/src/model/schemas/document.schema.ts:21-22`) | Tổng quan L12; ADR 002 dòng 13 (AI service không đọc collection của NestJS); `DELETE /me/data` (spec dòng 259, M6) không phải quét collection của `ai` |
| B16 | Test dùng service `mongo` của compose project `smartassign-dev` qua `MONGODB_TEST_URI`, mỗi test một database tên ngẫu nhiên, không dùng testcontainers | Testcontainers trên Colima cần thêm `DOCKER_HOST`, `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE`, `TESTCONTAINERS_HOST_OVERRIDE` và `colima start --network-address` (https://java.testcontainers.org/supported_docker_environment/, đọc 2026-12-11, trang của bản Java; bản Python 4.15.0 (chưa kiểm chứng)); đổi cờ VM là dừng mọi project; luật chủ repo chỉ cho thao tác project `smartassign-dev`; một MongoDB dùng chung cho cả lane `ai` lẫn `backend` đỡ RAM của VM |

## Review Focus

1. Hai worker (hoặc worker khởi động lại giữa chừng) cùng nhận một job → chỉ một xử lý; worker mất lease (kể cả giữa `heartbeat` cuối và `activate`) không ghi đè kết quả, khôi phục lượt trước và xoá trang/chunk của lượt mình → test ở Task 3, Task 5.
2. Nạp lại sau lỗi: người đọc không bao giờ thấy trang của hai lượt cùng lúc → test ở Task 2, Task 5.
3. NestJS gọi `POST /v1/ingestions` hai lần đồng thời cho cùng `documentId` → một job (bắt `DuplicateKeyError`, trả job cũ) → test ở Task 3.
4. Nhà cung cấp embedding trả ít vector hơn số đầu vào hoặc sai số chiều → job `failed` `provider_unavailable`, không lưu chunk → test ở Task 4, Task 5.
5. Xoá tài liệu (`DELETE /v1/documents/{id}`) khi job còn chạy (lúc embedding hoặc lúc storing) → job thành `canceled`, worker không để lại `kbdocuments`, trang hay chunk; `POST /v1/ingestions` đến sau đó không xếp lại job đã huỷ → test ở Task 3, Task 5, Task 6.
6. Index unique `idempotencyKey` có trước request đầu tiên: lifespan của `ai-api` tạo index, lỗi thì không khởi động; năm `POST /v1/ingestions` đồng thời qua route HTTP ra một job → test ở Task 3, Task 6.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `ai/app/settings.py` | `Settings`, `load_settings(env)` | 1 |
| `ai/app/logging.py` | Log JSON một dòng, `request_id` từ contextvar | 1 |
| `ai/app/auth.py` | Middleware `X-Request-Id`, dependency token | 1 |
| `ai/app/deps.py` | `Deps`, `build_deps`, `close_deps` | 1, 5 |
| `ai/app/api.py` | `create_app(settings=None, deps=None)` | 1, 6 |
| `ai/app/routes/{health,ingestions,jobs,documents}.py`, `ai/app/schemas.py` | Route và model Pydantic của API | 1, 6 |
| `ai/app/contracts.py`, `ai/contracts/v1/**` | Sinh và kiểm JSON Schema | 6 |
| `ai/pipelines/kb/{store,tokens,chunking,identifiers}.py` | Kho tri thức và hàm thuần | 2, 4 |
| `ai/pipelines/llm/{errors,embedding}.py` | `ProviderError`, `Embedder` | 4 |
| `ai/jobs/{queue,ingestion,worker}.py` | Hàng đợi, pipeline nạp, vòng lặp worker | 3, 5, 7 |
| `ai/Dockerfile`, `ai/.dockerignore`, `ai/.env.example`, `ai/scripts/dev_ingest.py` | Đóng gói, chạy dev (service compose ở M1i) | 7 |
| `ai/tests/conftest.py`, `ai/tests/{app,kb,llm,jobs,contract}/` | Test | 1–7 |

---

### Task 1: Khung `ai-api`: cấu hình, log JSON, xác thực, `/health`

**Files:**
- Create: `ai/app/__init__.py`, `ai/app/settings.py`, `ai/app/logging.py`, `ai/app/auth.py`, `ai/app/deps.py`, `ai/app/api.py`, `ai/app/schemas.py`, `ai/app/routes/__init__.py`, `ai/app/routes/health.py`, `ai/tests/conftest.py`, `ai/tests/app/test_settings.py`, `ai/tests/app/test_health_auth.py`, `ai/tests/app/test_mongo_marker.py`
- Modify: `ai/pyproject.toml` (dependency ở Global Constraints; `[tool.setuptools.packages.find] include = ["evaluation*", "pipelines*", "app*", "jobs*"]`; `[tool.pytest.ini_options] markers = ["mongo: cần MongoDB qua MONGODB_TEST_URI"]`)

**Interfaces:**
- Produces:
  - `class SettingsError(ValueError)` — message liệt kê **tên** biến thiếu/sai, không bao giờ có giá trị
  - `@dataclass(frozen=True) class Settings` với field và biến môi trường: `service_token` (`AI_SERVICE_TOKEN`, bắt buộc, ≥ 32 ký tự), `mongodb_uri` (`MONGODB_URI`, bắt buộc), `mongodb_db` (`MONGODB_DB`, bắt buộc), `gridfs_bucket="documents"` (`GRIDFS_BUCKET`), `llm_provider="real"` (`LLM_PROVIDER`, `real|fake`), `gemini_api_key: str | None` (`GEMINI_API_KEY`, bắt buộc khi `real`), `embedding_model="gemini-embedding-2"` (`EMBEDDING_MODEL`), `embed_batch_size=16` (`EMBED_BATCH_SIZE`), `embed_timeout_s=30.0` (`EMBED_TIMEOUT_S`), `embed_retry_backoff_s=2.0` (`EMBED_RETRY_BACKOFF_S`), `embed_batch_interval_s=1.0` (`EMBED_BATCH_INTERVAL_S`), `reader_limits: ReaderLimits` (`READER_MAX_UNITS`, `READER_MAX_CHARS`, `DOCX_MAX_UNCOMPRESSED_BYTES`, `DOCX_MAX_ENTRIES`, `READER_TIMEOUT_S`, `READER_MAX_MEMORY_MB`), `spec_max_bytes=10485760` (`SPEC_MAX_BYTES`, B20), `chunk_max_chars=2400` (`CHUNK_MAX_CHARS`), `token_chars_per_token=3.0` (`TOKEN_CHARS_PER_TOKEN`), `full_context_token_budget=60000` (`FULL_CONTEXT_TOKEN_BUDGET`), `ingest_lease_s=300` (`INGEST_LEASE_S`), `ingest_max_attempts=3` (`INGEST_MAX_ATTEMPTS`), `worker_poll_s=1.0` (`WORKER_POLL_S`), `log_level="INFO"` (`LOG_LEVEL`). Mặc định `LLM_PROVIDER` là `real` (thiếu key thì không khởi động được, không âm thầm chạy model giả); compose dev của M1i đặt `fake` khi biến trống
  - `def load_settings(env: Mapping[str, str] | None = None) -> Settings` — mặc định `os.environ`; cắt khoảng trắng; rỗng → mặc định; số sai → `SettingsError` nêu tên biến; `INGEST_LEASE_S ≤ READER_TIMEOUT_S + 2 × EMBED_TIMEOUT_S + EMBED_RETRY_BACKOFF_S` → `SettingsError` nêu bốn tên biến (B10)
  - `def configure_logging(level: str) -> None`; `def log_event(logger: logging.Logger, event: str, **fields: object) -> None` — một dòng JSON `{"ts","level","event","requestId",...fields}`
  - `request_id_var: ContextVar[str | None]`; middleware `RequestIdMiddleware`; dependency `require_service_token`
  - `@dataclass class Deps: settings: Settings; client: AsyncMongoClient; db: AsyncDatabase` (Task 2–6 thêm field); `async def build_deps(settings: Settings, *, create_indexes: bool = True) -> Deps` (Task 2, 3 thêm lời gọi `ensure_indexes` khi `create_indexes`, B19); `async def close_deps(deps: Deps) -> None`
  - `def create_app(settings: Settings | None = None, deps: Deps | None = None) -> FastAPI` — lifespan dựng/đóng `Deps` bằng `build_deps(settings)` khi không được truyền vào (lỗi thì ném ra, app không khởi động); exception handler trả `{code, message}`: 422 `invalid_request` với `message` chỉ liệt kê `loc` và `type` của từng lỗi validate, không bao giờ chép `input`/`msg`/`ctx` (có thể chứa câu hỏi hoặc chữ của đề)
  - `tests/conftest.py`: fixture `anyio_backend` → `"asyncio"`; fixture session `mongo_uri` — đọc `MONGODB_TEST_URI`; thiếu thì `pytest.skip("MONGODB_TEST_URI chưa đặt")`, hoặc `pytest.fail("MONGODB_TEST_URI chưa đặt mà REQUIRE_MONGO_TESTS=1")` (B16); có URI thì ping (`serverSelectionTimeoutMS=500`), không tới được → `pytest.fail` nêu tên `MONGODB_TEST_URI` (không in URI); fixture `db` (database `t_<uuid4 hex[:12]>`, drop sau test); helper `make_settings(**overrides) -> Settings`; hook `pytest_collection_modifyitems` gắn skip cho item mang marker `mongo` khi thiếu URI

- [ ] **Step 1: Viết test**
  - `test_missing_required_names_listed_without_values` — thiếu `AI_SERVICE_TOKEN`, `MONGODB_URI` → message chứa hai tên, không chứa giá trị nào đã đặt
  - `test_defaults_and_overrides` — `EMBED_BATCH_SIZE="8"` → 8; `"abc"` → `SettingsError` có `EMBED_BATCH_SIZE`; token 10 ký tự → lỗi; `INGEST_LEASE_S="100"` với mặc định còn lại (60 + 2 × 30 + 2 = 122) → `SettingsError` có `INGEST_LEASE_S` và `EMBED_TIMEOUT_S`
  - `test_gemini_key_required_only_for_real_provider`
  - `test_health_ok_without_token` (Mongo thật, marker `mongo`) → 200 `{"status": "ok"}`; `test_health_503_when_mongo_unreachable` (`create_app(deps=…)` với `Deps` dựng tay từ `AsyncMongoClient` trỏ `mongodb://127.0.0.1:1`, `serverSelectionTimeoutMS=200`, không qua lifespan) → 503
  - `test_v1_requires_bearer_token` — không header → 401 `{"code": "unauthorized"}`; token sai → 401
  - `test_v1_requires_request_id` → 400 `missing_request_id`; có header → response mang lại đúng `X-Request-Id`
  - `test_log_line_is_json_with_request_id` — `caplog`/handler bắt dòng log của một request, `json.loads` được, có `requestId`, không chứa token
  - `test_validation_error_body_has_no_input` — route test nhận model có field `question`; gửi `question` sai kiểu kèm chuỗi đánh dấu `"SECRET-QUESTION-123"` ở field lạ → 422, `code == "invalid_request"`, thân response và mọi dòng log không chứa `SECRET-QUESTION-123`
  - `test_mongo_tests_fail_when_required` (`ai/tests/app/test_mongo_marker.py`, `pytest_plugins = ["pytester"]` ở đầu file): `pytester.makeconftest(<nội dung hook skip/fail như tests/conftest.py, chép bằng cách đọc file thật>)`, `pytester.makepyfile("import pytest\n@pytest.mark.mongo\ndef test_x(mongo_uri): pass")`; `monkeypatch.delenv("MONGODB_TEST_URI", raising=False)`; chạy `pytester.runpytest_subprocess("-p", "no:cacheprovider")` → `ret == 0` và có `1 skipped`; đặt `REQUIRE_MONGO_TESTS=1` → `ret != 0` và output chứa `MONGODB_TEST_URI`; đặt `MONGODB_TEST_URI=mongodb://127.0.0.1:1` (`REQUIRE_MONGO_TESTS=1`, fixture `mongo_uri` ping với `serverSelectionTimeoutMS=500`) → `ret != 0` và output chứa `MONGODB_TEST_URI`
- [ ] **Step 2: Chạy — FAIL (ImportError)**
- [ ] **Step 3: Cài dependency (`cd ai && .venv/bin/pip install -e ".[dev]"`, cần mạng, hỏi chủ repo); viết các module trên**
- [ ] **Step 4: Chạy — PASS; ruff sạch**
- [ ] **Step 5: Commit**: `git add -- ai/app/__init__.py ai/app/settings.py ai/app/logging.py ai/app/auth.py ai/app/deps.py ai/app/api.py ai/app/schemas.py ai/app/routes/__init__.py ai/app/routes/health.py ai/tests/conftest.py ai/tests/app/test_settings.py ai/tests/app/test_health_auth.py ai/tests/app/test_mongo_marker.py ai/pyproject.toml && git commit -m "feat(ai): add the ai-api skeleton with service token, request id and health" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/app/__init__.py ai/app/settings.py ai/app/logging.py ai/app/auth.py ai/app/deps.py ai/app/api.py ai/app/schemas.py ai/app/routes/__init__.py ai/app/routes/health.py ai/tests/conftest.py ai/tests/app/test_settings.py ai/tests/app/test_health_auth.py ai/tests/app/test_mongo_marker.py ai/pyproject.toml` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 2: Kho tri thức `KbStore`

**Files:**
- Create: `ai/pipelines/kb/__init__.py`, `ai/pipelines/kb/store.py`, `ai/tests/kb/test_store.py`
- Modify: `ai/app/deps.py` (field `kb: KbStore`; `build_deps` gọi `kb.ensure_indexes()` khi `create_indexes`)

**Interfaces:**
- Produces:
  - `@dataclass(frozen=True) class KbPage: document_id: str; run_id: str; order: int; ref: str; page: int | None; section_path: tuple[str, ...]; section_no: str | None; text: str`
  - `@dataclass(frozen=True) class KbChunk: document_id: str; assignment_id: str; course_id: str; kind: str; version: int; ref: str; page: int | None; section_path: tuple[str, ...]; section_no: str | None; text: str; context_note: str; embedding: list[float]; embedding_model: str; run_id: str`
  - `@dataclass(frozen=True) class KbDocument: document_id: str; assignment_id: str; course_id: str; version: int; format: str; active_run_id: str; spec_tokens: int; unit_count: int`
  - `class KbStore(db: AsyncDatabase)` — tất cả `async`:
    - `ensure_indexes()`, `insert_pages(pages)`, `insert_chunks(chunks)`
    - `activate(doc: KbDocument, *, expected_run_id: str | None) -> bool` — compare-and-set (B3): `expected_run_id` khác `None` → `update_one({_id: doc.document_id, activeRunId: expected_run_id}, {$set: …})`, trả `matched_count == 1`; `None` → `insert_one`, `DuplicateKeyError` → `False`
    - `restore_active(document_id, run_id, prev: KbDocument | None) -> None` — chỉ khi `activeRunId` vẫn là `run_id`: `prev` khác `None` → `update_one({_id, activeRunId: run_id}, {$set: <các field của prev>})`; `None` → `delete_one({_id, activeRunId: run_id})`. Không đụng trang/chunk (người gọi tự `delete_run`), không gọi `delete_document` (worker mới có thể đang ghi lượt khác của cùng tài liệu)
    - `delete_run(document_id, run_id)` — xoá trang và chunk của đúng lượt đó
    - `get_document(document_id) -> KbDocument | None`, `load_active_pages(document_id) -> list[KbPage]` (theo `activeRunId`, sắp theo `order`), `delete_document(document_id)` (xoá `kbdocuments`, mọi trang, mọi chunk của tài liệu)
  - Field MongoDB: `documentId`, `ingestRunId`, `order`, `ref`, `page`, `sectionPath`, `sectionNo`, `text`, `assignmentId`, `courseId`, `kind`, `version`, `contextNote`, `embedding`, `embeddingModel`. Mỗi bản ghi `kbchunks` luôn có đủ 13 khoá của spec 6.2 (spec dòng 194) cộng `sectionNo` (B17); `page`, `sectionNo` ghi `null` khi không có. Id (`documentId`, `assignmentId`, `courseId`, `ingestRunId`, `_id` của `kbdocuments`) lưu dạng chuỗi 24 hex như trong payload. Index: `kbpages {documentId:1, ingestRunId:1, order:1}`, `kbchunks {documentId:1, ingestRunId:1}`

- [ ] **Step 1: Viết test (marker `mongo`)**: chưa `activate` → `load_active_pages == []`; ghi lượt A, `activate(A, expected_run_id=None)` → `True`, trả trang A theo `order`, `section_no` đọc lại đúng giá trị đã ghi (cả `None`); `activate(A', expected_run_id=None)` lần nữa → `False`; ghi lượt B (chưa activate) → vẫn chỉ trang A; `activate(B, expected_run_id="khác")` → `False`, vẫn A; `activate(B, expected_run_id=A)` → `True`, rồi `delete_run(A)` → chỉ B, không còn chunk của A; `restore_active(doc, B, prev=docA)` → hiệu lực lại là A; `restore_active(doc, "lượt-không-hiệu-lực", prev=None)` → không đổi gì; `restore_active(doc, A, prev=None)` khi A đang hiệu lực → không còn `kbdocuments`; `delete_document` gọi hai lần không lỗi và xoá cả `kbdocuments`; `ensure_indexes` gọi hai lần không lỗi
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `store.py`; `build_deps` gọi `ensure_indexes`**
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/pipelines/kb/__init__.py ai/pipelines/kb/store.py ai/tests/kb/test_store.py ai/app/deps.py && git commit -m "feat(ai): store knowledge base pages and chunks by ingest run" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/pipelines/kb/__init__.py ai/pipelines/kb/store.py ai/tests/kb/test_store.py ai/app/deps.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 3: Hàng đợi job trên MongoDB

**Files:**
- Create: `ai/jobs/__init__.py`, `ai/jobs/queue.py`, `ai/tests/jobs/test_queue.py`
- Modify: `ai/app/deps.py` (field `queue: JobQueue`; `build_deps` gọi `queue.ensure_indexes()` khi `create_indexes`)

**Interfaces:**
- Produces:
  - `JOB_STATUSES = ("queued", "running", "succeeded", "failed")`; `INGESTION_STAGES = ("queued", "reading", "chunking", "embedding", "storing", "done")`
  - `@dataclass(frozen=True) class JobError: code: str; message: str`
  - `@dataclass(frozen=True) class Job: job_id: str; type: str; status: str; stage: str; attempts: int; document_id: str | None; payload: dict; result: dict | None; error: JobError | None; created_at: datetime; updated_at: datetime` (`document_id` có thể `None` từ M1 để job không gắn tài liệu của M4/M5 dùng chung model, K3; job `ingestion` luôn có)
  - `@dataclass(frozen=True) class ClaimedJob: job: Job; lease_token: str`
  - `def idempotency_key(job_type: str, subject_id: str, rev: str | None = None) -> str` — `f"{job_type}:{subject_id}"`, thêm `f":{rev}"` khi có `rev` (B4)
  - `class JobQueue(db, *, lease_s: int, max_attempts: int, clock: Callable[[], datetime] = <utc now>)`: `ensure_indexes()`; `enqueue_ingestion(document_id: str, payload: dict) -> tuple[Job, bool]` (khoá `idempotency_key("ingestion", document_id)`); `claim(*, types: Sequence[str]) -> ClaimedJob | None` (bắt buộc nêu `types`, B5; `types` rỗng → `ValueError`); `heartbeat(claimed, stage: str) -> bool`; `complete(claimed, result: dict) -> bool` (đặt `status = "succeeded"`, `stage = "done"` cho mọi `type`); `fail(claimed, error: JobError, *, retryable: bool) -> None`; `get(job_id) -> Job | None` (`job_id` không phải 24 hex → `None`, không ném); `query(job_ids: Sequence[str]) -> list[Job]` (bỏ qua id sai dạng); `cancel_for_document(document_id) -> None` — tất cả `async`; hành vi theo B4, B5; `cancel_for_document` đặt `failed` + `canceled` cho job `queued`/`running` của tài liệu đó và xoá `leaseToken`

- [ ] **Step 1: Viết test (marker `mongo`, clock giả)**
  - `test_enqueue_is_idempotent_per_document` — hai lần → cùng `job_id`, lần hai `created is False`
  - `test_concurrent_enqueue_creates_one_job` — `asyncio.gather` 5 lời gọi → 1 bản ghi
  - `test_failed_job_is_requeued_on_enqueue` — `attempts == 0`, `error is None`, `stage == "queued"`
  - `test_canceled_job_is_not_requeued` — `cancel_for_document` rồi `enqueue_ingestion` cùng `documentId` → cùng `job_id`, `created is False`, vẫn `failed`/`canceled`
  - `test_build_deps_creates_unique_job_index` — `build_deps(make_settings(mongodb_db=<db của test>))` trên database mới → `await db.jobs.index_information()` có index `unique` trên `idempotencyKey`; `build_deps(..., create_indexes=False)` trên database mới khác → không có index đó
  - `test_idempotency_key_format` — `idempotency_key("ingestion", "665f…0101") == "ingestion:665f…0101"`; `idempotency_key("assessment", "s1", "abc") == "assessment:s1:abc"`
  - `test_concurrent_claim_gives_job_to_one_worker` — 5 `claim(types=("ingestion",))` đồng thời → đúng 1 khác `None`
  - `test_claim_only_takes_listed_types` — `enqueue_ingestion` rồi `db.jobs.update_one({"_id": …}, {"$set": {"type": "assessment"}})` → `claim(types=("ingestion",))` trả `None`, job vẫn `queued`, `attempts == 0`; `claim(types=("assessment",))` nhận được (L1/K9 của tổng quan: `ai-worker` không nhận job của `runner`)
  - `test_expired_lease_can_be_reclaimed_and_old_token_loses` — clock vượt `lockedUntil`; claim lại → token mới; `complete(cũ)` → `False`, `heartbeat(cũ)` → `False`
  - `test_retryable_failure_requeues_with_backoff` — lần 1, 2: `fail(retryable=True)` → `queued`, `availableAt` = now + 30 s × attempts
  - `test_retryable_failure_at_max_attempts_is_exhausted` — `max_attempts=3`; claim lần thứ ba rồi `fail(retryable=True)` → `failed`, `error.code == "attempts_exhausted"`
  - `test_claim_marks_expired_job_at_max_attempts_exhausted` — job `running` với `attempts == 3`, clock vượt `lockedUntil` → `claim` trả `None`, job thành `failed` + `attempts_exhausted`, `leaseToken` bị xoá
  - `test_complete_sets_stage_done` — `heartbeat(claimed, "storing")` rồi `complete` → `status == "succeeded"`, `stage == "done"`; cùng với job `type = "assessment"` (đặt như `test_claim_only_takes_listed_types`) → `stage == "done"`
  - `test_get_with_malformed_id_returns_none` — `get("x")` → `None`; `query(["x", <id thật>])` → 1 phần tử
  - `test_permanent_failure_keeps_code` — `fail(..., retryable=False)` với `no_text_layer` → `failed`, `error.code == "no_text_layer"`
  - `test_cancel_for_document` — job `running` → `failed`/`canceled`; `complete` của worker đang giữ → `False`
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `queue.py`** (index unique `idempotencyKey`, index `{type:1, status:1, availableAt:1}`); `build_deps` gọi `queue.ensure_indexes()`
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/jobs/__init__.py ai/jobs/queue.py ai/tests/jobs/test_queue.py ai/app/deps.py && git commit -m "feat(ai): add a MongoDB job queue with leases and idempotent enqueue" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/jobs/__init__.py ai/jobs/queue.py ai/tests/jobs/test_queue.py ai/app/deps.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 4: Hàm thuần của kho tri thức và bộ embedding

**Files:**
- Create: `ai/pipelines/kb/tokens.py`, `ai/pipelines/kb/chunking.py`, `ai/pipelines/kb/identifiers.py`, `ai/pipelines/llm/__init__.py`, `ai/pipelines/llm/errors.py`, `ai/pipelines/llm/embedding.py`, `ai/tests/kb/test_tokens_chunking.py`, `ai/tests/kb/test_identifiers.py`, `ai/tests/llm/test_embedding.py`

**Interfaces:**
- Consumes: `Unit` (M1a)
- Produces (M1c dùng `ProviderError`, `estimate_tokens`):
  - `def estimate_tokens(text: str, chars_per_token: float) -> int` — `ceil(len(text) / chars_per_token)`
  - `@dataclass(frozen=True) class ChunkContext: course_name: str; assignment_title: str; version: int`
  - `@dataclass(frozen=True) class ChunkDraft: ref: str; page: int | None; section_path: tuple[str, ...]; text: str; context_note: str`
  - `def section_label(unit: Unit) -> str` — `" > ".join(section_path)`; rỗng thì `"trang <page>"` (PDF) hoặc `"đoạn <n>"` (`b<n>`)
  - `def build_chunks(units: Sequence[Unit], ctx: ChunkContext, max_chars: int) -> list[ChunkDraft]` — theo B9
  - `def suggest_identifiers(units: Sequence[Unit]) -> list[str]` — theo B11; giữ thứ tự xuất hiện, không trùng; bỏ từ khoá C++, tên trong `std`, `main`, include guard (`^[A-Z0-9_]+_H(PP)?$`)
  - `class ProviderError(Exception): __init__(self, provider: str, code: str, *, retryable: bool, status: int | None = None)`
  - `class Embedder(Protocol): model: str; async def embed(self, texts: Sequence[str]) -> list[list[float]]`
  - `class FakeEmbedder(dims: int = 768)` — vector đơn vị tất định sinh từ `sha256(text)`; `model = "fake-embedding"`
  - `class GeminiEmbedder(client, model: str, *, dims: int = 768, batch_size: int = 16, timeout_s: float = 30.0, retry_backoff_s: float = 2.0, batch_interval_s: float = 1.0, sleep: Callable[[float], Awaitable[None]] = asyncio.sleep)` — `client` là `genai.Client`; mỗi lô gọi `client.aio.models.embed_content(model=…, contents=[types.Content(…) mỗi đoạn], config=types.EmbedContentConfig(output_dimensionality=dims))` trong `async with asyncio.timeout(timeout_s)`; `TimeoutError` hoặc `google.genai.errors.APIError` có `code` 429 hay ≥ 500 (tên lớp và thuộc tính `code`: https://raw.githubusercontent.com/googleapis/python-genai/main/README.md, đọc 2026-12-11) → `await sleep(retry_backoff_s)` rồi thử lại đúng một lần; lần hai vẫn vậy → `ProviderError(code="timeout"|"rate_limited"|"server_error", retryable=True)`; 4xx khác → `ProviderError(retryable=False)` ngay; giữa hai lô `await sleep(batch_interval_s)`; sai số lượng/số chiều → `ProviderError(code="bad_embedding_response", retryable=False)`; chuẩn hoá L2. Đọc `timeout_s`, `retry_backoff_s`, `batch_interval_s` từ `Settings` (B10)
  - `def build_embedder(settings: Settings) -> Embedder` — `fake` → `FakeEmbedder`

Trước khi viết `GeminiEmbedder`, xác nhận bằng introspection trên google-genai 3.9.0 đã cài: chữ ký `types.Content`/`types.Part`, và `EmbedContentResponse.embeddings[i].values` (chưa kiểm chứng ngoài nghiên cứu M1).

- [ ] **Step 1: Viết test**
  - tokens: `estimate_tokens("a"*10, 3.0) == 4`
  - chunking: đơn vị 6.000 ký tự gồm đoạn 1.000 ký tự → mọi chunk ≤ 2.400, ghép lại đủ nội dung; khối code 3.000 ký tự không bị cắt; `context_note == "KTLT · Trạm sạc · phiên bản 2 · 3. Nhiệm vụ > 3.2. Tính tiền"`; đơn vị `b4` → nhãn `"đoạn 4"`
  - identifiers trên `spec.md` mẫu (đọc bằng `split_markdown`): chứa `normalizePlate`, `calculateFee`, `readSessions`, `totalFeeByPlate`, `findTopPlate`, `averageEnergy`, `PEAK_PRICE`; không chứa `CHARGING_H`, `main`, `string`, `include`
  - embedding: `FakeEmbedder` tất định, chuẩn L2 = 1 ± 1e-6; `GeminiEmbedder` với client giả (đối tượng có `aio.models.embed_content` async ghi lại tham số): 20 đoạn → 2 lời gọi (16 + 4), mỗi phần tử `contents` là `types.Content`; client giả trả 15 vector cho 16 đầu vào → `ProviderError` `retryable is False`; `APIError` 503 rồi thành công → kết quả đúng, 2 lời gọi, `sleep` giả ghi nhận `2.0` trước lời gọi thứ hai; 400 → `ProviderError(retryable=False)` ngay; client giả ngủ 5 s mỗi lời gọi với `timeout_s=0.05` → `ProviderError(retryable=True)` sau đúng 2 lời gọi, cả test < 1 s; 20 đoạn → `sleep` giả ghi nhận `1.0` đúng một lần giữa hai lô
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết các module**
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/pipelines/kb/tokens.py ai/pipelines/kb/chunking.py ai/pipelines/kb/identifiers.py ai/pipelines/llm/__init__.py ai/pipelines/llm/errors.py ai/pipelines/llm/embedding.py ai/tests/kb/test_tokens_chunking.py ai/tests/kb/test_identifiers.py ai/tests/llm/test_embedding.py && git commit -m "feat(ai): add chunking, token estimate, identifier suggestions and embedders" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/pipelines/kb/tokens.py ai/pipelines/kb/chunking.py ai/pipelines/kb/identifiers.py ai/pipelines/llm/__init__.py ai/pipelines/llm/errors.py ai/pipelines/llm/embedding.py ai/tests/kb/test_tokens_chunking.py ai/tests/kb/test_identifiers.py ai/tests/llm/test_embedding.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 5: Pipeline nạp `run_ingestion`

**Files:**
- Create: `ai/jobs/ingestion.py`, `ai/tests/jobs/test_ingestion.py`
- Modify: `ai/app/deps.py` (field `files: FileSource`, `embedder: Embedder`)

**Interfaces:**
- Consumes: `read_document`, `read_document_isolated`, `ReaderError`, `Unit`, `section_no` (M1a); `measure_coverage` (M1a Task 2, `ai/evaluation/coverage.py`); fixture `ai/evaluation/fixtures/sample-spec/spec.{md,txt,docx,pdf}` (M1a Task 3); ngưỡng `ai/tests/readers/coverage_thresholds.json` (M1a Task 4); `KbStore` (Task 2); `JobQueue`, `ClaimedJob` (Task 3); Task 4
- Produces:
  - `class StorageNotFound(Exception)`; `class FileTooLarge(Exception)`; `class FileSource(Protocol): async def read(self, storage_id: str, *, max_bytes: int) -> bytes`
  - `class GridFsFileSource(db, bucket_name: str)` — `gridfs.asynchronous.AsyncGridFSBucket(db, bucket_name=…).open_download_stream(ObjectId(id))` (PyMongo 4.20.2, https://pymongo.readthedocs.io/en/stable/api/gridfs/asynchronous/index.html, đọc 2026-12-11); không có file → `StorageNotFound`; `grid_out.length > max_bytes` (đọc từ bản ghi `documents.files`, trước khi đọc chunk) → `FileTooLarge` (B20)
  - `@dataclass(frozen=True) class IngestionDeps: kb: KbStore; queue: JobQueue; files: FileSource; embedder: Embedder; settings: Settings; read: Callable[[str, bytes, ReaderLimits], ReadResult] = read_document_isolated`
  - `async def run_ingestion(claimed: ClaimedJob, deps: IngestionDeps) -> None` — tự gọi `complete`/`fail`; payload theo `IngestionRequest` (Task 6)
  - Kết quả job (camelCase): `{ingestRunId, unitCount, chunkCount, specTokens, tokenEstimate, outline: [{ref, page, sectionPath, sectionNo}], warnings: [{code, count}], suggestions: {protectedIdentifiers: [...]}, embeddingModel}`; `sectionNo` của trang, outline và chunk tính bằng `section_no(unit.section_path)` (M1a A14, B17)

**Thứ tự** (B3; mọi `heartbeat` trả `False` → `delete_run(own)` nếu đã ghi trang, rồi thoát, không gọi `fail`):
1. Ngay sau khi nhận job: `prev = await kb.get_document(document_id)` (lượt hiệu lực thấy lúc nhận job).
2. `reading`: `heartbeat`; đọc GridFS với `max_bytes = settings.spec_max_bytes`; bộ đọc chạy trong `asyncio.to_thread`.
3. `chunking`: `heartbeat`; trang, chunk, ước lượng token, gợi ý, cảnh báo B8.
4. `embedding`: `heartbeat`; từng lô, `heartbeat` sau mỗi lô.
5. `storing`: `heartbeat`; `run_id = uuid4().hex`; `insert_pages`, `insert_chunks`; `heartbeat` lần nữa (`False` → `delete_run(own)`, thoát); `activate(doc, expected_run_id=prev.active_run_id if prev else None)` → `False` (lượt hiệu lực đã đổi hoặc tài liệu đã bị xoá) → `delete_run(own)`, thoát, không `fail`.
6. `complete(claimed, result)`:
   - `True` → nếu `prev` khác `None` và `prev.active_run_id != run_id` thì `delete_run(document_id, prev.active_run_id)`; không xoá lượt nào khác.
   - `False` (mất lease hoặc bị huỷ giữa `activate` và `complete`) → `restore_active(document_id, run_id, prev)` rồi `delete_run(own)`.

Lỗi: `ReaderError` → `fail(retryable=False)` với mã của nó (gồm `parse_failed` do tiến trình con đổi từ lỗi lạ, M1a Task 7); `FileTooLarge` → `limit_exceeded`, không thử lại; `StorageNotFound` → `storage_not_found`; `ProviderError` → `provider_unavailable` theo `retryable` của nó; lỗi khác → log một lần kèm `exc_info`, `internal_error`, `retryable=True`. Mọi đường lỗi sau khi đã ghi trang gọi `delete_run(own)`; lỗi xảy ra sau `activate` thành công thì gọi `restore_active(document_id, run_id, prev)` trước.

- [ ] **Step 1: Viết test (marker `mongo`, `FakeEmbedder`, `FileSource` giả trong bộ nhớ đọc fixture của M1a Task 3 theo `storageId`; `read=read_document` để khỏi sinh tiến trình con, trừ test đủ bốn định dạng và test thời gian)**
  - `test_ingests_sample_markdown` — job `succeeded`, `unitCount` bằng số đơn vị của `split_markdown(spec.md)`, `specTokens > 0`, `suggestions.protectedIdentifiers` chứa `normalizePlate`, `load_active_pages` trả đủ trang theo thứ tự, `get_document(...).version == payload.version`. Chunk đã lưu (hợp đồng spec 6.2 cho M2): `await db.kbchunks.count_documents({"documentId": doc_id}) == result["chunkCount"]`; mỗi chunk có đủ 13 khoá `documentId, assignmentId, courseId, kind, version, ref, page, sectionPath, text, contextNote, embedding, embeddingModel, ingestRunId`; `assignmentId`, `courseId`, `version` bằng payload; `kind == "spec"`; chunk của mục 3.1 có `sectionNo == "3.1"`, chunk đầu (`1. Chuẩn đầu ra`) có `"1"`; `result["outline"]` chứa `{"ref": "s7", "page": None, "sectionPath": [...], "sectionNo": "3.1"}`; `len(embedding) == 768`; `embeddingModel == FakeEmbedder().model`; `ingestRunId == result["ingestRunId"]`; `contextNote.startswith(f"{courseName} · {assignmentTitle} · phiên bản {version} · ")` với `courseName`, `assignmentTitle` lấy từ `payload["context"]`
  - `test_ingests_sample_spec_in_every_format` — parametrize `fmt ∈ {md, txt, docx, pdf}`; payload `format=fmt`, `filename=f"spec.{fmt}"`; `IngestionDeps(read=read_document_isolated)` (tiến trình con thật như production; ít nhất bắt buộc cho `pdf`). Assert: job `succeeded`; `result["unitCount"] == len(await kb.load_active_pages(doc_id))`; `measure_coverage(spec_md, [Unit(p.ref, p.page, p.section_path, p.text) for p in pages])` có `sentence_recall`, `table_rate`, `code_rate` đều ≥ ngưỡng của `fmt` trong `coverage_thresholds.json` (đây là phép đo của eval plan dòng 94 trên `KbPage` qua kết quả job — tiêu chí xong thứ ba của M1, spec dòng 546); `pdf` → mọi trang có `page` khác `None`; `docx`, `md`, `txt` → `page is None`; với `md` và `docx` (có khối rào sau bộ đọc, M1a A3), `suggestions.protectedIdentifiers` chứa `normalizePlate`; `pdf`, `txt` không ép điều này (không còn rào khối code, B11)
  - `test_retry_after_failure_switches_runs_atomically` — lượt 1 thành công; lượt 2 với embedder ném lỗi ở lô cuối → trang đọc được vẫn là lượt 1, không còn trang của lượt 2
  - `test_reader_error_is_permanent` — PDF rác → `failed`, `parse_failed`, `attempts == 1`, không trang
  - `test_storage_missing` → `storage_not_found`
  - `test_file_larger_than_limit_is_not_downloaded` — `spec_max_bytes=10`, `FileSource` giả ghi nhận có đọc thân file hay không → `failed`, `limit_exceeded`, thân file không được đọc (với `GridFsFileSource` thật: file 20 byte trong bucket của database test → `FileTooLarge`)
  - `test_embedder_misaligned_response_fails_without_chunks` → `provider_unavailable`, `kbchunks` rỗng
  - `test_lost_lease_drops_own_run` — clock nhảy qua `lockedUntil`, job bị claim lại trước khi `complete` → lượt của worker cũ bị xoá, `activeRunId` không đổi
  - `test_lease_lost_between_heartbeat_and_activate_keeps_old_run` — lượt 1 thành công; lượt 2 chạy với `KbStore` bọc mỏng: sau `insert_chunks` thì nhảy clock qua `lockedUntil` và một `claim` khác lấy job (lease đổi chủ) nhưng `heartbeat` trước `activate` đã qua (bọc gọi sau heartbeat đó) → `activate` của worker cũ vẫn thành công vì lượt hiệu lực chưa đổi, `complete` trả `False` → `restore_active` → `get_document(...).active_run_id` là lượt 1, trang và chunk của lượt 1 còn đủ, không còn trang của lượt 2
  - `test_complete_false_restores_previous_run` — lượt 1 thành công; lượt 2 với `JobQueue` bọc mỏng có `complete` trả `False` → lượt hiệu lực là lượt 1, trang lượt 1 còn đủ (`load_active_pages` khác rỗng), không còn trang lượt 2
  - `test_cancel_during_embedding_leaves_nothing` — embedder giả gọi `queue.cancel_for_document(doc)` rồi `kb.delete_document(doc)` (đúng việc của route `DELETE`) trong lô đầu → job `failed`/`canceled`; sau khi `run_ingestion` trả về: không có `kbdocuments`, `kbpages`, `kbchunks` nào của tài liệu
  - `test_cancel_during_storing_leaves_nothing` — như trên nhưng huỷ trong `insert_chunks` (bọc `KbStore`), và một biến thể huỷ ngay sau `activate` thành công → cả hai: không có `kbdocuments`, trang, chunk nào của tài liệu
  - `test_budget_warning` — `full_context_token_budget=10` → cảnh báo `exceeds_full_context_budget`
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `ingestion.py`**
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/jobs/ingestion.py ai/tests/jobs/test_ingestion.py ai/app/deps.py && git commit -m "feat(ai): run ingestion jobs from GridFS into the knowledge base" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/jobs/ingestion.py ai/tests/jobs/test_ingestion.py ai/app/deps.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 6: Route nạp, job, xoá tài liệu và hợp đồng

**Files:**
- Create: `ai/app/routes/ingestions.py`, `ai/app/routes/jobs.py`, `ai/app/routes/documents.py`, `ai/app/contracts.py`, `ai/contracts/v1/ingestion-request.schema.json`, `ai/contracts/v1/job.schema.json`, `ai/contracts/v1/examples/ingestion-request.json`, `ai/contracts/v1/examples/job-succeeded.json`, `ai/contracts/v1/examples/job-failed.json`, `ai/tests/app/test_ingestion_routes.py`, `ai/tests/contract/test_contracts.py`
- Modify: `ai/app/schemas.py`, `ai/app/api.py`

**Interfaces:**
- Consumes: Task 1–5
- Produces (M1e dùng qua HTTP; M1c thêm model vào `CONTRACT_MODELS`):
  - Pydantic (alias camelCase, `populate_by_name=True`, `extra="forbid"` cho request): `IngestionContext {courseName, assignmentTitle}` (1–200 ký tự); `IngestionRequest {kind: Literal["spec"]` (field phân biệt; M3 đổi thành union theo `kind` khi thêm `"faq"`, M1 trả 422 cho `"faq"`), `documentId, assignmentId, courseId, storageId: ObjectIdStr (^[0-9a-f]{24}$), version: int ≥ 1, format: Literal["pdf","docx","md","txt"], filename: str (1–255), language: Literal["vi","en"] = "vi", context: IngestionContext}`; `IngestionAccepted {jobId}`; `JobView {jobId, type: str (tập mở, B5), status, stage, attempts, documentId: str | None (K3, nullable từ M1), error: JobErrorView | None, result: IngestionResultView | None, createdAt, updatedAt}`; `JobErrorView {code, message}`; `OutlineItem {ref, page: int | None, sectionPath: list[str], sectionNo: str | None}`; `WarningView {code: str, count: int | None}`; `SuggestionsView {protectedIdentifiers: list[str]}`; `IngestionResultView {ingestRunId: str, unitCount: int, chunkCount: int, specTokens: int, tokenEstimate: str, outline: list[OutlineItem], warnings: list[WarningView], suggestions: SuggestionsView, embeddingModel: str}` (đúng khoá và thứ tự của `result` trong F2); `JobQuery {ids: list[str] (1–100)}`; `JobQueryResult {jobs: list[JobView]}`. Model response không `extra="forbid"` (chỉ thêm)
  - `POST /v1/ingestions` → 202 `IngestionAccepted`; `GET /v1/jobs/{jobId}` → 200 `JobView` | 404 `job_not_found` (kể cả `jobId` không phải 24 hex); `POST /v1/jobs/query` → 200 (id không có thì bỏ qua); `DELETE /v1/documents/{documentId}` → 204 (gọi `cancel_for_document` rồi `delete_document`; idempotent)
  - `CONTRACT_MODELS: dict[str, type[BaseModel]]` = `{"ingestion-request": IngestionRequest, "job": JobView}`; `python -m app.contracts --write | --check` (ghi `model_json_schema(by_alias=True)`, `indent=2`, `sort_keys=True`, `ensure_ascii=False`, xuống dòng cuối)

- [ ] **Step 1: Viết test**
  - routes (marker `mongo`, `create_app(deps=…)`, `httpx.AsyncClient(transport=httpx.ASGITransport(app))`): 202 lần đầu và lần hai cùng `jobId`; `format: "pptx"` → 422 `invalid_request`; `kind: "faq"` → 422 `invalid_request` (giữ chỗ cho M3); field lạ → 422; `GET` job vừa tạo → `status == "queued"`; id 24 hex không tồn tại → 404 `job_not_found`; `GET /v1/jobs/x` (sai dạng) → 404 `{"code": "job_not_found"}`, không 500; `query` với 1 id có + 1 id không + 1 id sai dạng → 1 phần tử; `DELETE` tài liệu đang `running` (claim trước) → 204, job `failed`/`canceled`, không còn trang; gọi `DELETE` lần hai → 204; `POST /v1/ingestions` lại cùng `documentId` sau `DELETE` → 202 với `jobId` cũ, job vẫn `canceled`
  - `test_lifespan_creates_indexes` (marker `mongo`): `app = create_app(settings=make_settings(mongodb_uri=mongo_uri, mongodb_db=<db mới>))`; `async with app.router.lifespan_context(app):` → `jobs` có index unique `idempotencyKey`; `test_lifespan_fails_when_mongo_unreachable`: URI `mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=200` → vào `lifespan_context` ném lỗi
  - `test_concurrent_ingestion_requests_create_one_job` (marker `mongo`): trong `lifespan_context` của app trên database mới, `httpx.AsyncClient(transport=httpx.ASGITransport(app))` gửi 5 `POST /v1/ingestions` cùng `documentId` bằng `asyncio.gather` → cả 5 là 202 cùng `jobId`; `count_documents({})` của `jobs` là 1
  - contract: `--check` khớp file đã commit (test gọi hàm `render_schemas()` và so với file); mỗi file ví dụ `model_validate` được bằng model tương ứng; `GET /v1/jobs/{id}` của một job đã chạy xong `spec.md` mẫu (marker `mongo`) trả JSON có **cùng tập khoá** với F2 ở mọi mức lồng (so bằng hàm đệ quy `key_paths(obj) -> set[str]`, phần tử đầu của mỗi mảng), để lane `backend` đọc fixture là đọc đúng hình của response thật
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết route, `contracts.py`; chạy `python -m app.contracts --write`; chép nguyên văn (từng byte, kể cả xuống dòng cuối) ba fixture F1 `ingestion-request.json`, F2 `job-succeeded.json`, F3 `job-failed.json` từ mục "Hợp đồng giữa các lane" của chỉ mục M1 vào `ai/contracts/v1/examples/`. Nếu một fixture không validate được bằng model thì model sai so với hợp đồng: sửa model, không sửa fixture (đổi hợp đồng phải đổi chỉ mục và báo hai lane kia)**
- [ ] **Step 4: Chạy — PASS**
- [ ] **Step 5: Commit**: `git add -- ai/app/routes/ingestions.py ai/app/routes/jobs.py ai/app/routes/documents.py ai/app/contracts.py ai/contracts/v1/ingestion-request.schema.json ai/contracts/v1/job.schema.json ai/contracts/v1/examples/ingestion-request.json ai/contracts/v1/examples/job-succeeded.json ai/contracts/v1/examples/job-failed.json ai/tests/app/test_ingestion_routes.py ai/tests/contract/test_contracts.py ai/app/schemas.py ai/app/api.py && git commit -m "feat(ai): expose ingestion, job and document routes with contract schemas" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/app/routes/ingestions.py ai/app/routes/jobs.py ai/app/routes/documents.py ai/app/contracts.py ai/contracts/v1/ingestion-request.schema.json ai/contracts/v1/job.schema.json ai/contracts/v1/examples/ingestion-request.json ai/contracts/v1/examples/job-succeeded.json ai/contracts/v1/examples/job-failed.json ai/tests/app/test_ingestion_routes.py ai/tests/contract/test_contracts.py ai/app/schemas.py ai/app/api.py` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 7: Tiến trình worker, image, chạy thử trên máy

**Files:**
- Create: `ai/jobs/worker.py`, `ai/tests/jobs/test_worker.py`, `ai/Dockerfile`, `ai/.dockerignore`, `ai/.env.example`, `ai/scripts/dev_ingest.py`
- Modify: `ai/README.md` (mục "Chạy `ai-api` và `ai-worker` trên máy"; dòng xử lý sự cố: job `failed` với `storage_not_found` thường do `MONGODB_DB` của `ai` khác database mà NestJS ghi GridFS — kiểm `MONGODB_DB` theo J3 của M1i)

**Interfaces:**
- Consumes: Task 1–6
- Produces (M1c, M1i):
  - `WORKER_JOB_TYPES = ("ingestion",)`; `async def run_once(deps: IngestionDeps) -> bool` (gọi `deps.queue.claim(types=WORKER_JOB_TYPES)`); `async def run_forever(deps: IngestionDeps, stop: asyncio.Event) -> None`; `def main() -> None` (`python -m jobs.worker`; dựng `Deps` bằng `build_deps(load_settings(), create_indexes=False)` (B19) rồi `IngestionDeps` từ đó; SIGTERM/SIGINT đặt `stop`; xong job đang chạy rồi thoát)
  - Image `ai/Dockerfile`: `FROM python:3.12-slim`; `WORKDIR /srv/ai`; chỉ `COPY pyproject.toml ./` và `COPY app/ app/`, `pipelines/`, `jobs/`, `evaluation/`, `contracts/` (không `COPY . .`, để `.env`, `data/private`, `tests/`, `spikes/` không bao giờ vào image); `RUN pip install --no-cache-dir .`; `RUN useradd --create-home --uid 10001 app` rồi `USER app`; `EXPOSE 8100`; `CMD ["uvicorn", "app.api:create_app", "--factory", "--host", "0.0.0.0", "--port", "8100"]`; worker chạy cùng image bằng lệnh `python -m jobs.worker`. Tên image dùng chung với M1i: `smartassign-dev-ai:local`. M1i nối image này vào compose (service `ai-api`, `ai-worker`, B13)
  - `ai/.dockerignore` (phòng khi sau này có `COPY` rộng hơn): `.env`, `.env.*`, `!.env.example`, `.venv`, `.pytest_cache`, `.ruff_cache`, `data/private`, `evaluation/results/`, `spikes/`, `tests/`, `**/__pycache__`
  - `ai/.env.example`: chỉ tên biến của Task 1
  - `dev_ingest.py [--base-url URL] --file <path> --format md|pdf|docx|txt [--course-name … --assignment-title …]`: `--base-url` mặc định `http://127.0.0.1:8100`; đọc `AI_SERVICE_TOKEN`, `MONGODB_URI`, `MONGODB_DB` từ env (thiếu → thoát mã 2, nêu tên biến); ghi file vào bucket `documents`; tạo `documentId`, `assignmentId`, `courseId` mới; chờ job tối đa 120 s; in JSON `{documentId, assignmentId, jobId, status}`; không in token, không in URI

- [ ] **Step 1: Viết `test_worker.py` (marker `mongo`)**: `run_once` không có job → `False`; chỉ có một job `type = "assessment"` (đặt như `test_claim_only_takes_listed_types`) → `False`, job đó vẫn `queued`; có job sample MD → `True` và job `succeeded`; `run_forever` dừng trong < 2 s sau khi `stop.set()`
- [ ] **Step 2: Chạy — FAIL**
- [ ] **Step 3: Viết `worker.py`, Dockerfile, `.dockerignore`, `.env.example`, `dev_ingest.py`, README**
- [ ] **Step 4: Chạy toàn bộ test với `MONGODB_TEST_URI` và `REQUIRE_MONGO_TESTS=1` — PASS. Build và kiểm image (từ gốc worktree; chỉ `docker build` và `docker run --rm` dùng một lần; cần mạng để kéo `python:3.12-slim`, hỏi chủ repo):**

```bash
docker context show                                    # colima
docker build -t smartassign-dev-ai:local ai            # exit 0
docker run --rm smartassign-dev-ai:local python -c "import app.api, jobs.worker"          # exit 0
docker run --rm smartassign-dev-ai:local sh -c 'test ! -e .env && test ! -e tests && test "$(id -u)" != 0'   # exit 0
```

- [ ] **Step 5: Kiểm thử khói trên máy với `LLM_PROVIDER=fake`** (mongo của project `smartassign-dev` đang `healthy`; cổng 8100 thuộc lane này). Chạy từ `ai/`, token sinh tại chỗ và không bao giờ in ra:

```bash
export AI_SERVICE_TOKEN="$(.venv/bin/python -c 'import secrets; print(secrets.token_hex(32))')"
export MONGODB_URI='mongodb://127.0.0.1:27017/?directConnection=true' MONGODB_DB=smartassign_m1_smoke LLM_PROVIDER=fake
.venv/bin/uvicorn app.api:create_app --factory --host 127.0.0.1 --port 8100 &   # ghi lại PID
.venv/bin/python -m jobs.worker &                                                   # ghi lại PID
.venv/bin/python scripts/dev_ingest.py --file evaluation/fixtures/sample-spec/spec.pdf --format pdf   # "status": "succeeded"
curl -s -o /dev/null -w '%{http_code}\n' 127.0.0.1:8100/v1/jobs/x                   # 401
kill <PID uvicorn> <PID worker>                                                     # chỉ hai tiến trình vừa chạy
.venv/bin/python -c 'import os; from pymongo import MongoClient; MongoClient(os.environ["MONGODB_URI"]).drop_database("smartassign_m1_smoke")'
unset AI_SERVICE_TOKEN
```

- [ ] **Step 6: Commit**: `git add -- ai/jobs/worker.py ai/tests/jobs/test_worker.py ai/Dockerfile ai/.dockerignore ai/.env.example ai/scripts/dev_ingest.py ai/README.md && git commit -m "feat(ai): add the ingestion worker process and the ai image" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- ai/jobs/worker.py ai/tests/jobs/test_worker.py ai/Dockerfile ai/.dockerignore ai/.env.example ai/scripts/dev_ingest.py ai/README.md` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

---

## Self-review

- Spec 7.1: `POST /v1/ingestions` (Task 6), `DELETE /v1/documents/{id}` (Task 6), `GET /v1/jobs/{id}`, `POST /v1/jobs/query` (Task 6), `GET /health` (Task 1), token + `X-Request-Id` + `/v1` (Task 1). `answers/stream` ở M1c; `assessments` ở M4/M5.
- Spec 8 bước 2: đọc, lưu `KbPage` (Task 5), đếm token (B7), chunk + dòng ngữ cảnh + embed + lượt mới rồi mới xoá lượt cũ (B3, B9, Task 5), gợi ý `protectedIdentifiers` (B11); các gợi ý khác (chuẩn đầu ra, lệnh biên dịch…) để M5.
- Spec 6.2: `KbPage`, `KbChunk`, `Job` đủ field, chunk đã lưu được test đọc lại đủ 13 khoá (Task 5); thêm `kbdocuments` (B3).
- Spec 17 hàng M1, tiêu chí thứ ba: đề mẫu nạp qua `run_ingestion` ở cả bốn định dạng và độ phủ đo trên `KbPage` (Task 5 `test_ingests_sample_spec_in_every_format`), đúng spec dòng 539 (test qua kết quả job).
- Spec 14: `requestId` trong mọi dòng log JSON (Task 1); trace ở M1c. "Trang quản trị hiển thị số job" (spec dòng 498) không làm ở M1: M4 đã lập kế hoạch (`JobQueue.stats`, m4b Task 3–4); index `{type, status, availableAt}` của Task 3 đủ cho phép đếm đó (chỉ mục, mục "Đối chiếu", L13).
- Tổng quan M2–M6: L1 (B5, Task 3, 7), L2 (B4, Task 3), L3 (Task 6, `kind`), L4 (B17, Task 2, 5, 6), L12 (B18) áp dụng ở plan này.
- Luật lane: mọi file đều dưới `ai/`; service compose `ai-api`/`ai-worker` (gồm `mem_limit`, `depends_on` theo B19), biến `REQUIRE_MONGO_TESTS` trong CI và `deploy/README.md` thuộc M1i.
- Review vòng 2: thứ tự lưu và compare-and-set (B3, Task 5) đóng đường mất lease giữa `heartbeat` và `activate` và đường huỷ lúc storing; huỷ là trạng thái cuối (B4); index do lifespan tạo (B19); embedding có timeout và rải lô (B10); file quá cỡ không tải (B20); `documentId` nullable và `complete` đặt `stage = "done"` cho mọi `type` (K3, B5).
