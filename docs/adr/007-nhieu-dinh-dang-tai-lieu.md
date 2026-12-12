# ADR 007 — Nhiều định dạng tài liệu: mỗi định dạng một bộ đọc, cùng trả về đơn vị định vị

Ngày: 2026-12-11 · Trạng thái: chấp nhận (chủ repo duyệt 2026-12-13)

## Bối cảnh

Bản cũ chỉ nhận `.md` do giảng viên tự chuyển tay (`frontend/src/components/dashboard/course/FormAddFile.tsx:226-234`); service Python giải mã mọi file thành UTF-8 (`test.py:20`). Số dòng ở đoạn này là của commit `ac003ca`. Bản thiết kế v2 thêm PDF để trích dẫn được tới trang. Chủ đồ án yêu cầu nhận nhiều định dạng tài liệu. Ràng buộc từ ADR 003: trích dẫn được kiểm chứng tất định, nên văn bản của đúng chỗ được trích phải nằm ở server.

## Lựa chọn

- File đề chính nhận bốn định dạng: PDF có lớp chữ, DOCX, MD, TXT. Chủ đồ án đã xác nhận danh sách này là đủ (2026-12-11).
- Mỗi định dạng một bộ đọc. Mọi bộ đọc trả về danh sách **đơn vị định vị**: `ref`, `page` (chỉ PDF), `sectionPath`, `text` dạng Markdown. Đơn vị là trang với PDF, là mục với ba định dạng còn lại.
- Model trích dẫn bằng `ref`. "Số trang" trong ADR 003 là trường hợp riêng của `ref`.
- NestJS kiểm tra đuôi và nội dung file lúc tải lên, ghi `DocumentFile.format`; `ai-worker` chọn bộ đọc theo field đó.
- Không OCR; không PPTX, XLSX, HTML; không index file khung hay tài liệu phụ.
- Đã loại:
  - Chuyển mọi file về PDF: số trang sinh ra lúc chuyển không khớp bản giảng viên phát, và mất tiêu đề có sẵn của DOCX và MD.
  - Chuyển mọi file về một file Markdown rồi tách theo tiêu đề như bản cũ: PDF mất số trang, tức mất trích dẫn tới trang.
  - Gửi thẳng file cho model đọc: server không còn văn bản từng trang để kiểm chứng trích dẫn.

## Hệ quả

- Thêm một định dạng là thêm một bộ đọc và test của nó; các bước sau bộ đọc không đổi.
- Độ mịn của trích dẫn khác nhau theo định dạng: PDF tới trang, DOCX/MD/TXT tới mục, tài liệu không có tiêu đề thì tới khối đoạn văn. Giao diện và luận văn phải nói rõ điều này.
- Bộ câu hỏi chuẩn ghi vị trí nguồn bằng `sourceSections` (số mục, vd `3.1`); `sourcePages` chỉ có với đề PDF (`docs/eval/plan.md`).
- Đề mẫu phải có đủ bốn bản cùng nội dung, sinh từ một nguồn Markdown, để test bộ đọc và đo độ phủ văn bản.
- Thư viện đọc đã chốt bằng spike ngày 2026-12-11: `pypdf[crypto]` cho PDF, `python-docx` cho DOCX (`ai/spikes/results/2026-12-11-reader-spike/README.md`; phiên bản ghim ở `ai/pyproject.toml:11-12`).
