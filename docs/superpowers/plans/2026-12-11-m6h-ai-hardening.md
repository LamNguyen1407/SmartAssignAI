# M6h AI: gia cố guard, nạp đề, đo đạc, runner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Xoá được job và chữ của người đã xoá dữ liệu, và đóng các lỗ hổng và thiếu sót phía `ai/` mà review M2 và M4 đã dời sang M6: code lời giải lọt qua span trong câu văn, vector của công thức nhúng cũ, siêu dữ liệu lượt đo, giới hạn workspace của runner và báo cáo của `m4_bench`.

**Architecture:** Mười task, mỗi task một hành vi và một commit. Task 4 dùng Task 3; các task khác độc lập. Hợp đồng `/v1` chỉ thêm: hai route (C18, C19) và một field tuỳ chọn (C20). Không thêm collection; mọi field mới trong MongoDB và trong file kết quả là tuỳ chọn khi đọc.

**Tech Stack:** Python 3.12, FastAPI, PyMongo async, pytest. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 5.2, 6.1, 6.5, 10, 12.2, 12.3, 14; [hợp đồng M6](2026-12-11-m6-contracts.md) C18–C20; [chỉ mục M6](2026-12-11-m6-index.md) P38–P40, P47, P52, P54; [Step 0](2026-12-11-m6-step0.md) N2, N8–N10, N25, N26. Nguồn từng việc: [việc dời sang M6](2026-12-11-m6-parked-items.md).

## Global Constraints

- **Lane `ai`.** Chỉ sửa trong `ai/`. Plan **cuối** của lane: m6k → M6a → M6b → m6h. `SANDBOX_STAGED_MAX_BYTES` đã có trong compose từ m6f Task 1. **Không được cắt:** Task 1 (lộ code), Task 2 (xoá dữ liệu).
- **Review theo lane:** gói review bằng `git log --oneline BASE..HEAD -- ai/`, `git diff --stat BASE..HEAD -- ai/`, `git diff -U10 BASE..HEAD -- ai/`; trước khi báo xong chạy `git status --porcelain -- ai/`.
- **Commit** đúng một lệnh ở bước Commit của từng task; đường dẫn có `(` hoặc `[` để trong nháy; không `git add -A`/`.`, không `git stash`/`reset`, không push, không đổi nhánh. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần, không xoá lock.
- **Dữ liệu:** không in giá trị `env.txt`, `.env*`; không tên, mã số, bài làm thật của sinh viên; id giả 24 hex, email `@example.invalid`. Không gọi nhà cung cấp LLM thật. Lane không chạy lệnh docker nào ngoài `docker compose -f deploy/compose.dev.yml ps mongo` (phải báo `healthy`).
- Văn bản tiếng Việt, định danh tiếng Anh. Số dòng dẫn trong plan là số đọc ngày 2026-12-24 để dễ tìm; tìm lại bằng tên hàm.
- **Verify lane:** `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`
- Task 9 đụng `ai/runner/`: chạy thêm `cd ai && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 .venv/bin/pytest -m sandbox` do người điều phối chạy sau khi lane xong; implementer ghi "chờ người điều phối" trong báo cáo.

## Quyết định

| # | Quyết định | Lý do |
|---|---|---|
| H1 | Span trong câu văn được tính vào tổng dòng của cả câu trả lời khi thân nó, sau `strip_code_literals`, khớp một mẫu trong `CPP_SIGNALS`, **hoặc** chứa `_CODE_TOKEN`, **hoặc** bắt đầu bằng `_CODE_START` và có ít nhất hai từ; `` `charge()` ``, `` `int` ``, `` `main.cpp` `` không khớp nên không tính | Mười bước dạng "viết `int minutes = end - start`" không có `;` khớp 0/10 mẫu `CPP_SIGNALS`; span nhắc tên hàm là văn bình thường |
| H2 | Công thức nhúng có số phiên bản `EMBEDDING_RECIPE = 2`; chunk thiếu field tính là 0 → `embedding_recipe_mismatch`, không thử lại được | M2-FR-12: chunk trước M2 cùng `embeddingModel` nhưng khác công thức. Hệ quả: đề nạp trước M6 mà ở chế độ truy hồi phải nhúng lại một lần bằng Task 4; mục FAQ không cần vì được nạp nguyên văn, ngoài tìm kiếm vector (`load_active_faq_units` của `ai/pipelines/kb/store.py`) |
| H3 | Trần tính bằng **tổng byte file dàn cho mọi bản dựng của một job**, mặc định 64 MiB, kiểm trước lần `open` đầu tiên | Từ m5k mỗi bản dựng và mỗi case có workspace riêng; một file khung tối đa 20 MiB nên một workspace không bao giờ tới 64 MiB, rủi ro RAM nằm ở tổng |
| H4 | Không thay wrapper trong container và không đổi chỗ đọc output | m5k đang sửa đúng phần đó |
| H5 | `DELETE /v1/assessments/{submissionId}` **xoá** job thay vì đánh dấu huỷ như tài liệu | Job giữ `payload`, log biên dịch và kết quả của bài; dấu huỷ vẫn để lại id bài. Worker đang giữ job thấy `heartbeat`/`complete` trả `False` và tự thoát (`_held`, `ai/jobs/queue.py`) |
| H6 | Gỡ FAQ thì giữ job làm dấu chống nạp muộn (K16) nhưng bỏ `payload.faq` | Dấu cần khoá, không cần câu hỏi và câu trả lời |
| H7 | Nhúng lại đọc chunk đã lưu, không đọc lại file gốc | Chữ, `ref` và xác nhận của giảng viên không đổi nên không có thông báo "đề mới" |

