# M3 tech facts (kiểm chứng 2026-12-11)

Phương pháp. `[SDK]` = cài gói vào venv tạm (Python 3.14, nằm ngoài repo, dùng `-I`) rồi đọc chữ ký hàm; `[DOC]` = trang web đã fetch trong lượt này; `[REG]` = đọc metadata PyPI (`https://pypi.org/pypi/<gói>/json`) hoặc npm (`https://registry.npmjs.org/<gói>/latest`). Chỗ không kiểm chứng được ghi "(chưa kiểm chứng)". Không đọc hay in giá trị `.env*`/`env.txt`. Không chạy docker. Không sửa file được git theo dõi.

Không lặp lại M1: google-genai 3.9.0, groq 1.7.0, langfuse 5.3.0 (phạm vi SDK, chế độ disabled), pymongo 4.20.2, Atlas local, testcontainers, LangGraph đã kiểm ở `docs/superpowers/plans/2026-12-11-m1-research/maps/tech.md` (gọi là `m1tech`). File này chỉ bổ sung phần M3 cần.

Sự kiện repo dùng để căn chỉnh: `backend/package.json:28` `@nestjs/core ^10.0.0`, `:31` `@nestjs/mongoose ^11.0.3`, `:43` `mongoose ^8.18.2`, `:46` `nodemailer ^7.0.10` (cài thật 7.0.10, mongoose 8.18.2 trong `backend/node_modules`); `backend/src/modules/email/email.service.ts:11-16` đã có transport SMTP đọc env `SMTP_HOST`, `SMTP_PORT`, `MAIL_USER`, `MAIL_PASS`; `frontend/package.json:22` `antd ^6.0.0-alpha.3`, `:36` `react-markdown ^10.1.0`, `frontend/src/app/(user)/chat/page.tsx:468` đã import `react-markdown`; `ai/pyproject.toml:7` `requires-python >=3.12`, `:8` chỉ có `httpx`.

## Bảng tóm tắt (bản ổn định mới nhất ngày 2026-12-11, [REG])

| Gói | Phiên bản | Giấy phép | Dùng cho | Quyết định |
|---|---|---|---|---|
| langfuse (PyPI) | 5.3.0 | MIT | ghi điểm đúng/sai vào trace | dùng (đã có từ M1) |
| rapidfuzz | 3.14.7 | MIT | khớp mờ tiêu đề mục, câu trích FAQ | dùng (chung với M1 nếu M1 chọn) |
| difflib (stdlib) | Python >=3.12 | PSF | so khác biệt theo mục | dùng, không thêm gói |
| diff-match-patch | 20241021 | không khai giấy phép trong metadata | so khác biệt | không dùng |
| diff (jsdiff, npm) | 9.0.0 | BSD-3-Clause | so khác biệt phía NestJS | phương án dự phòng |
| react-diff-viewer-continued | 4.4.0 | MIT | hiển thị so hai phiên bản | dùng (hoặc tự dựng, xem mục 4) |
| react-diff-view | 3.3.3 | MIT | như trên | không dùng |
| rehype-sanitize | 6.0.0 | MIT | hiển thị FAQ do giảng viên viết | dùng |
| react-markdown | 10.1.0 (repo đã có ^10.1.0) | MIT | như trên | đã có |
| @nestjs/throttler | 6.8.0, peer `@nestjs/core ^7..^12` | MIT | quota nút chuyển/phản hồi | dùng nếu M2 chưa thêm |
| @langfuse/client | 6.2.0, engines `node >=22` | MIT | gọi Langfuse từ NestJS | không dùng (xem mục 1) |
| nodemailer | 10.6.6 mới nhất, repo ghim ^7.0.10 | MIT-0 | email thông báo | giữ 7.x của repo |
| scikit-learn | 1.10.0 (py>=3.12) | BSD-3 | precision/recall | không dùng, tự tính |

