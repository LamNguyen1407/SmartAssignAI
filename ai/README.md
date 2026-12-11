# ai/

Dịch vụ AI và công cụ đánh giá của SmartAssignAI (Python 3.12+).

## Cài đặt

```bash
cd ai
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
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
- `ai-api` tạo index khi khởi động (lỗi thì không chạy); `ai-worker` khởi động sau đó.
- Mọi route `/v1/*` cần `Authorization: Bearer <AI_SERVICE_TOKEN>` và `X-Request-Id`; `GET /health` không cần.
- Hợp đồng JSON Schema: `contracts/v1/` (sinh lại bằng `.venv/bin/python -m app.contracts --write`, kiểm bằng `--check`).
- Test cần MongoDB: `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`. Thiếu `MONGODB_TEST_URI` thì test mang marker `mongo` bị bỏ qua, trừ khi `REQUIRE_MONGO_TESTS=1`.
- Image: `docker build -t smartassign-dev-ai:local ai`; worker chạy cùng image với lệnh `python -m jobs.worker`.

Xử lý sự cố: job `failed` với `storage_not_found` thường do `MONGODB_DB` của `ai` khác database mà NestJS ghi GridFS; kiểm `MONGODB_DB` theo J3 của M1i.

## Trả lời câu hỏi (`POST /v1/answers/stream`)

Stream SSE các sự kiện `step`, `delta`, `final`, `memory`, `error` (hợp đồng `contracts/v1/answer-request.schema.json`, `answer-events.schema.json`; ví dụ `contracts/v1/examples/answer-stream.sse`). Chế độ `full_context`: nạp toàn bộ đề đang active vào prompt, model trả lời kèm khối `[[NGUON]]` cuối, `ai` kiểm trích dẫn bằng so khớp chuỗi và chặn khối code dài.

- `LLM_PROVIDER=fake` chạy toàn bộ luồng không cần key (câu trả lời tất định, trích câu của đơn vị trùng nhiều từ nhất); `FAKE_LLM_CHUNK_DELAY_MS` chỉnh nhịp stream.
- Chế độ `real` cần `GEMINI_API_KEY` và `GROQ_API_KEY` (route dự phòng mặc định của model phụ); `python -m app.llm_probe` thăm dò hai nhà cung cấp.
- Langfuse tuỳ chọn: thiếu `LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY` thì không trace và `traceId` là `null`.
- Lỗi trước khi stream trả JSON 4xx (`mode_not_supported`, `invalid_request`, `unauthorized`); lỗi sau đó là sự kiện `error` cuối luồng.
