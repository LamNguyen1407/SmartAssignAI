# Runbook chạy A0 (baseline)

Dành cho chủ đồ án, làm tay một lần. A0 là hệ thống hiện tại (backend cũ) chạy bộ câu hỏi mẫu, làm mốc để so sánh với bản v2. Không dán giá trị secret vào chat, commit hay README kết quả; chỉ dùng tên biến.

Các bước 0–8 dưới đây áp dụng cho code tại tag `v1-baseline` (backend cũ, `test.py`, service `embed`, search index cũ). M1 đã gỡ những phần đó khỏi nhánh chính, nên sau M1 chạy lại A0 theo mục "Chạy lại A0 sau M1" ở cuối file.

**Lần đo đầu sau khi M1 đã ở `main`.** M1 lên `main` (2026-12-12) trước khi A0 được đo, nên lần đo đầu không chạy trên `main`: backend, frontend và compose dev chạy trong một worktree tách rời tại `399d4c2` (đỉnh M0, đã có bản vá `courseId` `83a37d0`; `git worktree add --detach ../smartassign-a0 399d4c2`), và các bước 1–6 làm trong worktree đó, trừ lệnh `a0_runner`. Khoá stack như mục "Chạy lại A0 sau M1" bước 5 và dùng database riêng `smartassign_a0_<YYYYMMDD>` như bước 6 của mục đó. Kết quả ghi thẳng vào working tree của `main`: lệnh `a0_runner` ở bước 5 chạy từ gốc `main` bằng `ai/.venv` của `main`, vì `ai/evaluation/a0_runner.py`, `dataset.py`, `report.py` và `ai/evaluation/datasets/sample-v0.jsonl` giống hệt `399d4c2`. Bước 8 gắn tag `v1-baseline` vào `399d4c2`. README kết quả phải có dòng `datasetSha256: <hex>` (bước 7).

**Thư mục làm việc.** Mọi lệnh chạy từ gốc repo. Lệnh cần vào thư mục con được bọc trong `( … )` để shell vẫn ở gốc repo sau lệnh đó. Dùng ba terminal: một cho backend (bước 3), một cho frontend (bước 3), một cho các lệnh còn lại.

## 0. Điều kiện trước khi chạy

- A0 đo trên `main`, sau khi PR của M0 đã merge. PR đó gồm bản vá `courseId` (hàm `courseFilter` trong `backend/src/modules/chat/chat.service.ts`): trước bản vá, truy xuất luôn trả rỗng và cache ngữ nghĩa không bao giờ trúng. Tag `v1-baseline` phải là một commit trên `main` (eval plan mục 3); commit trên nhánh có thể không còn trên `main` nếu PR được squash-merge.
- Đã cài dependency: `(cd backend && npm ci)`, `(cd frontend && npm ci)`, và venv của `ai/` theo `ai/README.md` (cài dạng `-e`, nên `ai/.venv/bin/python -m evaluation.a0_runner` chạy được từ gốc repo).
- Hai thành viên đã soát `spec.md` và bộ câu hỏi theo `ai/evaluation/fixtures/sample-spec/README.md`. Sau khi A0 đã chạy thì không sửa `sample-v0.jsonl` nữa: cần sửa câu hỏi thì lưu thành `sample-v1.jsonl` và chạy lại A0 trên tập đó.

## 1. Đổi secret đã lộ, tạo `backend/.env`

`GEMINI_API_KEY`, `MONGODB_URI` và `JWT_SECRET` đã nằm trong `env.txt` trên repo public từ commit `4c00105` (audit S1, `docs/discovery/01-codebase-audit.md:51`). Lịch sử public còn hai secret ghi cứng trong code: URI MongoDB có user và mật khẩu ở `backend/src/app.module.ts` (commit `d9f29ab`..`b2ec4aa`), và tài khoản SMTP Ethereal ở `backend/src/modules/email/email.service.ts` (`70c3f50`..`bf4e9d5`; Ethereal là SMTP giả nên rủi ro thấp: bỏ tài khoản cũ, không dùng lại). Đổi hết, kể cả khi A0 chạy trên Mongo local; ý 1 áp cho user DB của cả hai URI:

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

Ghi chú tại `399d4c2`: schema `Metadata` khai `courseId` là `type: mongoose.Types.ObjectId` (`backend/src/model/schemas/metadata.schema.ts:11-12`) nhưng `@Prop` của `@nestjs/mongoose` 11.0.3 trên Mongoose 8.18.2 dựng path này thành `Mixed`, nên lúc tải đề chunk lưu `courseId` dạng chuỗi, trong khi bộ lọc của `83a37d0` (và kiểm tra trên) dùng ObjectId: kiểm tra báo `chunks 0`. Sau khi tải đề, đổi `courseId` của chunk sang ObjectId bằng mongosh trên database đang đo, `db.metadatas.updateMany({courseId: "<courseId>"}, [{$set: {courseId: {$toObjectId: "$courseId"}}}])`, đợi search index đồng bộ rồi chạy lại kiểm tra này.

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
- đề (`sample-ktlt-01`, specVersion `1.1`), tập câu hỏi (`sample-v0.jsonl`) và mã băm của nó trên một dòng đúng dạng `datasetSha256: <hex>`, `<hex>` lấy từ `shasum -a 256 ai/evaluation/datasets/sample-v0.jsonl | cut -d' ' -f1` (`evaluation.acceptance` đọc dòng này)
- cách chấm: hai thành viên chấm tay theo thang 0 / 0,5 / 1 so với `referenceAnswer` (ai chấm câu nào, có chấm chéo không); các câu để trống điểm và lý do

