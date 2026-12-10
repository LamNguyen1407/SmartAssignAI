# ADR 005 — Đánh giá chuẩn đầu ra bằng bằng chứng lai, giảng viên duyệt

Ngày: 2026-12-10 · Trạng thái: đề xuất

## Bối cảnh

Đề bài yêu cầu đối chiếu bài làm với chuẩn đầu ra và đưa gợi ý cải tiến. Nghiên cứu cho thấy LLM chấm điểm chỉ đồng thuận vừa phải với giảng viên, và khoảng một phần ba nhận xét của LLM về code sinh viên có lỗi. Mặt khác, đề bài tập lớn ở Bách Khoa có nhiều quy định máy kiểm tra được, và ba trong sáu chuẩn đầu ra của hai môn không đo được bằng chạy test.

## Lựa chọn

- Giảng viên khai báo tiêu chí; mỗi tiêu chí nối với chuẩn đầu ra và thuộc một loại bằng chứng: `tests`, `static`, hoặc `review`.
- Tín hiệu tất định chạy trước (quy định, biên dịch, test, bộ nhớ, phân tích tĩnh).
- LLM chỉ làm hai việc: giải thích bằng chứng tất định, và đọc code theo rubric cho tiêu chí `review`. Mọi nhận xét phải trích `file:dòng` và trích dẫn được kiểm tra có tồn tại.
- Bản đánh giá là bản nháp cho tới khi giảng viên duyệt; sinh viên chỉ thấy sau khi công bố.
- Chỗ giảng viên sửa được lưu cạnh giá trị của AI để đo độ đồng thuận.
- Không phát hiện bài do AI viết; không tự kết luận đạo văn.

## Hệ quả

- Giảng viên phải bỏ công khai báo tiêu chí và nhóm test cho mỗi bài tập lớn; hệ thống gợi ý từ đề để giảm công.
- Công cụ không cho điểm tổng kết và không thay hệ thống chấm chính thức.
- Chỉ số bảo vệ của giai đoạn 2 là độ đồng thuận với người chấm, cần một tập bài mẫu được chấm tay.
- Chế độ tự kiểm tra trước khi nộp dùng lại các bước tất định, chỉ với test công khai.
