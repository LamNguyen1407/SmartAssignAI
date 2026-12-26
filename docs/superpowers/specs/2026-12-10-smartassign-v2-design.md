# SmartAssignAI v2 — bản thiết kế

- Trạng thái: **đã duyệt** ngày 2026-12-11 bởi chủ đồ án (đã qua một lượt reviewer độc lập ngày 2026-12-11; sửa cùng ngày sau khi soát báo cáo `reports/Kiến trúc chatbot mới cho SmartAssignAI.md`, các chỗ đổi nằm ở mục 19, số 17–21; bổ sung hỗ trợ nhiều định dạng tài liệu cùng ngày, ở mục 8.1 và mục 19 số 22–25, phần này chưa qua reviewer)
- Ngày: 2026-12-10 · Code gốc: `ac003ca` (main)
- Đầu vào: [audit code](../../discovery/01-codebase-audit.md), [research](../../discovery/02-research.md), báo cáo Đồ án chuyên ngành, và bốn ghi chú trong `research_notes/` (agentic RAG, function calling, độ trễ, bộ nhớ) do một session khác tạo; tôi dùng phần kết luận của chúng và đã kiểm tra lại riêng việc Groq tắt model
- Quyết định chi tiết: [docs/adr/](../../adr/) · Kế hoạch đánh giá: [docs/eval/plan.md](../../eval/plan.md)

Quy ước: **(bạn chọn)** là điều chủ đồ án đã quyết; **(tôi chọn)** là quyết định của người viết, cần bạn soát; "(chưa kiểm chứng)" là thông tin chưa được xác nhận từ nguồn gốc.

---

## 1. Ý định

Đề bài yêu cầu hai thứ: chatbot hỏi đáp về yêu cầu, nội dung, quy định của bài tập lớn (giai đoạn 1) và công cụ phân tích bài làm, đối chiếu với chuẩn đầu ra, cho báo cáo và gợi ý cải tiến (giai đoạn 2), "từ đó hỗ trợ giảng viên trong quản lý và cải tiến chương trình".

Bản hiện tại mới có giai đoạn 1 ở mức chạy được: không trích dẫn nguồn, không có số liệu đánh giá chạy lại được, có lỗ hổng bảo mật, và chưa có gì của giai đoạn 2. Bản v2 nhằm ba điều:

1. Sinh viên nhận câu trả lời **kiểm chứng được** (chỉ tới trang và mục của đề) trong vài giây, thay vì chờ forum trung bình 4,76 ngày.
2. Giảng viên có **bằng chứng theo từng chuẩn đầu ra** cho từng bài làm và cho cả lớp, do máy thu thập và do giảng viên duyệt.
3. Hội đồng thấy **số liệu chạy lại được**: bản mới so với bản cũ, và công cụ so với giảng viên.

Điểm khác với NotebookLM hay ChatGPT: hệ thống biết đề nào, phiên bản nào, quy định nào; không viết hộ lời giải; có giảng viên trong vòng lặp; và nối được "sinh viên hỏi gì" với "sinh viên đạt gì" trên cùng một bài tập lớn.

## 2. Mục tiêu, ngoài phạm vi, và điều làm hỏng đồ án

**Mục tiêu**

| # | Mục tiêu | Đo bằng |
|---|---|---|
| G1 | Trả lời đúng câu hỏi về đề, có trích dẫn kiểm chứng được | Bộ câu hỏi chuẩn: độ đúng, tỉ lệ trích dẫn hợp lệ |
| G2 | Nói rõ khi đề không quy định, và chuyển được cho giảng viên | Tỉ lệ nhận diện đúng loại câu "đề không quy định" |
| G3 | Không đưa code lời giải | Tỉ lệ lọt code trên bộ câu hỏi xin code |
| G4 | Sinh viên tự kiểm tra bài trước khi nộp (quy định, biên dịch, test mẫu, rò rỉ bộ nhớ) | Chạy đúng trên bộ bài mẫu có lỗi biết trước |
| G5 | Báo cáo mức đạt từng chuẩn đầu ra cho mỗi bài làm, có bằng chứng và gợi ý | Đồng thuận với giảng viên chấm tay |
| G6 | Báo cáo lớp theo chuẩn đầu ra, đặt cạnh phần đề bị hỏi nhiều nhất | Giảng viên dùng được trong demo |
| G7 | Một lệnh dựng được cả hệ thống; một lệnh chạy lại bộ đánh giá | CI + script |

**Ngoài phạm vi**

- Thay thế hệ thống chấm điểm chính thức (BKeL/LMS). Công cụ đo chuẩn đầu ra, không ra điểm tổng kết.
- Phát hiện bài do AI viết; tự động kết luận đạo văn.
- Ngôn ngữ ngoài C++; môn không có bài tập lớn lập trình.
- Đăng nhập bằng tài khoản trường, đồng bộ danh sách lớp, tích hợp LMS.
- Microservices, Kubernetes, GraphRAG, fine-tune model, hệ đa agent.
- Index song song bản tiếng Việt và tiếng Anh của cùng một đề: mỗi phiên bản đề có một file chính được index.
- Gộp mức đạt chuẩn đầu ra của nhiều bài tập lớn thành một con số cho cả môn: báo cáo đặt các bài cạnh nhau, không cộng.
- Chuyển dữ liệu chat và tài liệu của bản cũ sang bản mới.
- Bộ nhớ dài hạn theo từng sinh viên ("em này yếu gì"): là dữ liệu cá nhân gắn với kết quả học tập, bằng chứng lợi ích còn yếu.
- MCP server cho tài liệu môn học: model phía client nằm ngoài kiểm soát sẽ đọc đề và viết code, vô hiệu hoá luật không viết code lời giải.
- Đọc PDF scan hoặc ảnh (OCR); định dạng PPTX, XLSX, HTML, `.doc` đời cũ; index file khung và tài liệu phụ ngoài file đề chính (mục 8.1).
- Ứng dụng di động.

**Dù chạy được vẫn là thất bại nếu**

- Bot đưa code lời giải cho sinh viên (đề quy định dùng code không hiểu là gian lận, 0 điểm cả môn).
- Bot trả lời tự tin một điều đề không nói, hoặc trích dẫn một trang không chứa điều đó.
- Mức đạt hoặc nhận xét **đánh giá** do LLM sinh ra tới tay sinh viên mà giảng viên chưa duyệt. (Câu trả lời của chatbot là tư vấn, luôn gắn nhãn AI, không thuộc trường hợp này.)
- Testcase ẩn tới tay sinh viên hoặc vào prompt; tên hoặc mã số sinh viên rời khỏi hệ thống (vào prompt, log, trace, file xuất).
- Số liệu trong luận văn không chạy lại được từ repo.

## 3. Ràng buộc

- Nhóm 2 người. Ngân sách gần 0: ưu tiên free tier và mã nguồn mở (giả định của tôi, xem câu hỏi mở).
- Giữ `frontend/` (Next.js) và `backend/` (NestJS) đang chạy; thay đổi API và schema theo kiểu thêm vào, không phá client cũ trong lúc chuyển.
- MongoDB Atlas free: 0,5 GB, tối đa 3 search/vector index mỗi cluster. Bản cũ đang dùng đủ 3 (`vector_index`, `full_text_search`, `vector_cache`).
- Free tier của LLM có hạn mức ngày thấp và dùng dữ liệu gửi lên để cải thiện sản phẩm (Gemini): phải ẩn danh trước khi gửi, và phải tính quota cho việc chạy bộ đánh giá.
- Chạy code C++ của sinh viên cần máy có Docker; không chạy được trên host miễn phí kiểu Render.
- Quy trình phát triển: superpowers cho toàn bộ vòng đời **(bạn chọn)**, xem mục 16.

## 4. Các hướng đã cân nhắc

| | Hướng 1: nâng cấp tại chỗ | **Hướng 2: tách AI service Python (bạn chọn)** |
|---|---|---|
| Hình dạng | Một backend NestJS chia module + worker; Python chỉ chạy việc nền | NestJS giữ auth và CRUD; toàn bộ hỏi đáp, nạp tài liệu, đánh giá bài làm nằm trong service Python |
| Được | Giữ gần hết code; một thứ trên đường request | Dùng trọn hệ sinh thái AI và đánh giá của Python; ranh giới chia việc rõ cho 2 người |
| Mất | Thư viện Python phải gọi vòng qua worker | Viết lại pipeline hỏi đáp; stream qua 2 chặng; 2 bộ CI |

Đã loại: microservices đầy đủ (4–5 service và broker cho đội 2 người, không đổi được gì ở buổi bảo vệ); một agent tool-calling thuần (nhiều lời gọi LLM mỗi câu, đụng hạn mức free tier, khó làm ablation); GraphRAG (GraphRAG-Bench cho thấy không hơn RAG thường ở quy mô này).

**Thiết kế này trả giá của Hướng 2 bằng bốn luật** (mục 5.2): một cửa công khai duy nhất, AI service không giữ trạng thái hội thoại, mỗi collection một service ghi, và cả hệ thống chạy sau một reverse proxy trên một máy để không có hai lần cold start.

## 5. Kiến trúc

### 5.1 Sơ đồ

Mức ngữ cảnh:

```
Sinh viên ───┐                          ┌── LLM + embedding API (Gemini chính, Groq dự phòng)
Giảng viên ──┼──> SmartAssignAI ────────┼── Langfuse Cloud (trace)
Quản trị ────┘                          └── SMTP (đã có)
```

Mức container:

```
Trình duyệt
   │ HTTPS, một origin
   ▼
reverse proxy (Caddy)
   ├── /        ──> web      Next.js 15: chat có streaming, bảng trích dẫn, dashboard giảng viên
   └── /api/*   ──> api      NestJS: cửa công khai duy nhất. Auth cookie JWT, phân quyền,
                     │       CRUD, quota, lưu hội thoại, proxy stream
                     │ HTTP nội bộ + SSE, Bearer token dịch vụ, X-Request-Id
                     ▼
                  ai-api     FastAPI: trả lời câu hỏi (stream), nhận job nạp tài liệu và đánh giá
                     │
      ┌──────────────┼───────────────────────┐
      ▼              ▼                       ▼
   MongoDB        ai-worker               runner  (máy có Docker)
   + GridFS       nạp tài liệu,           biên dịch và chạy C++ của sinh viên
                  LLM đọc code            trong container dùng một lần, phân tích tĩnh
```

`ai-api`, `ai-worker`, `runner` là ba tiến trình từ cùng một codebase `ai/`.

### 5.2 Bốn luật ranh giới

1. **Một cửa công khai.** Trình duyệt chỉ nói chuyện với `api`. `ai-api` không có route công khai, chỉ nhận request có token dịch vụ. Mọi kiểm tra "ai được làm gì" nằm ở NestJS; AI service tin danh tính NestJS chuyển sang.
2. **AI service không giữ trạng thái hội thoại.** Mỗi request trả lời mang đủ câu hỏi, lịch sử gần nhất, tóm tắt cũ và phạm vi (bài tập lớn nào). Nhờ vậy bộ đánh giá gọi đúng endpoint mà người dùng thật gọi.
3. **Mỗi collection một service ghi.** Service kia muốn dữ liệu thì nhận qua request hoặc gọi API, không ghi thẳng. Ngoại lệ duy nhất: `runner` và `ai-worker` đọc file từ GridFS do NestJS ghi.
4. **Code của sinh viên chỉ chạy trong `runner`**, không bao giờ trong `api`, `ai-api` hay `ai-worker`.

### 5.3 Trách nhiệm từng phần

| Phần | Giữ | Bỏ |
|---|---|---|
| `backend/` (NestJS) | Auth, người dùng, môn học, phiên chat, tin nhắn; thêm bài tập lớn, phiên bản đề, FAQ, câu chuyển giảng viên, tiêu chí, bài nộp, bản đánh giá, báo cáo | Toàn bộ lời gọi LLM và embedding trong `ChatService`; `utils/generateTitle.ts`; các dependency `@google/generative-ai`, `@google/genai`, `groq-sdk`, `cohere-ai`, `langchain`, `pdf-parse` |
| `ai/` (Python, mới) | Nạp tài liệu, trả lời, kiểm soát đầu ra, đọc code theo rubric, hàng đợi job, chạy sandbox, bộ đánh giá | — |
| `frontend/` | Các trang hiện có | Gọi thẳng `localhost:3001`; trang `app/chatbot` cũ |
| `test.py` | — | Thay bằng `ai/` |

### 5.4 Bố cục repo

```
backend/    NestJS (giữ)
frontend/   Next.js (giữ)
ai/         Python: app (FastAPI), pipelines, jobs, runner, eval, tests
deploy/     compose cho dev và prod, cấu hình reverse proxy
docs/       discovery, adr, eval, superpowers/{specs,plans}
```

### 5.5 Lựa chọn công nghệ

| Tầng | Chọn (tôi chọn, trừ khi ghi khác) | Phương án thay | Lý do |
|---|---|---|---|
| AI service | FastAPI (đã dùng trong `test.py`) | — | Đội đã biết |
| Điều phối pipeline hỏi đáp | LangGraph 1.x, mỗi bước là một node | Pydantic AI; hàm Python thuần | Đồ thị vẽ được thẳng vào luận văn, trace theo từng node, đã ổn định 1.0. Node là hàm thường nên đổi được |
| Gọi LLM | Một lớp client duy nhất, model chính + dự phòng dùng chung một prompt, output có cấu trúc kiểm bằng Pydantic. Mỗi lời gọi có timeout; gặp 429, 5xx hoặc timeout thì thử lại tối đa một lần rồi chuyển sang model dự phòng; cả request có ngân sách thời gian | — | Thay cho việc mỗi prompt viết hai bản, và cho vòng thử lại chỉ bắt lỗi 503 của bản cũ (`backend/src/modules/chat/chat.service.ts:166`, `:552`, `:664`, `:877`, `:981`) |
| Model sinh | Gemini Flash (chính), model mở trên Groq (dự phòng); **ID model là cấu hình**, và mỗi lượt ghi lại model thật mà nhà cung cấp trả về | OpenRouter | Free tier; code hiện tại đã theo cặp này. Hai ID Groq trong code đã bị tắt từ 16/08/2026 nên phải chọn ID còn sống lúc lập kế hoạch |
| Embedding | Embedding API của Gemini, 768 chiều | `bge-m3` hoặc bản tinh chỉnh tiếng Việt chạy cục bộ, làm nhánh so sánh trong đánh giá | Không cần RAM cho model; nhận chunk dài. Model cũ cắt input ở 128 token |
| Vector + full-text | MongoDB Atlas (`$vectorSearch`, `$search`), gộp RRF trong code như hiện tại | `$rankFusion` nếu cluster hỗ trợ (chưa kiểm chứng trên free tier) | Không thêm database thứ hai |
| Dev và CI | Image `mongodb/mongodb-atlas-local` | — | Chạy được search cục bộ, không đụng index trên Atlas |
| Hàng đợi job | Collection `Job` trong MongoDB, worker nhận job bằng cập nhật nguyên tử có thời hạn giữ | Redis + ARQ/Celery | Không thêm thành phần; `runner` chỉ cần kết nối đi ra tới MongoDB nên đặt được trên laptop hoặc VM khác |
| Lưu file | GridFS | Object storage tương thích S3 | Đề vài MB, bài nộp vài KB; không thêm thành phần |
| Đọc tài liệu (PDF, DOCX, MD, TXT) | Mỗi định dạng một bộ đọc, cùng một dạng đầu ra (mục 8.1); thư viện chọn bằng spike (mục 21) | Một thư viện đọc mọi định dạng (Docling) | Benchmark của các nhà cung cấp mâu thuẫn nhau; phần sau bộ đọc không phụ thuộc thư viện nên đổi được |
| Sandbox | Container Docker dùng một lần, khoá mạng và tài nguyên (mục 12.3) | Piston; gVisor để gia cố | Judge0 từng có lỗ hổng thoát sandbox |
| Trace | Langfuse Cloud (gói miễn phí) | Phoenix tự host | Tự host Langfuse quá nặng |
| Đánh giá | Ragas + các kiểm tra tất định tự viết | DeepEval | Đã ở Python |
| Test | pytest + ruff (`ai/`); jest (`backend/`); Vitest (`frontend/`, thêm mới); Playwright cho 3 luồng chính | — | Frontend hiện không có test runner |

Phiên bản cụ thể của từng thư viện chốt ở bước lập kế hoạch, sau khi đọc tài liệu của đúng phiên bản đó.

## 6. Mô hình dữ liệu

Tên dưới đây là tên model; tên collection thật của các model cũ do Mongoose đặt, người lập kế hoạch đọc từ database. Mọi thay đổi trên model cũ là **thêm field tuỳ chọn**.