Kết quả đo commit thẳng trên `main` (chủ repo chọn 2026-12-12/13), từ working tree của `main`:

```bash
git add -- docs/eval/results/<YYYY-MM-DD>-a0-sample && git commit -m "docs(eval): record A0 baseline on the sample assignment" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- docs/eval/results/<YYYY-MM-DD>-a0-sample
```

## 8. Gắn tag

Tag commit đo (commit `main` đã chạy ở bước 3), không phải commit kết quả. Kiểm tra commit đó nằm trên `main` trước khi tag:

```bash
git merge-base --is-ancestor <commit đo> origin/main && git tag v1-baseline <commit đo>
```

Chỉ tag, chưa push khi chưa cần; đẩy `main` và tag khi chủ repo bảo, rồi xác nhận CI xanh.

## Chạy lại A0 sau M1

M1 xoá `test.py`, service `embed`, `deploy/mongo/search-indexes.js` và route chat cũ khỏi nhánh chính; bản cũ còn đủ ở tag `v1-baseline`. Chạy lại A0 (ví dụ khi bộ câu hỏi đổi, `docs/eval/runbook-m1.md` bước 10) trong một worktree tại tag, dùng compose dev **của tag** trong cùng project `smartassign-dev` (cùng volume dữ liệu, database riêng). Mọi lệnh chạy từ gốc worktree ghi ở từng bước.

1. **Kiểm nhanh, không chạy gì** (worktree hiện tại):

   ```bash
   git rev-parse -q --verify 'v1-baseline^{commit}'
   git merge-base --is-ancestor 'v1-baseline^{commit}' origin/main; echo $?
   git show v1-baseline:deploy/compose.dev.yml | grep -n "mongodb-atlas-local:8.0.4\|embed:"
   git show v1-baseline:deploy/mongo/search-indexes.js | head -1
   git show v1-baseline:test.py | head -1
   ```

   Lệnh đầu không in gì thì A0 chưa đo: dừng, báo chủ repo (tiêu chí xong của M1 cần A0, chỉ mục M1 đầu vào O2). Lệnh thứ hai phải in `0` (tag nằm trên commit của `main`, bước 8). Ba lệnh cuối đều phải in kết quả.
2. Dừng backend/frontend dev đang chạy trên cổng 3000/3001 (tiến trình của chính mình), rồi dừng hai service AI của nhánh hiện tại:

   ```bash
   docker compose -f deploy/compose.dev.yml stop ai-api ai-worker
   ```

3. Tạo worktree tại tag (HEAD tách rời):

   ```bash
   git worktree add ../smartassign-a0 v1-baseline
   ```

   Trong `../smartassign-a0` **chỉ làm bước 1.5** của runbook tag: `cp backend/.env.example backend/.env`, rồi điền bằng trình soạn thảo với key **đang dùng** (không `cat`, không in giá trị). **Không** làm bước 1.1–1.4 (đổi mật khẩu Atlas, `JWT_SECRET`, key Gemini/Groq): secret đã đổi ở lần đo A0 đầu, đổi lại sẽ thu hồi key mà M1 đang dùng. Cài dependency cho `backend/`, `frontend/` (`npm ci`) và venv `ai/` theo `ai/README.md` của tag (cần mạng: hỏi chủ repo trước).
