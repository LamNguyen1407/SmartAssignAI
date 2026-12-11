# Đề mẫu `sample-ktlt-01`: Trạm sạc xe điện

- `spec.md` là đề bài tập lớn Kỹ thuật lập trình (C++: hàm, mảng, chuỗi, đọc tệp, không OOP), phiên bản `1.1`. Đề do nhóm tự viết, không chép câu chữ của đề thật nào, không có tên người. Ngày phát hành và hạn nộp trong đề là ngày giả định.
- Bản nháp `spec.md` được soạn với sự hỗ trợ của AI. Đề là căn cứ của mọi `referenceAnswer`, nên hai thành viên phải soát `spec.md` (nội dung, ví dụ, số liệu) giống như soát bộ câu hỏi ở dưới, trước khi chấm A0 và trước khi dùng số liệu trong báo cáo.
- Đề được dùng công khai cho CI, test tích hợp và demo ([bản thiết kế v2](../../../../docs/superpowers/specs/2026-12-10-smartassign-v2-design.md), mục 15). Ở M0 đề chỉ có bản Markdown; từ M1 có thêm `spec.pdf`, `spec.docx`, `spec.txt` cùng nội dung, sinh bằng `ai/scripts/export_sample_spec.py` và ghi mã băm của `spec.md` trong `exports.json`.
- Bộ câu hỏi chuẩn đi kèm: [`../../datasets/sample-v0.jsonl`](../../datasets/sample-v0.jsonl), 32 câu, `assignment = "sample-ktlt-01"`, `specVersion = "1.1"`, id `SAMPLE-001` đến `SAMPLE-032`. `sourceSections` ghi số mục của `spec.md`; `sourcePages` để rỗng vì đề mẫu chưa có bản PDF.
- Bộ câu hỏi v0 do AI soạn. Theo [kế hoạch đánh giá](../../../../docs/eval/plan.md) mục 2, hai thành viên phải soát lại từng câu và từng `referenceAnswer` với `spec.md` (mỗi câu một người viết, người kia kiểm tra) trước khi dùng số liệu của bộ này trong báo cáo.
- Sửa nội dung đề thì tăng `specVersion`, ghi vào mục "Lịch sử thay đổi" của đề, cập nhật các câu hỏi bị ảnh hưởng và sinh lại ba bản xuất (mục dưới).

## Sinh lại và kiểm các bản PDF, DOCX, TXT

Chạy từ gốc worktree (Docker qua Colima; `--rm` nên không để lại container). Font DejaVu Sans cho phép sao chép và phân phối ([giấy phép](https://dejavu-fonts.github.io/License.html)); việc nhúng font vào PDF trang này không nói rõ (chưa kiểm chứng). Khối code in bằng DejaVu Sans Mono khi mọi ký tự của dòng có glyph, không thì dùng DejaVu Sans (DejaVu Sans Mono thiếu một số chữ thường tiếng Việt).

```bash
docker context show   # phải in: colima
FONTS=/usr/share/fonts/truetype/dejavu
ARGS="--font $FONTS/DejaVuSans.ttf --mono-font $FONTS/DejaVuSansMono.ttf"
docker run --rm -v "$PWD":/w -w /w python:3.12-slim sh -c "apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && pip install reportlab==5.1.3 python-docx==1.2.0 'pypdf[crypto]==7.3.1' && python ai/scripts/export_sample_spec.py $ARGS && python ai/scripts/export_sample_spec.py --check $ARGS"
```

`--check` không ghi gì vào thư mục này: sinh vào thư mục tạm rồi so với bản đã commit (TXT theo từng byte; DOCX theo style và chữ của đoạn và ô bảng; PDF theo số trang và chữ từng trang; `exports.json` theo `sourceSha256` và `pdfPages`). Không so mã băm của PDF và DOCX vì thư viện ghi siêu dữ liệu thời gian vào file (chưa kiểm chứng ở reportlab 5.1.3 và python-docx 1.2.0).

Test `ai/tests/readers/test_sample_exports.py` báo lỗi nếu `exports.json` không khớp `spec.md` hiện tại.
