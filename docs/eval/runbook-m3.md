# Runbook M3: vòng "đề không quy định" với giảng viên

> **Ai chạy bước nào.** Bước 1: agent chạy được, chỉ dùng model giả. Bước 2–4: người điều phối hoặc chủ repo, gọi nhà cung cấp thật. Bước 5: chủ repo.
>
> **Chưa bước nào từ 2 tới 5 được chạy.** Khi bước 2 chưa đạt, tiêu chí xong của M3 chỉ được ghi là "đạt với model giả".

Mã đầu vào O2, O5, O6 theo bảng "Còn chờ chủ repo" của [chỉ mục M3](../superpowers/plans/2026-12-11-m3-index.md). Runbook chỉ ghi tên biến; giá trị nằm trong `deploy/.env` và `backend/.env`, không in ra, không chép vào kết quả.

| Bước | Đầu vào | Biến |
|---|---|---|
| 1. Stack và E2E | không | theo `e2e/README.md` |
| 2. Vòng FAQ với model thật | O6; O5 nếu có câu hỏi thật | `LLM_PROVIDER`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `FULL_CONTEXT_TOKEN_BUDGET` |
| 3. Điểm phản hồi trên Langfuse | O6 | `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` |
| 4. Hai phiên bản đề | O6; O5 nếu có đề thật | như bước 2 |
| 5. Buổi dùng thử | O2 | như bước 2 |

## 1. Dựng stack và chạy E2E (model giả)

1. Dựng stack theo [`e2e/README.md`](../../e2e/README.md) bước 1–4, nhớ hai biến `FAKE_LLM_MIN_COVERAGE=0.6` và `FULL_CONTEXT_TOKEN_BUDGET=10000`.
2. Chạy:

   ```bash
   cd e2e && npx playwright test --repeat-each 2
   ```

**Đạt** khi mọi spec qua cả hai lượt. `tests/m3-faq-loop.spec.ts` là bằng chứng của tiêu chí xong với model giả; `tests/m3-retrieval.spec.ts` đi qua chế độ `retrieval` và bước `review_code`.

Xong thì dọn theo mục "Dọn" của `e2e/README.md`, và mở terminal mới cho bước 2: hai biến trên không được còn trong shell.

## 2. Vòng "xong khi" với model thật

Không test nào thay được bước này: model giả không đọc chỉ dẫn `# answer_faq/1` (`FAQ_INSTRUCTIONS_VI` trong `ai/pipelines/answer/instructions.py`), nó chỉ chép câu khớp nhiều từ nhất.

**Chuẩn bị**

1. `deploy/.env` có `LLM_PROVIDER` là `real`, `GEMINI_API_KEY`, `GROQ_API_KEY` (route phụ dự phòng). Để trống `FAKE_LLM_MIN_COVERAGE` và `FULL_CONTEXT_TOKEN_BUDGET`.
2. Nạp biến bằng hàm `nap_bien` ở mục 1 của [runbook M2](runbook-m2.md), rồi dựng lại `ai-api`, `ai-worker` và gọi thử model:

   ```bash
   docker compose -f deploy/compose.dev.yml up -d --build --wait ai-api ai-worker
   docker compose -f deploy/compose.dev.yml exec ai-api python -m app.search_indexes --wait 120
   (cd ai && .venv/bin/python -m app.llm_probe)
   ```

