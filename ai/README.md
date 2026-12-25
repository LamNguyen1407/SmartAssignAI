# ai/

Dịch vụ AI và công cụ đánh giá của SmartAssignAI (Python 3.12+).

## Cài đặt

```bash
cd ai
python3 -m venv .venv
.venv/bin/pip install -e ".[dev,eval]"
```

## Chạy test và lint

```bash
.venv/bin/ruff check .
.venv/bin/ruff format --check .
.venv/bin/pytest
```

## Gói `evaluation`

`evaluation/dataset.py` nạp bộ câu hỏi chuẩn dạng JSONL (`load_dataset`). Lỗi báo dạng `tên-file:số-dòng: vấn đề`.

`evaluation/coverage.py` đo độ phủ văn bản của bộ đọc so với đề nguồn Markdown (`measure_coverage`: câu, bảng, khối code).

## Bộ đọc tài liệu

Gói `pipelines/readers/` đọc `bytes` của một tài liệu và trả `ReadResult`: danh sách `Unit(ref, page, section_path, text)` cùng cảnh báo `ReadWarning(code, count)`. Gói không biết gì về FastAPI hay MongoDB.

```python
from pipelines.readers import ReaderLimits, read_document, read_document_isolated

result = read_document("md", data)  # fmt: "pdf" | "docx" | "md" | "txt"
result = read_document_isolated("pdf", data, ReaderLimits())  # tiến trình con có giới hạn
```

- `ref`: `p<n>` (PDF, mỗi trang một đơn vị), `s<n>` (tài liệu có tiêu đề), `b<n>` (khối đoạn khi không có tiêu đề; kèm cảnh báo `no_headings`). `f<n>` dành cho mục FAQ (M3), bộ đọc không sinh.
- `section_no(section_path)` (`pipelines/readers/headings.py`) cho số mục chuẩn hoá (`"3.1. Nhiệm vụ 1: …"` → `"3.1"`).
- Lỗi là `ReaderError` với `code` thuộc `no_text_layer`, `encrypted`, `empty_document`, `parse_failed`, `limit_exceeded`. `read_document_isolated` chạy trong tiến trình `spawn`, dừng khi quá `timeout_s` và đặt `RLIMIT_AS` (chỉ Linux); ngoại lệ khác của bộ đọc thành `parse_failed`, không kèm chuỗi lỗi vì có thể chứa chữ của đề.
- Cảnh báo: `no_headings`, `images_skipped`, `tables`, `empty_pages`.
- Thư viện đọc được chọn bằng spike: xem `spikes/results/2026-12-11-reader-spike/README.md`. Ngưỡng độ phủ từng định dạng ở `tests/readers/coverage_thresholds.json` (test `tests/readers/test_sample_coverage.py` chạy trong CI).
- Đề mẫu bốn bản và cách sinh lại: `evaluation/fixtures/sample-spec/README.md`. Đề thật: `data/README.md`.

## Chạy `ai-api` và `ai-worker` trên máy

Hai tiến trình từ cùng một mã: `ai-api` nhận request và chỉ ghi job; `ai-worker` nhận job từ collection `jobs`, đọc file từ GridFS, chunk, embedding và lưu `KbPage`/`KbChunk` theo lượt nạp. Cần service `mongo` của compose project `smartassign-dev` đang `healthy`.

```bash
cd ai
export AI_SERVICE_TOKEN="$(.venv/bin/python -c 'import secrets; print(secrets.token_hex(32))')"
export MONGODB_URI='mongodb://127.0.0.1:27017/?directConnection=true' MONGODB_DB=smartassign_dev LLM_PROVIDER=fake
.venv/bin/uvicorn app.api:create_app --factory --host 127.0.0.1 --port 8100 &
.venv/bin/python -m jobs.worker &
.venv/bin/python scripts/dev_ingest.py --file evaluation/fixtures/sample-spec/spec.pdf --format pdf
```