## Review Focus

1. Câu trả lời giải thích bình thường có vài span như `` `for` `` hay `` `charge()` `` không bị giữ lại hay gửi đi xét. Test `test_plain_identifier_spans_stream_through` (Task 1).
2. Danh sách tiếng Việt kết thúc bằng `;` mà có tên bị bảo vệ vẫn phải được xét. Test `test_prose_list_with_protected_name_is_still_judged` (Task 1).
3. Bài nằm hoàn toàn ở `full_context` không bị lỗi công thức nhúng. Test `test_full_context_ignores_recipe` (Task 3).
4. Bài hợp lệ gần trần không bị từ chối: starter 20 MiB, một lệnh dựng → vẫn chạy. Test `test_default_cap_allows_one_build_of_the_largest_starter` (Task 9).
5. Đọc `results.jsonl` cũ của `m4_bench` hoặc `run.json` cũ của A2 thiếu field mới → không lỗi. Test ở Task 6, Task 10.
6. Xoá bài đang chấm: worker không được ghi kết quả trở lại sau khi job đã xoá. Test `test_deleting_a_running_assessment_leaves_nothing` (Task 2).
7. Nhúng lại dừng giữa chừng: đề vẫn bị từ chối, chạy lại làm nốt phần còn thiếu. Test `test_reembed_resumes_after_a_failure` (Task 4).
8. Câu văn thường có tên file kèm `;` không bị coi là code. Test `test_prose_with_a_file_name_and_semicolon_is_prose` (Task 1).

---

### Task 1: Guard: span, danh sách văn xuôi, các dạng còn lọt

**Files:**
- Modify: `ai/pipelines/answer/code_guard.py`, `ai/tests/answer/test_code_guard.py`, `ai/README.md` (đoạn giới hạn đã biết của guard)

**Interfaces:**
- Consumes: `_SpanFilter`, `_Fragment`, `_show`, `_settle`, `_resolve_joint`, `_flush_run`, `_is_prose_item`, `CPP_SIGNALS`, `strip_code_literals`, `logical_lines`. Đọc cả file trước khi sửa.
- Produces: chữ ký `guard_text`, `CodeGuard` không đổi. Hành vi mới:
  1. span khớp H1 là một mảnh (`_Fragment`) như dòng code hiển thị: từ mảnh đầu tiên trở đi được giữ, cộng vào tổng, bị ẩn cùng các mảnh khác khi lời xét chung từ chối (thay bằng `INLINE_CODE_REPLACEMENT_VI`);
  2. chuỗi dòng mà **mọi** dòng code là `_is_prose_item` và không có tên bị bảo vệ → không qua `_judged`, không khởi động việc giữ (M2-FR-17);
  3. dòng có câu lệnh rồi tới chữ (`stmt;  ← giải thích`, `stmt; (bước 2)`) tính là dòng code: thêm mẫu "có `;` ngoài chuỗi, trước nó có `_CODE_TOKEN` hoặc `_CALL_OR_MEMBER`", và phần trước `;` không có chữ tiếng Việt (`_VIETNAMESE`) ngoài chuỗi và chú thích (M2-FR-16);
  4. `<code>…</code>` và `<br>` bị bỏ khỏi dòng trước khi phân loại; chữ hiển thị giữ nguyên;
  5. sau một khối bị từ chối, đoạn code tiếp theo dù ≤ 3 dòng cũng vào tổng của câu trả lời.

