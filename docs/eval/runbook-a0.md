# Runbook chạy A0 (baseline)

Dành cho chủ đồ án, làm tay một lần. A0 là hệ thống hiện tại (backend cũ) chạy bộ câu hỏi mẫu, làm mốc để so sánh với bản v2. Không dán giá trị secret vào chat, commit hay README kết quả; chỉ dùng tên biến.

**Thư mục làm việc.** Mọi lệnh chạy từ gốc repo. Lệnh cần vào thư mục con được bọc trong `( … )` để shell vẫn ở gốc repo sau lệnh đó. Dùng ba terminal: một cho backend (bước 3), một cho frontend (bước 3), một cho các lệnh còn lại.

## 0. Điều kiện trước khi chạy

- A0 đo trên `main`, sau khi PR của M0 đã merge. PR đó gồm bản vá `courseId` (hàm `courseFilter` trong `backend/src/modules/chat/chat.service.ts`): trước bản vá, truy xuất luôn trả rỗng và cache ngữ nghĩa không bao giờ trúng. Tag `v1-baseline` phải là một commit trên `main` (eval plan mục 3); commit trên nhánh có thể không còn trên `main` nếu PR được squash-merge.
- Đã cài dependency: `(cd backend && npm ci)`, `(cd frontend && npm ci)`, và venv của `ai/` theo `ai/README.md` (cài dạng `-e`, nên `ai/.venv/bin/python -m evaluation.a0_runner` chạy được từ gốc repo).
- Hai thành viên đã soát `spec.md` và bộ câu hỏi theo `ai/evaluation/fixtures/sample-spec/README.md`. Sau khi A0 đã chạy thì không sửa `sample-v0.jsonl` nữa: cần sửa câu hỏi thì lưu thành `sample-v1.jsonl` và chạy lại A0 trên tập đó.

## 1. Đổi secret đã lộ, tạo `backend/.env`

`GEMINI_API_KEY`, `MONGODB_URI` và `JWT_SECRET` đã nằm trong `env.txt` trên repo public từ commit `4c00105` (audit S1, `docs/discovery/01-codebase-audit.md:51`). Đổi hết, kể cả khi A0 chạy trên Mongo local:

1. Atlas: đổi mật khẩu (hoặc xoá) user DB có trong URI cũ, dù A0 không dùng cluster này; giới hạn Network Access chỉ còn IP cần thiết; xem log truy cập của cluster có kết nối lạ không (audit, `docs/discovery/01-codebase-audit.md:114`).
2. `JWT_SECRET`: đặt giá trị mới ở mọi nơi backend đang chạy (máy dev và mọi bản deploy, nếu có), không chỉ `backend/.env`. Nơi nào còn secret cũ thì ai cũng ký được token admin.
3. Gemini: tạo key mới trong đúng project Google cũ (hạn mức tính theo project; spec mục 18), gọi thử ngay ở bước 2, rồi thu hồi key cũ và kiểm tra key cũ không còn trong danh sách key của project.
4. Groq: tạo key mới trong console Groq, xoá key cũ và kiểm tra nó không còn trong danh sách.
5. Tạo file env, rồi điền giá trị bằng trình soạn thảo (không `cat` file ra màn hình):

```bash
cp backend/.env.example backend/.env
```

Bốn biến model (`GEMINI_MODEL_ANSWER`, `GEMINI_MODEL_LIGHT`, `GROQ_MODEL_LARGE`, `GROQ_MODEL_SMALL`) để trống thì backend dùng mặc định.

## 2. Gọi thử model, ghi hạn mức

```bash
(cd backend && node --env-file=.env -r ts-node/register -r tsconfig-paths/register scripts/probe-models.ts)
```

- Chép bảng kết quả (model yêu cầu, model thực sự phục vụ, độ trễ) vào `README.md` của thư mục kết quả (bước 7).
- Ghi hạn mức RPM/RPD/TPM của từng model từ trang rate limits trong AI Studio (Gemini) và trang limits của Groq. Số liệu lấy tay, không đoán.