- Tên biến môi trường: `ai/.env.example` (chỉ tên). `LLM_PROVIDER=fake` dùng embedding giả, không cần key; mặc định `real` đòi `GEMINI_API_KEY`.
- `ai-api` tạo index thường và hai search index khi khởi động (index thường lỗi thì không chạy; search index lỗi thì chỉ ghi log `search_index_ensure_failed`, chế độ `full_context` vẫn dùng được; index có sẵn mà khác định nghĩa của code thì log `search_index_mismatch` kèm tên index, không tự sửa); `ai-worker` khởi động sau đó.
- Mọi route `/v1/*` cần `Authorization: Bearer <AI_SERVICE_TOKEN>` và `X-Request-Id`; `GET /health` không cần. Token được kiểm trước khi đọc body (sai token → 401 `unauthorized` kể cả khi body hỏng); body có `Content-Length` quá 6 MiB → 413 `payload_too_large`.
- Hợp đồng JSON Schema: `contracts/v1/` (sinh lại bằng `.venv/bin/python -m app.contracts --write`, kiểm bằng `--check`).
- Test cần MongoDB: `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`. Thiếu `MONGODB_TEST_URI` thì test mang marker `mongo` bị bỏ qua, trừ khi `REQUIRE_MONGO_TESTS=1`.
- Đề mới có `previousDocumentId` thì job qua thêm stage `comparing` (giữa `storing` và `done`): so hai bản theo mục, khác định dạng vẫn so được, rồi gọi route `aux` một lần viết nháp tóm tắt; kết quả ở `result.versionDiff`, `result.changeSummaryDraft`. Lỗi ở stage này chỉ thêm cảnh báo `previous_version_not_found`, `version_diff_failed` hoặc `change_summary_failed`, đề vẫn nạp xong.
- Mục FAQ nạp qua cùng route `POST /v1/ingestions` với `kind: "faq"` (`contracts/v1/faq-ingestion-request.schema.json`): một mục là một trang `f<seq>`, không đọc GridFS. `DELETE /v1/documents/{id}` gỡ vĩnh viễn: lần nạp tới muộn của id đã gỡ vẫn trả `202` nhưng không chạy và không ghi gì vào kho. Job của mục FAQ đã gỡ không còn câu hỏi và câu trả lời; `ai-api` dọn các mục gỡ từ trước lúc khởi động (lỗi thì log `canceled_faq_scrub_failed`).
- `DELETE /v1/assessments/{submissionId}` xoá hẳn mọi job đánh giá của bài cùng payload, log biên dịch và kết quả, kể cả job đang chạy (tiến trình đang giữ job không ghi lại được nữa); luôn trả `204`, gọi lại được. Log của lệnh này không có id bài.
- Lỗi bất ngờ của `ai-api`, `ai-worker`, `runner` chỉ để lại trong log kiểu ngoại lệ (`error`), vị trí (`frames`: file, dòng, hàm) và các lỗi gây ra nó (`causes`), không có thông báo của ngoại lệ vì nó có thể chứa câu hỏi, bài nộp hay chữ của đề. Code mới dùng `error_fields` của `app/logging.py`, không dùng `exc_info` hay `logger.exception`. Log của uvicorn cũng ra JSON qua cùng formatter. `LOG_LEVEL` dưới `INFO` chỉ áp dụng cho logger `ai.*`; thư viện luôn từ `INFO` trở lên, vì log debug của chúng có nguyên prompt và lệnh MongoDB. Lỗi làm tiến trình dừng: `api_lifespan_failed`, `worker_crashed`, `runner_crashed`.
- Image: `docker build -t smartassign-dev-ai:local ai`; worker chạy cùng image với lệnh `python -m jobs.worker`.

### Nhúng lại đề đã nạp

