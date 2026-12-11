# `ai/data/`: đề thật

Repo là public: đề thật, bài làm của sinh viên và mọi dữ liệu có tên người hay mã số sinh viên không bao giờ được commit.

- Đề thật để ở `ai/data/private/` (git bỏ qua theo `ai/.gitignore`). Kiểm: `git check-ignore ai/data/private/x.pdf` phải in ra đường dẫn.
- Chỉ file kê khai `ai/data/manifest.json` được commit: mỗi đề một mục gồm tên file, `sha256` và nguồn (ví dụ "đề môn X, học kỳ Y, giảng viên cho phép dùng"), không chép nội dung đề.
- Mỗi đề thật là một thư mục `ai/data/private/<đề>/` có cùng cấu trúc với đề mẫu (`ai/evaluation/fixtures/sample-spec/`): `spec.md` (bản Markdown soạn tay để làm chuẩn), `spec.pdf` (và `spec.docx`, `spec.txt` nếu có), `exports.json` với `pdfPages` và `sourceSha256`.

## Chạy lại spike chọn thư viện đọc khi có đề thật

Spike hiện chạy trên đề mẫu vì chưa có đề thật (câu hỏi mở 2 của bản thiết kế v2). Khi có 3 đề PDF thật, chạy lại theo hướng dẫn ở `ai/spikes/results/2026-12-11-reader-spike/README.md` (tạo venv tạm ngoài repo cho từng ứng viên) với:

```bash
python ai/spikes/reader_spike.py --candidates pypdf --site-packages-baseline <venv-empty> \
  --fixtures ai/data/private/<đề> --out ai/data/private/<đề>/spike-result
```

Kết quả ghi vào `ai/data/private/` (không commit). Nếu số đo thấp hơn ngưỡng trong `ai/tests/readers/coverage_thresholds.json`, báo chủ repo trước khi đổi thư viện hay ngưỡng.
