# Runbook chạy A0 (baseline)

Dành cho chủ đồ án, làm tay một lần. A0 là hệ thống hiện tại (backend cũ) chạy bộ câu hỏi mẫu, làm mốc để so sánh với bản v2. Mọi lệnh chạy từ gốc repo. Không dán giá trị secret vào chat, commit hay README kết quả; chỉ dùng tên biến.

## 1. Đổi secret đã lộ, tạo `backend/.env`

1. Đổi bốn giá trị: `GEMINI_API_KEY`, `GROQ_API_KEY`, `MONGODB_URI` (đổi mật khẩu user DB nếu dùng Atlas; bước 3 sẽ trỏ sang Mongo local), `JWT_SECRET`.
   - Gemini: tạo key mới trong đúng project Google cũ (hạn mức tính theo project; spec mục 18), rồi gọi thử ngay ở bước 2. Thu hồi key cũ sau khi key mới chạy được.
   - Groq: tạo key mới trong console Groq, xoá key cũ.
2. Tạo file env, rồi điền giá trị bằng trình soạn thảo (không `cat` file ra màn hình):

```bash
cp backend/.env.example backend/.env
```

Bốn biến model (`GEMINI_MODEL_ANSWER`, `GEMINI_MODEL_LIGHT`, `GROQ_MODEL_LARGE`, `GROQ_MODEL_SMALL`) để trống thì backend dùng mặc định.

## 2. Gọi thử model, ghi hạn mức

```bash
cd backend && node --env-file=.env -r ts-node/register -r tsconfig-paths/register scripts/probe-models.ts
```

- Chép bảng kết quả (model yêu cầu, model thực sự phục vụ, độ trễ) vào `README.md` của thư mục kết quả (bước 7).
- Ghi hạn mức RPM/RPD/TPM của từng model từ trang rate limits trong AI Studio (Gemini) và trang limits của Groq. Số liệu lấy tay, không đoán.

## 3. Dựng hạ tầng

Làm theo `deploy/README.md` (Colima, `up -d --build`, chạy script search index, kiểm tra `READY`). Trong `backend/.env` đặt `MONGODB_URI`, `API_EMBEDDINGS`, `API_HANDLE_FILE` theo mục "Biến môi trường cho backend" của file đó. Lưu ý mục "Kiểm tra khi có dữ liệu thật" về `courseId` kiểu chuỗi.

Chạy backend:

```bash
cd backend && npm run start:dev 2>&1 | tee ../a0-backend.log
```

(Log dùng ở bước 6; `a0-backend.log` không commit.) Cổng mặc định 3001 (`backend/src/main.ts:17`) trừ khi `PORT` được đặt.

## 4. Dữ liệu: tài khoản, môn học, đề mẫu

1. Tạo tài khoản qua trang đăng ký của frontend (hoặc `POST /auth/signup`). Ghi lại username/email và mật khẩu; chỉ dùng cho lượt chạy này.
2. Nâng lên admin bằng mongosh. Collection `users` (schema `User`, trường `role` có giá trị `admin`, `backend/src/model/schemas/user.schema.ts`; tên collection mongoose sinh ra là `users`, kiểm tra bằng `db.getCollectionNames()` nếu khác):

```bash
docker compose -f deploy/compose.dev.yml exec mongo \
  mongosh "mongodb://localhost:27017/<db>?directConnection=true" --quiet \
  --eval 'db.users.updateOne({ username: "<username>" }, { $set: { role: "admin" } })'
```

3. Đăng nhập dashboard bằng tài khoản admin, tạo **môn học mới** (để cache ngữ nghĩa trống), rồi tải `ai/evaluation/fixtures/sample-spec/spec.md` lên môn đó. Ghi lại `courseId` của môn (xem trong dashboard hoặc `db.courses.find({}, {name: 1})`).
4. Đợi xử lý xong (log backend không còn lỗi embed). Nếu truy vấn trả rỗng, xem mục kiểm tra `courseId` ở `deploy/README.md`.

## 5. Chạy A0, chấm điểm, tổng hợp

```bash
cd ai
export A0_IDENTIFIER='<username hoặc email>'
read -rs A0_PASSWORD && export A0_PASSWORD   # gõ mật khẩu, không hiện ra
OUT=../docs/eval/results/$(date +%F)-a0-sample
.venv/bin/python -m evaluation.a0_runner run \
  --base-url http://localhost:3001 --course-id <courseId> \
  --dataset evaluation/datasets/sample-v0.jsonl --out-dir "$OUT"
```

- Lượt chạy ghi từng câu vào `results.jsonl` ngay khi xong. Câu lỗi (503, quá thời gian, mất kết nối) được ghi lại và các câu sau vẫn chạy. Chạy lại đúng lệnh trên để bỏ qua câu đã xong và thử lại câu lỗi.
- Nếu phiên hết hạn (401/403) lệnh dừng ngay với thông báo; chạy lại là tiếp tục từ chỗ dừng.
- `grading.csv` mở được bằng Excel. Hai thành viên điền cột `score`: `0` (sai), `0,5` (đúng một phần), `1` (đúng) so với `referenceAnswer`. Chạy lại `run` giữ nguyên điểm đã điền.
- Tổng hợp:

```bash
.venv/bin/python -m evaluation.a0_runner summarize \
  --dataset evaluation/datasets/sample-v0.jsonl --out-dir "$OUT"
```

## 6. Lấy model thật từ log backend

```bash
grep llm_call a0-backend.log | sed -E 's/^.*(llm_call .*)$/\1/' | sort | uniq -c
```

Mỗi dòng có dạng `llm_call role=<role> requested=<id> served=<id|unknown>`. Chép bảng đếm vào `README.md` kết quả.

## 7. Commit kết quả

Thư mục `docs/eval/results/<YYYY-MM-DD>-a0-sample/` gồm `results.jsonl`, `grading.csv`, `summary.md` và `README.md` ghi:

- commit đo (`git rev-parse HEAD` của mã backend đã chạy) và ngày chạy
- model yêu cầu và model thật (bước 6), bảng probe (bước 2)
- hạn mức RPM/RPD/TPM từng model (bước 2)
- đề (`sample-ktlt-01`, specVersion `1.1`) và tập câu hỏi (`sample-v0.jsonl`)

```bash
git add docs/eval/results/<YYYY-MM-DD>-a0-sample
git commit -m "docs(eval): record A0 baseline on the sample assignment"
```

## 8. Gắn tag

```bash
git tag v1-baseline <commit đo>
```

Chỉ tag, chưa push khi chưa cần; mở PR và xác nhận CI xanh là việc làm tay sau đó.