### 6.1 NestJS ghi

| Model | Trạng thái | Field chính |
|---|---|---|
| `User`, `RefreshToken`, `ResetToken` | giữ nguyên | — |
| `Course` | thêm | `outcomes: [{code, description}]` — chuẩn đầu ra môn học |
| `Assignment` | mới | `courseId`, `semester` (vd "HK251"), `index`, `title`, `lecturerIds[]`, `compileCommand`, `submitFiles[]`, `rules {allowedIncludes[], bannedPatterns[]}`, `protectedIdentifiers[]`, `outcomes: [{code, description, courseOutcomeCodes[]}]`, `outcomeThreshold`, `currentSpecId`, `status` |
| `DocumentFile` | thêm | `assignmentId`, `kind` (`spec`/`starter`/`other`), `format` (`pdf`/`docx`/`md`/`txt`, NestJS nhận diện lúc tải lên), `version`, `language`, `storageId`, `ingestStatus`, `ingestError`, `ingestWarnings[]`, `changeSummary`. Chỉ file `spec` được index; bản ngôn ngữ thứ hai của đề lưu dưới dạng `other` |
| `ChatSession` | thêm | `assignmentId` (phiên cũ chỉ có `courseId`); `summarizedUntil` (tin nhắn cuối cùng đã nằm trong `summaryContext`) |
| `Message` | thêm | `status`, `citations[]`, `mode`, `traceId`, `usage`, `feedback {rating, reason}` |
| `Escalation` | mới | `assignmentId`, `messageId`, `question`, `reason`, `status`, `answeredBy`, `faqEntryId` |
| `FaqEntry` | mới | `assignmentId`, `question`, `answer`, `appliesFromVersion`, `authorId`, `status` |
| `Criterion` | mới | `assignmentId`, `code`, `title`, `description`, `levels[]`, `outcomeCodes[]`, `evidence` (`tests`/`static`/`review`), `config`, `specSections[]`, `weight`, `threshold` |
| `TestGroup` | mới | `assignmentId`, `name`, `visibility` (`public`/`hidden`), `kind` (`io`/`driver`), `compileCommand` (mặc định lấy của bài tập lớn), `compare` (`exact`/`trim`), `storageId` (zip, định dạng ở mục 11.1) |
| `Submission` | mới | `assignmentId`, `studentRef` (mã ngẫu nhiên), `studentLabel` (chỉ giảng viên thấy), `source` (`student`/`bulk`), `llmReviewAllowed`, `uploadedBy`, `files[{name, storageId, sha256}]`, `mode` (`self_check`/`assessment`), `jobId`, `status` |
| `Assessment` | mới | `submissionId`, `criteria[{code, score, aiComment, evidenceRefs[], lecturerScore, lecturerComment}]`, `outcomes[{code, attainment}]`, `suggestions[]`, `status` (`draft`/`reviewed`/`released`), `reviewedBy` |

`citations[]` mỗi phần tử: `{documentId, version, ref, page, section, quote, kind}` với `kind` là `spec` hoặc `faq`. `ref` là nhãn đơn vị định vị (mục 8.1); `page` để trống khi tài liệu không có trang.

Chuẩn đầu ra có ba tầng: tiêu chí (`Criterion`) → chuẩn đầu ra của đề (`Assignment.outcomes`) → chuẩn đầu ra môn học (`Course.outcomes`). Giảng viên khai báo cả ba; hệ thống gợi ý tầng giữa từ mục "Chuẩn đầu ra" của đề.

### 6.2 AI service ghi

| Model | Field chính |
|---|---|
| `KbPage` | `documentId`, `ref`, `page`, `sectionPath`, `text`. Mỗi bản ghi là một đơn vị định vị: một trang (PDF) hoặc một mục (DOCX, MD, TXT); `page` chỉ có với PDF (mục 8.1) |
| `KbChunk` | `documentId`, `assignmentId`, `courseId`, `kind` (`spec`/`faq`), `version`, `ref`, `page`, `sectionPath`, `text`, `contextNote`, `embedding`, `embeddingModel`, `ingestRunId` |
| `Job` | `type` (`ingestion`/`assessment`), `stage`, `status`, `payload`, `result`, `attempts`, `lockedUntil`, `idempotencyKey`, `error` |

### 6.3 Dữ liệu cũ

Model `Metadata` (chunk cũ) và `CacheAnswer` không còn ai đọc sau mốc M1. Semantic cache bị bỏ: nó dùng chung câu trả lời giữa các sinh viên kể cả khi câu hỏi phụ thuộc hội thoại riêng (A8 trong audit); FAQ do giảng viên duyệt thay vai trò của nó.

Báo cáo trong `reports/` khuyên giữ cache nếu thêm sáu điều kiện (lọc cứng theo bài và phiên bản đề, chỉ câu đầu phiên, giữ bước LLM xác nhận, nâng ngưỡng, và hai điều kiện nữa). Tôi vẫn bỏ. Một lần trúng cache vẫn cần một lời gọi LLM xác nhận, bằng đúng số lời gọi của một câu trả lời `full_context` (mục 9), nên cache chỉ còn tiết kiệm token. Đổi lại là rủi ro trả câu của phiên bản đề khác mà không có dấu hiệu gì, và index thứ ba trong 3 index của Atlas free.

Vì giới hạn 3 index: đo baseline của bản cũ **trước**, sau đó mới xoá 3 index cũ và tạo index cho `KbChunk` trên cluster Atlas. Trong lúc phát triển dùng MongoDB cục bộ.

Chủ đồ án quyết định ngày 2026-12-11: đo baseline A0 trên MongoDB Atlas cục bộ (`mongodb/mongodb-atlas-local` trong `deploy/compose.dev.yml`), không trên cluster Atlas. Ba index cũ được dựng lại theo các truy vấn trong code (`deploy/mongo/search-indexes.js`). Báo cáo kết quả A0 phải ghi rõ điều kiện đo này. Hệ quả: A0 vẫn chạy lại được sau khi cluster Atlas chuyển sang index của `KbChunk`.

### 6.4 Bổ sung đã duyệt khi đóng M1 (chủ repo duyệt 2026-12-13)

Collection, field và index dưới đây có trong code M1 nhưng không nằm trong bảng 6.1, 6.2 (đầu vào O5 của [chỉ mục M1](../plans/2026-12-11-m1-index.md)). `Job.type` và `Job.stage` đã có ở bảng 6.2. Số dòng đo tại commit `7920bf7`.

| Bổ sung | Nội dung | Định nghĩa |
|---|---|---|
| Collection `kbdocuments` (AI service ghi) | Con trỏ lượt nạp hiệu lực của từng tài liệu, `_id` là `documentId`: `assignmentId`, `courseId`, `version`, `format`, `activeRunId`, `specTokens`, `unitCount`, `updatedAt` | `ai/pipelines/kb/store.py:42-64`, `:71`, `:126` |
| `KbPage.ingestRunId`, `KbPage.order` | Lượt nạp sinh ra đơn vị và thứ tự đọc | `ai/pipelines/kb/store.py:84-85` |
| `sectionNo` | Số mục của đơn vị (vd `3.1`), có ở `KbPage`, `KbChunk` và mỗi phần tử `citations[]` | `ai/pipelines/kb/store.py:89`, `:110`; `ai/pipelines/answer/schemas.py:73`; `backend/src/model/schemas/message.schema.ts:26` |
| `DocumentFile.ingestJobId` | Job nạp của phiên bản đề | `backend/src/model/schemas/document.schema.ts:98-99` |
| `DocumentFile.ingestSummary` | `unitCount`, `specTokens`, `tokenEstimate`, `outline[]`, `suggestedProtectedIdentifiers`; gợi ý mới ở M2/M3 thêm phẳng theo dạng `suggestedXxx` | `backend/src/model/schemas/document.schema.ts:36-45`, `:101-102` |
| `Assignment.specVersionSeq` | Bộ đếm cấp số phiên bản đề, tăng nguyên tử bằng `$inc` | `backend/src/model/schemas/assignment.schema.ts:43-45` |
| `Message.checks` | `citationsDropped`, `codeBlocksReplaced` | `backend/src/model/schemas/message.schema.ts:32-35`, `:74-75` |
| `User.llmConsentAt`, `User.llmConsentVersion` | Đồng ý gửi dữ liệu cho nhà cung cấp LLM, có phiên bản | `backend/src/model/schemas/user.schema.ts:51-56` |
| `Job.documentId`, `Job.leaseToken`, `Job.availableAt`, `Job.createdAt`, `Job.updatedAt` | Tài liệu của job nạp; mã của một lần nhận job; thời điểm sớm nhất được nhận (lùi lịch khi thử lại); dấu thời gian | `ai/jobs/queue.py:99`, `:171`, `:103-105` |
| Bucket GridFS `documents` | File tài liệu do NestJS ghi, `ai-worker` đọc | `backend/src/modules/storage/gridfs-storage.ts:16` |
| Index | unique `jobs {idempotencyKey}`; `jobs {type, status, availableAt}`; `kbpages {documentId, ingestRunId, order}`; `kbchunks {documentId, ingestRunId}`; `messages {sessionId, createdAt: -1, _id: -1}`; `chatsessions {userId, createdAt: -1}`; unique partial `documentfiles {assignmentId, kind, version}` (chỉ tài liệu có `assignmentId`); unique `assignments {courseId, semester, index}` | `ai/jobs/queue.py:87-88`; `ai/pipelines/kb/store.py:74-75`; `backend/src/model/schemas/message.schema.ts:80`; `backend/src/model/schemas/chatSession.schema.ts:35`; `backend/src/model/schemas/document.schema.ts:107-113`; `backend/src/model/schemas/assignment.schema.ts:49-52` |
| Cảnh báo nạp `exceeds_full_context_budget` | `count` là số token ước lượng của cả đề (`specTokens`), không phải số lần | `ai/jobs/ingestion.py:124-125` |

### 6.5 Bổ sung đã duyệt ở M2 (người điều phối duyệt 2026-12-23 theo uỷ quyền "auto approve" của chủ repo)

Collection, field, index và giá trị dưới đây có trong code M2 nhưng không nằm trong bảng 6.1, 6.2 (đầu vào O9, hợp đồng K11–K15 của [chỉ mục M2](../plans/2026-12-11-m2-index.md)). Mọi bổ sung chỉ thêm, không đổi field cũ. Số dòng đo tại commit `8fe6a42`.

| Bổ sung | Nội dung | Định nghĩa |
|---|---|---|
| Collection `chatquotas` (NestJS ghi) | Số câu đã hỏi của một người trong một ngày giờ Việt Nam: `userId`, `day` (`YYYY-MM-DD`), `count`, `createdAt`. Unique `{userId, day}`; TTL trên `createdAt` 259.200 giây (3 ngày) | `backend/src/model/schemas/chatQuota.schema.ts:7`, `:10`, `:13`, `:16`, `:19`, `:23`, `:24` |
| `Message.checks.codeBlocksReviewed` | Số lời xét khối code vùng xám của câu trả lời; tuỳ chọn, không có mặc định, nên tin nhắn trước M2 không có field này | `backend/src/model/schemas/message.schema.ts:36` |
| `final.checks.codeBlocksReviewed` | Cùng số đó trong sự kiện `final` của stream; `0` khi không có lời xét | `ai/pipelines/answer/schemas.py:93` |
| `final.retrieval` | `null` ở `full_context`; ở `retrieval` là `chunkRefs`, `unitRefs`, `identifierRefs`, chỉ chứa `ref`. Chỉ phục vụ đánh giá, **không lưu vào `Message`** | `ai/pipelines/answer/schemas.py:99`, `:100`, `:101`, `:115` |
| Search index `kb_chunk_vector` trên `kbchunks` | `vectorSearch`: `embedding` 768 chiều, `cosine`; lọc theo `documentId`, `ingestRunId`, `assignmentId`, `kind`. `ai-api` tạo khi thiếu, không xoá, không sửa | `ai/pipelines/retrieval/indexes.py:11`, `:13`, `:14` |
| Search index `kb_chunk_text` trên `kbchunks` | `search`, `dynamic: false`: `text`, `contextNote` kiểu `string`, bốn field lọc trên kiểu `token` | `ai/pipelines/retrieval/indexes.py:12`, `:13` |
| `step.name` | Thêm `rewrite_query`, `retrieve`, `review_code` | `ai/pipelines/answer/schemas.py:61` |
| `error.code` của stream | Thêm `retrieval_unavailable` | `ai/pipelines/answer/schemas.py:130` |
| Mã lỗi 429 của route hỏi đáp | `daily_quota_exceeded` (thân thêm `limit`, `resetAt`), `ip_rate_limited` (kèm header `Retry-After`) | `backend/src/common/api-error.ts:19`, `:20` |
| Cách đếm dòng của một khối code (sửa sau review toàn nhánh M2, M2-FR-1) | Số dòng của một khối là số dòng khác trống hoặc số câu lệnh, lấy số lớn hơn, để code dồn nhiều câu lệnh vào một dòng không lọt | `classify_block` trong `ai/pipelines/answer/code_guard.py` |
| Cộng dồn mảnh code trên cả câu trả lời (M2-FR-1) | Khi bật xét vùng xám, các mảnh code C/C++ còn được cộng dồn trên cả câu trả lời: tổng quá ngưỡng thì mọi mảnh được model phụ xét chung một lần, và bị từ chối, lỗi hoặc quá giờ thì mọi mảnh bị thay; vì vậy phần chữ từ mảnh code đầu tiên chỉ hiện ra khi câu trả lời đã xong. Giới hạn đã biết (để M6): code viết từng câu lệnh trong dấu nháy ngược giữa câu văn hay ô bảng không được cộng vào tổng; câu lệnh có chữ giải thích theo sau trên cùng dòng, thẻ `<code>…</code><br>` từng dòng, và phần đuôi không quá 3 dòng sau một khối đã bị từ chối vẫn lọt; danh sách tiếng Việt có mục kết thúc bằng `;` bị coi nhầm là C++ | `CodeGuard` trong `ai/pipelines/answer/code_guard.py` |

### 6.6 Bổ sung đã duyệt ở M3 (người điều phối duyệt 2026-12-23 theo uỷ quyền "auto approve" của chủ repo)

Collection, field, index và giá trị dưới đây có trong code M3 nhưng không nằm trong bảng 6.1, 6.2 (hợp đồng K16–K23 của [phụ lục M3](../plans/2026-12-11-m3-contracts.md), quyết định I14, I15 của [chỉ mục M3](../plans/2026-12-11-m3-index.md)). Mọi bổ sung chỉ thêm, không đổi field cũ. Số dòng đo tại commit `23cbe70`, đối chiếu lại với code ngày 2026-12-24 tại `62674c0`.