Lưu ý lệch phiên bản trong repo: `@nestjs/mongoose` mới nhất 12.0.2 chỉ chấp nhận `@nestjs/core ^11 || ^12` [REG]; repo ở Nest 10 nên giữ 11.x. `mongoose` mới nhất là 9.13.4 [REG], repo ở 8.18.2, không có lý do nâng trong M3.

---

## 1. Langfuse: ghi điểm phản hồi đúng/sai vào trace

Nguồn: https://langfuse.com/docs/evaluation/evaluation-methods/scores-via-sdk [DOC, đọc 2026-12-11]; https://langfuse.com/pricing [DOC]; https://langfuse.com/faq/all/api-limits [DOC]; https://langfuse.com/docs/api-and-data-platform/features/public-api [DOC]; chữ ký hàm [SDK langfuse 5.3.0].

**API cần dùng (Python, đã kiểm bằng cách import):**

```python
Langfuse.create_score(*, name, value: float|str, session_id=None, dataset_run_id=None,
    trace_id=None, observation_id=None, score_id=None,
    data_type: 'NUMERIC'|'CATEGORICAL'|'BOOLEAN'|'TEXT'|'CORRECTION' = None,
    comment=None, config_id=None, metadata=None, timestamp=None, environment=None) -> None
Langfuse.score_current_trace(*, name, value, score_id=None, data_type=None, comment=None, config_id=None, metadata=None)
```

Sketch (chạy ở `ai/`, route nội bộ ví dụ `POST /v1/feedback`; tên route để người lập kế hoạch chốt, hợp đồng 7.1 chưa có route này, xem K5 trong `requirements.md`):

```python
from langfuse import get_client
lf = get_client()
lf.create_score(
    trace_id=trace_id,                       # lấy từ Message.traceId
    name="user-feedback",
    value=1,                                 # 1 = đúng, 0 = sai
    data_type="BOOLEAN",                     # bắt buộc ghi rõ, nếu không số bị suy ra NUMERIC
    score_id=f"{trace_id}-user-feedback",    # khoá idempotent
    comment=reason_or_none,
)
```

**Facts [DOC]:**
- BOOLEAN nhận `0` hoặc `1`; phải đặt `data_type="BOOLEAN"`. TEXT tối đa 500 ký tự.
- Ghi đè: một score chỉ bị ghi đè khi `id`, `name` và ngày của `timestamp` đều trùng; khác một trong ba thì tạo score mới. Hệ quả: sinh viên đổi ý (đúng thành sai) sau nửa đêm sẽ tạo score thứ hai trên cùng trace. Nguồn sự thật cho tỉ lệ bị đánh dấu sai là `Message.feedback` trong Mongo (spec:371, :372), Langfuse chỉ là bản chiếu để xem trên trace.
- REST: `POST https://cloud.langfuse.com/api/public/scores`, body là mảng JSON, xác thực `Authorization: Bearer <secret key>` kèm header `langfuse-project-id`; trường camelCase `id`, `traceId`, `name`, `value`, `dataType`, `comment`. Base URL: EU `https://cloud.langfuse.com`, US `https://us.cloud.langfuse.com` [DOC public-api]. (Trang public-api nói Bearer và project-id; một số tài liệu cũ nói Basic auth: chưa kiểm chứng cái nào còn chạy, dùng SDK để tránh.)
- Trình duyệt có thể ghi điểm thẳng bằng `@langfuse/browser` với khoá riêng; không nên dùng, vì khoá nằm ở client và spec muốn NestJS là nơi ghi `Message.feedback` rồi mới chuyển tiếp (spec:371).

**Giới hạn gói Hobby (miễn phí) [DOC pricing + api-limits]:** 50k units/tháng (mỗi trace, observation, score đều tính 1 unit); lưu 30 ngày dữ liệu; 2 user; không cần thẻ; rate limit Tracing (`/ingestion`, `/otel`) 1.000 req/phút; General API 30 req/phút; xoá trace/score 50/ngày; payload tối đa 5 MB. 429 kèm header `Retry-After`. Trang không nói điểm số đi qua bucket nào: SDK `create_score` gửi sự kiện `score-create` tới endpoint ingestion nên nhiều khả năng thuộc bucket Tracing (suy luận, chưa kiểm chứng).

