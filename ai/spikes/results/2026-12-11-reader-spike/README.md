# Spike chọn thư viện đọc PDF và DOCX (M1a Task 4)

Ngày chạy: 2026-12-11. Dữ liệu thô: [`report.json`](report.json). Script: [`../../reader_spike.py`](../../reader_spike.py).

## Phạm vi và giới hạn

- **Chưa có đề thật** (câu hỏi mở 2 của bản thiết kế v2): spike chạy trên đề mẫu bốn bản `ai/evaluation/fixtures/sample-spec/` (8 trang PDF, 26 đơn vị DOCX). Khi có 3 đề PDF thật, chạy lại theo [`ai/data/README.md`](../../../data/README.md).
- Python 3.14.7 (máy không có 3.12); CI chạy 3.12. Các thư viện được ghim đúng phiên bản của kế hoạch. Số thời gian và RSS chỉ để so sánh tương đối giữa các ứng viên trên cùng máy (macOS, arm64).
- Mỗi ứng viên chạy trong venv tạm ngoài repo; dung lượng cài là `du -sk site-packages` của venv trừ venv rỗng.
- Số đo độ phủ dùng `evaluation.coverage.measure_coverage` (câu, bảng, khối code; dấu danh sách đầu dòng không tính). Hàm này bỏ dòng phân cách bảng pipe (`|---|`) khỏi văn bản các đơn vị trước khi so; spike phát hiện thiếu bước đó (python-docx cho `table_rate = 0.0` vì dòng phân cách nằm giữa hàng tiêu đề và hàng dữ liệu) và đã sửa ở `coverage.py` kèm test.
- Hàm thích ứng của spike là bản thô (DOCX qua Markdown rồi `split_markdown`); `pdf.py`, `docx.py` của Task 5, 6 là bản đầy đủ và sẽ được đo lại ở Task 7.

## Chạy lại

Chạy từ gốc worktree; `S` là thư mục scratch ngoài repo. Mỗi ứng viên một venv, `venv-empty` là venv rỗng để trừ dung lượng.

```bash
python3 -m venv "$S/venv-empty"
python3 -m venv "$S/venv-pypdf" && "$S/venv-pypdf/bin/pip" install 'pypdf[crypto]==7.3.1'
# tương tự: python-docx==1.2.0, 'markitdown[docx]==0.1.10', docling==2.158.0
"$S/venv-pypdf/bin/python" ai/spikes/reader_spike.py --candidates pypdf \
  --site-packages-baseline "$S/venv-empty" \
  --fixtures ai/evaluation/fixtures/sample-spec --out ai/spikes/results/2026-12-11-reader-spike
```

## Số đo

Tiêu chí cứng: đúng số trang (PDF) hoặc đúng tập tiêu đề đánh số (DOCX), và `sentence_recall >= 0,98`.

| Định dạng | Ứng viên | Số trang / tiêu đề | `sentence_recall` | `table_rate` | `code_rate` | Thời gian (ms, trung vị 3 lần) | RSS cực đại (MB) | Dung lượng cài (KiB) | Qua tiêu chí cứng |
|---|---|---|---|---|---|---|---|---|---|
| PDF | `pypdf[crypto]` 7.3.1 | đúng (8) | 1,0000 | 1,0000 | 1,0000 | 23 | 43 | 18.444 | có |
| PDF | `docling` 2.158.0 | đúng (8) | 0,9474 | 0,3333 | 1,0000 | 2.547 | 1.330 | 1.482.540 | không |
| DOCX | `python-docx` 1.2.0 | đúng | 1,0000 | 1,0000 | 1,0000 | 43 | 53 | 24.232 | có |
| DOCX | `markitdown[docx]` 0.1.10 | đúng | 0,9335 | 0,6667 | 0,8750 | 138 | 149 | 160.736 | không |
| DOCX | `docling` 2.158.0 | đúng | 0,9391 | 1,0000 | 0,5000 | 187 | 396 | 1.482.540 | không |

Docling cần tải mô hình về lần chạy đầu (ngoài repo, ngoài số dung lượng cài ở trên). Câu mất của các ứng viên không qua: chữ trong dấu backtick và một số ô bảng bị đổi dạng (xem `missing_sample` trong `report.json`).

## Giấy phép (gói ứng viên và các gói kéo theo)

- `pypdf` 7.3.1: BSD-3-Clause. Extra `crypto` kéo `cryptography` 51.0.1 (Apache-2.0 OR BSD-3-Clause), `cffi` 2.1.1 (MIT-0), `pycparser` 3.12 (BSD-3-Clause); tổng dung lượng cài 18.444 KiB (dưới 18 MiB) gồm cả ba gói. Cần extra này để mở PDF mã hoá AES (spike ai-docs P3).
- `python-docx` 1.2.0: MIT; kéo `lxml` 6.2.1 (BSD-3-Clause), `typing_extensions` 4.16.0 (PSF-2.0).
- `markitdown` 0.1.10: MIT, kéo 20 gói (có `certifi` MPL-2.0, `onnxruntime`, `numpy`, `magika`).
- `docling` 2.158.0: kéo 106 gói (Apache-2.0, MIT, BSD, MPL-2.0 và các giấy phép tương thích); danh sách đầy đủ trong `report.json`.

Không có gói nào thuộc AGPL/GPL trong các ứng viên. PyMuPDF không được đo vì giấy phép AGPL-3.0 hoặc thương mại (Global Constraints của plan).

## Quyết định

Theo luật chọn A12 (qua hết tiêu chí cứng, ngang nhau thì chọn nhẹ hơn):

- **PDF: `pypdf[crypto]~=7.3.1`.** Là ứng viên duy nhất qua tiêu chí cứng, và nhẹ hơn docling gần 80 lần về dung lượng cài, hơn 100 lần về thời gian.
- **DOCX: `python-docx~=1.2.0`.** Là ứng viên duy nhất qua tiêu chí cứng và nhẹ nhất.

Lựa chọn trùng dự kiến, nên không dừng theo A12; không đổi dependency.

## Ngưỡng độ phủ

Theo A10: ngưỡng = số đo trừ 0,02, làm tròn xuống 2 chữ số; MD và TXT là 1,0 (không qua thư viện ngoài). Ghi ở [`ai/tests/readers/coverage_thresholds.json`](../../../tests/readers/coverage_thresholds.json): PDF và DOCX đều `0,98` cho cả ba số đo. Task 7 đo lại bằng `pdf.py` và `docx.py` thật.