| Bổ sung | Nội dung | Định nghĩa |
|---|---|---|
| Collection `notifications` (NestJS ghi) | Thông báo trong ứng dụng: `userId`, `kind` (`escalation_resolved`/`spec_updated`), `assignmentId`, `subjectId` (id câu chuyển hoặc phiên bản đề), `payload`, `readAt`. Unique `{userId, kind, subjectId}`: một việc chỉ báo một lần cho mỗi người | `backend/src/model/schemas/notification.schema.ts:15`, `:17`, `:20`, `:27`, `:30`, `:33`, `:36`, `:41` |
| `Escalation` (collection `escalations`), thêm field | `sessionId` (đường tìm người hỏi, không lưu `userId`), `botAnswer`, `botStatus`, `answeredBy`, `resolution` (nội dung FAQ giảng viên đã gửi), `resolutionNote`, `resolvedAt`, `settledAt` (mọi bước sau khi giải quyết đã xong). `reason`: `not_in_spec`/`low_confidence`/`student_flagged`; `status`: `open`/`answered`/`closed`. Unique `messageId` | `backend/src/model/schemas/escalation.schema.ts:41`, `:47`, `:50`, `:59`, `:62`, `:68`, `:71`, `:75`; `:7`, `:13`, `:79` |
| `FaqEntry` (collection `faqentries`), thêm field | `seq` (số mục trong bài, thành `f<seq>`), `revisionOf`, `sourceEscalationId`, `ingestJobId`, `ingestStatus`, `ingestError`, `retiredAt`, `retiredBy`, `removedAt` (AI service đã gỡ khỏi kho), `replacement` (nội dung bản thay, giữ để làm nốt khi lần sửa bị đứt), `replacedBy` | `backend/src/model/schemas/faqEntry.schema.ts:31`, `:49`, `:52`, `:55`, `:58`, `:61`, `:64`, `:67`, `:71`, `:74`, `:77` |
| `Assignment.faqSeq` | Bộ đếm cấp `seq` của FAQ, tăng nguyên tử bằng `$inc` | `backend/src/model/schemas/assignment.schema.ts:74` |
| `Message.feedback.updatedAt` | Lần đánh dấu gần nhất, cạnh `rating` và `reason` đã có ở bảng 6.1 | `backend/src/model/schemas/message.schema.ts:50` |
| `Message.checks.faqUnits`, `faqUnitsOmitted` | Số mục FAQ nằm trong prompt và số mục bị bỏ vì ngân sách; tuỳ chọn, tin nhắn trước M3 không có | `backend/src/model/schemas/message.schema.ts:38`, `:39` |
| `final.checks.faqUnits`, `faqUnitsOmitted` | Cùng hai số đó trong sự kiện `final` của stream; `0` khi bài không có FAQ | `ai/pipelines/answer/schemas.py:94`, `:95` |
| `KbDocument.kind` | `spec` hoặc `faq`; bản ghi cũ không có thì đọc là `spec` | `ai/pipelines/kb/store.py:64`, `:97` |
| `KbChunk.kind` nhận `faq` | Mỗi mục FAQ là một `KbPage` có `ref` là `f<seq>` và một hoặc nhiều `KbChunk` mang `kind` của tài liệu | `ai/jobs/ingestion.py:251`, `:276`; `ai/pipelines/kb/store.py:153` |
| `DocumentFile.previousDocumentId` | Bản đang áp dụng lúc tải bản này lên | `backend/src/model/schemas/document.schema.ts:130` |
| `DocumentFile.versionDiff` | Khác biệt so với bản trước, đúng dạng K18; chỉ giảng viên thấy | `backend/src/model/schemas/document.schema.ts:133` |
| `DocumentFile.changeSummary` | Ở bảng 6.1 là một field; M3 định dạng thành `text`, `source` (`llm`/`lecturer`), `status` (`draft`/`confirmed`), `model`, `confirmedBy`, `confirmedAt` | `backend/src/model/schemas/document.schema.ts:59`, `:136` |
| `DocumentFile.noticeDueSince` | Lúc bản này thay bản trước mà sinh viên chưa được báo; `null` khi đã báo xong | `backend/src/model/schemas/document.schema.ts:141` |
| `Job.stage` thêm `comparing` | Bước so hai phiên bản đề, giữa `storing` và `done` | `ai/jobs/queue.py:15` |
| Job giữ chỗ của tài liệu đã gỡ | `DELETE /v1/documents/{id}` để lại một job `failed` có `error.code` là `canceled`, kể cả khi job đã `succeeded`, để lần nạp tới muộn không chạy | `ai/jobs/queue.py:359`, `:362`, `:388` |
| Request nạp | Loại `faq`; field tuỳ chọn `previousDocumentId` của loại `spec` | `ai/app/schemas.py:48`, `:39` |
| `result` của job nạp | `versionDiff`, `changeSummaryDraft`; cảnh báo `previous_version_not_found`, `version_diff_failed`, `change_summary_failed` | `ai/app/schemas.py:134`, `:135`; `ai/jobs/ingestion.py:123`, `:139`, `:165` |
| Route `POST /v1/feedback` | Nhận `traceId`, `rating` (đúng/sai), trả `scored`; không nhận chữ của sinh viên | `ai/app/routes/feedback.py:16`; `ai/app/schemas.py:160` |
| Mã lỗi của NestJS | Mười mã K23, từ `message_not_found` tới `personal_data_found` | `backend/src/common/api-error.ts:22`, `:31` |
| Index | `notifications {userId, createdAt: -1}`; sparse `notifications {payload.faq.id}`; `escalations {assignmentId, status, createdAt: -1}`, `{sessionId}`; unique `faqentries {assignmentId, seq}`; `faqentries {assignmentId, status}`; unique partial `faqentries {sourceEscalationId}` và `{revisionOf}` (chỉ bản ghi có field đó); `chatsessions {assignmentId}`; `kbdocuments {assignmentId, kind, version}` | `backend/src/model/schemas/notification.schema.ts:44`, `:46`; `backend/src/model/schemas/escalation.schema.ts:80`, `:81`; `backend/src/model/schemas/faqEntry.schema.ts:81`, `:82`, `:85`, `:92`; `backend/src/model/schemas/chatSession.schema.ts:37`; `ai/pipelines/kb/store.py:123` |

Giảng viên sửa hoặc rút một mục FAQ thì mọi thông báo `escalation_resolved` đang mang mục đó được sửa theo và trở lại chưa đọc: `payload.faq` thành nội dung bản thay, hoặc `null` kèm ghi chú đã rút khi không có bản thay (`backend/src/modules/notification/notification.service.ts:108-120`, gọi từ `backend/src/modules/faq/faq.service.ts:173-186`).

Hai giới hạn đã biết, để lại cho M6 (cách xử lý ở "Giới hạn đã biết" của [runbook M3](../../eval/runbook-m3.md)):

- Bộ chặn code cũng ẩn code do giảng viên viết trong FAQ khi bot chép lại (`ai/pipelines/answer/code_guard.py:547-549`), trong khi trích dẫn của câu đó vẫn hiện nguyên đoạn code (`ai/pipelines/answer/citations.py:149`).
- Nạp một mục FAQ cần nhà cung cấp embedding (`ai/jobs/ingestion.py:218-227`) dù không chỗ nào đọc embedding của FAQ (`ai/pipelines/answer/graph.py:138-139`); mục có job lỗi thì ở lại `failed`, không có nút thử lại, và cách ra là lưu lại mục đó với đúng nội dung cũ (`backend/src/modules/faq/faq.controller.ts:51`, `backend/src/modules/faq/faq.service.ts:155-167`).

### 6.7 Bổ sung đã duyệt ở M4 (người điều phối duyệt 2026-12-23 theo uỷ quyền "auto approve" của chủ repo)

Collection, field, index, route và biến dưới đây có trong code M4 nhưng không nằm trong bảng 6.1, 6.2 (đầu vào O2, O3, hợp đồng C1–C11 của [chỉ mục M4](../plans/2026-12-11-m4-index.md)). Mọi bổ sung chỉ thêm, không đổi field cũ. Số dòng đo tại commit `ec2cfcf`, đối chiếu lại với code ngày 2026-12-24 tại `62674c0`.

| Bổ sung | Nội dung | Định nghĩa |
|---|---|---|
| Collection `submissions` (NestJS ghi) | Bài nộp. Ngoài bảng 6.1: `files[].size`; `snapshot`, `snapshotHash` (cấu hình tại lúc nộp); `contentKey` (nhận ra bài nộp lại giống hệt), `dedupeKey` (chặn hai lượt trùng chạy cùng lúc); `stage`; `checkResult` (chép từ `Job.result`); `error` | `backend/src/model/schemas/submission.schema.ts:23`, `:74`, `:77`, `:80`, `:84`, `:90`, `:93`, `:96` |
| Index `submissions` | unique partial `{dedupeKey}` (chỉ khi là chuỗi); `{assignmentId, mode, uploadedBy, createdAt: -1}` | `backend/src/model/schemas/submission.schema.ts:104-110`, `:111-117` |
| Collection `testgroups` (NestJS ghi) | Nhóm test. Ngoài bảng 6.1: `filename`, `size`, `sha256`, `caseNames`, `uncompressedSize`, `createdBy`. M4 chỉ nhận `visibility = public`. Index `{assignmentId, createdAt}` | `backend/src/model/schemas/testGroup.schema.ts:42`, `:45`, `:48`, `:51`, `:55`, `:58`, `:62` |
| Collection `selfcheckquotas` (NestJS ghi) | Số lượt tự kiểm tra của một người trong một ngày giờ Việt Nam: `userId`, `day`, `count`, `createdAt`. Unique `{userId, day}`; TTL 259.200 giây | `backend/src/model/schemas/selfCheckQuota.schema.ts:10`, `:13`, `:16`, `:19`, `:24`, `:25` |
| `Assignment.currentStarterId`, `Assignment.starterVersionSeq` | Bộ khởi đầu đang dùng; bộ đếm cấp số phiên bản, tăng nguyên tử bằng `$inc` | `backend/src/model/schemas/assignment.schema.ts:94`, `:98` |
| `DocumentFile.kind = starter` | File khung; bản ghi không có `format` | `backend/src/model/schemas/document.schema.ts:12` |
| `Job.submissionId` | Bài nộp của job `assessment` | `ai/jobs/queue.py:42` |
| `Job.stage` của `assessment` | `queued`, `rules`, `compile`, `tests`, `done` | `ai/jobs/queue.py:17`, `:19` |
| `Job.result` của `assessment` | `AssessmentResultView`: tóm tắt, vi phạm quy định, biên dịch, test, bộ nhớ, môi trường chạy | `ai/runner/models.py:395` |
| Route `ai-api` | `POST /v1/assessments`; `GET /v1/job-stats`; `JobView` thêm `submissionId` | `ai/app/routes/assessments.py:14`; `ai/app/routes/job_stats.py:9`; `ai/app/schemas.py:145` |
| Route cấu hình (NestJS, dưới `/assignments/:id`) | `GET`, `PUT check-config`; `PUT`, `DELETE starter`; `GET`, `POST test-groups`; `PATCH`, `DELETE test-groups/:groupId`; `PUT test-groups/:groupId/file` | `backend/src/modules/check-config/check-config.controller.ts:45`, `:52`, `:60`, `:71`, `:77`, `:86`, `:97`, `:121`, `:109` |
| Route bài nộp (NestJS) | `POST`, `GET /assignments/:id/submissions`; `GET /submissions/:id`; `GET /self-check/quota` | `backend/src/modules/submission/submission.controller.ts:37`, `:65`, `:83`; `backend/src/modules/submission/self-check.controller.ts:10` |
| Route `GET /admin/jobs/stats` | Số job theo loại và trạng thái, chỉ `admin` | `backend/src/modules/admin/admin-jobs.controller.ts:21` |
| Mã lỗi NestJS | 11 mã 400 (từ `invalid_compile_command` tới `empty_file`); 409 `self_check_not_configured`, `starter_upload_conflict`; 429 `self_check_quota_exceeded` (thân thêm `limit`, `resetAt`) | `backend/src/common/api-error.ts:33-43`, `:44`, `:45`, `:46` |
| Biến của backend | `STUDENT_REF_SECRET` (bắt buộc, ≥ 32 ký tự), `SELF_CHECK_DAILY_QUOTA` (10), `SUBMIT_FILE_MAX_BYTES`; `TEST_ZIP_MAX_BYTES`, `TEST_ZIP_MAX_ENTRIES`, `TEST_ZIP_MAX_UNCOMPRESSED_BYTES` | `backend/src/config/self-check.ts:34`, `:35`, `:37`; `backend/src/config/check-config.ts:30-33` |
| Biến của `runner` | `RUNNER_ID`, `RUNNER_LEASE_S`, `RUNNER_MAX_ATTEMPTS`, `RUNNER_POLL_S`, `SANDBOX_*`; đủ tên và mặc định ở `ai/runner/.env.example` | `ai/runner/settings.py:175`, `:178`, `:199`, `:200`, `:105-138` |

**Giới hạn đã biết.** S1 là kiểm tra quy định, không phải ranh giới an toàn; ranh giới đó là sandbox của S2, S3.

- **S1 không chạy bộ tiền xử lý** (hợp đồng C8). Lọt qua: tên bị cấm ghép bằng nối token (`co##ut`), nên bài vẫn in ra được mà `rule:no_output` báo đạt; `main` giấu sau macro (chỉ bị bắt lúc liên kết); trigraph và vài dạng literal của chuẩn C++ cũ. `__has_include` và chỉ thị nằm trong raw string không bị báo, dù chúng không nạp file nào. `#include` qua macro bị báo theo tên macro, kể cả khi macro trỏ tới thư viện được phép.
- **Trần 256 MiB của tiến trình phân tích S1 chỉ có trên Linux** (`ai/pipelines/isolation.py:32-38`). Chạy `python -m runner` thẳng trên macOS thì không có trần này: một file cố ý phá chiếm được khoảng 900 MB, tới khi hết hạn phân tích 1 giây của file đó. `runner` trong compose chạy trên Linux nên có trần.
- **Dòng giả báo cáo UBSan.** Bài tự in ra stderr một dòng đúng dạng `<file>:<dòng>:<cột>: runtime error: …` thì bị ghi nhầm là có hành vi không xác định (`ai/runner/sanitizer.py:28`); chỉ làm sai kết quả tự kiểm tra của chính bài đó.
- **"Sạch" về bộ nhớ có thể là giả**. Bài có rò rỉ mà kết thúc bằng `_exit(0)`, hoặc tự định nghĩa `__lsan_default_suppressions`, vẫn nhận `memoryClean: true` (người soát M4 đã chạy cả hai). LeakSanitizer không in gì, mã thoát lại giống lượt thường, nên lượt đó được tính là đã kiểm xong (`ai/runner/pipeline.py:192`) và kết quả là "sạch" (`ai/runner/pipeline.py:530-534`). Chỉ làm sai kết quả tự kiểm tra của chính bài đó.
- **Không có bộ nhớ chia sẻ và hàng đợi thông điệp POSIX trong sandbox.** Container chạy với `ipc_mode="none"` (`ai/runner/docker_sandbox.py:285`) nên không có `/dev/shm`: bài dùng `shm_open` hỏng khi tự kiểm tra dù chạy được trên máy sinh viên. Hạn `msgqueue` bằng 0 (`ai/runner/docker_sandbox.py:300`) nên `mq_open` cũng không tạo được hàng đợi.
- **M4 không dọn dữ liệu cũ.** Ở lại mãi: bài nộp và file GridFS của nó (`backend/src/modules/submission/submission.service.ts:239`); zip của nhóm test đã thay hoặc đã gỡ (`backend/src/modules/check-config/test-group.service.ts:144`, `backend/src/modules/check-config/test-group.service.ts:164`); file khung cũ (`backend/src/modules/check-config/starter.service.ts:89`); job của `ai-api` (`ai/jobs/queue.py:120-122`, không có index TTL). Trong các collection của M4 chỉ `selfcheckquotas` tự hết hạn (`backend/src/model/schemas/selfCheckQuota.schema.ts:25`); ngoài ra chỉ hai thứ được xoá ngay: file của lần nộp bị từ chối (`backend/src/modules/submission/submission.service.ts:255`, `:465`), và bản ghi cùng file của lần tải bộ khởi đầu bị từ chối vì có lần tải mới hơn (`backend/src/modules/check-config/starter.service.ts:79`, `:96-105`). Kho là Atlas free 0,5 GB dùng chung với phần chat (mục 3; [nguồn](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/)). Phép tính, không phải số đo: 100 sinh viên × 3 bài nộp khác nhau mỗi ngày × 30–50 kB ≈ 10–15 MB mỗi ngày cho một bài tập đông người nộp. Quy tắc lưu giữ dự kiến làm ở M6.

### 6.8 Bổ sung đã duyệt ở M5 (người điều phối duyệt 2026-12-23 theo uỷ quyền "auto approve" của chủ repo)

Field, index, route và biến dưới đây có trong code M5 nhưng không nằm trong bảng 6.1, 6.2, hoặc có trong bảng mà nay mới có hình dạng cụ thể (hợp đồng H1–H7 của [M5](../plans/2026-12-11-m5-contracts.md), quyết định D1–D57 của [chỉ mục M5](../plans/2026-12-11-m5-index.md)). Mọi bổ sung chỉ thêm, không đổi tên và không bỏ field cũ. Số dòng đo ngày 2026-12-24 tại `7d93633`.