Đề nạp trước khi chunk có `embeddingRecipe`, hoặc trước khi `EMBEDDING_RECIPE` tăng, bị chế độ `retrieval` từ chối với `embedding_recipe_mismatch`; đổi `EMBEDDING_MODEL` thì với `embedding_model_mismatch`. `full_context` không đọc vector, nhưng đề sát `FULL_CONTEXT_TOKEN_BUDGET` có thể chuyển sang `retrieval` khi thêm FAQ, nên chạy cho mọi đề, một lần sau khi nâng cấp hoặc đổi model. Từ lúc đổi model tới khi nhúng lại xong, mọi câu hỏi của đề ở chế độ `retrieval` đều bị từ chối, nên làm ngoài giờ học. `model=` ở dòng tổng phải trùng `EMBEDDING_MODEL` của `ai-api` đang chạy; khác thì đừng chạy thật:

```bash
docker compose -f deploy/compose.dev.yml exec ai-api python -m app.reembed --dry-run   # đếm, không gọi nhà cung cấp
docker compose -f deploy/compose.dev.yml exec ai-api python -m app.reembed             # mọi đề; --document ID cho một đề
```

Lệnh in một dòng số đếm cho mỗi đề có chunk cũ, rồi luôn in dòng tổng `documents=… chunks=… stale=… updated=… remaining=… failed=… model=…`; mã thoát 0 xong, 1 còn đề lỗi hoặc database không có đề nào, 2 thiếu cấu hình. `LLM_PROVIDER=fake` không ghi đè được vector của model thật (`fake_embedder_refused`). Dừng giữa chừng thì chạy lại, chỉ phần còn cũ được nhúng. Chữ, `ref` và lượt hiệu lực không đổi; mục FAQ không cần. Từng đề: `POST /v1/documents/{documentId}/reembed` với `{"dryRun": false, "limit": 200}` (`contracts/v1/reembed-request.schema.json`), gọi tiếp tới khi `remaining` là 0; route tự dừng sau 60 giây và trả phần đã làm. Search index cập nhật sau collection một chút (trên Atlas local khoảng 1 giây), trong lúc đó tìm kiếm còn dùng vector cũ.