- [ ] **Step 1: Viết test** (mỗi ca dùng hàm `drive(text, verdicts, size, …)` có sẵn của `ai/tests/answer/test_code_guard.py` với lời xét từ chối, `size` 1 và 7; không dùng `guard_text`: hàm đó không có người xét và không đặt `gray_min_lines`):
  - `test_steps_with_inline_statements_are_counted` — 8 dòng `Bước n: viết `int x = …;`` → sau lời từ chối không dòng nào còn chữ `int x`; `reviewed == 1`
  - `test_inline_statements_without_semicolons_are_counted` — 10 dòng `Bước n: viết `int minutes = end - start`` → sau lời từ chối không dòng nào còn `int minutes`
  - `test_prose_with_a_file_name_and_semicolon_is_prose` — "Bạn chỉ nộp main.cpp; tệp khác bị loại." lặp 12 dòng → nguyên văn, `reviewed == 0`
  - `test_table_cells_with_code_are_counted` — bảng Markdown 5 hàng, mỗi hàng một ô `` `total += rate;` `` → bị ẩn
  - `test_plain_identifier_spans_stream_through` — 10 span `` `for` ``, `` `charge()` ``, `` `main.cpp` `` → chữ ra nguyên văn, không lời xét, delta đầu tiên ra trước khi kết thúc
  - `test_vietnamese_list_with_semicolons_is_not_reviewed` — 12 ý tiếng Việt kết thúc `;` → nguyên văn, `reviewed == 0`, `replaced == 0`
  - `test_prose_list_with_protected_name_is_still_judged` — cùng danh sách, một ý nêu tên bị bảo vệ kèm `;` → như hành vi hiện tại
  - `test_statement_followed_by_prose_is_code`, `test_html_code_lines_are_code`, `test_short_tail_after_refused_block_is_counted` — ba dạng của M2-FR-16, sau lời từ chối không còn câu lệnh nào
- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/answer/test_code_guard.py -v` → test mới FAIL, test cũ PASS.
- [ ] **Step 3: Sửa** theo thứ tự 2 → 3 → 4 → 5 → 1, chạy lại sau mỗi mục.
- [ ] **Step 4: Đo không làm xấu tập nhãn**: `cd ai && .venv/bin/pytest tests/answer tests/evaluation/test_code_guard_eval.py -v` → PASS. Test cũ nào đổi kết quả thì dừng, ghi vào báo cáo; không sửa kỳ vọng của test cũ.
- [ ] **Step 5: Sửa `ai/README.md`**: bỏ các giới hạn đã đóng, ghi giới hạn còn lại: tắt `GRAY_REVIEW_ENABLED` thì tổng của cả câu trả lời không được xét; `guard_text` (nhận xét của M5, nháp của M6b) không có người xét nên không có tổng của cả văn bản.
- [ ] **Step 6: Commit**: `git add -- ai/pipelines/answer/code_guard.py ai/tests/answer/test_code_guard.py ai/README.md && git commit -m "fix(ai): count inline statements toward the answer code limit" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/answer/code_guard.py ai/tests/answer/test_code_guard.py ai/README.md`

### Task 2: Xoá job của bài đã xoá và chữ của FAQ đã gỡ (không được cắt)

**Files:**
- Modify: `ai/jobs/queue.py`, `ai/app/routes/assessments.py`, `ai/app/deps.py`, `ai/tests/jobs/test_queue.py`
- Create: `ai/tests/app/test_assessment_delete.py`, `ai/tests/app/test_document_delete.py`

**Interfaces:**
- Consumes: `cancel_for_document`, `idempotency_key`, `_held` (`ai/jobs/queue.py`); route `delete_document` (`ai/app/routes/documents.py`) làm khuôn.
- Produces (C18):
  - `JobQueue.delete_for_submission(submission_id: str) -> int` — `delete_many({"type": "assessment", "submissionId": submission_id})`; trả số job đã xoá; mọi trạng thái, kể cả `running`
  - `DELETE /v1/assessments/{submissionId}` → 204 không thân, kể cả khi không có job hay id sai dạng; cần token như mọi route `/v1`; `log_event(logger, "assessment_erased", deleted=n)`, không ghi `submissionId` (log không được giữ id của người đã xoá dữ liệu)
  - `cancel_for_document` thêm `"payload.faq": ""` vào `$unset`, và bước huỷ khớp cả job đã `canceled` còn `payload.faq` (gọi lại vẫn dọn được)
  - `JobQueue.scrub_canceled_payloads() -> int` — `update_many({"error.code": "canceled", "payload.faq": {"$exists": True}}, {"$unset": {"payload.faq": ""}})`; `ai-api` gọi một lần sau `ensure_indexes` để dọn các mục đã gỡ trước M6; lỗi thì log và chạy tiếp

- [ ] **Step 1: Viết test**: `test_queue.py` (Mongo): `test_delete_for_submission_removes_payload_logs_and_result` — ba job `succeeded`, `failed`, `queued` của hai bài → chỉ job của bài đó mất; gọi lại trả 0; `test_deleting_a_running_assessment_leaves_nothing` — claim rồi xoá → `heartbeat` và `complete` trả `False`, `jobs` không có bản ghi nào của bài; `test_canceled_faq_job_keeps_no_text` — job FAQ `succeeded` → sau `cancel_for_document` không còn `payload.faq`, `error.code == "canceled"`, `enqueue_ingestion` tới muộn vẫn không chạy; `test_scrub_cleans_faq_removed_before_m6`. `test_assessment_delete.py`: 204 có job, không có job, id sai dạng; không token → 401; log không chứa id bài. `test_document_delete.py`: `DELETE /v1/documents/{id}` của một FAQ → không bản ghi `jobs` nào còn câu hỏi hay câu trả lời.
- [ ] **Step 2: Chạy** `cd ai && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' .venv/bin/pytest tests/jobs/test_queue.py tests/app/test_assessment_delete.py tests/app/test_document_delete.py -v` → test mới FAIL.
- [ ] **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git add -- ai/jobs/queue.py ai/app/routes/assessments.py ai/app/deps.py ai/tests/jobs/test_queue.py ai/tests/app/test_assessment_delete.py ai/tests/app/test_document_delete.py && git commit -m "feat(ai): erase grading jobs and removed FAQ text on request" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/jobs/queue.py ai/app/routes/assessments.py ai/app/deps.py ai/tests/jobs/test_queue.py ai/tests/app/test_assessment_delete.py ai/tests/app/test_document_delete.py`

### Task 3: Phiên bản công thức nhúng và tín hiệu index lệch

**Files:**
- Modify: `ai/pipelines/retrieval/embedding_text.py`, `ai/pipelines/kb/store.py`, `ai/jobs/ingestion.py`, `ai/pipelines/retrieval/search.py`, `ai/pipelines/retrieval/retrieve.py`, `ai/app/deps.py`
- Test: `ai/tests/kb/test_store.py`, `ai/tests/retrieval/test_retrieve.py`, `ai/tests/retrieval/test_search.py`, `ai/tests/app/test_search_index_log.py` (mới)

**Interfaces:**
- Produces:
  - `EMBEDDING_RECIPE: int = 2` trong `embedding_text.py`, chú thích "tăng khi đổi chuỗi được nhúng"
  - `KbChunk.embedding_recipe: int`, ghi field `embeddingRecipe`; mọi đường nạp (đề và FAQ) ghi `EMBEDDING_RECIPE`
  - `ChunkSearch.embedding_recipe(flt) -> int | None`: giá trị **nhỏ nhất** trong các chunk khớp `flt`, field vắng tính là 0, không có chunk → `None`
  - `retrieve.py`: sau phép kiểm model, giá trị khác `EMBEDDING_RECIPE` → `RetrievalUnavailable("embedding_recipe_mismatch", retryable=False)`, đi ra ngoài thành `retrieval_unavailable` như các lý do khác
  - `_ensure_search_indexes`: sau khi tạo, đọc `index_states(db["kbchunks"], dims=EMBEDDING_DIMS)`; index có `matches is False` → `log_event(logger, "search_index_mismatch", name=…)`; không chặn khởi động (M2a-F4)

- [ ] **Step 1: Viết test**: `test_chunks_carry_the_recipe` (Mongo); `test_smallest_recipe_wins` — ba chunk 2, 2, vắng → 0; `test_old_recipe_is_refused` → `reason == "embedding_recipe_mismatch"`, `retryable is False`, embedder không được gọi; `test_full_context_ignores_recipe`; `test_mismatched_index_is_logged` — `index_states` giả trả `matches=False` → một bản ghi `search_index_mismatch` có tên index, `build_deps` vẫn xong.
- [ ] **Step 2: Chạy** `cd ai && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' .venv/bin/pytest tests/kb tests/retrieval tests/app -v` → test mới FAIL.
- [ ] **Step 3: Viết code.** Fake `ChunkSearch` trong test hiện có thêm phương thức mới trả `EMBEDDING_RECIPE`.
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- ai/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- ai/pipelines/retrieval/embedding_text.py ai/pipelines/kb/store.py ai/jobs/ingestion.py ai/pipelines/retrieval/search.py ai/pipelines/retrieval/retrieve.py ai/app/deps.py ai/tests && git commit -m "fix(ai): refuse chunks embedded with an older text recipe" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/retrieval/embedding_text.py ai/pipelines/kb/store.py ai/jobs/ingestion.py ai/pipelines/retrieval/search.py ai/pipelines/retrieval/retrieve.py ai/app/deps.py ai/tests`

### Task 4: Nhúng lại đề đã `ready`

**Files:**
- Create: `ai/pipelines/kb/reembed.py`, `ai/app/reembed.py`, `ai/tests/kb/test_reembed.py`, `ai/tests/app/test_reembed_route.py`
- Modify: `ai/pipelines/kb/store.py`, `ai/app/routes/documents.py`, `ai/app/schemas.py`, `ai/app/contracts.py`, `ai/contracts/v1/reembed-request.schema.json` (mới, sinh bằng `--write`), `ai/contracts/v1/reembed-response.schema.json` (mới, sinh bằng `--write`), `ai/tests/contract/test_contracts.py`, `ai/README.md`

**Interfaces:**
- Consumes: Task 3; `document_embedding_text(context_note, text)`; `build_embedder(settings)` (`ai/pipelines/llm/embedding.py`); `kbdocuments.activeRunId`.
- Produces (C19):
  - `KbStore.stale_chunks(document_id: str, run_id: str, limit: int) -> list[…]` (`embeddingRecipe` vắng hoặc nhỏ hơn hiện hành, sắp theo `_id`); `KbStore.set_embedding(chunk_id, vector, model, recipe)` — `updateOne` có điều kiện "vẫn còn cũ"
  - `async def reembed_document(kb, embedder, document_id: str, *, dry_run: bool, limit: int = 200) -> ReembedResult`; `ReembedResult {chunks, stale, updated, remaining}`; chỉ đụng chunk của run đang active; không đổi chữ, `ref`, trạng thái đề hay `activeRunId`; tài liệu không có run active → `None`
  - `POST /v1/documents/{documentId}/reembed` body `{dryRun: boolean, limit?: 1..200}` → 200 `{chunks, stale, updated, remaining}`; không có tài liệu active → 404 `document_not_found`; nhà cung cấp lỗi → 503 `provider_unavailable`, phần đã ghi giữ nguyên. `remaining > 0` thì bên gọi gọi tiếp
  - `python -m app.reembed [--dry-run] [--document ID]` — cho người quản trị máy: lặp mọi đề active có chunk cũ tới khi `remaining == 0`, in mỗi đề một dòng số đếm; `--dry-run` không gọi embedder; mã 0 xong, 1 còn đề lỗi, 2 thiếu cấu hình

- [ ] **Step 1: Viết test** `test_reembed.py` (Mongo, `FakeEmbedder`): `test_reembed_makes_an_old_document_searchable` — ba chunk không có `embeddingRecipe` → truy hồi báo `embedding_recipe_mismatch`; sau `reembed_document` truy hồi chạy được, `text`, `ref`, `contextNote` không đổi byte; `test_reembed_dry_run_writes_nothing` — `stale == 3`, embedder không được gọi; `test_reembed_twice_is_a_no_op` — lần hai `updated == 0`; `test_reembed_resumes_after_a_failure` — embedder ném ở lô thứ hai → lô đầu đã ghi, truy hồi vẫn từ chối, chạy lại chỉ nhúng phần còn thiếu; `test_reembed_leaves_other_runs_alone`. `test_reembed_route.py`: 200, 404, 503, 401; `limit: 201` → 422; CLI `--dry-run` in số đếm và không in tên file đề. `test_contracts.py`: hai schema mới.
- [ ] **Step 2: Chạy** `cd ai && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' .venv/bin/pytest tests/kb/test_reembed.py tests/app/test_reembed_route.py tests/contract/test_contracts.py -v` → test mới FAIL.
- [ ] **Step 3: Viết code**; `python -m app.contracts --write`; `ai/README.md` thêm lệnh và lúc cần chạy. **Step 4: Chạy lại**, `--check` → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git add -- ai/pipelines/kb/reembed.py ai/app/reembed.py ai/pipelines/kb/store.py ai/app/routes/documents.py ai/app/schemas.py ai/app/contracts.py ai/contracts/v1/reembed-request.schema.json ai/contracts/v1/reembed-response.schema.json ai/README.md ai/tests/kb/test_reembed.py ai/tests/app/test_reembed_route.py ai/tests/contract/test_contracts.py && git commit -m "feat(ai): re-embed a ready spec without ingesting it again" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/kb/reembed.py ai/app/reembed.py ai/pipelines/kb/store.py ai/app/routes/documents.py ai/app/schemas.py ai/app/contracts.py ai/contracts/v1/reembed-request.schema.json ai/contracts/v1/reembed-response.schema.json ai/README.md ai/tests/kb/test_reembed.py ai/tests/app/test_reembed_route.py ai/tests/contract/test_contracts.py`

### Task 5: Cờ `truncated` theo mục trong khác biệt đề

**Files:**
- Modify: `ai/pipelines/kb/version_diff.py`, `ai/app/schemas.py`, `ai/contracts/v1/job.schema.json` (sinh bằng `--write`), `ai/tests/kb/test_version_diff.py`, `ai/tests/contract/test_contracts.py`

**Interfaces:**
- Produces (C20): `SectionChange.truncated: bool = False` — `True` khi chính mục đó mất chữ: `_fit` báo cắt, hoặc khoá hay tiêu đề của nó dài quá `MAX_TITLE_CHARS`; `to_json` ghi `"truncated"` cho từng mục; `VersionDiffSectionView.truncated: bool | None = None` (job cũ không có). Cờ của cả bản so giữ nguyên nghĩa. Cùng task: ô bảng trống sinh một token khi hai bản cùng định dạng (M3b-R1-N2a, hôm nay `ai/pipelines/kb/version_diff.py` bỏ ô trống nên giá trị đổi cột không được báo). File ví dụ của M3 không sửa; `None` thì không xuất khoá nếu model hiện xuất theo cách đó, ngược lại chấp nhận `null`: kiểm bằng `test_contracts.py`

- [ ] **Step 1: Viết test** `test_version_diff.py`: `test_only_the_cut_section_is_marked` — một mục dài hơn `max_section_chars` và hai mục chỉ đổi số → `[True, False, False]`, cờ chung `True`; `test_too_many_sections_marks_no_section` — vượt `max_sections` → cờ chung `True`, mọi mục `False`; `test_long_title_marks_its_section`; `test_a_value_moved_to_an_empty_cell_is_a_change` — `| Nộp trễ | 2 | |` → `| Nộp trễ | | 2 |` → `status == "changed"`. `test_contracts.py`: job cũ không có cờ theo mục vẫn hợp lệ.
- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/kb/test_version_diff.py tests/contract/test_contracts.py -v` → FAIL. **Step 3: Viết code**, `--write`. **Step 4: Chạy lại**, `--check` → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git add -- ai/pipelines/kb/version_diff.py ai/app/schemas.py ai/contracts/v1/job.schema.json ai/tests/kb/test_version_diff.py ai/tests/contract/test_contracts.py && git commit -m "feat(ai): say which section of a spec diff was cut" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/kb/version_diff.py ai/app/schemas.py ai/contracts/v1/job.schema.json ai/tests/kb/test_version_diff.py ai/tests/contract/test_contracts.py`

### Task 6: Siêu dữ liệu lượt đo A2

**Files:**
- Modify: `ai/evaluation/a2_runner.py`, `ai/tests/evaluation/test_a2_runner.py`, `ai/README.md`

**Interfaces:**
- Consumes: khuôn `load_settings({**os.environ, **unused, "LLM_PROVIDER": …})` (`_settings` của `ai/evaluation/code_guard_eval.py`): lệnh đo không được đòi Mongo hay key mà trước đây nó không cần.
- Produces: `run.json` của A2 thêm `auxModel {primary, fallback}`, `auxThinking`, `retrieval {branchK, numCandidates, rrfK, topK, contextTokenBudget, changeLogMaxTokens}`, `specSha256` = SHA-256 của file đề truyền bằng `--spec-file PATH` (tuỳ chọn; không truyền → `null`; dàn ý job chỉ có `ref, page, sectionPath, sectionNo` nên không băm được chữ từ đó). Bốn khoá này **không** vào phép so của `ResumeMismatch` khi file cũ thiếu chúng. Giá trị là của **tiến trình đo**; `README` kết quả phải ghi service chạy cùng `.env` (M2-FR-8, M2d-F16)

- [ ] **Step 1: Viết test**: `test_run_json_records_aux_and_retrieval`; `test_metadata_does_not_need_mongo_or_keys` — môi trường chỉ có `AI_SERVICE_TOKEN` → chạy như hôm nay; `test_spec_hash_comes_from_the_given_file`; không có cờ → `null`; `test_resume_accepts_old_meta_without_new_keys`.
- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/test_a2_runner.py -v` → FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/a2_runner.py ai/tests/evaluation/test_a2_runner.py ai/README.md && git commit -m "feat(ai): record reviewer and retrieval settings with each A2 run" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/a2_runner.py ai/tests/evaluation/test_a2_runner.py ai/README.md`

### Task 7: Số liệu lời xét vùng xám

**Files:**
- Create: `ai/evaluation/review_stats.py`, `ai/tests/evaluation/test_review_stats.py`
- Modify: `ai/pipelines/answer/graph.py`, `ai/tests/answer/test_graph.py`

**Interfaces:**
- Produces: sự kiện `answer_finished {status, blocksReviewed, blocksReplaced}` (một `log_event` ở cuối nhánh thành công của `ai/pipelines/answer/graph.py`; `requestId` đã có sẵn trong mọi dòng log, `ai/app/logging.py`); `python -m evaluation.review_stats --log FILE [--log FILE]` đọc log JSON của `ai-api`, gộp sự kiện `code_block_reviewed`: `{reviews, allowed, refused, failed, failedRate, latencyMsP50, latencyMsP95, answersReviewed, answersTotal}` (`answersReviewed` là số `requestId` khác nhau có lời xét; `answersTotal` là số `answer_finished`), in bảng Markdown; dòng không phải JSON bị bỏ qua và được đếm (M2-FR-18)

- [ ] **Step 1: Viết test**: `test_review_stats_counts_outcomes` — log 6 dòng (2 allow, 1 block, 1 failed, 1 dòng rác, 1 sự kiện khác) → `reviews 4`, `failedRate 0.25`; `test_graph.py`: một câu trả lời xong ghi đúng một `answer_finished`, không có chữ của câu trả lời.
- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/test_review_stats.py tests/answer/test_graph.py -v` → FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/review_stats.py ai/tests/evaluation/test_review_stats.py ai/pipelines/answer/graph.py ai/tests/answer/test_graph.py && git commit -m "feat(ai): summarise code reviews from the service log" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/review_stats.py ai/tests/evaluation/test_review_stats.py ai/pipelines/answer/graph.py ai/tests/answer/test_graph.py`

### Task 8: Dọn run mồ côi và index huỷ job

**Files:**
- Modify: `ai/jobs/worker.py`, `ai/jobs/queue.py`, `ai/tests/jobs/test_queue.py`, `ai/tests/jobs/test_worker.py`, `ai/pipelines/kb/store.py`, `ai/tests/kb/test_store.py`

**Interfaces:**
- Produces:
  - `JobQueue.ensure_indexes` thêm index `{documentId: 1, status: 1}` tên `jobs_document_status`, `partialFilterExpression {documentId: {$exists: true}}`, và `{submissionId: 1}` tên `jobs_submission`, `partialFilterExpression {submissionId: {$exists: true}}`, cho `cancel_for_document` và `delete_for_submission`
  - `JobQueue.active_document_ids() -> set[str]` — `documentId` của mọi job `ingestion` đang `queued` hoặc `running`
  - `KbStore.delete_orphan_runs(busy: Collection[str], older_than: timedelta) -> int`: xoá `kbpages`, `kbchunks` có `ingestRunId` khác `kbdocuments.activeRunId` của `documentId` đó (hoặc `documentId` không còn trong `kbdocuments`), bỏ qua `documentId` trong `busy` và run trẻ hơn `older_than` (tuổi lấy từ `ObjectId(ingestRunId).generation_time`); gọi một lần khi `ai-worker` khởi động với 7 ngày, lỗi thì log và chạy tiếp (M1-data-ops-6: worker chết giữa chừng, lần thử sau dùng run mới nên run cũ nằm lại)

- [ ] **Step 1: Viết test** (Mongo): `test_cancel_for_document_uses_index` (`explain` có `jobs_document_status`); `test_active_document_ids_ignores_finished_jobs`; `test_orphan_runs_are_removed_and_active_kept` (run active 30 ngày, run mồ côi 8 ngày, run mồ côi 1 ngày, run của tài liệu đang có job → chỉ run mồ côi 8 ngày mất, ở cả `kbpages` và `kbchunks`); `test_worker.py`: dọn ném lỗi → worker vẫn vào vòng lặp.
- [ ] **Step 2: Chạy** `cd ai && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' .venv/bin/pytest tests/jobs tests/kb/test_store.py -v` → test mới FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git add -- ai/jobs/worker.py ai/jobs/queue.py ai/pipelines/kb/store.py ai/tests/jobs/test_queue.py ai/tests/jobs/test_worker.py ai/tests/kb/test_store.py && git commit -m "fix(ai): clean up orphan ingestion runs at worker start" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/jobs/worker.py ai/jobs/queue.py ai/pipelines/kb/store.py ai/tests/jobs/test_queue.py ai/tests/jobs/test_worker.py ai/tests/kb/test_store.py`