| Bổ sung | Nội dung | Định nghĩa |
|---|---|---|
| `Course.outcomes`, `Course.outcomesRevision` | Chuẩn đầu ra môn `{code, description}`; số tăng mỗi lần ghi, người sửa gửi lại số đang thấy (khoá lạc quan) | `backend/src/model/schemas/course.schema.ts:22`, `:26` |
| `Assignment.outcomes`, `outcomeThreshold`, `outcomesRevision` | Chuẩn đầu ra của đề `{code, description, courseOutcomeCodes}`; ngưỡng đạt, thiếu thì dùng 0,6; khoá lạc quan như trên | `backend/src/model/schemas/assignment.schema.ts:105`, `:113`, `:109`, `:8` |
| Collection `criteria` (NestJS ghi) | Tiêu chí. Ngoài bảng 6.1: `revision`. `config` có hình dạng theo `evidence`. Unique `{assignmentId, code}` | `backend/src/model/schemas/criterion.schema.ts:18`, `:61`, `:48`, `:65` |
| Collection `assessments` (NestJS ghi) | Bản đánh giá, unique theo `submissionId`. Ngoài bảng 6.1: `source`, `revision`, `outcomeDefs`, `outcomeThreshold`, `suggestions`, `evidence`, `review`, `snapshotHash`, `lastEditedBy`, `lastEditedAt`, `reviewedBy`, `reviewedAt`, `releasedBy`, `releasedAt`, `releases[]`. Index `{assignmentId, status}` | `backend/src/model/schemas/assessment.schema.ts:59`, `:66`, `:76`, `:82`, `:88`, `:91`, `:95`, `:98`, `:101`, `:105`, `:108`, `:111`, `:114`, `:117`, `:120`, `:126`, `:130` |
| `assessments.criteria[]` | Giá trị AI giữ nguyên (`aiLevel`, `aiComment`); chỗ giảng viên sửa nằm bên cạnh: `lecturerScore`, `lecturerLevel`, `lecturerComment`, `aiCommentFlag` | `ai/runner/models.py:474-475`; `backend/src/model/schemas/assessment.schema.ts:18-21` |
| `assessments.releases[]` | Mỗi lần công bố: `number`, `revision`, ai và lúc nào công bố, duyệt, rút lại; bản chụp `criteria`, `outcomes`, `suggestions` | `backend/src/model/schemas/assessment.schema.ts:39-53` |
| `Submission.studentLabel`, `llmReviewAllowed`, `redactedLines` | Tên thư mục của bài tải cả lớp (chỉ người quản lý bài thấy); có được cho LLM đọc không; số dòng có thể chứa danh tính, theo tên file | `backend/src/model/schemas/submission.schema.ts:61`, `:64`, `:68` |
| Index `submissions` | `{assignmentId, mode, source, studentRef, createdAt: -1}`; `{uploadedBy, mode, source, createdAt: -1, _id: -1}`; index theo `uploadedBy` của M4 thêm `_id: -1` ở cuối | `backend/src/model/schemas/submission.schema.ts:119-125`, `:127-133`, `:111-117` |
| `IngestSummary.suggestedOutcomes` | Chuẩn đầu ra đọc được từ đề, chỉ là gợi ý cho giảng viên | `backend/src/model/schemas/document.schema.ts:54`; `ai/app/schemas.py:93`; `ai/pipelines/kb/outcomes.py:27` |
| `Job.stage` của `assessment` | Thêm `static` (`runner`), `review`, `aggregate` (`ai-worker`). Một job qua hai tiến trình: `runner` xong S4 thì trả về hàng đợi ở `review` | `ai/jobs/queue.py:17`, `:18`, `:275` |
| `POST /v1/assessments`, field thêm (H1) | `llmReviewAllowed`, `criteria`, `outcomes`, `outcomeThreshold`, `policy`, `redactedLines` | `ai/runner/models.py:242-247` |
| `Job.result`, field thêm (H2) | `static`, `criteria`, `review`, `outcomes`, `outcomeDefs`, `outcomeThreshold`, `suggestions`. `review.reason` có cả `interrupted`, `no_room_for_code`, `internal_error`; `review.linesSent`, `linesTotal` cho biết AI đọc bao nhiêu dòng | `ai/runner/models.py:508-518`, `:488-490`, `:497`, `:498` |
| Route cấu hình (NestJS) | `PUT /course/:id/outcomes`; `GET`, `PUT /assignments/:id/outcomes`; `GET`, `POST /assignments/:id/criteria`; `PATCH`, `DELETE /criteria/:id` | `backend/src/modules/course/course.controller.ts:98`; `backend/src/modules/assignment/assignment-outcomes.controller.ts:25`, `:30`; `backend/src/modules/criterion/criterion.controller.ts:29`, `:34`, `:44`, `:54` |
| Route bài nộp (NestJS) | `POST /assignments/:id/submissions` nhận thêm `mode=assessment`; `POST /assignments/:id/submissions/bulk`; `GET /me/assessment-submissions`; `GET /submissions/:id/files/:index` | `backend/src/modules/submission/submission.controller.ts:37`, `:77`, `:89`; `backend/src/modules/bulk/bulk.controller.ts:24` |
| Route bản đánh giá (NestJS) | `GET`, `PATCH /assessments/:id`; `POST /assessments/:id/review`, `/release`, `/withdraw` | `backend/src/modules/assessment/assessment.controller.ts:28`, `:33`, `:39`, `:49`, `:59` |
| `StudentReport.aiCoverage?` | `{linesSent, linesTotal}`, chỉ có khi AI đọc một phần bài | `backend/src/modules/assessment/student-report.ts:31` |
| Mã lỗi NestJS | 26 mã, từ `duplicate_code` tới `file_too_large` | `backend/src/common/api-error.ts:48-73` |
| `LLM_CONSENT_VERSION = 3` | Mọi người dùng phải đồng ý lại; câu chữ còn chờ chủ repo duyệt | `backend/src/modules/me/consent.service.ts:8` |
| Biến của `runner` | `STATIC_IMAGE`, `CPPCHECK_TIMEOUT_S`, `CPPCHECK_MEMORY_MB`, `STATIC_MAX_FINDINGS`, `STATIC_MAX_FUNCTIONS`, `LIZARD_TIMEOUT_S` | `ai/runner/settings.py:150`, `:155-159` |
| Biến của `ai-worker` | `ASSESSMENT_LLM_ENABLED`, `SUBMIT_FILE_MAX_BYTES`, `REVIEW_MODEL_PRIMARY`, `REVIEW_MODEL_FALLBACK`, `REVIEW_MAX_CODE_LINES`, `REVIEW_MAX_PROMPT_TOKENS`, `REVIEW_MAX_OUTPUT_TOKENS`, `REVIEW_DEADLINE_S` | `ai/app/settings.py:159`, `:266`, `:142`, `:143`, `:200`, `:270-271`, `:197` |
| Biến của backend | `SUBMISSION_VIEW_MAX_BYTES`, `ASSESSMENT_MAX_SUBMISSIONS`, `BULK_MAX_BYTES`, `BULK_MAX_ENTRIES`, `BULK_MAX_UNCOMPRESSED_BYTES`, `BULK_MAX_STUDENTS`, `BULK_MAX_FILE_BYTES` | `backend/src/config/assessment.ts:47-56` |

**Hai chỗ lệch đã duyệt so với mục 11.**

- `studentRef` không ngẫu nhiên như mục 11.3 ghi mà là HMAC (D9): theo người nộp với bài sinh viên nộp (`backend/src/modules/assessment/assessment-submission.service.ts:70`), theo tên thư mục với bài tải cả lớp (`backend/src/modules/bulk/bulk-upload.service.ts:42`). Nhờ vậy tải lại không đếm trùng. Đổi `STUDENT_REF_SECRET` thì mọi mã đổi theo.
- S4 không có clang-tidy như mục 11.2 ghi (D14): chỉ cppcheck chạy trong sandbox và lizard (`ai/runner/static_stage.py:69`, `:96`).

**Ba điều mục 11 chưa nói.**

- **Luật tĩnh chưa đánh giá được** (`ok = null`) ở lại mẫu số, tính là không đạt cho tới khi giảng viên sửa điểm, và được đánh dấu ở màn duyệt (D6; `ai/pipelines/assessment/scoring.py:84-87`). Khác với tiêu chí `review` không có điểm: tiêu chí đó bị loại khỏi phép tổng hợp (`ai/pipelines/assessment/aggregate.py:51`).
- **Rút lại công bố** (D11). Bản đã công bố không sửa thẳng được: rút về `reviewed`, sửa, duyệt rồi công bố lại; mỗi lần công bố để lại một bản chụp (`backend/src/modules/assessment/assessment-review.service.ts:175`, `:152`). Lúc đã rút lại, sinh viên không thấy báo cáo.
- **Giới hạn và phần sinh viên thấy trước công bố** (D22, D54). Mỗi sinh viên nộp tối đa 5 bài đánh giá cho một bài tập lớn, mỗi lúc một bài; bài hỏng không tính, và S5 không trừ vào quota chat (`backend/src/modules/assessment/assessment-submission.service.ts:166`, `:183`). Trước công bố, sinh viên chỉ thấy "Đã nhận": API luôn trả `queued`, kể cả khi bài đã chấm xong hay đã hỏng (`backend/src/modules/submission/submission.service.ts:696-703`).

Giới hạn đã biết và các bước vận hành: [runbook M5](../../eval/runbook-m5.md).

### 6.9 Bổ sung đã xây ở M6 (người điều phối duyệt 2026-12-24 theo uỷ quyền "auto approve" của chủ repo)

Collection, field, index, route, mã lỗi và biến dưới đây có trong code M6 nhưng không nằm trong bảng 6.1, 6.2 (hợp đồng C1–C20 của [M6](../plans/2026-12-11-m6-contracts.md), quyết định P1–P54 của [chỉ mục M6](../plans/2026-12-11-m6-index.md)). Mọi bổ sung chỉ thêm, không đổi tên, không bỏ và không đổi kiểu field cũ. C4 và C7 bỏ từ lúc lập kế hoạch; nháp gợi ý, phần sẽ bị cắt đầu tiên nếu thiếu thời gian, vẫn được xây. Số dòng đo ngày 2026-12-25 tại `45cddaf`.

| Bổ sung | Nội dung | Định nghĩa |
|---|---|---|
| Route báo cáo (NestJS, dưới `/assignments/:id/reports`) | `GET outcomes`, `GET bridge`, cả hai nhận `?include=draft`. `GET questions` có từ M3 | `backend/src/modules/report/report.controller.ts:20`, `:29`; `backend/src/model/dtos/report/reportQuery.dto.ts:6` |
| Route nháp gợi ý (NestJS, cùng chỗ) | `POST`, `GET improvement-drafts` (20 nháp mới nhất); `PATCH improvement-drafts/:draftId` với `editedText` 1–20.000 ký tự. Mỗi lần `POST` là một nháp mới, luôn dựng từ bài đã duyệt hoặc đã công bố | `backend/src/modules/report/improvement-draft.controller.ts:29`, `:34`, `:40`; `backend/src/modules/report/improvement-draft.service.ts:25`, `:104`; `backend/src/model/dtos/report/updateDraft.dto.ts:6` |
| Collection `improvementdrafts` (NestJS ghi) | `aiText` không bao giờ bị ghi đè, `editedText` là bản giảng viên sửa, `status` (`ai_draft`/`edited`), `model`, `promptVersion`, `traceId`, `createdBy`, `sourceSnapshot {rows, generatedAt}`. Index `{assignmentId, createdAt: -1}` | `backend/src/model/schemas/improvementDraft.schema.ts:16-55`, `:59` |
| Route `DELETE /me/data` (NestJS) | Sinh viên tự xoá tài khoản và dữ liệu của mình. Trả số bản ghi đã xoá của từng loại và `gradingJobs` (`erased`/`pending`). Cookie bị xoá cả khi tài khoản đã mất từ lần gọi trước | `backend/src/modules/me/me-data.controller.ts:39`, `:44`, `:50-55`; `backend/src/modules/me/user-data.service.ts:75-97` |
| Collection `pendingerasures` (NestJS ghi) | Dấu `{submissionId, createdAt}` của bài đã xoá mà job ở `ai-api` chưa xoá; unique `submissionId`; không có id hay tên người. Xử lý ngay sau khi xoá, lúc khởi động và mỗi 10 phút, mỗi lượt 100 dấu | `backend/src/model/schemas/pendingErasure.schema.ts:5-11`; `backend/src/modules/me/ai-erasure.service.ts:19-20`, `:38-44`, `:71-100` |
| `Escalation.askerRef` | Mã giả danh của người hỏi, có index. Chỉ dùng để xoá câu đã chuyển khi phiên chat của nó không còn; không ra response hay log | `backend/src/model/schemas/escalation.schema.ts:46`, `:87`; `backend/src/modules/me/user-data.service.ts:173-176` |
| `User.eraseStartedAt`, index `{subjectId}` của `notifications` (thêm sau `45cddaf`, đo tại `0cdb513`) | Một lần xoá dữ liệu đã bắt đầu mà chưa xong: gọi lại thì `gradingJobs` là `pending` khi còn bất kỳ dấu nào. Index để rút tóm tắt khỏi thông báo đã gửi | `backend/src/model/schemas/user.schema.ts:60`; `backend/src/model/schemas/notification.schema.ts:46` |
| `Submission.sendFailedAt` | Lần gửi `ai-api` hỏng gần nhất: bài đó được gửi lại sau các bài khác | `backend/src/model/schemas/submission.schema.ts:104` |
| `Assignment.lastOpenSpecId` | Đề hiện hành lúc bài rời `open`; mở lại trên đúng đề đó thì không báo sinh viên | `backend/src/model/schemas/assignment.schema.ts:68` |
| `Assignment.checkConfigRevision` | Khoá lạc quan của cấu hình tự kiểm tra; response `check-config` có thêm `revision` | `backend/src/model/schemas/assignment.schema.ts:96`; `backend/src/modules/check-config/check-config.service.ts:67`, `:81` |
| `FaqEntry.clientKey` | Khoá chống tạo trùng do trình duyệt gửi, unique partial `{assignmentId, clientKey}` | `backend/src/model/schemas/faqEntry.schema.ts:56`, `:102-108` |
| Route `POST /assignments/:id/spec-versions/:documentId/reembed` (NestJS) | Nhúng lại đề nạp trước M6. `dryRun` mặc định `true`; mỗi lần gọi tối đa 200 chunk. Người gọi phải đã đồng ý gửi dữ liệu cho nhà cung cấp LLM, như lúc tải đề lên | `backend/src/modules/assignment/assignment.controller.ts:154-157`; `backend/src/modules/assignment/spec-version.service.ts:549-587` |
| Route `ai-api` | `POST /v1/reports/improvement-draft` (đồng bộ, không ghi MongoDB); `DELETE /v1/assessments/{submissionId}` (xoá hẳn mọi job của bài, luôn `204`); `POST /v1/documents/{documentId}/reembed` (tự dừng sau 60 giây, trả phần đã làm) | `ai/app/routes/reports.py:31`; `ai/app/routes/assessments.py:37`; `ai/app/routes/documents.py:30`, `:15` |
| `kbchunks.embeddingRecipe` | Phiên bản công thức nhúng, hiện là 2; bản ghi cũ không có thì tính là 0. Khác hiện hành thì chế độ `retrieval` từ chối trả lời cho tới khi nhúng lại; đổi model nhúng cũng vậy | `ai/pipelines/retrieval/embedding_text.py:6`; `ai/pipelines/kb/store.py:185`; `ai/pipelines/retrieval/retrieve.py:78-79` |
| Index `jobs` | Hai index partial: `jobs_document_status` `{documentId, status}` và `jobs_submission` `{submissionId}` | `ai/jobs/queue.py:128-137` |
| Route `GET /health` | NestJS: 200 khi nối được MongoDB, ngược lại 503. Next.js: luôn 200 | `backend/src/modules/health/health.controller.ts:9-15`; `frontend/src/app/health/route.ts:2` |
| Field request tuỳ chọn | `withdrawChangeSummary` (xác nhận đề), `acknowledgedKinds` và `clientKey` (FAQ), `revision` (cấu hình tự kiểm tra) | `backend/src/model/dtos/assignment/confirmSpec.dto.ts:30`; `backend/src/model/dtos/faq/createFaq.dto.ts:45`, `:50`; `backend/src/model/dtos/check-config/updateCheckConfig.dto.ts:46` |
| `versionDiff.sections[].truncated` | Chính mục đó bị cắt bớt chữ; job cũ không có thì dùng cờ chung | `ai/app/schemas.py:122`; `ai/pipelines/kb/version_diff.py:75` |
| Mã lỗi NestJS | 409 `bridge_empty`, `class_too_small`; 403 `role_not_supported`; 429 `user_rate_limited`, `auth_rate_limited`; 401 `account_gone` | `backend/src/common/api-error.ts:75-80` |
| Biến của backend | `AI_DRAFT_TIMEOUT_MS` (75000), `COOKIE_SECURE` (trống thì theo `NODE_ENV`), `CHAT_USER_LIMIT_PER_MINUTE` (20), `AUTH_IP_LIMIT_PER_MINUTE` (120), `AUTH_ACCOUNT_LIMIT_PER_MINUTE` (10), `SIGNUP_IP_LIMIT_PER_HOUR` (200) | `backend/src/config/ai-service.ts:44`; `backend/src/config/cookie.ts:3-10`; `backend/src/config/chat-limits.ts:37`; `backend/src/config/auth-limits.ts:17-24` |
| Biến của `ai/` | `ai-api`: `IMPROVEMENT_DRAFT_DEADLINE_S` (60), `IMPROVEMENT_DRAFT_MAX_TOKENS` (2048). `runner`: `SANDBOX_STAGED_MAX_BYTES` (64 MiB) | `ai/app/settings.py:228-229`; `ai/runner/settings.py:43`, `:112` |
| Triển khai | `compose.base.yml`, `compose.prod.yml` và profile `stack` của `compose.dev.yml`: Caddy, `web`, `api` và các service của `ai/` sau một địa chỉ. CD tắt cho tới khi chủ repo đặt `PUBLISH_IMAGES`, rồi `DEPLOY_ENABLED`. `runner` mặc định không chạy trên VM | `deploy/compose.prod.yml`; `.github/workflows/cd.yml:16`, `:68`; [vm.md](../../deploy/vm.md), bước 9 |