## 3. Dựng hạ tầng, chạy backend và frontend

Làm theo `deploy/README.md` (Colima, `up -d --build`, chạy script search index, kiểm tra `READY`). Trong `backend/.env` đặt `MONGODB_URI`, `API_EMBEDDINGS`, `API_HANDLE_FILE` theo mục "Biến môi trường cho backend" của file đó.

Terminal backend. Backend phải chạy đúng mã đã commit; xoá log cũ trước lượt chạy đầu tiên của một thư mục kết quả mới:

Chỉ một lần, trước lượt chạy đầu tiên (không chạy lại khi khởi động lại backend, vì sẽ xoá log của các lần trước):

```bash
rm -f a0-backend.log
```

Khởi động backend (dán lại khối này mỗi lần backend phải khởi động lại):

```bash
git status --porcelain backend   # phải không in gì
(cd backend && npm run start:dev 2>&1 | tee -a ../a0-backend.log)
```

Log dùng ở bước 6. `a0-backend.log` nằm ở gốc repo, đã có trong `.gitignore`, không commit (log có câu hỏi, câu trả lời và thông tin tài khoản). `tee -a` giữ log của các lần backend phải khởi động lại. Cổng mặc định 3001 (`backend/src/main.ts:17`) trừ khi `PORT` được đặt.

Terminal frontend (cần cho bước 4; mặc định gọi backend ở `http://localhost:3001`, `frontend/src/config/axios.config.ts:5`):

```bash
(cd frontend && npm run dev)
```

## 4. Dữ liệu: tài khoản, môn học, đề mẫu

1. Tạo tài khoản qua trang đăng ký của frontend (hoặc `POST /auth/signup`). Ghi lại username/email và mật khẩu; chỉ dùng cho lượt chạy này.
2. Nâng lên admin bằng mongosh. Collection `users` (schema `User`, trường `role` có giá trị `admin`, `backend/src/model/schemas/user.schema.ts`; tên collection mongoose sinh ra là `users`, kiểm tra bằng `db.getCollectionNames()` nếu khác):

```bash
docker compose -f deploy/compose.dev.yml exec mongo \
  mongosh "mongodb://localhost:27017/<db>?directConnection=true" --quiet \
  --eval 'db.users.updateOne({ username: "<username>" }, { $set: { role: "admin" } })'
```

3. Đăng nhập dashboard bằng tài khoản admin, tạo **môn học mới** (để cache ngữ nghĩa trống), rồi tải `ai/evaluation/fixtures/sample-spec/spec.md` lên môn đó. Ghi lại `courseId`: đó là `_id` của môn, chuỗi hex 24 ký tự. Cột "Mã MH" trên dashboard là mã môn (`Course.id`), không phải `courseId`; dùng mã môn thì mọi câu A0 lỗi HTTP 500.

```bash
docker compose -f deploy/compose.dev.yml exec mongo \
  mongosh "mongodb://localhost:27017/<db>?directConnection=true" --quiet \
  --eval 'db.courses.find({}, { _id: 1, id: 1, name: 1 }).forEach((c) => print(c._id.toHexString(), c.id, c.name))'
```

4. Đợi xử lý xong (log backend không còn lỗi embed), rồi kiểm tra dữ liệu và search index. Kiểm tra này phải đạt trước bước 5, và chạy lại trước mỗi lần `run` sau khi stack đã `down`/`up` (search index mất sau `down`, `deploy/README.md`). Không thử bằng `POST /chat/question`: câu trả lời sẽ vào cache ngữ nghĩa của môn và làm sai A0.

