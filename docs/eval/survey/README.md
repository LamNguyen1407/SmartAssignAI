# Khảo sát người dùng

Theo mục 7 của [kế hoạch đánh giá](../plan.md): khoảng 15 sinh viên trả lời thang SUS và vài câu mở, ít nhất một giảng viên hoặc trợ giảng được phỏng vấn. Tài liệu kèm: [mười câu SUS](sus-vi.md), [câu hỏi phỏng vấn](interview-guide.md).

Các câu chữ ở mục 2 là **bản nháp**. Chưa có duyệt của chủ repo thì không mời ai.

## 1. Điều kiện

- [ ] VM công khai đã mở và `public_gate.py` thoát 0 (chủ repo). Dựng VM: [`docs/deploy/vm.md`](../../deploy/vm.md). Kiểm lại ngay trước ngày khảo sát, với `SMOKE_IDENTIFIER`, `SMOKE_PASSWORD` của tài khoản kiểm đặt trong shell: `cd ai && .venv/bin/python scripts/public_gate.py --base https://<host>/api`
- [ ] Lời đồng ý dùng LLM đã duyệt: **Pending owner (O7)**
- [ ] Thông báo quyền riêng tư và câu chữ về dữ liệu còn giữ đã duyệt: **Pending owner (O8)**
- [ ] Trên **đúng bản đang mở**, xoá dữ liệu chạy được: tạo một tài khoản thử, đồng ý, hỏi một câu, chọn "Xoá tài khoản và dữ liệu của tôi" (`DELETE /me/data`), đăng nhập lại phải thất bại
- [ ] Đối tượng, ngày và người mời đã chọn: **Pending owner (O6)**

**Phương án thay thế, chỉ khi chủ repo chọn ở O6:** buổi có người trông trên laptop của nhóm, mỗi lượt một sinh viên. Điều kiện đầu (VM) khi đó không áp dụng, bốn điều kiện còn lại vẫn áp dụng. Dựng stack và seed như mục 1 của [kịch bản demo](../../demo/script.md) nhưng thay database bằng `MONGODB_DB=smartassign_survey_demo` ở **mọi** lệnh. Sinh viên dùng tài khoản thử do nhóm tạo sẵn (`khao-sat-01@example.invalid`…), không nhập tên hay email thật. Xong buổi, dừng stack rồi xoá đúng database đó; không hoàn tác được:

```bash
ai/.venv/bin/python -c "from pymongo import MongoClient; MongoClient('mongodb://127.0.0.1:27017/?directConnection=true').drop_database('smartassign_survey_demo')"
```

## 2. Câu chữ (bản nháp, chờ chủ repo)

Đối chiếu với Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 trước khi duyệt (chưa kiểm chứng).

**Đồng ý tham gia, ở đầu biểu mẫu. Pending owner (O7):**

> Bạn được mời dùng thử SmartAssignAI và trả lời khảo sát cho đồ án tốt nghiệp của nhóm. Việc tham gia là tự nguyện, không ảnh hưởng tới điểm hay môn học nào; bạn dừng lúc nào cũng được. Khảo sát không hỏi họ tên, mã số sinh viên hay email. Vì câu trả lời không gắn với bạn, nhóm không tìm lại để xoá riêng sau khi bạn đã gửi. Bấm "Tiếp" nghĩa là bạn đồng ý tham gia.

**Đồng ý gửi dữ liệu cho nhà cung cấp LLM. Pending owner (O7):** dùng đúng lời trong ứng dụng, `LLM_CONSENT_VI` bản 3 ở `frontend/src/const/llmConsent.ts`. Không viết bản khác cho khảo sát.

**Thông báo quyền riêng tư. Pending owner (O8):**