4. Bước 2 của runbook tag (`probe-models.ts`) gọi mỗi model một lần và tốn quota trong ngày: chỉ chạy khi cần ghi lại "model thực sự phục vụ" cho lần chạy lại; không thì chép bảng probe từ README A0 cũ và ghi rõ là chép.
5. Trong `../smartassign-a0`: `docker context show` phải in `colima`; xem RAM còn trống bằng `docker stats --no-stream` (`embed` cần thêm khoảng 0,75 GiB). Làm bước 3 của runbook tag: `docker compose -f deploy/compose.dev.yml up -d --build --wait`. Cùng project `smartassign-dev`, nên `mongo` được tạo lại với cấu hình của tag, volume dữ liệu giữ nguyên, còn `ai-api`/`ai-worker` thành container mồ côi đã dừng (compose cảnh báo; **không** dùng `--remove-orphans` ở bước này). Dựng lại ba search index cũ bằng `deploy/mongo/search-indexes.js` **của tag**, theo mục "Tạo search index" trong `deploy/README.md` của tag, đợi `READY`.

   **Khoá stack từ đây tới hết bước 6** (lần chạy lại có thể kéo dài nhiều giờ, nhiều ngày; báo cả mọi phiên, mọi agent đang làm M1): từ worktree M1 không chạy `docker compose -f deploy/compose.dev.yml up …` hay `down` nào, kể cả `up -d --wait mongo` của mục Verify trong `CLAUDE.md` và các lệnh `up` trong `deploy/README.md`, `docs/eval/runbook-m1.md`; không chạy test cần Mongo (`MONGODB_TEST_URI`, `REQUIRE_MONGO_TESTS=1`) của `ai/`, `backend/`, cũng không chạy e2e. Hai lý do:

   - Cùng project `smartassign-dev`, nên `up` từ worktree M1 tạo lại `mongo` theo cấu hình M1, và ba search index cũ mất theo container (index nằm trong container, không trong volume: `deploy/README.md` của tag). `$vectorSearch` và `$search` trên index không tồn tại trả 0 kết quả, không báo lỗi (đã thử trên `mongodb/mongodb-atlas-local:8.0.4` ngày 2026-12-12), nên `a0_runner` ghi câu trả lời thiếu ngữ cảnh như một kết quả hợp lệ và baseline sai mà không ai biết.
   - `mongo` của tag không có `ulimits` `nofile` như compose M1 (`deploy/compose.dev.yml`, service `mongo`): test Mongo của M1 tạo rồi drop một database mỗi test và có thể làm mongod chết vì EMFILE giữa lần chạy.

   Khoá hết sau bước 6 (bước 9 dựng lại stack của M1).
6. Database riêng `smartassign_a0_<YYYYMMDD>`, đặt trong `MONGODB_URI` của `backend/.env` ở worktree tag. Làm bước 3 (backend, frontend), 4 (kể cả kiểm tra 4.4: `chunks`, ba index `READY`, `vector_hits`, `text_hits`), 5 và 6 của runbook tag **trong worktree tag**, với `OUT=docs/eval/results/<YYYY-MM-DD>-a0-rerun-sample`.

   Ngay sau **mỗi** lần `run` kết thúc (kể cả lần chạy tiếp) và trước khi chấm, chạy lại kiểm tra 4.4 của runbook tag trong worktree tag. Phải đạt như lần đầu: ba index `READY`, `vector_hits` và `text_hits` lớn hơn 0. Ghi từng lần kiểm (giờ, `chunks`, trạng thái ba index, `vector_hits`, `text_hits`) vào README kết quả. Không đạt thì dừng, không chấm và không dùng `OUT` đó: không biết index mất từ câu nào, và câu trả lời thiếu ngữ cảnh có thể đã vào cache ngữ nghĩa của môn. Báo chủ repo, rồi làm lại bước 5–6 với database mới và `OUT` mới, ghi lý do vào README kết quả.
7. README kết quả theo bước 7 của runbook tag, cộng ba điểm:
   - dòng điều kiện đo giữ nguyên ý: MongoDB Atlas cục bộ `mongodb/mongodb-atlas-local:8.0.4`, không phải cluster Atlas; ba index dựng lại từ `deploy/mongo/search-indexes.js` của tag (`cosine`, 384 chiều, `courseId` kiểu `objectId`), chưa đối chiếu với index thật;
   - commit đo là `git rev-parse 'v1-baseline^{commit}'`; ghi rõ đây là lần chạy lại và lý do;
   - một dòng đúng dạng `datasetSha256: <hex>` với `<hex>` lấy từ `shasum -a 256 ai/evaluation/datasets/sample-v0.jsonl | cut -d' ' -f1` (`evaluation.acceptance` đọc dòng này).
8. Commit kết quả, sau khi backend của tag đã dừng. Trong `../smartassign-a0` (cần mạng cho `git fetch`: hỏi chủ repo trước):

   ```bash
   git fetch origin main
   git switch -c eval/a0-rerun-<YYYYMMDD> origin/main   # thư mục kết quả chưa theo dõi đi theo
   git add -- "$OUT" && git commit -m "docs(eval): rerun A0 from the v1-baseline tag" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- "$OUT"
   ```

   Đưa về `main` theo cách chủ repo chọn (PR hoặc đẩy thẳng). Không commit khi HEAD còn ở tag; không làm bước 8 của runbook tag: tag `v1-baseline` không bao giờ bị dời, xoá hay ghi đè.
9. Dọn. Trong `../smartassign-a0`:

   ```bash
   docker compose -f deploy/compose.dev.yml stop embed
   ```

   Về worktree hiện tại (lệnh chỉ xoá container `embed` mồ côi của chính project này; `mongo` được tạo lại không có index cũ, M1 không cần):

   ```bash
   docker compose -f deploy/compose.dev.yml up -d --wait --remove-orphans mongo
   git worktree remove ../smartassign-a0
   ```

   Không xoá volume. Nếu git từ chối gỡ worktree vì còn file, báo chủ repo, không tự thêm `--force` (worktree có `backend/.env` chứa key).