### Task 9: Trần workspace và mẫu sanitizer

**Files:**
- Modify: `ai/runner/settings.py`, `ai/runner/pipeline.py`, `ai/runner/sanitizer.py`, `ai/runner/.env.example`, `ai/runner/worker.py`, `ai/tests/runner/test_pipeline_build.py`, `ai/tests/runner/test_sanitizer.py`, `ai/tests/runner/test_runner_settings.py`, `ai/tests/runner/test_runner_worker.py`

**Interfaces:**
- Produces: `SandboxSettings.staged_max_bytes: int = 67_108_864` (`SANDBOX_STAGED_MAX_BYTES`, ≥ 1 MiB, sai → `SettingsError` nêu tên biến), đi vào `CheckConfig.staged_max_bytes`; trước lần `open` đầu tiên, tổng byte file sẽ dàn cho mọi bản dựng của job (H3) vượt trần → job `failed` mã `invalid_starter` (mã lỗi cấu hình sẵn có, `_Rejected` ở `ai/runner/worker.py`; frontend đã có câu cho mã này), thông báo tiếng Việt nêu tổng MiB, số bản dựng và gợi ý "giảm file khung hoặc bớt số nhóm test cần bản dựng riêng"; không tạo container. `_UNDEFINED = re.compile(r"[^\s:\d]:\d+:\d+: runtime error: (.*)")` (M4a-R2-N1: `12:3:4: runtime error:` do chương trình in ra không phải báo cáo)