```bash
docker compose -f deploy/compose.dev.yml exec mongo \
  mongosh "mongodb://localhost:27017/<db>?directConnection=true" --quiet --eval '
const id = ObjectId("<courseId>");
print("chunks", db.metadatas.countDocuments({ courseId: id }));
for (const c of ["metadatas", "cacheanswers"]) {
  db.getCollection(c).getSearchIndexes().forEach((i) => print(c, i.name, i.status));
}
const chunk = db.metadatas.findOne({ courseId: id });
const vector = db.metadatas.aggregate([{ $vectorSearch: {
  index: "vector_index", path: "embedding", queryVector: chunk.embedding,
  filter: { courseId: id }, numCandidates: 20, limit: 3 } }]).toArray();
const text = db.metadatas.aggregate([{ $search: { index: "full_text_search", compound: {
  must: [{ text: { query: "readSessions", path: ["text", "metadata.H3"] } }],
  filter: [{ equals: { path: "courseId", value: id } }] } } }, { $limit: 3 }]).toArray();
print("vector_hits", vector.length, "text_hits", text.length);
'
```

Đạt khi `chunks` lớn hơn 0, cả ba index (`vector_index`, `full_text_search`, `vector_cache`) ở trạng thái `READY`, `vector_hits` và `text_hits` lớn hơn 0. `chunks 0` nghĩa là tải đề chưa xong hoặc sai `courseId`. Index chưa `READY` thì đợi vài giây rồi chạy lại. Chép kết quả vào README kết quả (bước 7).

## 5. Chạy A0, chấm điểm, tổng hợp

Đặt `OUT` bằng ngày của lần chạy đầu tiên, điền tay (không dùng `$(date …)`), và dùng lại đúng giá trị này cho mọi lần chạy tiếp và cho `summarize`, kể cả ở terminal mới hay ngày khác. `OUT` rỗng thì lệnh báo lỗi.

```bash
export A0_IDENTIFIER='<username hoặc email>'
read -rs A0_PASSWORD && export A0_PASSWORD   # gõ mật khẩu, không hiện ra
OUT=docs/eval/results/<YYYY-MM-DD>-a0-sample
ai/.venv/bin/python -m evaluation.a0_runner run \
  --base-url http://localhost:3001 --course-id <courseId> \
  --dataset ai/evaluation/datasets/sample-v0.jsonl --out-dir "$OUT"
```

- Lượt chạy ghi từng câu vào `results.jsonl` ngay khi xong. Câu lỗi (503, quá thời gian, mất kết nối) được ghi lại và các câu sau vẫn chạy.
- Nếu phiên hết hạn (401/403) lệnh dừng ngay với thông báo.
- **Chạy tiếp** (sau lỗi, hết quota, hay sang ngày khác): chạy lại đúng lệnh `run` ở trên; lệnh bỏ qua câu đã xong và chạy lại câu lỗi. Trước đó kiểm tra:
  - `OUT` đúng giá trị của lần chạy đầu;
  - backend vẫn chạy cùng commit: `git rev-parse HEAD` như lần đầu và `git status --porcelain backend` không in gì;
  - nếu stack đã `down`/`up`: đã chạy lại script search index (`deploy/README.md`) và kiểm tra ở bước 4.4 đạt.
- Tổng hợp (chạy được bất cứ lúc nào):

```bash
ai/.venv/bin/python -m evaluation.a0_runner summarize \
  --dataset ai/evaluation/datasets/sample-v0.jsonl --out-dir "$OUT"
```

- **Chấm điểm** chỉ sau khi `summarize` báo `Câu lỗi: 0` và `Chưa chạy: 0 câu`. Không chấm dòng có câu trả lời `[LỖI] …`; câu lỗi mãi không qua thì để trống điểm và ghi lý do vào README kết quả.
- `grading.csv` mở được bằng Excel. Hai thành viên điền cột `score`: `0` (sai), `0,5` (đúng một phần), `1` (đúng) so với `referenceAnswer`. Lưu lại dạng CSV UTF-8, giữ nguyên dòng tiêu đề; file phân cách bằng dấu `;` (Excel ở vùng dùng dấu phẩy thập phân) vẫn đọc được. File thiếu cột `id` hoặc `score` thì `run` và `summarize` báo lỗi và không ghi đè.
- Chạy lại `run` giữ điểm của câu có câu trả lời không đổi. Câu có câu trả lời đổi (ví dụ câu lỗi đã chạy lại được) bị bỏ điểm cũ, và lệnh in ra id của các câu đó để chấm lại.

