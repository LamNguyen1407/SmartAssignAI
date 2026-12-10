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