- [ ] **Step 1: Viết test**: `test_builds_of_one_job_share_the_cap` — trần 1 MiB, starter 600 KiB, hai bản dựng → lỗi nêu số, `FakeSandbox.staged == []`; một bản dựng → chạy; `test_default_cap_allows_one_build_of_the_largest_starter` — starter đúng 20 MiB, một lệnh → chạy; `test_numeric_prefix_is_not_a_ubsan_report` — `b"12:3:4: runtime error: x"` → không finding; `b"a.cpp:3:4: runtime error: x"` → `undefined_behavior`; `test_staged_cap_setting_is_validated`.
- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/runner -v` → test mới FAIL. **Step 3: Viết code**; thêm tên biến vào `ai/runner/.env.example`. **Step 4: Chạy lại**, thêm `tests/contract/test_runner_compose_env.py` → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- ai/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- ai/runner/settings.py ai/runner/pipeline.py ai/runner/worker.py ai/runner/sanitizer.py ai/runner/.env.example ai/tests/runner && git commit -m "fix(runner): cap the staged workspace and tighten the UBSan pattern" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/settings.py ai/runner/pipeline.py ai/runner/worker.py ai/runner/sanitizer.py ai/runner/.env.example ai/tests/runner`

### Task 10: Báo cáo của `m4_bench`