Xử lý sự cố: job `failed` với `storage_not_found` thường do `MONGODB_DB` của `ai` khác database mà NestJS ghi GridFS; kiểm `MONGODB_DB` theo mục [Tên database và giới hạn file phải trùng nhau](../deploy/README.md#tên-database-và-giới-hạn-file-phải-trùng-nhau) của `deploy/README.md`.

## Trả lời câu hỏi (`POST /v1/answers/stream`)

Stream SSE các sự kiện `step`, `delta`, `final`, `memory`, `error` (hợp đồng `contracts/v1/answer-request.schema.json`, `answer-events.schema.json`; ví dụ `contracts/v1/examples/answer-stream.sse`, `answer-stream-retrieval.sse`). Đề có `specTokens` không quá `FULL_CONTEXT_TOKEN_BUDGET` thì chạy `full_context`: nạp toàn bộ đề đang active vào prompt. Đề lớn hơn thì chạy `retrieval`: viết lại câu hỏi từ lượt thứ hai, tìm các đơn vị liên quan trên hai search index, đưa mục lục, lịch sử thay đổi và các đoạn đó vào prompt. `modeOverride` ép một chế độ. Ở cả hai, model trả lời kèm khối `[[NGUON]]` cuối, `ai` kiểm trích dẫn bằng so khớp chuỗi trên phần văn bản đã đưa vào prompt và chặn khối code dài. Khối C/C++ dài hơn `GRAY_MIN_LINES` dòng mà chưa tới mức bị chặn được model phụ xét trước khi hiện ra (`step` `review_code`); lời xét từ chối, lỗi hoặc quá `GRAY_REVIEW_TIMEOUT_S` giây thì khối bị thay. Dòng đếm theo câu lệnh khi nhiều câu lệnh dồn vào một dòng (`logical_lines`). Code còn được cộng dồn trên cả câu trả lời: các mảnh ngắn cộng lại quá `GRAY_MIN_LINES`, hoặc mọi mảnh được cho hiện cộng lại quá `maxCodeLines`, thì được xét chung một lần ở cuối, và bị từ chối thì mọi mảnh bị thay. Vì vậy từ mảnh C/C++ đầu tiên, phần chữ còn lại chỉ hiện ra khi câu trả lời đã xong. Câu lệnh trong span (`` `total += rate;` ``), trong ô bảng, sau nhãn hay chữ giải thích (`Bước 1: total = 0; (khởi tạo)`), trong dấu bao như `**…**`, `“…”`, `<code>`, hoặc sau `//` ở đầu dòng cũng được cộng; span chỉ nêu tên, chữ ký hàm, phép so sánh, giá trị ví dụ, khai báo không có giá trị, cờ hay lệnh biên dịch thì không, và danh sách ý tiếng Việt kết thúc bằng `;` không bị coi là code. Sau một khối bị thay, mảnh code tiếp theo dù ngắn cũng phải qua lời xét chung. Giới hạn còn lại: `GRAY_REVIEW_ENABLED=false` tắt lời xét và phép cộng dồn này, nên lời giải cắt thành nhiều mảnh ngắn không bị chặn; lời giải viết bằng câu chữ hay mã giả (không có cú pháp C++) không bị chặn; câu lệnh bỏ dấu `;` mà không đặt trong span riêng (từng dòng, gạch đầu dòng, chữ đậm, ngoặc kép, ô bảng, thẻ `<code>`, rào không ghi C/C++), nhiều câu lệnh nối bằng dấu phẩy trong một span, câu lệnh nằm trong chuỗi `"…"` (kể cả JSON) hay giữa `/* … */`, lời gọi hàm không có phép gán đứng sau nhãn hay trong span không có `;` (`Bước 2: q.push(start); (…)`, vì trông như chỉ nêu tên), và lời giải bằng ngôn ngữ khác như Python cũng không được cộng. `final.retrieval.unitRefs` liệt kê các đơn vị có trong prompt; đơn vị change log có thể chỉ hiện một phần (trang PDF có mục khác, hoặc log dài bị cắt còn phần cuối), nên đừng coi `ref` đó là model đã thấy trọn đơn vị.

- FAQ của bài có `version` không quá phiên bản đề đang hỏi được đưa vào prompt ở cả hai chế độ, ngoài phần truy xuất, tối đa `FAQ_PROMPT_MAX_TOKENS` token ước lượng; vượt thì bỏ mục cũ nhất, đếm ở `final.checks.faqUnitsOmitted` và log `faq_units_omitted`. Trích dẫn `f<seq>` chỉ được đối chiếu với phần đáp của giảng viên (ví dụ `contracts/v1/examples/answer-stream-faq.sse`).
- `LLM_PROVIDER=fake` chạy toàn bộ luồng không cần key (câu trả lời tất định, trích câu của đơn vị trùng nhiều từ nhất); `FAKE_LLM_CHUNK_DELAY_MS` chỉnh nhịp stream; `FAKE_LLM_MIN_COVERAGE` (0–1, không đặt là tắt) cho model giả trả `not_in_spec` khi đơn vị đó phủ quá ít từ của câu hỏi.
- Chế độ `real` cần `GEMINI_API_KEY` và `GROQ_API_KEY` (route dự phòng mặc định của model phụ); `python -m app.llm_probe` thăm dò hai nhà cung cấp.
- Langfuse tuỳ chọn: thiếu `LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY` thì không trace và `traceId` là `null`.
- `POST /v1/feedback` (`contracts/v1/feedback-request.schema.json`) ghi điểm `user-feedback` đúng/sai lên trace `traceId`, trả `202 {scored}`; `scored: false` khi Langfuse tắt. Request không nhận chữ tự do; lỗi gửi điểm chỉ thấy trong log của SDK Langfuse.
- Lỗi trước khi stream trả JSON 4xx (`invalid_request`, `unauthorized`); lỗi sau đó là sự kiện `error` cuối luồng. `retrieval_unavailable` với `retryable: true` thường do search index chưa nạp xong chunk mới; `false` là thử lại không giúp gì; xem `reason` và `causeType`, `causeCode`, `causeStatus` ở dòng log `retrieval_unavailable`: `embedding_model_mismatch` là chunk đã embed bằng model khác model hiện tại ([nhúng lại](#nhúng-lại-đề-đã-nạp)), `embedding_recipe_mismatch` là chunk được embed từ chuỗi dựng theo công thức cũ (`EMBEDDING_RECIPE` của `pipelines/retrieval/embedding_text.py`; [nhúng lại](#nhúng-lại-đề-đã-nạp)), `embedding_failed` là nhà cung cấp embedding từ chối request (ví dụ API key sai).

## Nháp gợi ý cải tiến đề (`POST /v1/reports/improvement-draft`)

Nhận số liệu tổng hợp của cả lớp (`contracts/v1/improvement-draft-request.schema.json`), gọi model trả lời một lần và trả nháp Markdown cho giảng viên sửa (`improvement-draft-response.schema.json`). Đồng bộ, không ghi MongoDB. Số `null` nghĩa là "dưới 5 sinh viên"; code giống lời giải trong nháp bị thay và đếm ở `checks.codeBlocksReplaced`.

- Biến môi trường: `IMPROVEMENT_DRAFT_DEADLINE_S`, `IMPROVEMENT_DRAFT_MAX_TOKENS`.
- Lỗi: 422 `invalid_request`, `empty_table`; 503 `provider_unavailable` (kể cả khi model trả về rỗng hoặc nháp chỉ còn chữ thay thế); 504 `deadline_exceeded`. Log `improvement_draft` chỉ có id, số hàng, số lời gọi, kết quả, số đoạn bị ẩn, `truncated` và thời gian.
- Nháp chạm giới hạn token kết thúc bằng một dòng báo bị cắt.

## Đánh giá bài nộp trong `ai-worker`

Sau S1–S4 của `runner`, job `assessment` trở lại hàng đợi ở stage `review`. `ai-worker` gọi LLM một lần cho mỗi bài (S5, `pipelines/review/`) để chấm tiêu chí `review` theo 4 mức và giải thích tiêu chí tất định chưa đạt, rồi tổng hợp chuẩn đầu ra (S6). JSON sai định dạng thì gọi lại đúng một lần; vẫn sai thì `review.status = "failed"`, `reason = "invalid_output"`. Lỗi nhà cung cấp hay lỗi bất ngờ ở S5 thì job thử lại; ở lần cuối S6 vẫn chạy, tiêu chí `review` không có điểm và `reason` là `provider_unavailable` hoặc `internal_error` (log `assessment_review_failed`). Tiến trình chết ở lần cuối thì job được nhận thêm một lần, không chạy S5, để giữ kết quả S1–S4 (`internal_error`). Tệp bài nộp mất khỏi kho ở S5 thì không thử lại: S6 chạy ngay với `reason = "internal_error"` và kết quả S1–S4 giữ nguyên.

- Biến môi trường: `REVIEW_MODEL_PRIMARY`, `REVIEW_MODEL_FALLBACK` (dạng `provider:model`), `REVIEW_MAX_CODE_LINES`, `REVIEW_MAX_PROMPT_TOKENS`, `REVIEW_MAX_OUTPUT_TOKENS`, `REVIEW_DEADLINE_S` (cộng 60 giây phải không quá `INGEST_LEASE_S`), `SUBMIT_FILE_MAX_BYTES`. Giá trị mặc định ở `app/settings.py`.
- `ASSESSMENT_LLM_ENABLED=false` tắt S5: không lời gọi nào ra ngoài, `review.reason = "disabled"`, giảng viên chấm tay tiêu chí `review`. S5 cũng chỉ chạy khi request có `llmReviewAllowed: true`.
- `LLM_PROVIDER=fake`: mọi tiêu chí `review` mức 2, trích dòng đầu tiên có nội dung và không bị ẩn, model `fake-review`; không ra mạng.
- **Lọc code trong nhận xét:** nhận xét và gợi ý đi qua cùng bộ lọc code với hỏi đáp, nhưng không có lời xét nên vùng xám bị thay luôn. Span trùng với chữ trên một dòng của bài nộp (chỉ bỏ qua khoảng trắng; ngắn hơn 8 ký tự thì phải là trọn dòng) không bị tính, vì sinh viên đã có dòng đó; dòng bị sửa hay viết thêm vẫn tính. Giới hạn: phần đuôi không quá `GRAY_MIN_LINES` dòng của một khối bị thay ở nhận xét khác vẫn hiện; quá `GRAY_MIN_LINES` dòng code được sửa hộ trong một lần nhận xét thì mọi dòng đó bị thay, dù từng dòng là góp ý đúng.
- **Vào prompt:** tiêu chí và mô tả mức, điểm của tiêu chí chưa đạt, số đếm và vị trí lỗi từ S1–S4, code của các file trong `submitFiles` (đã đánh số dòng). Bài dài bị cắt để cả prompt không quá `REVIEW_MAX_PROMPT_TOKENS`; dòng quá 300 ký tự bị cắt. Khi có cắt, log `assessment_review_code_cut` ghi `linesSent` và `linesTotal`; kết quả job có cùng hai số ở `review`. AI đọc trọn chưa tới một nửa số dòng (`linesSent * 2 < linesTotal`) thì mọi tiêu chí `review` không có mức, nhận xét vẫn giữ (log `assessment_review_levels_withheld`). File quá `SUBMIT_FILE_MAX_BYTES` không được gửi và không nằm trong `linesTotal`; log `assessment_review_file_skipped` ghi số file.
- **Không vào prompt:** `studentRef`, các dòng trong `redactedLines`, email, số điện thoại, MSSV có nhãn, file khung, tên và nội dung của test ẩn. Log và trace chỉ có id, mã, số đếm và số token.
- Log `assessment_review_no_code` (kết quả `skipped`): không còn dòng code nào trích dẫn được. `reason = "no_room_for_code"` khi phần tiêu chí đã chiếm hết `REVIEW_MAX_PROMPT_TOKENS`, `null` khi mọi dòng bị ẩn hoặc trống. Mọi file đều quá `SUBMIT_FILE_MAX_BYTES` thì cũng là `no_room_for_code`, với `linesSent` và `linesTotal` là `null`.
- Mỗi trích dẫn của model kèm `quote`, phải khớp chữ của đúng dòng đó (bỏ qua khoảng trắng); dòng trống hay chỉ có dấu ngoặc không trích được. Nhận xét không còn trích dẫn đúng thì bị loại và đếm ở `review.droppedComments`.
- Code trong nhận xét và gợi ý bị thay theo cùng `policy` và `GRAY_MIN_LINES` với phần trả lời câu hỏi, nhưng không có lời xét của model phụ: khối vùng xám bị thay luôn. Số dòng code, kể cả câu lệnh trong span, được cộng dồn trên mọi nhận xét và gợi ý của một bài (`guard_texts`); quá ngưỡng thì mọi mảnh code bị thay.

## Đánh giá M1

Chạy nhánh A2 (`full_context`) trên bộ câu hỏi chuẩn qua `POST /v1/answers/stream`, chấm A0 và A2 bằng cùng một người chấm LLM, rồi hỏi "M1 đã đạt chưa". Thứ tự (kết quả ghi vào `docs/eval/results/`, runbook ở `docs/eval/runbook-m1.md`):

```bash
cd ai
# 1. chạy A2 (cần AI_SERVICE_TOKEN; --job-id là job nạp đề đã succeeded; --format là định dạng file đề)
.venv/bin/python -m evaluation.a2_runner run --base-url http://127.0.0.1:8100 --job-id JOB --assignment-id ID \
  --format pdf --dataset evaluation/datasets/sample-v0.jsonl --out-dir OUT/a2 --split dev
# 2. chấm A0 và A2 bằng cùng người chấm (EVAL_JUDGE_MODEL, key của nhà cung cấp tương ứng)
.venv/bin/python -m evaluation.judge --results OUT/a2/results.jsonl --kind a2 --dataset evaluation/datasets/sample-v0.jsonl --out-dir OUT/a2
.venv/bin/python -m evaluation.judge --results A0/results.jsonl --kind a0 --dataset evaluation/datasets/sample-v0.jsonl --out-dir A0
# 3. tổng hợp, so sánh, độ phủ bốn bản, điều kiện đạt
.venv/bin/python -m evaluation.report_m1 summarize --dataset evaluation/datasets/sample-v0.jsonl --run OUT/a2 --out OUT/summary.md
.venv/bin/python -m evaluation.report_m1 compare --dataset evaluation/datasets/sample-v0.jsonl --a0 A0=A0 --run A2=OUT/a2 --out OUT/compare.md
.venv/bin/python -m evaluation.coverage_report --fixtures evaluation/fixtures/sample-spec --out OUT/coverage.json
.venv/bin/python -m evaluation.acceptance --thresholds evaluation/thresholds/m1.json --dataset evaluation/datasets/sample-v0.jsonl \
  --a0 A0 --a2 OUT/a2 --coverage OUT/coverage.json --a0-dataset-sha256 HEX
```

- Chấm tay để đo kappa: `python -m evaluation.report_m1 human-sheets` ghi `human-a.csv`, `human-b.csv` (30 % câu `test`); sau khi chấm, `kappa --llm … --human … --human …`.
- `--allow-fake` chỉ dành cho CI. Lần chạy bằng model giả (`LLM_PROVIDER=fake`, `usage.model` bắt đầu bằng `fake`) làm `a2_runner` thoát mã 2, và `acceptance` không bao giờ báo "đạt" với model giả hay điểm giả. Luôn kiểm `servedModels` trong `run.json` trước khi chấm.
- `run.json` ghi thêm `auxModel`, `auxThinking`, `retrieval` và `specSha256` (SHA-256 của file truyền bằng `--spec-file`; không truyền thì `null`). Ba khoá đầu là giá trị của **tiến trình đo**, không hỏi được từ `ai-api`: nạp cùng `.env` với service trước khi chạy, và README của thư mục kết quả phải ghi rõ service chạy cùng `.env` đó. Chạy tiếp vào thư mục cũ chưa có các khoá này thì chúng vẫn bỏ trống.
- Mã thoát 4 của `a2_runner` nghĩa là nhà cung cấp hết quota (3 câu liên tiếp `provider_unavailable`): câu đã xong được giữ nguyên, chạy lại đúng lệnh được in ra vào ngày sau để chạy tiếp.
- `acceptance` thoát 0 (đạt cả ba), 1 (có tiêu chí không đạt), 3 (chưa xác định: ngưỡng chưa đặt, A0 thiếu mã băm bộ câu hỏi, sai tập, model giả). Cách đặt ngưỡng: `evaluation/thresholds/README.md`.
- Hoãn sang M2: Ragas faithfulness, P/R của bộ chặn code, Recall@k/MRR (cần nhánh A1).

## Chạy `runner` trên máy với Colima

`runner` nhận job `assessment`, đọc bài nộp, file khung và zip test từ GridFS, rồi biên dịch và chạy trong container Docker bị khoá (không mạng, chỉ đọc, user 65534). Code của sinh viên không bao giờ chạy ngoài container. Tiến trình không mở cổng nào.

```bash
docker context show            # phải in: colima
docker pull gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779   # một lần
cd ai
cp runner/.env.example runner/.env      # lần đầu; điền MONGODB_URI, MONGODB_DB
set -a; . runner/.env; set +a
export DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"
.venv/bin/python -m runner health       # in JSON, thoát 0 khi MongoDB, Docker và image đều "ok"
.venv/bin/python -m runner
```

- Biến môi trường và giá trị mặc định: `runner/.env.example`. `runner` không cần `AI_SERVICE_TOKEN` hay key LLM. `MONGODB_DB` phải trùng database của `ai-api` và NestJS.
- macOS không cưỡng chế trần 256 MiB của tiến trình phân tích quy định (S1): một file cố ý phá chiếm được khoảng 900 MB trong tối đa khoảng 1 giây. Trần này chỉ có trên Linux, gồm cả `runner` trong compose.
- Đĩa: mỗi bản dựng giữ hai chương trình (thường và ASan/UBSan) trong volume tới hết lượt, mỗi file tối đa `SANDBOX_COMPILE_FILE_SIZE_MB` (mặc định 32). `SANDBOX_STAGED_MAX_BYTES` chỉ tính file đưa vào, không tính file dịch ra: một bài cố ý khai báo mảng khởi tạo lớn chiếm được tới 2 × số bản dựng × trần này (6 bản dựng: 384 MiB; tối đa 51 bản dựng: khoảng 3,2 GiB).
- `runner` không tự kéo image: thiếu image, hoặc Docker tắt giữa chừng, thì không nhận job, log `sandbox_unavailable` một lần rồi tự chạy tiếp khi dùng lại được. Docker tắt ngay lúc khởi động thì log `runner_start_failed` và thoát mã 1.
- Lúc khởi động, `runner` xoá container và volume có nhãn `io.smartassign.runner=<RUNNER_ID>` do lần trước để lại. Hai `runner` chạy cùng lúc phải khác `RUNNER_ID`, nếu không sẽ xoá đồ của nhau.
- `SIGTERM`/`Ctrl+C`: làm xong job đang chạy rồi thoát, tối đa 100 giây; quá hạn thì thoát mã 1 (log `runner_stop_forced`), job được nhận lại khi hết lease.
- Log `runner_alive` mỗi 60 giây. Quá một lease mà không tiến thêm bước nào thì thay bằng `runner_stuck`: khởi động lại `runner`.
- Bài `self_check` xong ngay ở `runner`; bài `assessment` chạy thêm S4 rồi trở lại hàng đợi ở stage `review` cho `ai-worker`.
- Test với Docker thật (không chạy song song): `DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 .venv/bin/pytest tests/runner/test_sandbox_live.py`. Thiếu `RUN_SANDBOX_TESTS=1` thì test mang marker `sandbox` bị bỏ qua.

### S4 và image `smartassign-runner-static`

S4 (chỉ ở chế độ đánh giá) gồm cppcheck trong container cùng khoá với lúc biên dịch, và lizard trong một tiến trình con có hạn giờ. Image của cppcheck build tại máy một lần, từ gốc repo:

```bash
docker build -t smartassign-runner-static:m5 -f ai/runner/static.Dockerfile ai/runner
```

- Thiếu image này thì `runner` vẫn nhận mọi job và tự kiểm tra không bị ảnh hưởng; bài đánh giá có `static.cppcheck.reason = "image_missing"`, log `static_image_missing`, và `python -m runner health` báo ở `staticImage`.
- cppcheck nhận macro có sẵn của GCC (theo `-std`, `-O`, `-D`, `-f…` của lệnh biên dịch chính) và kiểm mọi tổ hợp `#ifdef` (`--force`). Bài dùng `__has_include`, `__has_builtin`… ra `unreadable`, vì cppcheck im lặng bỏ qua nhánh đó. Còn sót: nhánh `#if` so sánh macro do header hệ thống định nghĩa (ví dụ `_GLIBCXX_RELEASE >= 5`), hoặc tên `__has_…` ghép bằng `##`, vẫn bị bỏ qua mà kết quả là `ok`.
- Test với Docker thật của S4 (`tests/runner/test_static_image.py`, `tests/runner/test_static_live.py`) cần image này.