**Bốn chỗ khác các mục khác của spec.**

- **Admin đọc được báo cáo lớp** (Q6), cùng luật quyền với trang câu hỏi của M3: giảng viên phụ trách bài đó, hoặc admin (`backend/src/modules/report/report.service.ts:58`, `:118`, `:153`).
- **Thêm giới hạn theo phút và theo giờ**, ngoài hạn mức ngày và giới hạn theo IP (Q4, P49). Bảng ở mục 7.2. VM công khai giữ nguyên các số này (`deploy/compose.prod.yml:38-42`): một lớp có thể ở sau một IP.
- **Mức của AI có thể bị giữ lại.** AI đọc trọn chưa tới một nửa số dòng của bài thì tiêu chí `review` không có `aiLevel`, chỉ có nhận xét (`ai/pipelines/review/run.py:32`, `:100-102`). Tiêu chí đó đứng ngoài phép tổng hợp cho tới khi giảng viên chọn mức.
- **Nhóm dưới 5 sinh viên không vào nháp gợi ý** (P51, mục 12.4). Đếm theo số người chắc chắn khác nhau: người vừa tự nộp vừa có bài trong tệp nộp cả lớp mang hai mã không nối được, nên lấy số của đường nộp đông hơn (`gradedSizes`, `backend/src/modules/report/report-math.ts`). Dưới 5 người thì không tạo nháp (`backend/src/modules/report/improvement-draft.service.ts:106`). Số của nhóm từ 1 đến 4 người gửi cho LLM là `null` (`backend/src/modules/report/report-math.ts:407-455`). Trên trang báo cáo, giảng viên vẫn thấy số của nhóm nhỏ; chỉ số lần xin code của 1–4 người bị che ở bảng nối (`backend/src/modules/report/report-math.ts:379-380`, `:402`).

**Báo cáo lớp đếm gì.** Mỗi sinh viên một bài đánh giá mới nhất, dù bài đó chưa chấm xong; mặc định chỉ tính bài đã duyệt hoặc đã công bố (`backend/src/modules/report/report-math.ts:52-60`, `backend/src/modules/report/report.service.ts:38-39`). Đạt hay không theo ngưỡng **lúc chấm**, lưu trong bản đánh giá (`backend/src/modules/report/report-math.ts:93-95`, `:161`): đổi ngưỡng sau đó không đổi báo cáo của bài đã chấm. Bảng nối gộp mục con vào mục cấp hai (3.2.1 vào 3.2; `:28`). Câu hỏi của giảng viên và admin vẫn nằm trong số câu hỏi, nhưng không được tính là người hỏi khi xét nhóm nhỏ (`backend/src/modules/report/report.service.ts:166-171`).

**Nháp gợi ý bị từ chối khi nào.** Theo thứ tự: 409 `class_too_small`; 409 `bridge_empty` (bảng nối trống); 409 `spec_not_confirmed` (bài chưa có đề hiện hành). `ai-api` từ chối thì 502 `upstream_rejected`; không dùng được, hết giờ, hoặc nháp chỉ còn chữ thay thế thì 503 `ai_unavailable` (`backend/src/modules/report/improvement-draft.service.ts:106-131`, `:225-230`). Đề có hơn 200 mục thì chỉ gửi 200 hàng được hỏi nhiều nhất (`:29`, `:64-79`).

**Xoá dữ liệu.** Chỉ vai trò sinh viên tự xoá được; vai trò khác nhận 403 `role_not_supported` (`backend/src/modules/me/me-data.controller.ts:45`). Bị xoá: phiên chat, tin nhắn, câu đã chuyển giảng viên, thông báo, bộ đếm quota, bài tự nộp cùng file và bản đánh giá, token, rồi tài khoản (`backend/src/modules/me/user-data.service.ts:99-188`). Lỗi giữa chừng thì gọi lại xoá nốt. Request đang bay kiểm lại tài khoản ngay sau khi ghi; tài khoản đã mất thì gỡ thứ vừa ghi và trả 401 `account_gone` (`backend/src/modules/me/account.service.ts:21-28`). `ai-api` xoá hẳn job đánh giá của bài, kể cả job đang chạy (`ai/jobs/queue.py:380-386`).

Sau khi xoá vẫn còn, và hộp thoại xác nhận liệt kê đủ sáu thứ: bài giảng viên tải cả lớp, mục FAQ, nháp gợi ý, trace Langfuse (không có chữ câu hỏi), bản sao lưu đã xuất, chữ đã gửi nhà cung cấp LLM (`frontend/src/const/erasure-notice.ts:15-22`). Câu chữ chờ chủ repo duyệt (O8). Ba điều hộp thoại **chưa** nói:

- Câu chuyển giảng viên tạo trước M6 không có `askerRef`. Phiên chat của nó đã bị xoá từ trước thì không tìm ra người hỏi, và câu đó ở lại. Đổi `USER_REF_SECRET` cũng làm mất đường tìm này.
- Log cũ của `api` có `userId`, vai trò, tên và email: trước M6, `GET /auth/profile` in chúng mỗi lần mở trang, trái với mục 2 ("tên hoặc mã số sinh viên rời khỏi hệ thống (vào prompt, log, trace, file xuất)"). Dòng in đó đã gỡ ở `482b008`; log ghi trước đó thì không tự mất.
- Khôi phục từ bản sao lưu thì dữ liệu đã xoá sống lại, và hệ thống không nhớ phải xoá lại của ai ([backup.md](../../deploy/backup.md)).

**Thời hạn lưu.** M6 không tự xoá dữ liệu người dùng theo thời gian (Q8 chờ chủ repo). Câu "Quy tắc lưu giữ dự kiến làm ở M6" của mục 6.7 vì vậy chỉ làm được một phần: sinh viên tự xoá bằng `DELETE /me/data`; tài liệu triển khai có bước theo dõi dung lượng Atlas (512 MB) và mức báo ([vm.md](../../deploy/vm.md), bước 12).

**Giới hạn cũ đã đóng, và còn lại.**

- Đóng, mục 6.5 dòng cuối: câu lệnh trong dấu nháy ngược, trong ô bảng, trong dòng có thẻ `<code>` hay có chữ giải thích theo sau nay được cộng vào tổng (`ai/pipelines/answer/code_guard.py:102`, `:165`, `:188`); phần đuôi ngắn sau một khối bị thay phải qua lời xét chung (`:574-590`); danh sách tiếng Việt kết thúc bằng `;` không còn bị coi là C++ (`:203`). Còn lọt: lời giải viết bằng câu chữ hay mã giả, và mọi mảnh ngắn khi `GRAY_REVIEW_ENABLED=false`.
- Đóng, mục 6.7: chương trình in ra `12:3:4: runtime error: …` không còn bị ghi nhầm là báo cáo UBSan (`ai/runner/sanitizer.py:29`). Dòng có dạng tên file thật thì vẫn bị nhầm.
- Còn nguyên, mục 6.6: bot vẫn ẩn code giảng viên viết trong FAQ, và nạp FAQ vẫn cần nhà cung cấp embedding.

## 7. Hợp đồng

### 7.1 API nội bộ của AI service

Mọi request: `Authorization: Bearer <token dịch vụ>`, `X-Request-Id`. Tiền tố `/v1`.

| Route | Việc | Idempotent theo |
|---|---|---|
| `POST /v1/answers/stream` | Trả lời một câu hỏi, stream SSE | — (không ghi gì ngoài trace) |
| `POST /v1/ingestions` | Nhận job nạp một tài liệu hoặc một mục FAQ, trả `202 {jobId}` | `documentId` |
| `DELETE /v1/documents/{documentId}` | Xoá trang và chunk của tài liệu | `documentId` |
| `POST /v1/assessments` | Nhận job đánh giá một bài nộp, trả `202 {jobId}` | `submissionId` |
| `GET /v1/jobs/{jobId}`, `POST /v1/jobs/query` | Trạng thái và kết quả job | — |
| `GET /health` | Sống hay chết | — |

Request của `answers/stream`:

```json
{
  "requestId": "…", "assignmentId": "…", "specDocumentId": "…",
  "question": "…",
  "history": [{"id": "…", "role": "user", "content": "…"}],
  "historySummary": "…",
  "userRef": "mã giả danh, không phải tên hay MSSV",
  "policy": {"protectedIdentifiers": ["…"], "maxCodeLines": 10},
  "modeOverride": null
}
```

`policy` do NestJS lấy từ `Assignment` và gửi kèm mỗi request, đúng luật AI service không đọc collection của NestJS. Trang đề và FAQ thì AI service đọc từ kho tri thức của chính nó theo `specDocumentId` và `assignmentId`.

Sự kiện SSE: `step {name}` · `delta {text}` · `final {status, answer, citations[], mode, usage, traceId, suggestedTitle}` · `memory {historySummary, summarizedUntil}` (chỉ khi có tóm tắt mới, gửi sau `final`) · `error {code, message, retryable}`.

`usage` gồm token vào và ra, token đã cache, số lời gọi LLM, và ID model thật mà nhà cung cấp trả về.

`status` nhận một trong: `answered`, `general`, `not_in_spec`, `declined_code`, `out_of_scope`, `low_confidence`. `general` là câu trả lời không dựa vào đề (chào hỏi, kiến thức chung); giao diện ghi rõ điều đó.

Payload của `assessments` mang theo **bản chụp** cấu hình bài tập lớn (lệnh biên dịch, file phải nộp, quy định, tiêu chí, danh sách nhóm test) để AI service không phải đọc collection của NestJS.

NestJS lấy kết quả job theo kiểu kéo: khi client hỏi trạng thái một tài liệu hoặc bài nộp chưa xong, NestJS hỏi AI service rồi lưu kết quả. Không có cron.

### 7.2 API công khai (NestJS)

Frontend là client duy nhất của API và được deploy cùng lúc với backend, nên không có giai đoạn hai phiên bản chạy song song: route cũ `POST /chat/question` bị thay bằng route stream **trong cùng mốc M1**, cùng lúc frontend chuyển sang. Phiên chat cũ (chỉ có `courseId`) vẫn xem lại được nhưng không hỏi tiếp được; câu hỏi mới phải thuộc một bài tập lớn.

| Nhóm route mới | Ai gọi được |
|---|---|
| `POST /chat/sessions/:id/messages/stream` (SSE), `POST /messages/:id/feedback`, `POST /messages/:id/escalate` | Chủ phiên chat |
| `/assignments` (đọc) | Người đã đăng nhập |
| `/assignments` (ghi), `/assignments/:id/spec-versions`, `/faq`, `/criteria`, `/test-groups` | Giảng viên của bài tập lớn đó, admin |
| `/escalations` | Giảng viên của bài tập lớn đó, admin |
| `POST /assignments/:id/submissions` (tự kiểm tra hoặc nộp để đánh giá), `GET /submissions/:id` | Sinh viên với bài của chính mình; giảng viên |
| `/assessments/:id` (sửa, duyệt, công bố) | Giảng viên của bài tập lớn đó, admin |
| `/assignments/:id/reports/questions`, `/reports/outcomes`, `/reports/bridge`, `/reports/improvement-drafts` | Giảng viên của bài tập lớn đó, admin |
| `DELETE /me/data` | Sinh viên, với tài khoản của chính mình; vai trò khác nhận 403 |
| `GET /health` | Không cần đăng nhập |

DTO chi tiết để người lập kế hoạch viết.

**Giới hạn số request.** Vượt thì nhận 429; bộ đếm nằm trong bộ nhớ của tiến trình. Hạn mức ngày (`CHAT_DAILY_QUOTA`) nằm trong MongoDB và không đổi.

| Route | Tính theo | Mặc định | Mã lỗi |
|---|---|---|---|
| Hỏi đáp (stream) | IP | 600 mỗi phút | `ip_rate_limited` |
| Hỏi đáp (stream) | tài khoản | 20 mỗi phút | `user_rate_limited` |
| Đăng nhập, quên mật khẩu, đặt lại mật khẩu (mỗi route đếm riêng) | IP | 120 mỗi phút | `auth_rate_limited` |
| Đăng nhập | tên đăng nhập hoặc email, đếm riêng từng loại | 10 mỗi phút | `auth_rate_limited` |
| Quên mật khẩu | email | 5 mỗi giờ, không đổi được bằng biến | `auth_rate_limited` |
| Đăng ký | IP | 200 mỗi giờ | `auth_rate_limited` |

Định nghĩa: `backend/src/config/chat-limits.ts:35-37`, `:50-51`; `backend/src/config/auth-limits.ts:17-24`, `:35`, `:39-60`; `backend/src/modules/auth/auth.controller.ts:33`, `:39`, `:120`, `:126` (đo tại `45cddaf`).

## 8. Luồng nạp tài liệu

1. Giảng viên tạo bài tập lớn, tải lên file đề ở một trong các định dạng được nhận: PDF, DOCX, MD, TXT (mục 8.1), và `initial.zip` nếu có. NestJS kiểm tra định dạng, lưu file vào GridFS, tạo `DocumentFile` với `ingestStatus = queued`, gọi `POST /v1/ingestions`.
2. `ai-worker` nhận job:
   - Bộ đọc của đúng định dạng tách tài liệu thành các đơn vị định vị (trang với PDF, mục với các định dạng khác), giữ đường dẫn mục (chồng tiêu đề). Lưu `KbPage`.
   - Đếm token cả đề; ghi vào kết quả job để quyết định chế độ trả lời.
   - Cắt chunk theo mục, mỗi chunk kèm một dòng ngữ cảnh (môn, bài, phiên bản, mục). Embed. Lưu `KbChunk` với `ingestRunId` mới, sau đó mới xoá chunk của lần chạy trước: nạp lại không bao giờ để tài liệu ở trạng thái nửa chừng.
   - Trích **gợi ý** cho giảng viên: chuẩn đầu ra của đề (từ mục "Chuẩn đầu ra"), lệnh biên dịch, file phải nộp, quy định include, và danh sách định danh trong file khung (`protectedIdentifiers`).
3. Giảng viên xem trước kết quả nạp (dàn ý các đơn vị, số token, cảnh báo của bộ đọc) cùng các gợi ý, sửa, xác nhận. Chỉ dữ liệu đã xác nhận mới vào `Assignment`. Từ đó NestJS gửi `protectedIdentifiers` kèm mỗi request trả lời.
   - Mỗi phiên bản đề có **một file chính** được index (mặc định bản tiếng Việt). Trích dẫn và số trang trong bộ câu hỏi chuẩn đều theo file chính. Bot trả lời theo ngôn ngữ của câu hỏi.
4. **Phiên bản mới của đề:** tải lên bản mới → nạp → so khác biệt theo mục với bản trước (nên vẫn so được khi hai bản khác định dạng) → LLM tóm tắt khác biệt → giảng viên xác nhận → bản mới thành `currentSpecId`. Sinh viên thấy thông báo đề đã cập nhật. Mỗi trích dẫn mang số phiên bản.
   - Đổi đề lúc bài không mở thì chưa báo ai. Lúc mở lại, hệ thống gửi thông báo còn nợ; đề hiện hành vẫn là đề của lần mở trước thì không gửi (M6; `backend/src/modules/assignment/spec-version.service.ts:375-405`).
   - Giảng viên rút được tóm tắt đã xác nhận: tóm tắt về nháp, giữ chữ, và biến mất khỏi thông báo đã gửi (M6; `:430-444`).
   - Mỗi mục trong phần so khác biệt ghi rõ chính nó có bị cắt bớt chữ không (M6; `ai/app/schemas.py:122`).
5. Tài liệu không có trang (DOCX, MD, TXT) được trích dẫn tới mục thay vì tới trang.