**Gotcha:**
- Retention 30 ngày: điểm và trace biến mất khỏi Langfuse sau 30 ngày; dữ liệu đánh giá cuối kỳ phải lấy từ Mongo, không từ Langfuse.
- Mỗi câu trả lời đã ngốn khoảng 1 trace + N observation; thêm 1 score = thêm 1 unit. 50k/tháng đủ cho đồ án, nhưng bộ eval chạy nhiều lần có thể ăn nhiều; để `sample_rate` hoặc tắt tracing khi chạy eval hàng loạt (tham số `sample_rate`, `tracing_enabled` đã kiểm ở m1tech mục 5).
- Chế độ disabled (m1tech mục 5): `create_score` trả `None`, không ném lỗi `[SDK, chạy thật 2026-12-11]`; test CI không cần khoá. Nếu `trace_id` là `None` (tracing tắt) thì bỏ qua ghi điểm, không coi là lỗi.
- Gọi `create_score` là bất đồng bộ qua hàng đợi nền; gọi `flush()` khi tắt service (lifespan) như m1tech.

**So sánh 3 cách gửi điểm:**

| Cách | Phù hợp | Chi phí | Công sức | Ghi chú |
|---|---|---|---|---|
| A. NestJS gọi route `ai/` rồi `ai/` gọi `create_score` | cao: khoá Langfuse chỉ ở `ai/`, một chỗ cấu hình | 0 | thấp (1 route + 1 test) | **khuyến nghị** |
| B. NestJS gọi REST Langfuse bằng `@nestjs/axios` | trung bình: thêm khoá thứ hai vào backend | 0 | trung bình, phải tự đúng định dạng mảng, header | chưa kiểm chứng định dạng xác thực |
| C. `@langfuse/client` 6.2.0 trong NestJS | thấp: yêu cầu `node >=22` [REG], phiên bản Node của CI/Docker backend chưa kiểm | 0 | trung bình | không khuyến nghị |

Khuyến nghị A vì `ai/` đã giữ khoá và client Langfuse từ M1, và `traceId` sinh ra ở đó.

---

## 2. Khớp mờ cho câu trích FAQ và tiêu đề mục

