# ADR 008 — Giảng viên trong vòng lặp: FAQ là nguồn thứ hai của bot, `/v1` chỉ thêm

Ngày: 2026-12-23 · Trạng thái: chấp nhận (người điều phối duyệt theo uỷ quyền "auto approve" của chủ repo)

## Bối cảnh

Bot trả lời "đề không quy định" thì sinh viên phải hỏi giảng viên ở nơi khác, và người sau hỏi lại đúng câu đó. Spec mục 10 đặt giảng viên vào vòng lặp: câu hỏi được chuyển, câu trả lời thành FAQ, bot trích dẫn FAQ. Mục 9 đặt FAQ là một khối riêng trong prompt. Mục 7.1 để ngỏ cách nạp FAQ và gửi điểm phản hồi.

Hợp đồng `/v1` của M1 (K2, K3, K6 trong [chỉ mục M1](../superpowers/plans/2026-12-11-m1-index.md)) chỉ biết loại nạp `spec`. AI service không giữ trạng thái nghiệp vụ ([ADR 002](002-ai-service-khong-giu-trang-thai.md)), và mỗi trích dẫn phải kiểm chứng được tất định ([ADR 003](003-hai-che-do-tra-loi.md)).

## Lựa chọn

Mã Q và K theo [chỉ mục M3](../superpowers/plans/2026-12-11-m3-index.md) và [phụ lục hợp đồng](../superpowers/plans/2026-12-11-m3-contracts.md).

- **FAQ bất biến (Q2, K16).** Sửa là rút mục cũ rồi tạo mục mới; `documentId` gửi `ai-api` là `_id` của `FaqEntry`. `DELETE /v1/documents/{id}` là vĩnh viễn: id đã gỡ không bao giờ nạp lại được, kể cả khi lệnh nạp tới muộn.
- **FAQ dùng chung đường nạp với đề (Q3).** `POST /v1/ingestions` nhận thêm `kind: "faq"`. Mỗi mục là một trang `f<seq>` với văn bản "Hỏi: … Đáp: …".
- **FAQ là khối cố định trong prompt ở cả hai chế độ (Q5, K20)**, không qua truy xuất, có ngân sách riêng. Chỉ dẫn FAQ chỉ thêm khi có FAQ, nên prompt của bài không có FAQ giữ nguyên.
- **Trích dẫn `f<n>` chỉ đối chiếu với phần "Đáp" (Q4).** Câu hỏi là chữ của sinh viên, không phải quy định.
- **Thông báo chỉ trong ứng dụng (Q10).** Không gửi email, không đưa dữ liệu ra ngoài.
- **Phản hồi: MongoDB là nguồn sự thật (Q11, K19).** `POST /v1/feedback` chỉ nhận đúng hoặc sai; hợp đồng không có chỗ cho chữ sinh viên gõ.
- **So hai phiên bản đề trong job nạp bản mới (Q14, K17, K18).** Model phụ viết nháp tóm tắt; sinh viên chỉ thấy sau khi giảng viên xác nhận.
- Đã loại:
  - Truy xuất FAQ như chunk của đề: ngân sách 6.000 token đủ cho một bài, và một mục FAQ không được truy xuất sẽ làm bot lại nói "đề không quy định".
  - Sửa FAQ tại chỗ: khoá idempotent của job nạp là `documentId`, nên phải thêm cờ ép nạp lại, và một mục đã rút có thể sống lại.
  - Tự che dữ liệu cá nhân trong FAQ: làm mất địa chỉ liên hệ chính thức mà vẫn bỏ sót. Backend chỉ dò và hỏi lại giảng viên.

## Hệ quả

- `/v1` thêm một route (`POST /v1/feedback`), một loại request nạp, và vài field tuỳ chọn. Không field nào bị đổi tên, bỏ hay đổi kiểu.
- FAQ chiếm token ở cả hai chế độ. Vượt ngân sách thì mục cũ nhất bị bỏ khỏi prompt; `checks.faqUnitsOmitted` và log `faq_units_omitted` cho thấy điều đó.
- FAQ làm giảm ngân sách còn lại cho đề, nên một đề sát ngưỡng có thể chuyển sang `retrieval` khi có thêm FAQ.
- Mỗi phiên bản đề mới tốn một lời gọi model phụ. Lời gọi hỏng thì đề vẫn nạp xong, chỉ thiếu nháp.
- Langfuse chỉ nhận đúng hoặc sai; lý do sinh viên gõ ở lại MongoDB. SDK gửi nền, nên lỗi gửi điểm chỉ thấy trong log.
- `DELETE` xoá kết quả của cả job đã xong. Bên gọi không được dựa vào kết quả của một tài liệu đã gỡ.
- Model thật có làm theo chỉ dẫn FAQ hay không chưa được đo: xem bước 2 của [runbook M3](../eval/runbook-m3.md).