## 6. Lấy model thật từ log backend

```bash
grep llm_call a0-backend.log | sed -E 's/^.*(llm_call .*)$/\1/' | sort | uniq -c
```

Mỗi dòng có dạng `llm_call role=<role> requested=<id> served=<id|unknown>`. Chép bảng đếm vào `README.md` kết quả. Các dòng `role=classify`, `role=rewrite`, `role=summary` có `requested` là model Gemini là lời gọi dự phòng sau khi Groq lỗi; ghi riêng số lời gọi dự phòng của từng role.

## 7. Commit kết quả

Thư mục `docs/eval/results/<YYYY-MM-DD>-a0-sample/` gồm `results.jsonl`, `grading.csv`, `summary.md` và `README.md` ghi:

- commit đo (`git rev-parse HEAD` của mã backend đã chạy, một commit trên `main` có bản vá `courseId`) và ngày chạy
- điều kiện đo (quyết định của chủ đồ án, bản thiết kế mục 6.3): MongoDB Atlas cục bộ `mongodb/mongodb-atlas-local:8.0.4`, không phải cluster Atlas; ba search index dựng lại theo code (`deploy/mongo/search-indexes.js`) với giả định `similarity: "cosine"`, 384 chiều, `courseId` kiểu `objectId`, chưa đối chiếu với index thật
- A0 có bản vá `courseId` (backend lọc `$vectorSearch` và `$search` bằng ObjectId), ghi sha của commit vá; kết quả kiểm tra ở bước 4.4 (`chunks`, trạng thái index, `vector_hits`, `text_hits`)
- model yêu cầu và model thật (bước 6), số lời gọi dự phòng Groq sang Gemini, bảng probe (bước 2)
- model embedding: `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` (`test.py:13`, service `embed`)
- tham số gọi model của bản cũ: temperature 0.1 ở `cache_check`, `summary`, `classify` và `rewrite` qua Groq; mặc định của nhà cung cấp ở `rewrite` dự phòng qua Gemini, `reasoning` và `answer` (`backend/src/modules/chat/chat.service.ts`). A0 không chạy ở nhiệt độ 0 như eval plan mục 5 yêu cầu cho v2
- hạn mức RPM/RPD/TPM từng model (bước 2)
- đề (`sample-ktlt-01`, specVersion `1.1`), tập câu hỏi (`sample-v0.jsonl`) và mã băm của nó (`shasum -a 256 ai/evaluation/datasets/sample-v0.jsonl`)
- cách chấm: hai thành viên chấm tay theo thang 0 / 0,5 / 1 so với `referenceAnswer` (ai chấm câu nào, có chấm chéo không); các câu để trống điểm và lý do

Repo merge bằng PR, nên commit kết quả trên một nhánh mới từ `main`:

```bash
git switch -c eval/a0-baseline
git add docs/eval/results/<YYYY-MM-DD>-a0-sample
git commit -m "docs(eval): record A0 baseline on the sample assignment"
```

## 8. Gắn tag

Tag commit đo (commit `main` đã chạy ở bước 3), không phải commit kết quả. Kiểm tra commit đó nằm trên `main` trước khi tag:

```bash
git merge-base --is-ancestor <commit đo> origin/main && git tag v1-baseline <commit đo>
```

Chỉ tag, chưa push khi chưa cần; mở PR cho nhánh kết quả và xác nhận CI xanh là việc làm tay sau đó.