**rapidfuzz 3.14.7**, MIT, Python >=3.11 [REG: https://pypi.org/pypi/rapidfuzz/json]. [SDK] chữ ký: `fuzz.partial_ratio(s1, s2, *, processor=None, score_cutoff=None)`, `process.extractOne(query, choices, *, scorer=WRatio, processor=None, score_cutoff=None, ...)`, `utils.default_process`.

```python
from rapidfuzz import fuzz
ok = fuzz.partial_ratio(norm(quote), norm(page_text), score_cutoff=THR) >= THR   # THR từ cấu hình
```

Kết quả chạy thật: `partial_ratio("nop bai toi da 3 lan", "Sinh viên được nộp bài tối đa 3 lần trong học kỳ")` = 75.0 (bỏ dấu thì tụt điểm), còn cùng câu có dấu nhưng khác hoa-thường và khoảng trắng trước khi chuẩn hoá thì 95,2. Gotcha: rapidfuzz phân biệt hoa/thường và dấu; phải chuẩn hoá trước (NFC, gộp khoảng trắng, `casefold`). `partial_ratio` cho phép trích đoạn ngắn nằm trong văn bản dài nhưng cũng chấp nhận lệch từ, vì vậy ngưỡng phải chỉnh bằng bộ ca đúng và sai trong golden set (spec:624 "giá trị cấu hình có mặc định").

Phương án khác: `difflib.SequenceMatcher` (stdlib, không thêm gói) cho kiểm chứng trích dẫn; chậm hơn và không có `partial` tự nhiên. Khuyến nghị: dùng đúng hàm mà M1 đã chọn cho trích dẫn `spec` để FAQ dùng chung (m1req/`requirements.md` mục 15). Nếu M1 chưa chọn thì rapidfuzz 3.14.7.

---

## 3. So khác biệt theo mục giữa hai phiên bản đề

Nguồn: https://docs.python.org/3/library/difflib.html [DOC]; chạy thử mã dưới đây [SDK, Python 3.14].

**Thuật toán so sánh ba lựa chọn:**

| Phương án | Giấy phép | Công sức | Ghi chú |
|---|---|---|---|
| 1. `difflib.SequenceMatcher` trong `ai/` | stdlib | thấp | không cần gói, không bảo đảm diff ngắn nhất nhưng dễ đọc [DOC] |
| 2. `diff` (jsdiff) 9.0.0 trong NestJS | BSD-3 [REG] | thấp | API chưa đọc (chưa kiểm chứng), thêm dependency backend |
| 3. `diff-match-patch` 20241021 | metadata PyPI không ghi giấy phép [REG] | thấp | repo công khai cần giấy phép rõ: loại |

**Khuyến nghị: phương án 1**, tính ở `ai/` ngay trong luồng nạp bản mới, vì bước kế tiếp (LLM tóm tắt) cũng ở `ai/` và đầu vào là các đơn vị định vị trung lập định dạng (spec:291). Không thêm gói.

Thiết kế hai tầng (chạy thật, kết quả mẫu `[('changed','1  Nộp  bài',0.8), ('added','3 Mới',None), ('removed','2 Điểm',None)]`):
1. Căn mục: khoá = `sectionPath` đã chuẩn hoá (NFC, gộp khoảng trắng, `casefold`). Mục không có khoá khớp: thử `rapidfuzz.process.extractOne(..., score_cutoff=...)` trên các `sectionPath` còn lại để bắt trường hợp đổi tên mục; không khớp thì là `added`/`removed`.
2. So văn bản từng mục: `difflib.SequenceMatcher(None, old.split(), new.split(), autojunk=False)`, dùng `get_opcodes()` (tag `equal|replace|delete|insert`, `(tag,i1,i2,j1,j2)`) làm đầu ra cho giao diện và `ratio()` để xếp mức độ đổi.

```python
sm = difflib.SequenceMatcher(None, norm(o).split(), norm(n).split(), autojunk=False)
changes = [op for op in sm.get_opcodes() if op[0] != "equal"]
```

**Gotcha [DOC difflib]:** `autojunk=True` (mặc định) coi mọi phần tử chiếm >1% của chuỗi thứ hai là "rác" khi chuỗi từ 200 phần tử trở lên; với danh sách từ của một mục dài, tắt bằng `autojunk=False`. Thuật toán bất đối xứng (đổi thứ tự a,b có thể ra kết quả khác). Độ phức tạp xấu nhất bậc hai; mục của đề ngắn nên đủ. Nếu hai bản khác định dạng (PDF và DOCX) thì `sectionPath` có thể khác chỉ vì cách đọc: chỉ dựa vào `ref` là không đủ, đó là lý do cần khớp mờ tiêu đề.

**Tóm tắt khác biệt bằng LLM (một lời gọi mỗi lần tải bản, spec:273):** dùng cùng lớp client LLM của M1 (m1tech mục 1). Cấu hình JSON có schema: `types.GenerateContentConfig` có các trường `response_mime_type`, `response_schema`, `response_json_schema`, `system_instruction`, `temperature` [SDK google-genai 3.9.0]. Trang tài liệu structured output của Google (https://aistudio.google.com/docs/structured-output [DOC]; địa chỉ cũ `ai.google.dev/gemini-api/docs/structured-output` chuyển hướng 301 về đó) hiện trình bày bằng Interactions API (`client.interactions.create(..., response_format={"type":"text","mime_type":"application/json","schema": Model.model_json_schema()})` rồi `Model.model_validate_json(interaction.output_text)`); trang không nêu `response_schema` của `generate_content` nên cách đó chỉ khẳng định tồn tại ở SDK, chưa kiểm chứng hành vi. Gotcha từ trang [DOC]: `minLength/maxLength/uniqueItems` không được ép khi giải mã, server bỏ chúng; `minItems/maxItems` được ép; schema lồng sâu hoặc quá nhiều `anyOf` bị 400; luôn kiểm tra lại giá trị trong code. Model id lấy từ env, không có mặc định (m1tech mục "Open items" 5). Tên model trên trang đó (ví dụ "gemini-4-hydrogen") không khớp với model m1tech đã kiểm, nên chỉ dùng trang này cho cú pháp, không dùng cho tên model.

Prompt tóm tắt phải coi văn bản đề là dữ liệu trong vùng phân cách (spec:470); đầu vào là chỉ các mục đã đổi (opcodes), không gửi cả đề, để tiết kiệm token.

---

## 4. Hiển thị so phiên bản và FAQ ở frontend

**So hai phiên bản (màn giảng viên, antd):**

| Phương án | Phiên bản, giấy phép | Công sức | Ghi chú |
|---|---|---|---|
| a. Tự dựng từ opcodes của server: `<del>`/`<ins>` trong antd `Typography`/`Table` | không thêm gói | thấp | không phụ thuộc React 19, kiểm soát hoàn toàn; **khuyến nghị** vì server đã trả `get_opcodes()` |
| b. `react-diff-viewer-continued` | 4.4.0, MIT, peer `react ^15..^19` [REG] | thấp | props đọc từ README: `oldValue`, `newValue`, `splitView` (mặc định `true`), `compareMethod` (`DiffMethod.WORDS`/`LINES`, mặc định `CHARS`), `hideLineNumbers` [DOC https://github.com/Aeolun/react-diff-viewer-continued]; README không nói gì về SSR/`'use client'`: chưa kiểm chứng, bọc trong component client hoặc `dynamic(..., {ssr:false})` |
| c. `react-diff-view` | 3.3.3, MIT, peer `react >=16.14` [REG] | cao hơn (cần chuỗi unified diff từ trước) | chưa đọc README, không chọn |

Khuyến nghị a nếu API trả opcodes; chọn b nếu muốn hai cột sẵn mà không dựng giao diện (đưa `oldValue`/`newValue` của từng mục). Lý do không tự tính diff ở frontend: tránh hai thuật toán khác nhau cho cùng cặp văn bản.

**Hiển thị câu trả lời FAQ do giảng viên viết (nội dung của người dùng, đã nằm trong kho tri thức và prompt):** `react-markdown` 10.1.0 mặc định an toàn: không dùng `dangerouslySetInnerHTML`, HTML thô bị escape [DOC https://github.com/remarkjs/react-markdown]. README nói thêm `rehype-sanitize` (6.0.0 [REG]) khi dùng plugin có thể không an toàn (ví dụ `rehype-raw`) và cho phép tự định nghĩa schema; README không có đoạn mã mẫu rehype-sanitize (chưa kiểm chứng cú pháp chính xác, theo mẫu chung `rehypePlugins={[rehypeSanitize]}`). Chốt: nếu không bật `rehype-raw` thì không cần `rehype-sanitize` cho HTML; vẫn nên thêm làm lớp thứ hai vì FAQ được trích lại trong chat. Gói ESM-only, Node 16+ [DOC]. Repo đã có react-markdown ở `frontend/package.json:36`, nên chỉ thêm `rehype-sanitize` nếu muốn.

**Test frontend:** repo chưa có test runner (CLAUDE.md). Vitest 5.1.2 (MIT) peer `vite ^6.4 || ^7 || ^8` và `@types/node ^22 || >=24` [REG]; Playwright `@playwright/test` 1.65.2 (Apache-2.0) [REG]. Việc chọn test runner thuộc kế hoạch M1/M0 (chưa kiểm chứng ở đây: có gói nào do M1 đã thêm), M3 chỉ dùng cái đã có.

---

## 5. Thống kê câu hỏi theo mục (NestJS, Mongoose 8.18.2, không gọi AI, spec:372)

Nguồn: https://www.mongodb.com/docs/manual/reference/operator/aggregation/unwind/ [DOC]; https://www.mongodb.com/docs/manual/reference/operator/aggregation/lookup/ [DOC]; https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/ [DOC]. Mongoose: `Model.aggregate([...])` (mongoose 8.18.2 đã cài, API chưa đọc lại trên docs trong lượt này: chưa kiểm chứng ngoài việc nó nhận mảng stage thuần).

Phác thảo pipeline trên `messages` (tên trường theo `requirements.md` mục 3: `citations`, `status`, `feedback`; **đọc lại schema M1 đã chốt trước khi viết**, tôi không đoán tên field):

```js
[
  { $match: { assignmentId, role: 'assistant' } },
  { $unwind: { path: '$citations', preserveNullAndEmptyArrays: false } },   // mỗi trích dẫn một dòng
  { $group: { _id: '$citations.sectionPath',
              questions: { $sum: 1 },
              flaggedWrong: { $sum: { $cond: [{ $eq: ['$feedback', 'down'] }, 1, 0] } } } },
]
```

và một pipeline thứ hai trên `escalations` (nhóm theo mục của câu trả lời bị chuyển). Gộp hai kết quả ở service bằng Map (đơn giản, tránh `$lookup` hai chiều), hoặc dùng `$lookup` (cú pháp `from/localField/foreignField/as` hoặc dạng `let` + `pipeline`) nếu muốn một truy vấn.

**Facts [DOC]:**
- `$unwind` mặc định bỏ document có mảng thiếu/rỗng/null; `preserveNullAndEmptyArrays: true` giữ lại (dùng để đếm câu hỏi `not_in_spec` không có trích dẫn, thường thuộc đúng nhóm này); `includeArrayIndex` có sẵn.
- `$lookup` chỉ nối collection cùng database; nối bằng một điều kiện bằng nhau chạy tốt khi có index ở `foreignField`; nên `$match` sớm để giảm số document vào.
- Gói Free (M0 cũ) [DOC free-shared-limitations]: 0,5 GB lưu trữ; 100 thao tác đọc/ghi mỗi giây (quá thì bị xếp hàng); 500 kết nối; 10 GB vào/10 GB ra mỗi 7 ngày; pipeline tối đa 50 stage; sort trong bộ nhớ tối đa 32 MB và `allowDiskUse` bị bỏ qua; không `$where`/map-reduce. Trang không liệt kê `$lookup`, `$unwind`, `$group` là bị cấm. Giới hạn số chỉ mục Search/Vector Search trên gói miễn phí: trang không nêu, trang chỉ mục vector cũng cắt cụt (chưa kiểm chứng); cần kiểm khi M3 thêm chỉ mục lọc `kind` (spec nói `$search` có bộ lọc `kind` trong `requirements.md` mục 22).

**Gotcha:** (1) Khoá "mục của đề" phải ổn định qua phiên bản và định dạng (G7 trong `requirements.md`); nếu dùng `sectionPath` thì mục đổi tên làm vỡ nhóm, cần bảng ánh xạ từ bước căn mục ở phần 3. (2) Tạo index trên `messages(assignmentId, status)` và `escalations(assignmentId)` thay vì quét toàn bộ, vì giới hạn 100 ops/s và 0,5 GB. (3) Thống kê xin code (spec:481) là `$match` theo `status = declined_code` rồi `$count`, không theo sinh viên.

---

## 6. Nút "Hỏi giảng viên", thông báo, quota

- **Thông báo cho sinh viên đã hỏi (spec:370):** thông báo trong ứng dụng là đường chính (TanStack Query v5 `refetchInterval`, chi phí 0). Email là tuỳ chọn: repo đã có `EmailService` với nodemailer 7.0.10 (`backend/src/modules/email/email.service.ts:11-16`), chuyển qua SMTP đã cấu hình bằng env; không thêm dịch vụ mới. nodemailer mới nhất 10.6.6, giấy phép MIT-0 [REG]; nâng major không cần cho M3 (chưa đọc changelog: chưa kiểm chứng khác biệt 7 sang 10). Hạn mức miễn phí của nhà cung cấp SMTP bạn dùng: (chưa kiểm chứng), phụ thuộc cấu hình của chủ đồ án.
- **Quota/giới hạn tần suất cho `escalate` và `feedback`:** `@nestjs/throttler` 6.8.0, MIT, peer `@nestjs/core ^7..^12` nên chạy với Nest 10 [REG]. Cú pháp `ThrottlerModule.forRoot`/`@Throttle` tôi không đọc trong lượt này: chưa kiểm chứng; kiểm tra xem M2 đã thêm chưa trước khi thêm lần hai (xem `requirements.md` mục 15).
- **Băm có muối cho `userRef`:** dùng `crypto.createHmac('sha256', secret)` của Node (thư viện chuẩn, không gói mới); secret lấy từ env, chỉ dùng tên biến, không in giá trị. (Hàm chuẩn Node: chưa đọc docs trong lượt này; đây là API ổn định lâu năm, chưa kiểm chứng ngoài kiến thức chung.)
- **Idempotent:** `escalate` và `feedback` dùng unique index `(messageId, userId)` trong Mongo và `findOneAndUpdate` với `upsert: true`; với Langfuse dùng `score_id` cố định (mục 1). Chưa đọc docs Mongoose về upsert: chưa kiểm chứng ngoài kiến thức chung.

---

## 7. Chỉ số đánh giá

- Precision/recall của `status = not_in_spec` (`docs/eval/plan.md:80`): tự tính từ ma trận nhầm lẫn (TP, FP, FN) bằng vài dòng Python trong `ai/evaluation`; không thêm scikit-learn 1.10.0 (BSD-3, py>=3.12, kéo numpy/scipy, quá nặng cho hai con số).
- Tỉ lệ có trích dẫn hợp lệ, tỉ lệ câu chuyển được trả lời, tỉ lệ bị đánh dấu sai theo mục: đếm tại NestJS bằng aggregation (mục 5), không cần gói.
- Ragas faithfulness (plan:77) thuộc kế hoạch đánh giá, không phải M3.

---

## Điều cần smoke-test thật bởi chủ đồ án (ngoài lượt nghiên cứu này)

1. Gửi một `create_score` thật vào dự án Langfuse Cloud, xem điểm gắn đúng trace; đổi giá trị lần hai trong cùng ngày để xác nhận ghi đè theo `score_id`.
2. Một lời gọi tóm tắt diff với `response_json_schema` trên model hiện hành, xác nhận JSON hợp schema.
3. Giới hạn số chỉ mục search/vector trên cụm Atlas Free hiện dùng, trước khi thêm chỉ mục lọc `kind`.
4. Hạn mức miễn phí Gemini hiện hành xem ở trang AI Studio của chính dự án: trang https://aistudio.google.com/docs/rate-limits [DOC] không liệt kê con số cho Flash/Flash-Lite/embedding và liệt kê các tên model không khớp m1tech, nên **không trích số nào trong tài liệu**; giới hạn tính theo project, không theo khoá API; RPD đặt lại lúc nửa đêm giờ Thái Bình Dương [DOC].

## URL đã đọc trong lượt này

https://langfuse.com/docs/evaluation/evaluation-methods/scores-via-sdk, https://langfuse.com/pricing, https://langfuse.com/faq/all/api-limits, https://langfuse.com/docs/api-and-data-platform/features/public-api, https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/, https://www.mongodb.com/docs/manual/reference/operator/aggregation/unwind/, https://www.mongodb.com/docs/manual/reference/operator/aggregation/lookup/, https://docs.python.org/3/library/difflib.html, https://github.com/Aeolun/react-diff-viewer-continued, https://github.com/remarkjs/react-markdown, https://aistudio.google.com/docs/rate-limits, https://aistudio.google.com/docs/structured-output, và metadata PyPI/npm nêu ở bảng. Hai trang trả 404 hoặc cắt cụt: `https://www.mongodb.com/docs/atlas/atlas-search/index-management/` (404), `https://www.mongodb.com/docs/atlas/atlas-vector-search/vector-search-type/` (không có mục giới hạn).