6. **Đổi công thức hoặc model nhúng** thì không nạp lại file: nhúng lại từ chữ đã lưu, theo từng đề hoặc cả kho (`python -m app.reembed`). Chữ, `ref`, lượt nạp và đề hiện hành giữ nguyên (M6; `ai/pipelines/kb/reembed.py:25-40`, `ai/app/reembed.py`). Trong lúc chưa nhúng lại, đề ở chế độ `retrieval` không trả lời được; `full_context` không bị ảnh hưởng.

Job nạp idempotent theo `documentId`, có giới hạn số lần thử, và ghi lỗi vào `ingestError` để dashboard hiển thị. Trang và chunk của lượt nạp dở quá 7 ngày được `ai-worker` dọn lúc khởi động (M6; `ai/jobs/worker.py:19`, `:56-66`).

### 8.1 Định dạng tài liệu

Hỗ trợ nhiều định dạng là yêu cầu của chủ đồ án ngày 2026-12-11, và bốn định dạng dưới đây được chủ đồ án xác nhận là đủ cùng ngày **(bạn chọn)**; cách làm là **(tôi chọn)**. Bản cũ chỉ nhận `.md` do giảng viên tự chuyển tay (`frontend/src/components/dashboard/course/FormAddFile.tsx:226-234`), và service Python giải mã mọi file thành UTF-8 (`test.py:20`) nên file nhị phân nào cũng lỗi. Bản nháp trước của thiết kế này thêm PDF.