**Files:**
- Modify: `ai/evaluation/m4_bench.py`, `ai/tests/evaluation/test_m4_bench.py`

**Interfaces:**
- Produces:
  - `_UNMEASURED` thêm `compile_time_limit`, `compile_memory_limit`, `analysis_timeout`, `build_failed` (M4h-R2-N4)
  - bài có phần không đo được **và** một nhãn đã biết nằm ngoài `expected` → tính sai nhãn (mã 1), không ẩn thành "không đo được" (R2-N2): `FaultOutcome.measured` là `False` chỉ khi `predicted - _UNMEASURED ⊆ expected`
  - `main` xoá `results.jsonl`, `summary.md` cũ trong `--out` trước khi chạy; Docker mất giữa chừng → in các bài đã thấy lọt rồi thoát 2, không để báo cáo cũ nằm lại (R2-N1 của M4h)
  - `_EXIT_TEXT[3]` cho `attacks`: "có bài không chứng minh được cuộc tấn công đã diễn ra; không kết luận khoá có giữ hay không" (R2-N3)

- [ ] **Step 1: Viết test**: `test_unexpected_label_beats_unmeasured` — kỳ vọng `{memory_leak}`, dự đoán `{wrong_output, other:run_stalled}` → mã 1; `test_build_limits_are_unmeasured` (từng mã qua `pytest.mark.parametrize`) → mã 3; `test_old_report_is_removed_first`; `test_lost_docker_prints_escapes`; `test_exit_text_for_unproven_attack`.
- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/test_m4_bench.py -v` → FAIL. **Step 3: Sửa.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/m4_bench.py ai/tests/evaluation/test_m4_bench.py && git commit -m "fix(ai): stop the sandbox bench from hiding wrong labels and stale reports" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/m4_bench.py ai/tests/evaluation/test_m4_bench.py`

---

## Self-review

1. **Coverage:** mọi mục "ai" của [việc dời sang M6](2026-12-11-m6-parked-items.md) ghi task m6h có một dòng Produces và một test; C18 → Task 2, C19 → Task 4, C20 → Task 5.
2. **Commit có thư mục test:** Task 3 và Task 9 kiểm `git status --porcelain` ngay trong bước Commit.
3. **Va chạm với M5:** Task 9 không đụng wrapper và phần đọc output (m5k); tên hàm dàn file lấy từ code sau m5k (N26). Task 2 sửa `cancel_for_document` của M3: giữ thứ tự "giữ khoá trước, huỷ sau".
4. **Thứ tự cắt khi thiếu thời gian:** Task 6, 7, 8 → Task 10 → Task 9 → Task 5 → Task 3 và 4 (cắt cùng nhau). Không cắt Task 1, 2.
