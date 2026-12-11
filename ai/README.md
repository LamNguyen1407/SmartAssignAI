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