3. Chạy backend và frontend trong **terminal khác, chưa gọi `nap_bien`**; mọi lệnh còn lại của bước 2 chạy ở terminal đã nạp biến. `nap_bien` export `MONGODB_URI` không kèm tên database và biến trong shell thắng `backend/.env`, nên backend chạy chung terminal sẽ dùng database `test`: tài khoản cũ không còn thấy, mọi lần nạp đề `failed` với `storage_not_found`. Trước khi chạy, kiểm tên database của `backend/.env` và `deploy/.env` bằng lệnh ở mục ["Tên database và giới hạn file phải trùng nhau"](../../deploy/README.md#tên-database-và-giới-hạn-file-phải-trùng-nhau); phải in `1`.

   ```bash
   (cd backend && npm run start:dev)
   (cd frontend && npm run dev)   # thêm một terminal nữa, cũng chưa gọi nap_bien
   ```

   Dùng một tài khoản `lecture`, một tài khoản sinh viên thử nghiệm, không phải tài khoản của sinh viên thật.
4. Tạo **hai** bài tập, mỗi bài nạp `ai/evaluation/fixtures/sample-spec/spec.md`, xác nhận và mở. Bài thứ nhất đo `full_context`, bài thứ hai đo `retrieval`. Kho FAQ của mỗi bài phải rỗng lúc bắt đầu.

**Chạy.** Với từng câu `SAMPLE-025`, `SAMPLE-026`, `SAMPLE-027` của `ai/evaluation/datasets/sample-v0.jsonl`, trên bài thứ nhất:

1. Sinh viên hỏi câu đó.
2. Sinh viên bấm "Hỏi giảng viên" và gửi.
3. Giảng viên trả lời ở "Câu hỏi chuyển tới". Câu trả lời do người chạy tự đặt, ghi rõ một điều mà đề không có.
4. Chờ mục FAQ của bài ghi "Sẵn sàng".
5. Sinh viên hỏi lại đúng câu đó trong cùng phiên.

Sau ba câu, thêm một mục FAQ **nói khác đề** (ví dụ một giới hạn khác với con số trong đề) rồi hỏi về đúng điều đó.

Lặp lại toàn bộ trên bài thứ hai ở chế độ `retrieval`. Đề mẫu dài khoảng 7.600 token ước lượng (số chính xác ở "Độ dài đề" trong khung xem trước), nên ngân sách 4.000 đủ để ép chế độ:

```bash
export FULL_CONTEXT_TOKEN_BUDGET=4000
docker compose -f deploy/compose.dev.yml up -d --wait ai-api ai-worker
```

Đọc kết quả từng lượt. Lệnh này không in câu hỏi hay câu trả lời; `<sessionId>` là phần cuối của địa chỉ `/chat/<sessionId>`:

```bash
(cd ai && .venv/bin/python - <sessionId> <<'PY'
import os, sys
from bson import ObjectId
from pymongo import MongoClient

db = MongoClient(os.environ["MONGODB_URI"])[os.environ["MONGODB_DB"]]
flt = {"sessionId": ObjectId(sys.argv[1]), "type": "assistant"}
for m in db.messages.find(flt).sort("createdAt", 1):
    cited = [(c["kind"], c["ref"]) for c in m.get("citations") or []]
    print(m.get("mode"), m.get("status"), cited, m.get("checks"), (m.get("usage") or {}).get("model"))
PY
)
```

**Đạt** khi, ở **cả hai** chế độ:

- lượt đầu của mỗi câu là `not_in_spec`;
- lượt hỏi lại là `answered`, có trích dẫn `kind: "faq"` đúng `f<n>` của mục vừa tạo, và trích dẫn đó không bị tính vào `checks.citationsDropped`;
- câu về mục FAQ khác đề được trả lời bằng cả hai nguồn, kèm hai trích dẫn.

Lượt nào không đạt thì vẫn ghi vào bảng kết quả. Sau đó sửa `FAQ_INSTRUCTIONS_VI` qua một task sửa lỗi riêng, tăng số ở dòng `# answer_faq/<n>`, và chạy lại **cả** bước 2.

**Ghi kết quả** vào `docs/eval/results/<YYYY-MM-DD>-m3-faq-loop/README.md`:

- ngày, commit đo (`git rev-parse HEAD`), model đã phục vụ (`usage.model`), số của `answer_faq/<n>`;
- bảng `| Chế độ | Câu | Lượt | status | Loại trích dẫn | checks.faqUnits |`;
- nhận xét ngắn. Không chép nguyên văn câu trả lời, không ghi giá trị biến.

## 3. Điểm phản hồi thật trên Langfuse

1. Đặt `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` trong `deploy/.env`, nạp lại biến, dựng lại `ai-api`.
2. Hỏi một câu, bấm "Đúng".
3. Mở trace của lượt đó trên Langfuse: có điểm `user-feedback` kiểu BOOLEAN, giá trị đúng.
4. Bấm "Sai", gõ một lý do bất kỳ rồi gửi. Trong cùng ngày, điểm của trace đổi sang sai và vẫn chỉ có **một** điểm (ghi đè theo `score_id`).
5. Xác nhận điểm **không** có `comment`: lý do chỉ nằm ở `Message.feedback.reason` trong MongoDB.

Điểm không hiện mà giao diện vẫn nhận phản hồi là đúng thiết kế: SDK gửi nền và chỉ ghi log lỗi. Xem log `ai-api` tìm `Error creating score`.

## 4. Hai phiên bản đề

1. Có đề thật với hai phiên bản và quyền dùng (O5) thì dùng nó. Không có thì dựng bản 1.0 từ đề mẫu:

   ```bash
   (cd ai && PYTHONPATH=.:tests .venv/bin/python -c "from version_fixtures import sample_v10; print(sample_v10(), end='')") > <thư mục tạm>/spec-1.0.md
   ```

2. Trên một bài mới: nạp bản 1.0, xác nhận, mở bài. Sinh viên mở một phiên và hỏi một câu.
3. Nạp `ai/evaluation/fixtures/sample-spec/spec.md` (bản 1.1), mở "Xem trước". Kiểm phần "Thay đổi so với phiên bản 1": với đề mẫu có bốn mục thay đổi (tên tài liệu, 3.2, 3.3, 8).
4. Đọc nháp tóm tắt do model viết. Ghi lại: có sai sự thật không, có bỏ sót mục nào không, có quá dài không. Đề chèn thêm một chương thì mọi mục sau đổi số; xem model có liệt kê chúng lấn chỗ thay đổi thật không (M3b-R1-N3).
5. Sửa nháp nếu cần, xác nhận khi bài đang mở. Sinh viên thấy thông báo và banner có đúng tóm tắt đã xác nhận.
6. Xác nhận một bản khác khi bài **không** mở: trang bài phải nhắc rằng sinh viên chưa được báo. Mở bài rồi xác nhận lại thì thông báo mới được gửi.

## 5. Buổi dùng thử với giảng viên hoặc trợ giảng

Theo mục 7 của [kế hoạch đánh giá](plan.md). Chủ repo tổ chức.

1. Admin tạo tài khoản vai `lecture` và gắn người đó vào bài.
2. Người dùng thử tự làm, không được chỉ trước: trả lời một câu chuyển, gắn một câu khác vào FAQ có sẵn, đóng một câu kèm ghi chú, sửa rồi rút một mục FAQ, đọc trang thống kê.
3. Ghi nhận xét: chỗ nào dừng lại, hiểu sai, phải hỏi. Không chép câu hỏi hay bài làm thật, không ghi tên người dùng thử.

## Giới hạn đã biết

**FAQ vượt ngân sách.** Prompt chỉ nhận tối đa `FAQ_PROMPT_MAX_TOKENS` token ước lượng (mặc định 6.000, khoảng 18.000 ký tự, chưa tới hai mục dài tối đa). Vượt mức đó thì mục cũ nhất bị bỏ khỏi prompt, dù trang FAQ vẫn ghi nó "Sẵn sàng".

- Cách thấy: log `faq_units_omitted` của `ai-api` (có `assignmentId` và số mục), hoặc `checks.faqUnitsOmitted` của câu trả lời.
- Cách xử lý: gộp hoặc rút bớt mục cũ.

**Bộ dò dữ liệu cá nhân** (`backend/src/common/personal-data.ts`) chỉ nhắc giảng viên, không sửa chữ.

- Bỏ sót: tên người, tài khoản mạng xã hội, địa chỉ, mã sinh viên có chữ cái, mã ngắn dưới 7 hoặc 9–10 chữ số không có nhãn, số viết bằng chữ hoặc nằm trong ảnh, số điện thoại nước khác, một số cách viết số điện thoại (M3c-F3).
- Báo nhầm: số tự nhiên 7–8 chữ số, ví dụ một giới hạn đầu vào `1000000`. Giảng viên đánh dấu xác nhận là lưu được.

**So phiên bản đề** không thấy ba loại thay đổi (M3b-R1-N2): cùng định dạng, một giá trị chuyển sang ô trống bên cạnh trong bảng; khác định dạng, dấu đầu dòng đứng trước con số; một bên là DOCX, số thứ tự ở đầu dòng đổi sang số đã có trong danh sách.

**Tóm tắt đã xác nhận không thu hồi được**, chỉ thay được bằng nội dung khác.