> - Biểu mẫu chạy trên Google Forms, nên Google xử lý câu trả lời bạn gửi. Nhóm tắt thu thập email.
> - Trong ứng dụng, hệ thống lưu tài khoản, câu hỏi, câu trả lời và bài bạn nộp. Đừng ghi họ tên, mã số sinh viên hay thông tin cá nhân khác vào câu hỏi, bài nộp hoặc câu trả lời khảo sát.
> - Bạn xoá được tài khoản và dữ liệu trong ứng dụng bằng "Xoá tài khoản và dữ liệu của tôi" ở menu tài khoản. Hộp xác nhận liệt kê phần còn giữ.
> - Chỉ nhóm đọc câu trả lời gốc. Báo cáo công khai chỉ có số tổng hợp và ý kiến đã tóm lược.
> - Nhóm xoá file câu trả lời gốc vào ngày [chủ repo điền].

Phần "còn giữ" lấy từ `ERASURE_NOTICE` ở `frontend/src/const/erasure-notice.ts`, cũng **Pending owner (O8)**.

## 3. Tạo Google Form

1. Trong phần cài đặt, **tắt thu thập email**. Không bật "giới hạn 1 câu trả lời" và không thêm câu tải tệp lên: cả hai bắt người trả lời đăng nhập Google (chưa kiểm chứng).
2. Mở đầu bằng hai đoạn đồng ý tham gia và quyền riêng tư đã duyệt ở mục 2.
3. Mười câu SUS theo [`sus-vi.md`](sus-vi.md): kiểu thang tuyến tính 1–5, bắt buộc. **Tiêu đề câu chỉ là `Q1`…`Q10`, câu chữ đặt ở phần mô tả**, vì tiêu đề thành tên cột trong CSV.
4. Ba câu mở, không bắt buộc: "Câu trả lời của bot có giúp bạn hiểu đề không? Ví dụ?"; "Bạn có mở trích dẫn để kiểm lại không? Vì sao?"; "Có lần nào bot trả lời sai không? Sai ở đâu?"
5. Không hỏi họ tên, mã số sinh viên, lớp, số điện thoại.
6. Tự trả lời thử một lần, tải CSV, chạy lệnh ở mục 5 vào một thư mục tạm, rồi xoá câu trả lời thử.

## 4. Buổi dùng thử

Mỗi sinh viên khoảng 20 phút: đọc lời đồng ý trong ứng dụng, hỏi ba câu về đề demo và mở ít nhất một trích dẫn, tự kiểm tra một bài mẫu do nhóm đưa, rồi điền biểu mẫu. Không đưa bài làm thật của mình vào. Người của nhóm chỉ giúp khi bị kẹt hẳn, và ghi lại chỗ kẹt.

Giảng viên, trợ giảng: theo [`interview-guide.md`](interview-guide.md).

## 5. Tính và công bố

Tải CSV về `ai/data/private/` (git bỏ qua), rồi từ `ai/` (đã cài `pip install -e ".[dev,eval]"`):

```bash
.venv/bin/python -m evaluation.survey --csv data/private/<file>.csv --columns Q1,Q2,Q3,Q4,Q5,Q6,Q7,Q8,Q9,Q10 --out ../docs/eval/results/<ngày>-survey
```

Lệnh chỉ đọc mười cột đó và chỉ ghi số gộp vào `summary.md`. Chạy lại thì file bị ghi đè, nên thêm hai giới hạn sau vào cuối `summary.md` **sau** lần chạy cuối:

- Mẫu thuận tiện: người trả lời phần lớn quen nhóm, nên điểm có thể cao hơn thực tế và không đại diện cho sinh viên nói chung.
- Chỉ có `<n>` giảng viên được phỏng vấn; với một người thì người đó có thể bị nhận ra dù không ghi tên.

Ghi thêm: bản SUS tiếng Việt chưa kiểm định; ngày khảo sát; commit đang chạy; khảo sát trên VM hay trên laptop.

Chỉ commit `summary.md`, khi chủ repo đồng ý (O5). CSV, ý kiến nguyên văn và ghi chép phỏng vấn không bao giờ vào git: repo công khai.

Không tổ chức được khảo sát thì ghi đó là hạn chế trong luận văn, không thay bằng số tự điền.