| Định dạng | Đơn vị định vị | Trích dẫn hiển thị | Ghi chú |
|---|---|---|---|
| `.pdf` có lớp chữ | Trang | "trang 12" kèm tên mục | Dạng đề chính thức; nên dùng khi có |
| `.docx` | Mục: phần văn bản dưới một tiêu đề | Tên mục | Không dùng số trang, vì bộ đọc không lấy lại được ranh giới trang của Word một cách tin cậy (tài liệu của [PyMuPDF](https://pymupdf.readthedocs.io/en/latest/about.html) ghi về các định dạng Office: "the original page separation has gone") |
| `.md` | Mục | Tên mục | Tài liệu cũ và đề mẫu |
| `.txt` | Mục | Tên mục | Đọc như Markdown |

Tài liệu không có tiêu đề nào (thường gặp ở `.txt`, hoặc `.docx` chỉ in đậm thay vì dùng style tiêu đề) được cắt thành các khối đoạn văn liên tiếp. Trích dẫn khi đó ghi "đoạn n", và kết quả nạp mang cảnh báo `no_headings`.

**Một pipeline sau bộ đọc.** Mỗi định dạng có một bộ đọc. Mọi bộ đọc trả về cùng một thứ: danh sách đơn vị định vị theo thứ tự đọc, mỗi đơn vị gồm `ref`, `page` (chỉ PDF), `sectionPath` và `text` ở dạng Markdown (bảng thành bảng Markdown, khối code nằm trong dấu khối). `ref` là nhãn duy nhất trong một tài liệu: `p12` cho trang 12, `s7` cho mục thứ 7. Từ đó trở đi (đếm token, cắt chunk, embed, dựng prompt, kiểm chứng trích dẫn, so phiên bản) không bước nào biết định dạng gốc. Thêm một định dạng là thêm một bộ đọc và bộ test của nó.

**Trích dẫn.** Trong prompt, mỗi đơn vị mang `ref` của nó. Model trích dẫn bằng `ref`; server tra đúng `KbPage` đó để đối chiếu câu trích (mục 9). Giao diện đổi `ref` thành "trang 12" hoặc tên mục.

**Kiểm tra ở cửa vào.** NestJS chỉ nhận file có đuôi trong danh sách **và** nội dung khớp đuôi: chữ ký đầu file với PDF và DOCX; giải mã được UTF-8 với MD và TXT. Kích thước file có giới hạn cấu hình được (bản cũ: 10 MB, `FormAddFile.tsx:236`). Sai định dạng trả 415, quá cỡ trả 413, và không tạo `DocumentFile`. Bản cũ tạo bản ghi tài liệu trước rồi mới gửi file đi xử lý (`backend/src/modules/chat/chat.controller.ts:37`, `:50`), nên xử lý lỗi thì bản ghi bị bỏ lại. Định dạng đã nhận diện lưu vào `DocumentFile.format` và đi kèm payload của job nạp; `ai-worker` chọn bộ đọc theo field này, không đoán từ tên file.

**Khi bộ đọc không đọc được.** Job dừng, và `ingestError` mang một mã cố định để dashboard hiện lời giải thích: `no_text_layer` (PDF scan, không có lớp chữ), `encrypted` (PDF đặt mật khẩu), `empty_document`, `parse_failed`. Bộ đọc có giới hạn thời gian và giới hạn số đơn vị; DOCX là một file zip nên có thêm giới hạn dung lượng sau giải nén. Thứ đọc được nhưng đáng ngờ đi vào `ingestWarnings[]` thay vì làm hỏng job: `no_headings`, số hình bị bỏ qua, số bảng. Giảng viên thấy các cảnh báo này ở bước xem trước (bước 3).

**Không làm.** OCR cho PDF scan và ảnh; PPTX, XLSX, HTML, `.doc` đời cũ; đọc nội dung hình. Định dạng mới áp dụng cho **file đề chính**. File khung trong `initial.zip` và tài liệu loại `other` vẫn chỉ được lưu, không index (câu hỏi mở 6).

**Các hướng đã cân nhắc** (ghi lại ở [ADR 007](../../adr/007-nhieu-dinh-dang-tai-lieu.md)):

| Hướng | Được | Mất |
|---|---|---|
| Chuyển mọi file về PDF rồi dùng một bộ đọc PDF | Tài liệu nào cũng có số trang; một bộ đọc | Số trang sinh ra lúc chuyển không khớp bản giảng viên phát; mất tiêu đề có sẵn của DOCX và MD; image phải gánh thêm một bộ phần mềm văn phòng |
| Chuyển mọi file về một file Markdown rồi tách theo tiêu đề như bản cũ | Ít code nhất; dùng lại cách tách của `test.py:15` | PDF mất số trang, tức mất trích dẫn tới trang của G1 |
| **Mỗi định dạng một bộ đọc, cùng trả về đơn vị định vị (chọn)** | Giữ số trang ở nơi có trang, giữ tiêu đề ở nơi có tiêu đề; phần sau bộ đọc không đổi | Mỗi bộ đọc phải có test riêng; trích dẫn của DOCX, MD, TXT thô hơn PDF |
| Gửi thẳng file cho model đọc | Không cần bộ đọc | Server không có văn bản từng trang để kiểm chứng trích dẫn; model dự phòng trên Groq có nhận file không thì chưa kiểm chứng |

**Thư viện.** Chốt bằng spike (mục 21). Ứng viên, đọc từ trang chính thức ngày 2026-12-11:

- [Docling](https://docling-project.github.io/docling/usage/supported_formats/) (MIT): một thư viện đọc PDF, DOCX, Markdown và, theo [README](https://github.com/docling-project/docling), cả `.txt`; xuất được Markdown; [tài liệu](https://docling-project.github.io/docling/concepts/docling_document/) ghi có thông tin bố cục và nguồn gốc cho từng phần tử. Chưa kiểm chứng: field nào mang số trang, dung lượng và RAM khi chạy.
- Ghép thư viện nhẹ theo từng định dạng: [pypdf](https://github.com/py-pdf/pypdf) lấy văn bản theo từng trang, [python-docx](https://github.com/python-openxml/python-docx) (MIT), và bộ tách Markdown theo tiêu đề đang dùng ở `test.py:15`. Chưa kiểm chứng: pypdf giữ bảng và khối code tới đâu; python-docx cho biết đoạn nào là tiêu đề bằng cách nào; tên giấy phép của pypdf.
- [MarkItDown](https://github.com/microsoft/markitdown) (MIT) chuyển PDF và Word sang Markdown, nhưng README không nói có giữ số trang PDF, nên chỉ là ứng viên cho DOCX.
- [PyMuPDF](https://pymupdf.readthedocs.io/en/latest/about.html) theo giấy phép AGPL hoặc thương mại. Repo này public nên phải cân nhắc giấy phép trước khi dùng.

**Đề mẫu** (mục 15) viết bằng Markdown và được xuất thêm bản PDF, DOCX, TXT. Cả bốn bản là dữ liệu test của các bộ đọc và của phép đo độ phủ văn bản trong kế hoạch đánh giá.

**Giao diện tải lên.** Form của giảng viên nhận các đuôi trên và bỏ phần hướng dẫn chuyển tay sang Markdown (`FormAddFile.tsx:162-189`).

## 9. Luồng hỏi đáp

```
câu hỏi ──> api: kiểm tra chủ phiên, quota ──> ai-api
   1. nạp phạm vi: trang đề và FAQ đã duyệt (từ kho tri thức), chính sách code (từ request)
   2. chỉ ở retrieval và khi phiên đã có lịch sử: một lời gọi model nhỏ viết câu hỏi độc lập
   3. trả lời bằng một lời gọi LLM, theo chế độ:
        full_context : cả đề (gắn nhãn trang hoặc mục) + FAQ + hội thoại + câu hỏi
        retrieval    : mục lục và change log + hybrid search trên KbChunk → RRF → (rerank)
                       → mở rộng ra trọn mục → hội thoại + câu hỏi
   4. stream có chặn khối code
   5. kiểm chứng trích dẫn → gán status
   6. trace; tóm tắt hội thoại nếu vượt ngân sách (sau khi đã gửi final)
api: lưu tin nhắn, trích dẫn, traceId; chuyển stream về trình duyệt
```

**Số lời gọi LLM.** Ở `full_context`, mỗi câu hỏi tốn đúng **một** lời gọi trên đường sinh viên phải chờ. Bản nháp trước có thêm một lời gọi định tuyến đứng trước mọi câu trả lời. Tôi bỏ nó sau khi soát báo cáo trong `reports/`: mỗi lời gọi nối tiếp cộng thẳng vào thời gian tới chữ đầu tiên và vào hạn mức request của free tier, còn việc của nó thì model trả lời tự làm được (nhận ra câu xin code, câu ngoài phạm vi, câu chào hỏi, rồi tự ghi `status`). Ở `retrieval`, câu đầu phiên dùng thẳng câu hỏi gốc để truy xuất; từ câu thứ hai mới có một lời gọi model nhỏ viết câu hỏi độc lập. Câu hỏi độc lập chỉ dùng để truy xuất; model trả lời luôn nhận **câu hỏi gốc cùng lịch sử**, để bước viết lại không làm đổi nghĩa câu hỏi. Mức suy nghĩ (thinking) luôn được đặt tường minh trong cấu hình, mặc định ở mức thấp; phần suy nghĩ của model không bao giờ được stream ra.

**Chế độ.** `full_context` khi cả đề nằm trong ngân sách token cấu hình được; vượt thì `retrieval`. Bộ đánh giá ép được chế độ qua `modeOverride` để so hai nhánh.

**Bố cục prompt.** Thứ tự cố định, phần ít đổi đứng trước: chỉ dẫn hệ thống → đề (ở `full_context`) hoặc mục lục và change log của phiên bản hiện hành (ở `retrieval`) → FAQ → tóm tắt hội thoại → các lượt gần nhất → đoạn truy xuất → câu hỏi gốc. Thứ tự này cho cache tiền tố của nhà cung cấp cơ hội trúng. Cache đó chỉ giảm tiền ở gói trả phí: [trang caching](https://aistudio.google.com/docs/caching) và [trang rate limits](https://aistudio.google.com/docs/rate-limits) của Gemini ghi token đã cache vẫn tính 1:1 vào hạn mức token mỗi phút, nên nó không nới được hạn mức free.

**Truy xuất** (chế độ `retrieval`). Hybrid search như mục 5.5, cộng hai việc không tốn lời gọi LLM, lấy ý từ báo cáo trong `reports/`. Câu hỏi nêu định danh chính xác ("Ví dụ 4.3", "Nhiệm vụ 2", "mục 3.2") được khớp thẳng với `sectionPath`. Chunk trúng được mở rộng ra trọn mục từ `KbPage` trước khi vào prompt, để ví dụ và bảng không bị cắt giữa chừng.

**Trích dẫn và `status`.** Model viết câu trả lời kèm dấu trang hoặc mục, rồi kết thúc bằng một khối cuối. Khối này gồm một dòng `status` do model tự ghi (`answered`, `general`, `not_in_spec`, `declined_code`, `out_of_scope`; giá trị lạ coi như `answered`) và các dòng nguồn, mỗi dòng gồm `ref` của trang hoặc mục (mục 8.1) và một câu trích nguyên văn ngắn. Server không stream khối này, mà đối chiếu từng câu trích với `KbPage` mang đúng `ref` đó (chuẩn hoá khoảng trắng, cho phép lệch nhỏ). Trích dẫn không khớp bị bỏ và bị đếm. Câu trả lời `answered` không còn trích dẫn hợp lệ nào thì server đổi thành `low_confidence`. Câu trả lời là văn bản thường chứ không phải JSON, nên stream được và chạy được trên cả model dự phòng: [Groq không cho structured output đi cùng streaming hay tool](https://console.groq.com/docs/structured-outputs).

**Đề không quy định.** Model phải nói rõ khi đề không nói tới điều được hỏi; khi đó `status = not_in_spec` và giao diện mời sinh viên bấm "Hỏi giảng viên" (mục 10).

**Không đưa code lời giải.**
- Chính sách: được viết mã giả và minh hoạ cú pháp C++ ngắn không dính tới bài; không được viết code thực hiện nhiệm vụ của đề. Chính sách nằm trong chỉ dẫn hệ thống, nên câu xin code được trả lời bằng định hướng và mã giả ngay từ đầu, với `status = declined_code`.
- Chặn tất định khi stream: văn xuôi stream ngay; **khối code bị giữ lại cho tới khi đóng khối**, rồi kiểm tra: là C/C++ và (dài quá ngưỡng dòng, hoặc chứa một định danh trong `protectedIdentifiers`). Vi phạm thì khối bị thay bằng lời giải thích và gợi ý dạng mã giả. Một chuỗi dòng trông như C/C++ nằm ngoài dấu khối code cũng được gom lại và xét như một khối.
- Vùng xám: khối C/C++ qua được luật tất định nhưng dài hơn một ngưỡng dưới thì được một lời gọi model nhỏ xét theo chính sách **trước khi hiện ra**. Lời gọi lỗi hoặc quá thời gian thì coi như vi phạm. Lời gọi này chỉ chạy khi câu trả lời có khối code và chỉ làm chậm riêng khối đó. Nó thay cho lời gọi kiểm tra sau cùng trên mọi câu trả lời ở bản nháp trước, vốn không rút lại được chữ đã hiển thị.
- Mọi lần thay khối được ghi log tổng hợp để đo.

**Bộ nhớ hội thoại.** NestJS gửi `ChatSession.summaryContext` (field đã có) và các lượt sau mốc `summarizedUntil`. Khi các lượt này vượt ngân sách token, AI service viết tóm tắt mới từ tóm tắt cũ cộng các lượt cũ nhất, **sau khi đã gửi `final`**, rồi gửi sự kiện `memory`; NestJS lưu tóm tắt và mốc mới. Sinh viên không chờ bước này, và tóm tắt không bị tính lại ở mỗi câu hỏi như bản cũ (`backend/src/modules/chat/chat.service.ts:183-184`).

**Không có trên đường chính của v2:** vòng tool-calling. Báo cáo trong `reports/` đề xuất đưa nó lên đường chính: truy xuất sẵn, rồi một lượt trả lời có hai tool (tra thêm, đọc trọn một mục), tối đa 3 lượt tool. Tôi không nhận, vì ba lý do:

1. Ở `full_context` model đã có cả đề, không còn gì để tra thêm.
2. `retrieval` tồn tại để dùng khi ngân sách token chật, mà vòng tool gửi lại cả context ở mỗi lượt. Bài báo mà báo cáo dẫn ([arXiv 2601.07711](https://arxiv.org/html/2601.07711v1)) đo token đầu vào gấp 2,7–3,6 lần (bảng 9), và truy xuất lặp cho NDCG@10 43,9 so với 48,0 của một lượt có rerank (bảng 5).
3. Đường dự phòng Groq không chạy được tool cùng streaming và structured output, nên phải nuôi hai đường khác nhau.

Bằng chứng nghiêng về phía tool chỉ có một: để model tự quyết lúc nào viết lại câu hỏi đạt 55,6, so với 52,8 khi luôn viết lại (bảng 4 của cùng bài, đo với gpt-4o). Chưa có số nào cho tiếng Việt hay cho kho chỉ gồm một đề. Vì vậy thiết kế này là **nhánh thử nghiệm A3** trong bộ đánh giá, chỉ lên đường chính nếu số đo cho thấy `retrieval` thua rõ ở câu hỏi cần ghép nhiều mục. Nếu dựng A3 thì `assignmentId` vẫn do server gắn, không nằm trong tham số tool; bản cũ để model tự điền `courseId` (`backend/src/modules/chat/chat.service.ts:783`).

**Giới hạn.** Quota câu hỏi theo người dùng mỗi ngày và giới hạn theo IP đặt ở NestJS; độ dài câu hỏi và số token trả lời giới hạn ở AI service.

## 10. Giảng viên trong vòng lặp

- **Chuyển cho giảng viên.** Sinh viên bấm "Hỏi giảng viên" trên một câu trả lời (`not_in_spec`, `low_confidence`, hoặc tự thấy sai). NestJS tạo `Escalation` kèm câu hỏi và câu trả lời của bot, không kèm tên sinh viên.
- **FAQ chính thức.** Giảng viên trả lời một lần; câu trả lời thành `FaqEntry`, được nạp vào kho tri thức. Từ đó bot trích dẫn nó như một nguồn loại `faq`. Sinh viên đã hỏi nhận thông báo.
- **Phản hồi.** Mỗi câu trả lời có nút đúng/sai; kết quả ghi vào `Message.feedback` và gửi kèm trace.
- **Câu hỏi theo mục của đề.** NestJS tổng hợp từ `Message.citations`, `Escalation` và `feedback`: mỗi mục của đề có bao nhiêu câu hỏi, bao nhiêu câu phải chuyển giảng viên, tỉ lệ bị đánh dấu sai. Không cần thêm lời gọi AI.

## 11. Giai đoạn 2: đánh giá bài làm theo chuẩn đầu ra

### 11.1 Giảng viên khai báo gì

- Chuẩn đầu ra của đề và ánh xạ lên chuẩn đầu ra môn học.
- Các tiêu chí. Mỗi tiêu chí nối với một hoặc nhiều chuẩn đầu ra của đề và thuộc một trong ba loại bằng chứng:
  - `tests`: tỉ lệ đạt của một nhóm testcase;
  - `static`: kết quả công cụ (rò rỉ bộ nhớ, cảnh báo phân tích tĩnh, độ phức tạp hàm);
  - `review`: LLM đọc code theo các mức mô tả của tiêu chí (vd "dùng kế thừa và đa hình đúng chỗ").
- Nhóm testcase: `public` (sinh viên thấy) và `hidden` (chỉ giảng viên).
- Tuỳ chọn: tiêu chí này liên quan mục nào của đề (`specSections`), để nối với thống kê câu hỏi.

**Hai dạng nhóm test**, vì hai môn chấm khác nhau:

| `kind` | Dùng khi | File zip chứa | Cách chạy |
|---|---|---|---|
| `io` | Đề chạy qua `main` của bộ khởi đầu và đọc file input (thường gặp ở Kỹ thuật lập trình) | `cases/<tên>/input*` và `cases/<tên>/expected` | Biên dịch một lần bằng lệnh của đề; mỗi case chạy chương trình với input, so stdout với `expected` |
| `driver` | Giảng viên viết chương trình test gọi vào code sinh viên (thường gặp ở Cấu trúc dữ liệu & giải thuật) | `src/` chứa file nguồn của driver thay cho `main.cpp`, và `cases/<tên>/expected`; tên case được truyền cho driver qua tham số dòng lệnh | Biên dịch một lần bằng `compileCommand` của nhóm; mỗi case chạy driver với tên case, so stdout với `expected` |

So sánh output: `exact` (từng byte) hoặc `trim` (bỏ khoảng trắng cuối dòng và dòng trống cuối file). Một case đạt khi output khớp, chương trình thoát bình thường, và không vượt giới hạn thời gian, bộ nhớ.

**Thang điểm.** Mọi tiêu chí cho ra `score` trong khoảng 0–1:

| Loại | `config` | `score` |
|---|---|---|
| `tests` | Danh sách nhóm test | Số case đạt chia tổng số case |
| `static` | Danh sách luật, mỗi luật đạt hoặc không (vd "sanitizer không báo rò rỉ", "cppcheck không có lỗi mức error", "độ phức tạp vòng của mọi hàm ≤ N") | Số luật đạt chia tổng số luật |
| `review` | `levels[]`: các mức mô tả, xếp từ thấp tới cao | Mức được chọn chia cho mức cao nhất (4 mức: 0, 1/3, 2/3, 1) |

Tiêu chí đạt khi `score ≥ threshold` của nó (mặc định 0,5).

### 11.2 Pipeline của một job đánh giá

| Bước | Chạy ở | Việc |
|---|---|---|
| S1 kiểm tra quy định | runner | Đủ file phải nộp; chỉ include đúng file cho phép; không có mẫu bị cấm; kích thước hợp lệ. Không chạy code |
| S2 biên dịch | runner, trong sandbox | Đúng lệnh biên dịch của đề với file khung; thêm một lần biên dịch có sanitizer để lấy bằng chứng bộ nhớ |
| S3 chạy test | runner, trong sandbox | Từng testcase có giới hạn thời gian và bộ nhớ; ghi đạt/không đạt, báo cáo rò rỉ |
| S4 phân tích tĩnh | runner | cppcheck, một số check của clang-tidy, độ đo theo hàm |
| S5 đọc code | ai-worker | Với mỗi tiêu chí `review`, và để giải thích tiêu chí `tests`/`static` không đạt: LLM nhận rubric + bằng chứng S1–S4 + code có đánh số dòng; trả `{mức, lý do, trích dẫn file:dòng, gợi ý}` |
| S6 tổng hợp | ai-worker | Điểm tiêu chí → mức đạt chuẩn đầu ra của đề (trung bình có trọng số) → mức đạt chuẩn đầu ra môn học |

Ràng buộc cho S5:
- Code sinh viên là **dữ liệu**: đặt trong vùng phân cách, prompt hệ thống nói rõ bỏ qua mọi chỉ dẫn trong đó.
- Mỗi trích dẫn `file:dòng` được kiểm tra có tồn tại; nhận xét không có trích dẫn hợp lệ bị loại.
- Bỏ các dòng chứa họ tên hoặc mã số sinh viên trước khi gửi.
- Nội dung testcase ẩn không bao giờ vào prompt; LLM chỉ thấy "nhóm X: 7/10 đạt".
- Gợi ý cải tiến theo cùng chính sách không đưa code lời giải như chatbot.

**Tổng hợp ở S6:**
- Mức đạt một chuẩn đầu ra của đề = trung bình có trọng số (`weight`) của `score` các tiêu chí nối với nó. Nếu giảng viên đã sửa thì dùng `lecturerScore`.
- Chuẩn đầu ra của đề được coi là đạt khi mức đạt ≥ `Assignment.outcomeThreshold` (mặc định 0,6; các chương trình theo ABET thường đặt 60–70%).
- Mức đạt một chuẩn đầu ra môn học, trong phạm vi một bài tập lớn = trung bình mức đạt của các chuẩn đầu ra của đề nối với nó.
- Bài được tính cho mỗi sinh viên là **bài nộp chế độ đánh giá mới nhất**, khớp với quy định "lấy lần nộp cuối" của trường. Bài tự kiểm tra không bao giờ được tính.

Job idempotent theo `submissionId`; cùng nội dung file (`sha256`) nộp lại thì trả kết quả cũ.

### 11.3 Hai chế độ

| | Tự kiểm tra trước khi nộp | Đánh giá |
|---|---|---|
| Ai khởi tạo | Sinh viên | Sinh viên nộp qua nền tảng, hoặc giảng viên tải lên cả lớp |
| Test dùng | Chỉ `public` | `public` + `hidden` |
| Bước chạy | S1–S3, **không có LLM** | S1–S6 |
| Ai thấy kết quả | Sinh viên, ngay: quy định vi phạm, lỗi biên dịch, test công khai đạt hay không, báo cáo bộ nhớ | Giảng viên trước; sinh viên chỉ thấy sau khi giảng viên công bố |
| Giới hạn | Quota mỗi ngày | — |

Tự kiểm tra chỉ trả kết quả tất định nên không vướng luật "nhận xét của LLM phải được giảng viên duyệt". Sinh viên muốn hiểu một lỗi thì bấm để mang thông báo lỗi sang chatbot.

**Giảng viên tải lên cả lớp:** một file zip, mỗi thư mục cấp một là một sinh viên.
- Tên thư mục lưu vào `studentLabel`, chỉ giảng viên của bài tập lớn đó thấy trên màn hình duyệt. Hệ thống sinh `studentRef` ngẫu nhiên; chỉ `studentRef` đi sang AI service, vào log, trace và file xuất.
- Những sinh viên này chưa thấy thông báo đồng ý gửi dữ liệu cho nhà cung cấp LLM. Vì vậy bài tải lên hàng loạt mặc định chỉ chạy S1–S4. S5 chỉ chạy khi giảng viên xác nhận lúc tải lên rằng mình có quyền cho xử lý như vậy; xác nhận được lưu ở `llmReviewAllowed`.
- Bài tải lên theo cách này dùng cho báo cáo lớp, không công bố về tài khoản sinh viên.

### 11.4 Giảng viên duyệt

Bản đánh giá sinh ra ở trạng thái `draft`. Giảng viên thấy từng tiêu chí kèm bằng chứng và nhận xét của AI, sửa điểm hoặc nhận xét, rồi `reviewed` → `released`. Mọi chỗ giảng viên sửa được giữ lại cạnh giá trị của AI: đó là dữ liệu đo độ đồng thuận.

### 11.5 Báo cáo

- **Cho sinh viên:** mức đạt từng chuẩn đầu ra, bằng chứng theo tiêu chí (test nhóm nào đạt bao nhiêu, quy định nào vi phạm, đoạn code nào được nhận xét), và gợi ý cải tiến.
- **Cho giảng viên, theo lớp:** với mỗi chuẩn đầu ra: số bài, mức đạt trung bình, tỉ lệ bài đạt ngưỡng, phân bố; với mỗi tiêu chí: tỉ lệ không đạt và lỗi lặp lại nhiều nhất. Báo cả trung bình lẫn tỉ lệ đạt ngưỡng.
- **Bảng nối hai giai đoạn:** mỗi mục của đề đặt cạnh số câu hỏi, số câu phải chuyển giảng viên, và mức đạt của các tiêu chí liên quan. LLM soạn nháp "gợi ý cải tiến đề và môn học" từ bảng này, ghi rõ là bản nháp của AI để giảng viên biên tập.

## 12. Bảo mật, quyền riêng tư, liêm chính

### 12.1 Nền

- Các lỗ hổng P0 trong audit (S1–S9) được sửa trên nhánh riêng trước mọi việc khác; ba secret đã lộ phải được đổi. S9 (đăng ký tự chọn được vai trò) phải đóng trước khi bất kỳ quyền "chỉ giảng viên" nào ở bản thiết kế này có nghĩa.
- Mọi route mới có guard; quyền theo vai trò **và** theo quan hệ (chủ phiên chat, giảng viên của bài tập lớn).
- `ai-api` chỉ nghe trong mạng nội bộ của compose và đòi token dịch vụ. Ngoại lệ dev, chủ repo duyệt ngày 2026-12-11: compose dev (`deploy/compose.dev.yml`) publish `ai-api` ở `127.0.0.1:8100` (chỉ loopback, vẫn đòi token) để backend chạy trên máy gọi được; compose production không publish cổng này.
- Giới hạn body mặc định hạ xuống; chỉ route tải file mới nhận body lớn.

### 12.2 LLM

- Không có công cụ nào để LLM tự gây hậu quả: chuyển câu hỏi cho giảng viên cần sinh viên bấm; điểm cần giảng viên duyệt.
- Văn bản lấy từ đề, FAQ và bài nộp luôn nằm trong vùng phân cách và được coi là dữ liệu.
- Prompt và trace chỉ mang mã giả danh của người dùng.
- Lần đầu dùng, người dùng thấy thông báo dữ liệu được gửi tới nhà cung cấp LLM và đồng ý; có nút xoá dữ liệu của mình (`DELETE /me/data`). Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 là căn cứ.

### 12.3 Sandbox

Mỗi lần biên dịch hoặc chạy là một container mới: không mạng, hệ file chỉ đọc cộng một thư mục tạm, bỏ hết capability, cấm leo quyền, giới hạn CPU, bộ nhớ, số tiến trình, kích thước output và thời gian thực; chạy bằng user không phải root; image ghim phiên bản. `runner` cần quyền điều khiển Docker nên được coi là phần nhạy cảm nhất: tài khoản MongoDB của nó chỉ đọc GridFS và đọc/ghi `Job`. Khuyến nghị đặt `runner` trên máy riêng khi có thể.

### 12.4 Liêm chính học thuật

- Không viết code lời giải (mục 9), áp dụng cho cả chatbot lẫn gợi ý ở giai đoạn 2.
- Giảng viên thấy số liệu tổng hợp về các yêu cầu xin code, không thấy theo từng sinh viên (tôi chọn).
- Không có tính năng phát hiện bài do AI viết, không tự kết luận đạo văn.

## 13. Đánh giá

Chi tiết ở [docs/eval/plan.md](../../eval/plan.md). Tóm tắt:

- **Bộ câu hỏi chuẩn** trên ít nhất 3 đề thật của 2 môn, mỗi câu có đáp án, trang nguồn và loại câu hỏi; gồm cả loại "đề không quy định", câu xin code và câu cài prompt injection.
- **Ba nhánh so sánh:** bản cũ (đo trước khi sửa, gắn tag `v1-baseline`), v2 `retrieval`, v2 `full_context`.
- **Chỉ số:** độ đúng, bám nguồn, tỉ lệ trích dẫn hợp lệ, nhận diện "đề không quy định", tỉ lệ lọt code, độ trễ tới chữ đầu tiên và toàn bộ, token mỗi câu; với `retrieval` thêm Recall@k và MRR.
- **Giai đoạn 2:** độ đồng thuận giữa công cụ và người chấm trên một tập bài mẫu, độ lệch dễ dãi/khắt khe, tỉ lệ trích dẫn `file:dòng` hợp lệ, tỉ lệ bắt đúng lỗi cài sẵn.
- **Người dùng:** khảo sát ngắn với sinh viên và ít nhất một giảng viên.

## 14. Quan sát và vận hành

- Một `requestId` đi suốt từ NestJS sang AI service, có trong mọi dòng log (JSON) và trong trace.
- Mỗi câu trả lời và mỗi lần LLM đọc code là một trace trên Langfuse, có span theo từng bước, token (kể cả token đã cache và token suy nghĩ), độ trễ, ID model thật mà nhà cung cấp trả về, và điểm phản hồi của người dùng. `traceId` lưu trên `Message`.
- Trang quản trị hiển thị số job đang chờ, đang chạy, lỗi.
- Mỗi service có `/health`.
- Trước buổi bảo vệ: xuất dữ liệu MongoDB ra file (Atlas free không có backup).

## 15. CI/CD và deploy

**CI (GitHub Actions), mỗi pull request:**

| Job | Lệnh |
|---|---|
| backend | eslint (không `--fix`), `npm test`, `npm run build` |
| frontend | `npx tsc --noEmit`, test, `npm run build` |
| ai | ruff, pytest |
| integration | dựng compose với MongoDB cục bộ và **model giả**, chạy test hợp đồng giữa `api` và `ai-api` và một luồng end-to-end |

**Chạy tay hoặc theo lịch:** bộ đánh giá rút gọn với nhà cung cấp thật. Bộ đầy đủ chạy tay; kết quả (JSON + bảng) commit vào `docs/eval/results/` kèm ID model và commit.

**Dữ liệu test.** Nhóm tự viết một **đề mẫu** ngắn theo đúng khuôn đề của trường (mục, ví dụ, quy định, bộ khởi đầu, test, vài lời giải mẫu có lỗi cài sẵn) và commit nó vào repo. CI, test tích hợp và kịch bản demo dùng đề mẫu này. Đề thật, đáp án chuẩn viết theo đề thật, test ẩn và bài làm thật nằm trong một thư mục bị git bỏ qua, kèm một file kê khai (tên file, mã băm, nguồn) được commit; trong `docs/eval/results/` chỉ commit số tổng hợp và điểm theo mã câu hỏi cho tới khi có phép công bố nội dung.

**CD:** image được build trên `main`. Deploy bằng một lệnh qua SSH: kéo image, `compose up`. Không có pipeline nhiều môi trường.

**Môi trường:**
- Dev, CI, demo bảo vệ: Docker Compose trên một máy (laptop đủ dùng).
- Demo công khai: một VM chạy cùng file compose sau reverse proxy, một tên miền. Dự kiến dùng credit Azure for Students (giá VM chưa kiểm chứng). Cùng origin nên cookie `sameSite: strict` hiện tại không phải đổi.
- Secret nằm trong file env trên máy chạy, không vào git; repo có file mẫu chỉ gồm tên biến.

## 16. Quy trình phát triển: superpowers cho toàn bộ vòng đời (bạn chọn)

Mỗi mốc ở mục 17 đi đủ chuỗi sau; `CLAUDE.md` ở root ghi lại để mọi session theo:

| Giai đoạn | Skill | Sản phẩm |
|---|---|---|
| Làm rõ phần còn mở của mốc | `superpowers:brainstorming` | Phần bổ sung thiết kế trong `docs/superpowers/specs/` |
| Lập kế hoạch | `superpowers:writing-plans` | `docs/superpowers/plans/<ngày>-<mốc>.md` |
| Tách nhánh | `superpowers:using-git-worktrees` | Một nhánh mỗi mốc hoặc tính năng |
| Code | `superpowers:subagent-driven-development` hoặc `superpowers:executing-plans`, từng task theo `superpowers:test-driven-development` | Code + test |
| Gặp lỗi | `superpowers:systematic-debugging` | Nguyên nhân gốc trước khi sửa |
| Review | `superpowers:requesting-code-review`, `superpowers:receiving-code-review` | Phát hiện đã xử lý |
| Xác nhận | `superpowers:verification-before-completion` | Lệnh đã chạy và kết quả |
| Kết thúc | `superpowers:finishing-a-development-branch` | Pull request về `main` |

Mỗi tiêu chí hoàn thành của mốc có ít nhất một test. Test đi qua giao diện công khai (route HTTP, sự kiện SSE, kết quả job); chỉ giả lập ở biên ngoài (nhà cung cấp LLM, embedding, Docker).

## 17. Lộ trình

| Mốc | Cỡ | Nội dung | Xong khi |
|---|---|---|---|
| **M0 Nền** | nhỏ | Vá P0 gồm cả S9 (đang chạy ở session riêng); gọi thử từng model bằng key của nhóm, đưa ID model của bản cũ ra cấu hình và ghim vào model còn sống, ghi lại hạn mức free tier thật; CI cho code hiện có; môi trường compose với MongoDB cục bộ; đề mẫu tự viết; bộ câu hỏi chuẩn v0; gắn tag `v1-baseline` và đo bản cũ ở mức câu trả lời và hiệu năng | CI xanh trên `main`; bảng baseline đã commit |
| **M1 Chatbot v2 lõi** | lớn | `ai/` với nạp tài liệu (PDF, DOCX, MD, TXT; mục 8.1) và trả lời `full_context` có trích dẫn, stream có chặn khối code; model `Assignment` và phiên bản đề; NestJS proxy stream; chat frontend có streaming và bảng trích dẫn; gỡ pipeline cũ và `test.py` | Trên bộ câu hỏi chuẩn: độ đúng không thấp hơn baseline; tỉ lệ trích dẫn hợp lệ đạt ngưỡng đặt sau khi có baseline; đề mẫu nạp xong ở cả bốn định dạng và giữ đủ nội dung (độ phủ văn bản, mục 4 kế hoạch đánh giá) |
| **M2 Truy xuất, ablation, guardrail** | vừa | Chế độ `retrieval`; chọn chế độ theo kích thước đề; bộ câu xin code và prompt injection; lời gọi xét khối code vùng xám; chọn model và mức thinking bằng số đo; quota | Bảng ablation ba nhánh trong `docs/eval/results/` |
| **M3 Giảng viên trong vòng lặp** | vừa | Chuyển câu hỏi, FAQ, phiên bản đề và tóm tắt thay đổi, phản hồi đúng/sai, thống kê câu hỏi theo mục | Một câu "đề không quy định" đi trọn vòng: hỏi → chuyển → giảng viên trả lời → bot trích dẫn FAQ |
| **M4 Tự kiểm tra trước khi nộp** | vừa | `runner`, sandbox, S1–S3 với test công khai, giao diện tự kiểm tra | Bộ bài mẫu có lỗi cài sẵn được bắt đúng; test thoát sandbox cơ bản không lọt |
| **M5 Đánh giá theo chuẩn đầu ra** | lớn | Khai báo chuẩn đầu ra và tiêu chí (có gợi ý từ đề), test ẩn, S4–S6, màn hình duyệt và công bố, báo cáo cho sinh viên | Một bài nộp đi trọn vòng tới báo cáo đã công bố |
| **M6 Báo cáo lớp, nghiên cứu đánh giá, triển khai** | vừa | Báo cáo lớp, bảng nối hai giai đoạn, nháp gợi ý cải tiến; đo đồng thuận; khảo sát; deploy; kịch bản demo | Số liệu giai đoạn 2 đã commit; demo chạy từ đầu tới cuối |

**Thứ tự và song song.** M0 → M1 làm chung. Sau M1: một người đi M2 → M3, người kia đi M4 → M5; gặp nhau ở M6.

**Cắt khi thiếu thời gian, theo thứ tự:** (1) nháp gợi ý cải tiến bằng LLM ở M6; (2) loại bằng chứng `review` ở M5, giữ `tests` và `static`; (3) so khác biệt phiên bản đề ở M3; (4) chế độ `retrieval` ở M2, khi đó ablation còn hai nhánh. Bản tối thiểu vẫn bảo vệ được: M0, M1, guardrail của M2, M4, M5 không có `review`, và báo cáo lớp của M6. Bộ đọc DOCX ở M1 cắt được riêng mà không đụng phần khác; khi đó đề nạp bằng PDF, MD hoặc TXT.

## 18. Rủi ro

| Rủi ro | Giảm bằng |
|---|---|
| Hạn mức ngày của LLM miễn phí không đủ để chạy bộ đánh giá hoặc demo | Lưu lại kết quả từng câu để chạy tiếp; model dự phòng; bộ rút gọn cho CI; một khoản ngân sách nhỏ nếu được (câu hỏi mở) |
| `full_context` chậm hoặc tốn token với đề dài. Token đã cache vẫn tính 1:1 vào hạn mức token mỗi phút (mục 9), nên cache không cứu được trên free tier | Ghi hạn mức thật của model định dùng ở M0; ngân sách token chọn chế độ; `retrieval` là đường lui; đo token trong ablation |
| Nhà cung cấp tắt hoặc đổi model giữa chừng. Đã xảy ra với bản cũ: Groq tắt hai model từ 16/08/2026; `gemini-2.5-flash` tắt từ 01/12/2026 và request bị chuyển ngầm sang `gemini-3.5-flash-lite` ([trang deprecations của Google](https://aistudio.google.com/docs/deprecations), đọc ngày 11/12/2026) | ID model là cấu hình; ghi model thật mỗi lượt; có model dự phòng; chạy lại bộ rút gọn khi đổi model |
| Đổi Gemini API key theo S1 làm mất quyền gọi `gemini-2.5-flash-lite`: cùng trang đó ghi model này đòi tài khoản đã từng dùng dòng 2.5, chưa rõ tính theo tài khoản hay theo project | Gọi thử ngay sau khi đổi key; ở M0 ghim các bước phụ sang model dòng 3.x |
| Bộ đọc làm hỏng bảng, công thức, khối code; DOCX không dùng style tiêu đề nên không tách được mục; PDF scan không có lớp chữ | Spike chọn thư viện trên đề thật; giảng viên xem trước kết quả nạp kèm cảnh báo của bộ đọc; lỗi nạp có mã rõ ràng (mục 8.1); đo độ phủ văn bản trên đề mẫu ở cả bốn định dạng |
| Thoát sandbox | Container khoá chặt, `runner` tách riêng và ít quyền, ưu tiên máy riêng; ghi rõ giới hạn trong luận văn |
| LLM nhận xét code sai | LLM chỉ giải thích bằng chứng, bắt buộc trích dẫn kiểm được, giảng viên duyệt, đo đồng thuận |
| Không có dữ liệu thật (test ẩn, bài đã chấm, câu hỏi forum) | Bộ dữ liệu tự dựng từ đề công khai và bài mẫu có lỗi cài sẵn; nhóm tự chấm theo rubric; ghi rõ giới hạn (câu hỏi mở) |
| Bản quyền đề bài | Xin phép qua giảng viên hướng dẫn; không commit nguyên văn đề vào repo public |
| Hai ngôn ngữ, hai bộ công cụ cho đội 2 người | Chia người theo service sau M1; test hợp đồng giữa hai service trong CI |
| 3 index của Atlas free | Đo baseline trước rồi mới chuyển index; phát triển trên MongoDB cục bộ |
| Secret cũ còn trong lịch sử git của repo public | Đổi secret là biện pháp chính; cân nhắc dọn lịch sử sau |

## 19. Những quyết định của tôi cần bạn soát

1. LangGraph cho pipeline hỏi đáp; hàng đợi job bằng collection MongoDB; file trong GridFS; không thêm Redis hay object storage.
2. Bỏ semantic cache và vòng tool-calling nhiều bước của bản cũ.
3. Trích dẫn được kiểm chứng tất định bằng câu trích nguyên văn; trích dẫn không khớp bị bỏ.
4. Chặn code bằng cách giữ khối code khi stream và so với định danh của file khung.
5. Sinh viên phải bấm mới chuyển câu hỏi cho giảng viên; không tự động chuyển.
6. Chỉ hỗ trợ C++; phạm vi dữ liệu là Kỹ thuật lập trình và Cấu trúc dữ liệu & giải thuật.
7. Không có danh sách lớp: "lớp" là tập bài nộp của một bài tập lớn.
8. Bài do giảng viên tải lên hàng loạt chỉ dùng cho báo cáo lớp; mặc định không gửi cho LLM, trừ khi giảng viên xác nhận có quyền.
9. Deploy một máy bằng Docker Compose; không dùng Vercel.
10. Thêm Vitest và Playwright cho frontend để TDD áp dụng được ở cả ba phần.
11. Hai dạng nhóm test (`io`, `driver`) và thang điểm 0–1 cho mọi tiêu chí; ngưỡng đạt chuẩn đầu ra mặc định 0,6; tính bài nộp mới nhất.
12. Tự kiểm tra trước khi nộp không dùng LLM.
13. Mỗi phiên bản đề index một file chính; bản ngôn ngữ thứ hai chỉ lưu.
14. Không chuyển dữ liệu cũ: phiên chat cũ chỉ xem; tài liệu cũ nạp lại vào bài tập lớn nếu cần.
15. Đề mẫu tự viết làm dữ liệu công khai cho CI và demo; dữ liệu thật để ngoài git kèm file kê khai.
16. Thiết kế "truy xuất trước rồi cho model tool đọc thêm mục" trong `research_notes/` chỉ là nhánh thử nghiệm, không phải đường chính.

Thêm sau khi soát báo cáo trong `reports/`:

17. Bỏ lời gọi định tuyến khỏi đường chính; model trả lời tự ghi `status`, có thêm giá trị `general`. Đổi lại, nhãn do chính model trả lời tự ghi nên kém độc lập hơn một bộ phân loại riêng; bộ đánh giá đo tỉ lệ ghi nhãn sai.
18. Lời gọi model xét khối code vùng xám chạy trước khi khối hiện ra, thay cho kiểm tra sau cùng trên mọi câu trả lời.
19. Tóm tắt hội thoại viết sau `final` và lưu kèm mốc `summarizedUntil`.
20. Ở `retrieval`: khớp định danh mục và mở rộng chunk ra trọn mục, không cần tool đọc mục.
21. Không nhận ba đề xuất của báo cáo: vòng tool làm đường chính (mục 9); giữ semantic cache (mục 6.3); gọi LLM từ NestJS bằng AI SDK và Zod, vì trái Hướng 2 bạn đã chọn (phần tương ứng trong `ai/` là lớp client Python với Pydantic).

Thêm ngày 2026-12-11 khi bổ sung hỗ trợ nhiều định dạng tài liệu (mục 8.1, [ADR 007](../../adr/007-nhieu-dinh-dang-tai-lieu.md)):

22. File đề nhận bốn định dạng: PDF có lớp chữ, DOCX, MD, TXT. Không OCR; không PPTX, XLSX, HTML. Chủ đồ án đã xác nhận danh sách này là đủ ngày 2026-12-11 **(bạn chọn)**.
23. Mỗi định dạng một bộ đọc, cùng trả về danh sách đơn vị định vị có `ref`. Không chuyển mọi file về PDF, cũng không chuyển về một file Markdown.
24. DOCX, MD, TXT được trích dẫn tới mục, không có số trang; tài liệu không có tiêu đề thì tới khối đoạn văn.
25. Định dạng mới chỉ áp dụng cho file đề chính; file khung và tài liệu phụ vẫn không được index.

## 20. Câu hỏi mở, chỉ chủ đồ án trả lời được

Thiết kế đang chạy trên giả định ghi trong ngoặc; trả lời khác đi thì chỉnh ở chỗ được nêu.

1. **Còn bao lâu tới buổi bảo vệ?** (giả định: khoảng một học kỳ) → quyết định cắt tới đâu ở mục 17.
2. **Giảng viên hướng dẫn cấp được gì:** đề chính thức kèm quyền dùng và quyền công bố, testcase ẩn, bài nộp đã chấm, câu hỏi forum? Có giảng viên hoặc trợ giảng chấm tay khoảng 20–30 bài theo rubric không? (giả định: không có gì; nhóm tự dựng dữ liệu, đề thật để ngoài git) → quyết định độ mạnh của phần đánh giá và việc commit được gì vào repo public.
3. **Bản cũ đang chứa đề nào?** Bản cũ chỉ nhận `.md` chuyển tay và không lưu file gốc. Bạn còn các file `.md` đã nạp không, của đề nào? (giả định: phải chuyển tay lại 3 đề đánh giá, mỗi đề một môn học riêng trong bản cũ) → quyết định cột baseline mà mọi số của v2 được so với.
4. **Có được chi một khoản nhỏ không** (API LLM trả tiền cho các lần chạy bộ đánh giá, VM)? (giả định: không) → nếu có, rủi ro hạn mức ngày gần như hết.
5. **Cần demo công khai có địa chỉ web, hay demo trên laptop là đủ?** (giả định: laptop là chính, VM là phụ).
6. **Ngoài file đề, có tài liệu phụ nào bot cần đọc** (slide hướng dẫn, quy định chung của môn, file khung)? (giả định: không; chỉ file đề chính được index) → nếu có thì phải đổi luật "một file chính" ở mục 8 và ngân sách token của `full_context`. Phần định dạng của file đề đã chốt ngày 2026-12-11: bốn định dạng ở mục 8.1 là đủ.

## 21. Để lại cho người lập kế hoạch

- Phiên bản thư viện, DTO, tên route chi tiết, cấu trúc thư mục bên trong `ai/`.
- Chọn thư viện đọc tài liệu bằng spike trên 3 đề thật ở dạng PDF và đề mẫu ở cả bốn định dạng. Tiêu chí: số trang đúng (PDF), tiêu đề thành mục (DOCX, MD), bảng và khối code còn nguyên, thời gian và RAM trên laptop, giấy phép. Quyết luôn dùng một thư viện cho mọi định dạng hay ghép thư viện nhẹ theo từng định dạng (ứng viên ở mục 8.1); nếu ngang nhau thì chọn cái nhẹ hơn.
- Mã lỗi và cảnh báo cụ thể của job nạp; giới hạn kích thước file, số đơn vị và thời gian đọc; cách xuất đề mẫu từ Markdown ra PDF và DOCX.
- Ngưỡng cụ thể: ngân sách token để chọn chế độ, số dòng tối đa của khối code, độ lệch cho phép khi khớp câu trích, quota mỗi ngày, giới hạn sandbox. Mỗi ngưỡng là một giá trị cấu hình có mặc định, chỉnh theo số đo.
- Kiểm tra mẫu bị cấm bằng regex hay bằng cây cú pháp.
- `ai-worker` chạy chung tiến trình với `ai-api` hay tách.
- Dạng giao diện của bảng trích dẫn và màn hình duyệt.
- Frontend đọc stream bằng `useChat` của AI SDK (khi đó NestJS phải phát đúng giao thức stream của thư viện) hay bằng hook tự viết trên `fetch`; quyết sau khi đọc tài liệu của đúng phiên bản sẽ cài.
- Kiểm tra stream không bị proxy giữ lại khi đi qua Caddy.
- ID model cụ thể cho bước trả lời, bước phụ và đường dự phòng, chọn sau lần gọi thử ở M0.
