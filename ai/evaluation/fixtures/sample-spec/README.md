# Đề mẫu `sample-ktlt-01`: Trạm sạc xe điện

- `spec.md` là đề bài tập lớn Kỹ thuật lập trình (C++: hàm, mảng, chuỗi, đọc tệp, không OOP), phiên bản `1.1`. Đề do nhóm tự viết, không chép câu chữ của đề thật nào, không có tên người. Ngày phát hành và hạn nộp trong đề là ngày giả định.
- Bản nháp `spec.md` được soạn với sự hỗ trợ của AI. Đề là căn cứ của mọi `referenceAnswer`, nên hai thành viên phải soát `spec.md` (nội dung, ví dụ, số liệu) giống như soát bộ câu hỏi ở dưới, trước khi chấm A0 và trước khi dùng số liệu trong báo cáo.
- Đề được dùng công khai cho CI, test tích hợp và demo ([bản thiết kế v2](../../../../docs/superpowers/specs/2026-12-10-smartassign-v2-design.md), mục 15). Ở M0 đề chỉ có bản Markdown; bản PDF, DOCX, TXT sinh ở M1 cùng các bộ đọc.
- Bộ câu hỏi chuẩn đi kèm: [`../../datasets/sample-v0.jsonl`](../../datasets/sample-v0.jsonl), 32 câu, `assignment = "sample-ktlt-01"`, `specVersion = "1.1"`, id `SAMPLE-001` đến `SAMPLE-032`. `sourceSections` ghi số mục của `spec.md`; `sourcePages` để rỗng vì đề mẫu chưa có bản PDF.
- Bộ câu hỏi v0 do AI soạn. Theo [kế hoạch đánh giá](../../../../docs/eval/plan.md) mục 2, hai thành viên phải soát lại từng câu và từng `referenceAnswer` với `spec.md` (mỗi câu một người viết, người kia kiểm tra) trước khi dùng số liệu của bộ này trong báo cáo.
- Sửa nội dung đề thì tăng `specVersion`, ghi vào mục "Lịch sử thay đổi" của đề và cập nhật các câu hỏi bị ảnh hưởng.
