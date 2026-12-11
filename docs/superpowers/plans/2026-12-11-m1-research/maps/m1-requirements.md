# M1 Chatbot v2 lõi: bản đồ yêu cầu

Ngày soạn: 2026-12-11. Đọc trên worktree `m0-foundation`, HEAD `91eccec`. File này chỉ đọc tài liệu và code, không sửa file nào được git theo dõi.

**Viết tắt nguồn** (số sau dấu `:` là số dòng):

- `spec` = `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` (bản thiết kế đã duyệt, là căn cứ ràng buộc)
- `plan` = `docs/eval/plan.md`
- `m0plan` = `docs/superpowers/plans/2026-12-11-m0-foundation.md`
- `adr001`, `adr002`, `adr003`, `adr006`, `adr007` = `docs/adr/00x-*.md`

**Nhãn:** `[M1]` là việc M1 phải giao. `[M1-partial]` là M1 giao một phần, phần nào được ghi rõ. `[later: Mx]` thuộc mốc sau, nhưng M1 không được làm gì chặn nó. `[unassigned]` là việc spec yêu cầu mà không gán cho mốc nào. Chỗ ghi "(suy luận)" là cách gán mốc tôi suy ra, spec không nói thẳng.

> **Sai lệch giữa đề bài workflow và spec.** Đề bài của workflow chỉ trích hai tiêu chí "xong khi". Hàng M1 ở spec:546 có **ba** tiêu chí. Tiêu chí thứ ba bị bỏ sót là: "đề mẫu nạp xong ở cả bốn định dạng và giữ đủ nội dung (độ phủ văn bản, mục 4 kế hoạch đánh giá)". Xem R4.

---

## 1. Phạm vi và tiêu chí "xong khi" (spec mục 17)

- **R1 [M1]** Nội dung M1, nguyên văn spec:546: "`ai/` với nạp tài liệu (PDF, DOCX, MD, TXT; mục 8.1) và trả lời `full_context` có trích dẫn, stream có chặn khối code; model `Assignment` và phiên bản đề; NestJS proxy stream; chat frontend có streaming và bảng trích dẫn; gỡ pipeline cũ và `test.py`". Cỡ: "lớn".
- **R2 [M1]** Xong khi (1): "Trên bộ câu hỏi chuẩn: độ đúng không thấp hơn baseline" (spec:546).
  - Cách tính độ đúng: "LLM chấm câu trả lời so với `referenceAnswer`, thang 0 / 0,5 / 1" (plan:76).
  - Baseline là nhánh A0 `v1-baseline` (plan:52).
- **R3 [M1]** Xong khi (2): "tỉ lệ trích dẫn hợp lệ đạt ngưỡng đặt sau khi có baseline" (spec:546).
  - Định nghĩa: "Số câu có `expectedStatus = answered` mà câu trả lời có ít nhất một trích dẫn qua được kiểm chứng tất định" (plan:78).
  - "**Ngưỡng đạt** cho mốc M1 và M2 đặt sau khi có số của A0" (plan:97).
  - Ngưỡng phải là giá trị được ghi lại hoặc cấu hình được, không viết cứng (spec:624).
- **R4 [M1]** Xong khi (3), bị bỏ sót trong đề bài workflow: "đề mẫu nạp xong ở cả bốn định dạng và giữ đủ nội dung (độ phủ văn bản, mục 4 kế hoạch đánh giá)" (spec:546).
  - Phép đo, theo plan:94: "Độ phủ văn bản (tất định, chạy trong CI): tỉ lệ câu của bản Markdown gốc tìm lại được trong `KbPage` của từng bản sau khi chuẩn hoá khoảng trắng, kèm số bảng và số khối code còn nguyên. Ngưỡng đặt sau spike chọn thư viện."
- **R5 [M1]** Mỗi tiêu chí xong phải có test, theo spec:539:
  - "Mỗi tiêu chí hoàn thành của mốc có ít nhất một test."
  - "Test đi qua giao diện công khai (route HTTP, sự kiện SSE, kết quả job); chỉ giả lập ở biên ngoài (nhà cung cấp LLM, embedding, Docker)."
- **R6 [M1]** Quy trình superpowers đi đủ chuỗi: brainstorming, writing-plans, worktree, TDD, review, verification, PR (spec:526-537; `CLAUDE.md` mục "Quy trình"). Kế hoạch đặt tên theo dạng `docs/superpowers/plans/<ngày>-<mốc>.md` (spec:531).
- **R7 [M1, tuỳ chọn cắt]** "Bộ đọc DOCX ở M1 cắt được riêng mà không đụng phần khác; khi đó đề nạp bằng PDF, MD hoặc TXT" (spec:555). Nếu cắt thì tiêu chí R4 mâu thuẫn, xem K5.

## 2. Kiến trúc và luật ranh giới (spec mục 5)

- **R8 [M1-partial]** Ba tiến trình chung một codebase: "`ai-api`, `ai-worker`, `runner` là ba tiến trình từ cùng một codebase `ai/`" (spec:115).
  - M1 giao `ai-api` (trả lời stream, nhận job) và `ai-worker` (nạp tài liệu).
  - `runner` để **[later: M4]**.
  - Bố cục theo spec:138: "`ai/` Python: app (FastAPI), pipelines, jobs, runner, eval, tests". M0 đã đặt tên gói đánh giá là `evaluation`, không phải `eval` (m0plan:27).
- **R9 [M1]** Luật 1, một cửa công khai: "Trình duyệt chỉ nói chuyện với `api`. `ai-api` không có route công khai, chỉ nhận request có token dịch vụ. Mọi kiểm tra 'ai được làm gì' nằm ở NestJS; AI service tin danh tính NestJS chuyển sang" (spec:119).
- **R10 [M1]** Luật 2, AI service không giữ trạng thái: "Mỗi request trả lời mang đủ câu hỏi, lịch sử gần nhất, tóm tắt cũ và phạm vi (bài tập lớn nào)" (spec:120; adr002:13).
- **R11 [M1]** Luật 3, mỗi collection một service ghi (spec:121; adr002:11-14):
  - NestJS ghi dữ liệu nghiệp vụ.
  - AI service ghi `KbPage`, `KbChunk`, `Job`.
  - "Ngoại lệ duy nhất: `runner` và `ai-worker` đọc file từ GridFS do NestJS ghi."
- **R12 [later: M4]** Luật 4: "Code của sinh viên chỉ chạy trong `runner`" (spec:122). M1 không được chạy code của sinh viên ở `api`, `ai-api` hay `ai-worker`.
- **R13 [M1]** Đường nội bộ giữa NestJS và AI service: "HTTP nội bộ + SSE, Bearer token dịch vụ, X-Request-Id" (spec:104).
- **R14 [M1]** Công nghệ:
  - FastAPI (spec:147).
  - "LangGraph 1.x, mỗi bước là một node", ghi "(tôi chọn)"; spec giải thích "Node là hàm thường nên đổi được" (spec:148).
  - "Phiên bản cụ thể của từng thư viện chốt ở bước lập kế hoạch, sau khi đọc tài liệu của đúng phiên bản đó" (spec:162).
- **R15 [M1]** Lớp client LLM, spec:149: "Một lớp client duy nhất, model chính + dự phòng dùng chung một prompt, output có cấu trúc kiểm bằng Pydantic. Mỗi lời gọi có timeout; gặp 429, 5xx hoặc timeout thì thử lại tối đa một lần rồi chuyển sang model dự phòng; cả request có ngân sách thời gian".
- **R16 [M1]** Model:
  - "Gemini Flash (chính), model mở trên Groq (dự phòng); **ID model là cấu hình**, và mỗi lượt ghi lại model thật mà nhà cung cấp trả về" (spec:150).
  - Spec để lại cho người lập kế hoạch: "ID model cụ thể cho bước trả lời, bước phụ và đường dự phòng, chọn sau lần gọi thử ở M0" (spec:630).
- **R17 [M1]** "Embedding API của Gemini, 768 chiều" (spec:151). M1 dùng embedding ở bước nạp, để lưu `KbChunk.embedding` (spec:269).
- **R18 [M1]** Hàng đợi và lưu file:
  - "Collection `Job` trong MongoDB, worker nhận job bằng cập nhật nguyên tử có thời hạn giữ" (spec:154).
  - Lưu file bằng GridFS (spec:155).
- **R19 [M1]** "Dev và CI: Image `mongodb/mongodb-atlas-local`" (spec:153). M0 đã ghim tag cho image này (m0plan:270).
- **R20 [M1]** Trace: "Langfuse Cloud (gói miễn phí)" (spec:158).
- **R21 [M1-partial]** Công cụ test: "pytest + ruff (`ai/`); jest (`backend/`); Vitest (`frontend/`, thêm mới); Playwright cho 3 luồng chính" (spec:160; spec:585 mục 10).
  - (suy luận) M1 là mốc đầu tiên sửa frontend theo TDD (R5), nên Vitest phải có trong M1.
  - Playwright: M1 làm ít nhất luồng chat. Spec không nêu tên ba luồng chính, xem G10.
- **R22 [later: M2]** Truy xuất: "MongoDB Atlas (`$vectorSearch`, `$search`), gộp RRF trong code như hiện tại" (spec:152). M1 phải lưu `KbChunk` đủ field để M2 dùng được (R41).

## 3. Gỡ pipeline cũ

- **R23 [M1]** Phần NestJS phải bỏ (spec:128; adr001:19): "Toàn bộ lời gọi LLM và embedding trong `ChatService`; `utils/generateTitle.ts`; các dependency `@google/generative-ai`, `@google/genai`, `groq-sdk`, `cohere-ai`, `langchain`, `pdf-parse`". Chỗ trong code hiện tại:
  - Dependency trong `backend/package.json:23-24`, `:38`, `:40`, `:42`, `:49`.
  - Import `pdf-parse` và `langchain` ở `backend/src/utils/utils.ts:1-2`.
  - `generateTitleFromAI` ở `backend/src/modules/chat/chat.service.ts:18`, `:362`.
  - Embedding qua `API_EMBEDDINGS` ở `chat.service.ts:474`.
  - Route `POST /chat/semantic-chunk` gọi `API_HANDLE_FILE` ở `backend/src/modules/chat/chat.controller.ts:33-66`, `:55`.
  - `POST /chat/test-chunk` ở `chat.controller.ts:251-263`.
  - Script M0 `backend/scripts/probe-models.ts:3-4`, xem C2.
- **R24 [M1]** "`test.py` | — | Thay bằng `ai/`" (spec:131); hàng M1 ghi "gỡ pipeline cũ và `test.py`". Hiện `test.py:1-46` lo tách Markdown theo tiêu đề và chạy MiniLM 384 chiều.
- **R25 [M1]** Bỏ semantic cache. Theo spec:199: "Model `Metadata` (chunk cũ) và `CacheAnswer` không còn ai đọc sau mốc M1"; xem thêm adr003:14. Những chỗ còn đọc hai model này:
  - `backend/src/modules/chat/chat.module.ts:25`, `:35`.
  - `backend/src/modules/course/course.module.ts:24`.
  - `backend/src/modules/course/course.service.ts:25-26`, `:124` (`deleteFile` xoá `Metadata`).
  - `chat.service.ts:61-142` (cache).
- **R26 [M1]** Đổi route chat ngay trong M1, theo spec:248: "route cũ `POST /chat/question` bị thay bằng route stream **trong cùng mốc M1**, cùng lúc frontend chuyển sang. Phiên chat cũ (chỉ có `courseId`) vẫn xem lại được nhưng không hỏi tiếp được; câu hỏi mới phải thuộc một bài tập lớn". Route cũ ở `chat.controller.ts:129-224`.
- **R27 [M1-partial]** Frontend phải bỏ: "Gọi thẳng `localhost:3001`; trang `app/chatbot` cũ" (spec:130).
  - Việc gọi thẳng vẫn còn ở `frontend/src/services/chat.service.ts:9` (URL cứng) và `frontend/src/config/axios.config.ts:5` (giá trị mặc định).
  - Trang `app/chatbot` không còn trong `git ls-files frontend/src`, nên phần này đã xong trước M1.
- **R28 [M1]** Không còn vòng tool-calling trên đường chính (spec:357; adr003:16). Code cũ để model tự điền `courseId` vào tool ở `chat.service.ts:911`, `:971`; spec dẫn `:783` theo commit `ac003ca`.
- **R29 [M1]** Không có lời gọi định tuyến hay phân loại trước câu trả lời (spec:337; adr003:15). Code cũ: `classifyQuestion` ở `chat.service.ts:672`, `switchIntent` ở `:1138`, được gọi từ `chat.controller.ts:156`.
- **R30 [M1]** Tóm tắt hội thoại không được tính lại ở mỗi câu hỏi như bản cũ (spec:355). Bản cũ gọi `summaryLongTermMess` ở `chat.service.ts:237-250`, từ `chat.controller.ts:179-180`.

## 4. Mô hình dữ liệu phía NestJS (spec mục 6.1)

- **R31 [M1]** Luật chung, spec:166: "Mọi thay đổi trên model cũ là **thêm field tuỳ chọn**". Tên collection thật của model cũ "người lập kế hoạch đọc từ database".
- **R32 [M1-partial]** Model mới `Assignment` có các field (spec:174): `courseId`, `semester` (vd "HK251"), `index`, `title`, `lecturerIds[]`, `compileCommand`, `submitFiles[]`, `rules {allowedIncludes[], bannedPatterns[]}`, `protectedIdentifiers[]`, `outcomes: [{code, description, courseOutcomeCodes[]}]`, `outcomeThreshold`, `currentSpecId`, `status`.
  - M1 dùng: `courseId`, `semester`, `index`, `title`, `lecturerIds[]`, `protectedIdentifiers[]`, `currentSpecId`, `status`.
  - **[later: M4/M5]** dùng: `compileCommand`, `submitFiles[]`, `rules`, `outcomes`, `outcomeThreshold` (spec:425 cho mặc định 0,6).
  - Spec không liệt kê giá trị của `status` (G1).
- **R33 [M1-partial]** `DocumentFile` thêm field (spec:175): `assignmentId`, `kind` (`spec`/`starter`/`other`), `format` (`pdf`/`docx`/`md`/`txt`, "NestJS nhận diện lúc tải lên"), `version`, `language`, `storageId`, `ingestStatus`, `ingestError`, `ingestWarnings[]`, `changeSummary`.
  - `changeSummary` để **[later: M3]**.
  - Schema hiện tại có `courseId` bắt buộc (`backend/src/model/schemas/document.schema.ts:6-7`), nên tài liệu mới vẫn phải mang `courseId`, lấy từ `Assignment`.
- **R34 [M1]** Spec:175: "Chỉ file `spec` được index; bản ngôn ngữ thứ hai của đề lưu dưới dạng `other`".
- **R35 [M1]** `ChatSession` thêm `assignmentId` ("phiên cũ chỉ có `courseId`") và `summarizedUntil` ("tin nhắn cuối cùng đã nằm trong `summaryContext`") (spec:176).
  - `summaryContext` đã có sẵn ở `backend/src/model/schemas/chatSession.schema.ts:17-18`.
  - `courseId` là bắt buộc ở `chatSession.schema.ts:8-9`.
  - `title` là bắt buộc ở `chatSession.schema.ts:14-15`, liên quan G4.
- **R36 [M1-partial]** `Message` thêm `status`, `citations[]`, `mode`, `traceId`, `usage` (M1) và `feedback {rating, reason}` (**[later: M3]**) (spec:177). Schema hiện tại ở `backend/src/model/schemas/message.schema.ts:8-27`.
- **R37 [M1]** Mỗi phần tử `citations[]` có dạng `{documentId, version, ref, page, section, quote, kind}` với `kind` là `spec` hoặc `faq` (spec:185).
  - "`ref` là nhãn đơn vị định vị (mục 8.1); `page` để trống khi tài liệu không có trang."
  - Giá trị `faq` chỉ dùng từ M3, nhưng enum phải có từ M1.
- **R38 [later: M5]** `Course.outcomes: [{code, description}]` (spec:173) và ba tầng chuẩn đầu ra (spec:187).
- **R39 [later: M3, M4, M5]** Các model mới của mốc sau (spec:178-183): `Escalation`, `FaqEntry` (M3); `Criterion`, `TestGroup`, `Submission`, `Assessment` (M4/M5).

## 5. Mô hình dữ liệu phía AI service (spec mục 6.2, 6.3)

- **R40 [M1]** `KbPage`: `documentId`, `ref`, `page`, `sectionPath`, `text` (spec:193). "Mỗi bản ghi là một đơn vị định vị: một trang (PDF) hoặc một mục (DOCX, MD, TXT); `page` chỉ có với PDF."
- **R41 [M1-partial]** `KbChunk`: `documentId`, `assignmentId`, `courseId`, `kind` (`spec`/`faq`), `version`, `ref`, `page`, `sectionPath`, `text`, `contextNote`, `embedding`, `embeddingModel`, `ingestRunId` (spec:194).
  - M1 ghi chunk `kind=spec` lúc nạp (spec:269).
  - `faq` để **[later: M3]**. M2 mới đọc chunk để truy xuất.
  - (suy luận) AI service không đọc collection của NestJS (adr002:13), nên payload job nạp phải mang sẵn `courseId`, `assignmentId`, `version`, cùng tên môn và tên bài cho dòng ngữ cảnh (spec:269).
- **R42 [M1-partial]** `Job`: `type` (`ingestion`/`assessment`), `stage`, `status`, `payload`, `result`, `attempts`, `lockedUntil`, `idempotencyKey`, `error` (spec:195). M1 làm `ingestion`; `assessment` để **[later: M4/M5]**.
- **R43 [M1, ràng buộc thứ tự]** Index trên Atlas, spec:203: "đo baseline của bản cũ **trước**, sau đó mới xoá 3 index cũ và tạo index cho `KbChunk` trên cluster Atlas. Trong lúc phát triển dùng MongoDB cục bộ". Xem thêm spec:571 và C3.

## 6. Hợp đồng nội bộ của AI service (spec mục 7.1)

- **R44 [M1]** "Mọi request: `Authorization: Bearer <token dịch vụ>`, `X-Request-Id`. Tiền tố `/v1`" (spec:209).
- **R45 [M1]** `POST /v1/answers/stream`: "Trả lời một câu hỏi, stream SSE". Cột idempotent ghi "— (không ghi gì ngoài trace)" (spec:213).
- **R46 [M1-partial]** `POST /v1/ingestions`: "Nhận job nạp một tài liệu hoặc một mục FAQ, trả `202 {jobId}`", idempotent theo `documentId` (spec:214). Phần mục FAQ để **[later: M3]**.
- **R47 [M1]** `DELETE /v1/documents/{documentId}`: "Xoá trang và chunk của tài liệu", idempotent theo `documentId` (spec:215). Hiện có route xoá file ở `backend/src/modules/course/course.controller.ts:46-61`.
- **R48 [later: M4/M5]** `POST /v1/assessments` trả `202 {jobId}`, idempotent theo `submissionId`; payload mang "**bản chụp** cấu hình bài tập lớn" (spec:216, :242).
- **R49 [M1]** `GET /v1/jobs/{jobId}`, `POST /v1/jobs/query`: "Trạng thái và kết quả job" (spec:217).
- **R50 [M1]** `GET /health` (spec:218); "Mỗi service có `/health`" (spec:499).
- **R51 [M1]** Body của `answers/stream` (spec:222-232) có đúng các field: `requestId`, `assignmentId`, `specDocumentId`, `question`, `history: [{id, role, content}]`, `historySummary`, `userRef` ("mã giả danh, không phải tên hay MSSV"), `policy: {protectedIdentifiers: [...], maxCodeLines: 10}`, `modeOverride: null`.
- **R52 [M1]** Spec:234 quy định ai cung cấp gì:
  - "`policy` do NestJS lấy từ `Assignment` và gửi kèm mỗi request."
  - "Trang đề và FAQ thì AI service đọc từ kho tri thức của chính nó theo `specDocumentId` và `assignmentId`."
  - `specDocumentId` lấy từ `Assignment.currentSpecId` (suy luận).
- **R53 [M1]** Các sự kiện SSE (spec:236):
  - `step {name}`
  - `delta {text}`
  - `final {status, answer, citations[], mode, usage, traceId, suggestedTitle}`
  - `memory {historySummary, summarizedUntil}` ("chỉ khi có tóm tắt mới, gửi sau `final`")
  - `error {code, message, retryable}`
- **R54 [M1]** "`usage` gồm token vào và ra, token đã cache, số lời gọi LLM, và ID model thật mà nhà cung cấp trả về" (spec:238). Trace còn ghi "token suy nghĩ" (spec:497).
- **R55 [M1]** "`status` nhận một trong: `answered`, `general`, `not_in_spec`, `declined_code`, `out_of_scope`, `low_confidence`". "`general` là câu trả lời không dựa vào đề (chào hỏi, kiến thức chung); giao diện ghi rõ điều đó" (spec:240).
- **R56 [M1]** Lấy kết quả job theo kiểu kéo (spec:244; adr002:15): "khi client hỏi trạng thái một tài liệu hoặc bài nộp chưa xong, NestJS hỏi AI service rồi lưu kết quả. Không có cron."

## 7. API công khai của NestJS (spec mục 7.2)

- **R57 [M1]** `POST /chat/sessions/:id/messages/stream` (SSE). Người gọi được: "Chủ phiên chat" (spec:252).
- **R58 [later: M3]** `POST /messages/:id/feedback`, `POST /messages/:id/escalate` (spec:252).
- **R59 [M1]** `/assignments` (đọc): "Người đã đăng nhập" (spec:253).
- **R60 [M1-partial]** Route ghi (spec:254):
  - M1: `/assignments` (ghi) và `/assignments/:id/spec-versions`, cho "Giảng viên của bài tập lớn đó, admin".
  - **[later: M3]** `/faq`. **[later: M4/M5]** `/criteria`, `/test-groups`.
- **R61 [later]** Các route của mốc sau:
  - `/escalations` (M3).
  - `POST /assignments/:id/submissions`, `GET /submissions/:id` (M4/M5).
  - `/assessments/:id` (M5).
  - `/assignments/:id/reports/outcomes`, `/reports/questions` (M3/M6).
  - Nguồn: spec:255-258.
- **R62 [unassigned]** `DELETE /me/data` cho "Chính người dùng" (spec:259), đi cùng thông báo đồng ý ở lần dùng đầu (spec:472). Không hàng nào ở mục 17 gán việc này. Xem G6.
- **R63 [M1]** "DTO chi tiết để người lập kế hoạch viết" (spec:261).

## 8. Luồng nạp tài liệu (spec mục 8)

- **R64 [M1]** Bước 1 (spec:265): "Giảng viên tạo bài tập lớn, tải lên file đề ở một trong các định dạng được nhận: PDF, DOCX, MD, TXT (mục 8.1), và `initial.zip` nếu có. NestJS kiểm tra định dạng, lưu file vào GridFS, tạo `DocumentFile` với `ingestStatus = queued`, gọi `POST /v1/ingestions`".
- **R65 [M1]** Bước 2, phần đọc (spec:267): "Bộ đọc của đúng định dạng tách tài liệu thành các đơn vị định vị (trang với PDF, mục với các định dạng khác), giữ đường dẫn mục (chồng tiêu đề). Lưu `KbPage`."
- **R66 [M1]** Bước 2, phần đếm token: "Đếm token cả đề; ghi vào kết quả job để quyết định chế độ trả lời" (spec:268).
- **R67 [M1]** Bước 2, phần chunk (spec:269): "Cắt chunk theo mục, mỗi chunk kèm một dòng ngữ cảnh (môn, bài, phiên bản, mục). Embed. Lưu `KbChunk` với `ingestRunId` mới, sau đó mới xoá chunk của lần chạy trước: nạp lại không bao giờ để tài liệu ở trạng thái nửa chừng."
- **R68 [M1-partial]** Bước 2, phần gợi ý cho giảng viên (spec:270): "chuẩn đầu ra của đề (từ mục 'Chuẩn đầu ra'), lệnh biên dịch, file phải nộp, quy định include, và danh sách định danh trong file khung (`protectedIdentifiers`)".
  - (suy luận) M1 cần `protectedIdentifiers` cho bộ chặn code, nên ít nhất phải cho giảng viên nhập hoặc nhận gợi ý cho field này.
  - Các gợi ý khác chỉ được dùng ở M4/M5.
  - Để lấy định danh từ file khung, `ai-worker` phải đọc `initial.zip`. Việc này khác với index file (spec:299).
- **R69 [M1]** Bước 3 (spec:271): "Giảng viên xem trước kết quả nạp (dàn ý các đơn vị, số token, cảnh báo của bộ đọc) cùng các gợi ý, sửa, xác nhận. Chỉ dữ liệu đã xác nhận mới vào `Assignment`. Từ đó NestJS gửi `protectedIdentifiers` kèm mỗi request trả lời."
- **R70 [M1]** File chính và ngôn ngữ (spec:272): "Mỗi phiên bản đề có **một file chính** được index (mặc định bản tiếng Việt). Trích dẫn và số trang trong bộ câu hỏi chuẩn đều theo file chính. Bot trả lời theo ngôn ngữ của câu hỏi."
- **R71 [M1-partial]** Bước 4, phiên bản mới của đề (spec:273): "tải lên bản mới → nạp → so khác biệt theo mục với bản trước (nên vẫn so được khi hai bản khác định dạng) → LLM tóm tắt khác biệt → giảng viên xác nhận → bản mới thành `currentSpecId`. Sinh viên thấy thông báo đề đã cập nhật. Mỗi trích dẫn mang số phiên bản."
  - M1 giao: field `version`, tải bản mới lên qua `/assignments/:id/spec-versions`, đổi `currentSpecId`, trích dẫn mang `version`.
  - **[later: M3]**: so khác biệt, LLM tóm tắt (`changeSummary`), thông báo cho sinh viên. Căn cứ: hàng M3 ghi "phiên bản đề và tóm tắt thay đổi" (spec:548), và danh sách cắt ghi "(3) so khác biệt phiên bản đề ở M3" (spec:555).
- **R72 [M1]** "Tài liệu không có trang (DOCX, MD, TXT) được trích dẫn tới mục thay vì tới trang" (spec:274).
- **R73 [M1]** "Job nạp idempotent theo `documentId`, có giới hạn số lần thử, và ghi lỗi vào `ingestError` để dashboard hiển thị" (spec:276). Xem K3.

## 9. Định dạng tài liệu (spec mục 8.1, ADR 007)

- **R74 [M1]** Bảng định dạng (spec:282-287; adr007:11-12):

  | Định dạng | Đơn vị định vị | Trích dẫn hiển thị | Ghi chú |
  |---|---|---|---|
  | `.pdf` có lớp chữ | Trang | "trang 12" kèm tên mục | |
  | `.docx` | Mục | Tên mục | "Không dùng số trang" |
  | `.md` | Mục | Tên mục | |
  | `.txt` | Mục | Tên mục | "Đọc như Markdown" |

- **R75 [M1]** Tài liệu không có tiêu đề (spec:289): "được cắt thành các khối đoạn văn liên tiếp. Trích dẫn khi đó ghi 'đoạn n', và kết quả nạp mang cảnh báo `no_headings`". Xem G8.
- **R76 [M1]** Một pipeline chung sau bộ đọc (spec:291):
  - "Mọi bộ đọc trả về cùng một thứ: danh sách đơn vị định vị theo thứ tự đọc, mỗi đơn vị gồm `ref`, `page` (chỉ PDF), `sectionPath` và `text` ở dạng Markdown (bảng thành bảng Markdown, khối code nằm trong dấu khối)."
  - "`ref` là nhãn duy nhất trong một tài liệu: `p12` cho trang 12, `s7` cho mục thứ 7."
  - "Từ đó trở đi (đếm token, cắt chunk, embed, dựng prompt, kiểm chứng trích dẫn, so phiên bản) không bước nào biết định dạng gốc."
- **R77 [M1]** Trích dẫn theo `ref` (spec:293): "Trong prompt, mỗi đơn vị mang `ref` của nó. Model trích dẫn bằng `ref`; server tra đúng `KbPage` đó để đối chiếu câu trích (mục 9). Giao diện đổi `ref` thành 'trang 12' hoặc tên mục."
- **R78 [M1]** Kiểm tra ở cửa vào (spec:295; adr007:14):
  - "NestJS chỉ nhận file có đuôi trong danh sách **và** nội dung khớp đuôi: chữ ký đầu file với PDF và DOCX; giải mã được UTF-8 với MD và TXT."
  - "Kích thước file có giới hạn cấu hình được (bản cũ: 10 MB)."
  - "Sai định dạng trả 415, quá cỡ trả 413, và không tạo `DocumentFile`."
  - "Định dạng đã nhận diện lưu vào `DocumentFile.format` và đi kèm payload của job nạp; `ai-worker` chọn bộ đọc theo field này, không đoán từ tên file."
  - Bản cũ tạo bản ghi trước rồi mới gửi file đi xử lý: `chat.controller.ts:41-63`.
- **R79 [M1]** Khi bộ đọc không đọc được (spec:297):
  - "Job dừng, và `ingestError` mang một mã cố định: `no_text_layer` (PDF scan, không có lớp chữ), `encrypted` (PDF đặt mật khẩu), `empty_document`, `parse_failed`."
  - "Bộ đọc có giới hạn thời gian và giới hạn số đơn vị; DOCX là một file zip nên có thêm giới hạn dung lượng sau giải nén."
  - Cảnh báo không làm hỏng job, vào `ingestWarnings[]`: "`no_headings`, số hình bị bỏ qua, số bảng".
- **R80 [M1]** Không làm (spec:299; adr007:15): "OCR cho PDF scan và ảnh; PPTX, XLSX, HTML, `.doc` đời cũ; đọc nội dung hình". "File khung trong `initial.zip` và tài liệu loại `other` vẫn chỉ được lưu, không index."
- **R81 [M1]** Thư viện đọc chọn bằng spike (spec:310; spec:622):
  - Ứng viên: Docling, pypdf + python-docx, MarkItDown (chỉ cho DOCX), PyMuPDF (spec:312-315).
  - "PyMuPDF theo giấy phép AGPL hoặc thương mại. Repo này public nên phải cân nhắc giấy phép trước khi dùng" (spec:315). Thông tin giấy phép lấy từ spec, tôi chưa kiểm chứng trong lượt này.
- **R82 [M1]** Đề mẫu bốn bản (spec:317; adr007:26): "**Đề mẫu** (mục 15) viết bằng Markdown và được xuất thêm bản PDF, DOCX, TXT. Cả bốn bản là dữ liệu test của các bộ đọc và của phép đo độ phủ văn bản". M0 ghi: "Bản PDF, DOCX, TXT sinh ở M1 cùng các bộ đọc" (m0plan:30).
- **R83 [M1]** Giao diện tải lên: "Form của giảng viên nhận các đuôi trên và bỏ phần hướng dẫn chuyển tay sang Markdown" (spec:319). Chỗ trong code hiện tại, `frontend/src/components/dashboard/course/FormAddFile.tsx`:
  - Hướng dẫn chuyển tay: `:162-191`.
  - `accept=".md"`: `:226`.
  - Kiểm tra `endsWith('.md')`: `:231`.
  - Giới hạn 10 MB: `:236`.
  - Upload đi qua `/chat/semantic-chunk`: `frontend/src/services/course.service.ts:18`.

## 10. Luồng hỏi đáp `full_context` (spec mục 9)

- **R84 [M1]** Luồng tổng thể (spec:324-334):
  1. `api` kiểm tra chủ phiên và quota.
  2. `ai-api` nạp phạm vi: "trang đề và FAQ đã duyệt (từ kho tri thức), chính sách code (từ request)".
  3. Trả lời bằng một lời gọi LLM.
  4. "stream có chặn khối code".
  5. "kiểm chứng trích dẫn → gán status".
  6. "trace; tóm tắt hội thoại nếu vượt ngân sách (sau khi đã gửi final)".
  7. "api: lưu tin nhắn, trích dẫn, traceId; chuyển stream về trình duyệt".

  Phần quota để **[later: M2]** (R98b).
- **R85 [M1]** Số lời gọi và thinking (spec:337):
  - "Ở `full_context`, mỗi câu hỏi tốn đúng **một** lời gọi trên đường sinh viên phải chờ."
  - "Mức suy nghĩ (thinking) luôn được đặt tường minh trong cấu hình, mặc định ở mức thấp; phần suy nghĩ của model không bao giờ được stream ra."
- **R86 [later: M2]** Viết lại câu hỏi độc lập: "chỉ ở retrieval và khi phiên đã có lịch sử" (spec:326, :337). Model trả lời luôn nhận "**câu hỏi gốc cùng lịch sử**".
- **R87 [M1-partial]** Chọn chế độ (spec:339): "`full_context` khi cả đề nằm trong ngân sách token cấu hình được; vượt thì `retrieval`. Bộ đánh giá ép được chế độ qua `modeOverride`".
  - M1 giao: `full_context`, nhận `modeOverride`, đếm token lúc nạp (R66).
  - **[later: M2]**: chọn chế độ và `retrieval` (spec:547). Xem G7.
- **R88 [M1]** Bố cục prompt, thứ tự cố định (spec:341): "chỉ dẫn hệ thống → đề (ở `full_context`) hoặc mục lục và change log của phiên bản hiện hành (ở `retrieval`) → FAQ → tóm tắt hội thoại → các lượt gần nhất → đoạn truy xuất → câu hỏi gốc". Ở `full_context`, đề đi vào "cả đề (gắn nhãn trang hoặc mục)" (spec:328). FAQ để trống cho tới M3.
- **R89 [later: M2]** Truy xuất (spec:343): khớp thẳng định danh ("Ví dụ 4.3", "mục 3.2") với `sectionPath`; mở rộng chunk ra trọn mục từ `KbPage`.

## 11. Trích dẫn và `status` (spec mục 9)

- **R90 [M1]** Khối cuối và kiểm chứng trích dẫn, theo spec:345:
  - Định dạng khối: "Model viết câu trả lời kèm dấu trang hoặc mục, rồi kết thúc bằng một khối cuối. Khối này gồm một dòng `status` do model tự ghi (`answered`, `general`, `not_in_spec`, `declined_code`, `out_of_scope`; giá trị lạ coi như `answered`) và các dòng nguồn, mỗi dòng gồm `ref` của trang hoặc mục (mục 8.1) và một câu trích nguyên văn ngắn."
  - Kiểm chứng: "Server không stream khối này, mà đối chiếu từng câu trích với `KbPage` mang đúng `ref` đó (chuẩn hoá khoảng trắng, cho phép lệch nhỏ)."
  - Xử lý kết quả: "Trích dẫn không khớp bị bỏ và bị đếm. Câu trả lời `answered` không còn trích dẫn hợp lệ nào thì server đổi thành `low_confidence`."
  - "Câu trả lời là văn bản thường chứ không phải JSON."
  - "Độ lệch cho phép khi khớp câu trích" là ngưỡng cấu hình (spec:624).
- **R91 [M1-partial]** "Model phải nói rõ khi đề không nói tới điều được hỏi; khi đó `status = not_in_spec` và giao diện mời sinh viên bấm 'Hỏi giảng viên'" (spec:347). M1 giao `status`. Nút và luồng chuyển giảng viên để **[later: M3]**.
- **R92 [M1]** Thất bại của đồ án, theo spec:56: "Bot trả lời tự tin một điều đề không nói, hoặc trích dẫn một trang không chứa điều đó."

## 12. Không đưa code lời giải (spec mục 9, 12.4)

- **R93 [M1]** Chính sách nằm trong chỉ dẫn hệ thống (spec:350): "được viết mã giả và minh hoạ cú pháp C++ ngắn không dính tới bài; không được viết code thực hiện nhiệm vụ của đề", và trả lời câu xin code bằng định hướng kèm mã giả, `status = declined_code`.
- **R94 [M1]** Chặn tất định khi stream (spec:351):
  - "văn xuôi stream ngay; **khối code bị giữ lại cho tới khi đóng khối**, rồi kiểm tra: là C/C++ và (dài quá ngưỡng dòng, hoặc chứa một định danh trong `protectedIdentifiers`)."
  - "Vi phạm thì khối bị thay bằng lời giải thích và gợi ý dạng mã giả."
  - "Một chuỗi dòng trông như C/C++ nằm ngoài dấu khối code cũng được gom lại và xét như một khối."
  - "Số dòng tối đa của khối code" là ngưỡng cấu hình (spec:624). Xem K2.
- **R95 [later: M2]** Vùng xám: lời gọi model nhỏ xét khối code "**trước khi hiện ra**"; lỗi hoặc quá thời gian thì coi như vi phạm (spec:352; spec:547).
- **R96 [M1]** "Mọi lần thay khối được ghi log tổng hợp để đo" (spec:353).
- **R97 [M1]** Thất bại của đồ án: "Bot đưa code lời giải cho sinh viên" (spec:55). Áp dụng cả cho gợi ý ở giai đoạn 2 (spec:480).

## 13. Bộ nhớ hội thoại (spec mục 9)

- **R98 [M1]** (suy luận: hợp đồng R51/R53 đã có field cho việc này, và pipeline cũ đang tóm tắt bị gỡ trong M1). Spec:355:
  - "NestJS gửi `ChatSession.summaryContext` (field đã có) và các lượt sau mốc `summarizedUntil`."
  - "Khi các lượt này vượt ngân sách token, AI service viết tóm tắt mới từ tóm tắt cũ cộng các lượt cũ nhất, **sau khi đã gửi `final`**, rồi gửi sự kiện `memory`; NestJS lưu tóm tắt và mốc mới. Sinh viên không chờ bước này."
- **R98b [later: M2]** Giới hạn ở NestJS: "Quota câu hỏi theo người dùng mỗi ngày và giới hạn theo IP đặt ở NestJS" (spec:365; hàng M2 có "quota").
- **R98c [unassigned, đề xuất M1]** "độ dài câu hỏi và số token trả lời giới hạn ở AI service" (spec:365).
- **R99 [later: M2, tuỳ chọn]** A3 (vòng tool) chỉ là nhánh thử nghiệm. "Nếu dựng A3 thì `assignmentId` vẫn do server gắn, không nằm trong tham số tool" (spec:363).

## 14. Frontend

- **R100 [M1]** Chat có streaming và bảng trích dẫn (spec:101, :546):
  - Giao diện đổi `ref` thành "trang 12" hoặc tên mục (spec:293).
  - Câu trả lời `general` được ghi rõ là không dựa vào đề (spec:240).
  - Trích dẫn mang số phiên bản (spec:273).
  - Câu trả lời của chatbot "luôn gắn nhãn AI" (spec:57).
  - Độ mịn của trích dẫn khác nhau theo định dạng, "Giao diện và luận văn phải nói rõ điều này" (adr007:24).
  - "Dạng giao diện của bảng trích dẫn" để người lập kế hoạch quyết (spec:627).
- **R101 [M1]** Câu hỏi mới phải thuộc một bài tập lớn; phiên cũ chỉ xem (spec:248). Trang chat hiện chọn môn học (`frontend/src/app/(user)/chat/page.tsx:491-498`) và gọi `ChatWithAI` (`page.tsx:474`, `:501-502`).
- **R102 [M1]** Dashboard giảng viên (spec:265, :271, :276, :297, :319):
  - Tạo bài tập lớn.
  - Tải file đề ở bốn định dạng.
  - Xem trước kết quả nạp: dàn ý đơn vị, số token, cảnh báo, gợi ý.
  - Sửa rồi xác nhận.
  - Hiện `ingestError` kèm "lời giải thích" cho từng mã.
- **R103 [M1]** Spec:628 để lại một lựa chọn: "Frontend đọc stream bằng `useChat` của AI SDK (khi đó NestJS phải phát đúng giao thức stream của thư viện) hay bằng hook tự viết trên `fetch`; quyết sau khi đọc tài liệu của đúng phiên bản sẽ cài". Code frontend theo skill `frontend-best-practices` (`CLAUDE.md`).
- **R104 [M1]** (suy luận từ spec:100-102, :130) Trình duyệt gọi API cùng origin (`/api/*`), không gọi thẳng cổng 3001. Cấu trúc dev do người lập kế hoạch quyết, xem C4.

## 15. Bảo mật, quyền riêng tư (spec mục 2, 3, 12)

- **R105 [M1]** "Mọi route mới có guard; quyền theo vai trò **và** theo quan hệ (chủ phiên chat, giảng viên của bài tập lớn)" (spec:463). Vai trò hiện có: `user`, `admin`, `lecture` (`backend/src/model/schemas/user.schema.ts:10-13`).
- **R106 [M1]** "`ai-api` chỉ nghe trong mạng nội bộ của compose và đòi token dịch vụ" (spec:464).
- **R107 [unassigned, đề xuất M1]** "Giới hạn body mặc định hạ xuống; chỉ route tải file mới nhận body lớn" (spec:465). Hiện cả hai giới hạn đặt `50mb` ở `backend/src/main.ts:15-16`. M1 thêm route tải file mới nên là lúc hợp lý để sửa.
- **R108 [M1]** Spec:469-471:
  - "Không có công cụ nào để LLM tự gây hậu quả."
  - "Văn bản lấy từ đề, FAQ và bài nộp luôn nằm trong vùng phân cách và được coi là dữ liệu."
  - "Prompt và trace chỉ mang mã giả danh của người dùng."
- **R109 [M1]** Thất bại của đồ án: "tên hoặc mã số sinh viên rời khỏi hệ thống (vào prompt, log, trace, file xuất)" (spec:58). Free tier của Gemini dùng dữ liệu gửi lên, nên "phải ẩn danh trước khi gửi" (spec:66). Xem G6.
- **R110 [unassigned]** "Lần đầu dùng, người dùng thấy thông báo dữ liệu được gửi tới nhà cung cấp LLM và đồng ý; có nút xoá dữ liệu của mình (`DELETE /me/data`)" (spec:472).
- **R111 [M1, điều kiện tiên quyết]** "S9 (đăng ký tự chọn được vai trò) phải đóng trước khi bất kỳ quyền 'chỉ giảng viên' nào ở bản thiết kế này có nghĩa" (spec:462). M0 ghi phần vá P0 "đã xong trên `main`, `346f506`" (m0plan:307).

## 16. Quan sát (spec mục 14)

- **R112 [M1]** "Một `requestId` đi suốt từ NestJS sang AI service, có trong mọi dòng log (JSON) và trong trace" (spec:496).
- **R113 [M1-partial]** Trace (spec:497): "Mỗi câu trả lời ... là một trace trên Langfuse, có span theo từng bước, token (kể cả token đã cache và token suy nghĩ), độ trễ, ID model thật mà nhà cung cấp trả về, và điểm phản hồi của người dùng. `traceId` lưu trên `Message`." Điểm phản hồi để **[later: M3]**.
- **R114 [unassigned, đề xuất M1]** "Trang quản trị hiển thị số job đang chờ, đang chạy, lỗi" (spec:498). Job xuất hiện từ M1.

## 17. Test và CI (spec mục 15)

- **R115 [M1]** CI chạy trên mỗi PR (spec:506-511):
  - backend: "eslint (không `--fix`), `npm test`, `npm run build`".
  - frontend: "`npx tsc --noEmit`, test, `npm run build`".
  - ai: "ruff, pytest".
  - integration: "dựng compose với MongoDB cục bộ và **model giả**, chạy test hợp đồng giữa `api` và `ai-api` và một luồng end-to-end".
  - ADR 001 cũng ghi: "Có một hợp đồng HTTP nội bộ phải giữ ổn định và phải có test hợp đồng trong CI" (adr001:20).
  - (suy luận) Hợp đồng ra đời ở M1, nên job integration là việc của M1.
- **R116 [M1]** Dữ liệu test (spec:515; plan:44):
  - Đề mẫu tự viết được commit.
  - "Đề thật, đáp án chuẩn ..., test ẩn và bài làm thật nằm trong một thư mục bị git bỏ qua, kèm một file kê khai (tên file, mã băm, nguồn) được commit."
- **R117 [M1]** "Secret nằm trong file env trên máy chạy, không vào git; repo có file mẫu chỉ gồm tên biến" (spec:522). `ai/` cần file mẫu riêng, gồm token dịch vụ, key LLM, key Langfuse.
- **R118 [later: M6]** CD, VM, Caddy cho production, demo (spec:517-521; adr006:11-14).

## 18. Đánh giá phục vụ tiêu chí xong của M1 (plan)

- **R119 [M1]** Nhánh A2 là "v2, cả đề trong context", đo qua "`POST /v1/answers/stream` với `modeOverride`" (plan:53-54).
- **R120 [M1]** Cách chạy (plan:101-105):
  - "Một lệnh chạy một nhánh trên một tập; kết quả từng câu lưu ra file ngay khi xong để chạy tiếp được khi hết quota."
  - Mỗi lần chạy ghi "commit, ID model sinh và model chấm, model embedding, ngày, tham số (nhiệt độ 0)".
  - "Tập `test` chạy 3 lần mỗi nhánh nếu quota cho phép; báo trung bình và khoảng tin cậy bootstrap 95%."
  - Kết quả lưu vào `docs/eval/results/<ngày>-<nhánh>/`.
  - "CI chạy một tập rút gọn khoảng 15 câu với model giả."
- **R121 [M1-partial]** Chỉ số:
  - Bắt buộc cho tiêu chí xong: độ đúng (plan:76) và tỉ lệ có trích dẫn hợp lệ (plan:78).
  - Có định nghĩa và nên báo cho A2 (bảng ablation đầy đủ là đích của M2, spec:547):
    - bám nguồn ("các trang được trích với A2", plan:77);
    - trích dẫn đúng chỗ (plan:79);
    - P/R của `not_in_spec` (plan:80);
    - ghi `general` sai (plan:84);
    - thời gian tới chữ đầu tiên và tổng thời gian p50/p95 (plan:87);
    - token và số lời gọi LLM (plan:88).
- **R122 [M1-partial]** Kiểm tra người chấm bằng LLM: "hai thành viên chấm tay độc lập 30% tập `test`; báo Cohen's kappa" (plan:90). Xem C6.
- **R123 [M1]** Đo theo định dạng (plan:92-95):
  - Độ phủ văn bản, chạy trong CI: R4.
  - "Ảnh hưởng tới câu trả lời (chạy tay, khi còn quota): bộ câu hỏi nhỏ của đề mẫu chạy ở A2 trên từng bản". Phần này **[M1-partial]**, thủ công.
- **R124 [M1]** Chia tập (plan:46): "40% `dev` (được dùng để chỉnh prompt và ngưỡng), 60% `test` (chỉ chạy khi lấy số báo cáo). Số trong luận văn lấy từ `test`."

## 19. Việc của mốc sau mà M1 không được chặn

- **[later: M2]** M1 phải giữ sẵn:
  - `mode` trong `final`, trong `Message`, và trường `modeOverride`.
  - `KbChunk` có `embedding` 768 chiều, `sectionPath`, `ref`, để làm retrieval, RRF, Recall@k và MRR.
  - Ngưỡng là cấu hình, để chọn model và mức thinking bằng số đo.
  - Chỗ cắm cho lời gọi xét vùng xám trong bộ chặn code.
  - Chỗ cắm cho quota ở NestJS.
- **[later: M3]** M1 phải giữ sẵn:
  - `citations[].kind = faq`; `POST /v1/ingestions` nhận được mục FAQ.
  - `Message.citations` lưu đủ `ref`, `section`, `version`, để thống kê câu hỏi theo mục (spec:372).
  - `Message.feedback`; `DocumentFile.changeSummary`; so khác biệt phiên bản.
- **[later: M4]**
  - `Job.type = assessment`.
  - Hàng đợi cho phép `runner` "chỉ cần kết nối đi ra tới MongoDB" (spec:154).
  - Tài khoản MongoDB của `runner` "chỉ đọc GridFS và đọc/ghi `Job`" (spec:476).
- **[later: M5]** Các field của `Assignment` cho bước đánh giá, và gợi ý trích từ đề (R68).
- **[later: M6]** Chạy sau Caddy cùng origin; stream SSE đi qua reverse proxy (spec:629; xem E2).

---

## 20. Spec để lại cho người lập kế hoạch (nêu rõ)

Spec mục 21 (spec:621-630):

1. "Phiên bản thư viện, DTO, tên route chi tiết, cấu trúc thư mục bên trong `ai/`."
2. Spike chọn thư viện đọc tài liệu "trên 3 đề thật ở dạng PDF và đề mẫu ở cả bốn định dạng".
   - Tiêu chí: số trang đúng (PDF), tiêu đề thành mục (DOCX, MD), bảng và khối code còn nguyên, thời gian và RAM trên laptop, giấy phép.
   - Quyết dùng một thư viện cho mọi định dạng hay ghép thư viện nhẹ; "nếu ngang nhau thì chọn cái nhẹ hơn".
3. "Mã lỗi và cảnh báo cụ thể của job nạp; giới hạn kích thước file, số đơn vị và thời gian đọc; cách xuất đề mẫu từ Markdown ra PDF và DOCX."
4. Ngưỡng cụ thể: "ngân sách token để chọn chế độ, số dòng tối đa của khối code, độ lệch cho phép khi khớp câu trích, quota mỗi ngày, giới hạn sandbox". "Mỗi ngưỡng là một giá trị cấu hình có mặc định, chỉnh theo số đo."
5. Kiểm tra mẫu bị cấm bằng regex hay cây cú pháp (việc của M4).
6. "`ai-worker` chạy chung tiến trình với `ai-api` hay tách."
7. "Dạng giao diện của bảng trích dẫn và màn hình duyệt."
8. `useChat` của AI SDK hay hook tự viết trên `fetch` (R103).
9. "Kiểm tra stream không bị proxy giữ lại khi đi qua Caddy."
10. "ID model cụ thể cho bước trả lời, bước phụ và đường dự phòng, chọn sau lần gọi thử ở M0."

Để lại ở các chỗ khác:

- Phiên bản thư viện chốt lúc lập kế hoạch (spec:162).
- Tên collection thật của model cũ, đọc từ database (spec:166).
- "DTO chi tiết để người lập kế hoạch viết" (spec:261).
- "Hai ID Groq trong code đã bị tắt ... nên phải chọn ID còn sống lúc lập kế hoạch" (spec:150).
- Ngưỡng độ phủ văn bản "đặt sau spike chọn thư viện" (plan:94).
- Ngưỡng M1 và M2 "đặt sau khi có số của A0" (plan:97).
- Mọi mục "(tôi chọn)" ở spec mục 5.5 và 19 là quyết định của người viết spec. Chủ đồ án đã duyệt cả bản (spec:3).

## 21. Chỗ spec chưa quy định (spec không nói, cũng không giao rõ cho người lập kế hoạch)

- **G1** Tập giá trị của:
  - `Assignment.status` (spec:174).
  - `DocumentFile.ingestStatus`: spec chỉ có `queued` (spec:265).
  - `Job.status` và `Job.stage` (spec:195).
- **G2** Tập giá trị `code` của sự kiện SSE `error` (spec:236). Cũng chưa quy định:
  - mã HTTP của route stream công khai khi lỗi trước khi stream bắt đầu;
  - việc phải làm khi trình duyệt ngắt giữa chừng: huỷ request lên AI service không, có lưu tin nhắn dở không, `memory` đến sau `final` có được lưu không.
- **G3** `Message.status` cho câu trả lời lỗi hoặc bị ngắt, và cho tin nhắn `user`. Tập 6 giá trị ở spec:240 không có trạng thái lỗi.
- **G4** Tạo phiên chat mới gắn `assignmentId`:
  - Spec:252 chỉ có route stream theo `:id` của phiên đã có. Route cũ `POST /chat/create` (`chat.controller.ts:68-84`) nhận `courseId`.
  - `ChatSession.title` là bắt buộc (`chatSession.schema.ts:14-15`). Nhưng `generateTitle.ts` bị gỡ (R23), còn `suggestedTitle` chỉ tới trong `final`.
- **G5** Thử lại hoặc chuyển model dự phòng (spec:149) khi model chính lỗi **sau khi đã stream một phần `delta`**. Spec không nói client có nhận lại chữ trùng hay phải xoá phần đã hiện.
- **G6** Cách sinh `userRef` (spec:230). Cách ẩn danh chính câu hỏi khi sinh viên tự gõ tên hoặc MSSV vào (spec:66, :58). Gán mốc cho thông báo đồng ý và `DELETE /me/data` (R110).
- **G7** Ở M1 chưa có `retrieval`. Spec không nói phải làm gì khi đề vượt ngân sách token của `full_context`: báo lỗi có mã, vẫn chạy `full_context`, hay chặn lúc nạp.
- **G8** Nhãn `ref` cho khối đoạn văn ("đoạn n", spec:289). Spec:291 chỉ định nghĩa `p<n>` và `s<n>`.
- **G9** Chỗ lưu số trích dẫn bị bỏ ("bị đếm", spec:345): trace, log hay `Message`.
- **G10** Ba "luồng chính" cho Playwright (spec:160) chưa được nêu tên.
- **G11** Cách bộ đánh giá ánh xạ `ref` của trích dẫn (`s7`) sang `sourceSections` (`"3.2"`) của bộ câu hỏi M0 (m0plan:28). (suy luận) Có thể đi qua `KbPage.sectionPath`.
- **G12** Ai tạo `Assignment` và gán `lecturerIds`. Quyền ghi thuộc "Giảng viên của bài tập lớn đó, admin" (spec:254), nhưng lúc tạo bài thì bài chưa có giảng viên nào.
- **G13** `usage` trong `final` không thể đếm lời gọi tóm tắt chạy sau `final` (spec:238, :355).
- **G14** Danh sách tên bước cho `step {name}` (spec:236).
- **G15** Ranh giới M1/M3 của thông báo "Sinh viên thấy thông báo đề đã cập nhật" (spec:273).

## 22. Ràng buộc liên mốc

- **C1. A0 phải chạy lại được từ tag `v1-baseline` sau khi M1 gỡ `test.py` và pipeline cũ.** Những gì M0 dựng dựa trên bản cũ:
  - `deploy/embed/Dockerfile` chép `test.py`, và compose dev có service `embed` (m0plan:271).
  - `deploy/mongo/search-indexes.js` tạo ba index cũ, 384 chiều (m0plan:272).
  - `ai/evaluation/a0_runner.py` gọi `POST /auth/login` và `POST /chat/question` (m0plan:216).
  - Runbook `docs/eval/runbook-a0.md` (m0plan:251-258).

  Hệ quả cho M1:
  1. Không xoá hay dời tag `v1-baseline`.
  2. Trên `main`, bỏ hoặc sửa service `embed` và `search-indexes.js`, nếu không compose dev hỏng ngay khi `test.py` bị xoá.
  3. Runbook A0 trên `main` phải ghi rõ chạy backend và hạ tầng từ một checkout hoặc worktree của tag.
  4. `a0_runner` chỉ là client HTTP nên có thể giữ trên `main`, nhưng backend nó trỏ tới phải là bản ở tag.
  5. Định dạng JSONL của `evaluation.dataset` (m0plan:160) phải giữ tương thích, để A0 và A2 chấm trên cùng bộ câu hỏi.
- **C2. Script M0 phụ thuộc SDK mà M1 phải gỡ.**
  - `backend/scripts/probe-models.ts:3-4` import `@google/generative-ai` và `groq-sdk`.
  - Lệnh `npx tsc -p tsconfig.build.json --listFilesOnly` (TypeScript 5.9.2, chạy trong lượt này) liệt kê `backend/scripts/probe-models.ts`, `backend/src/config/llm-models.ts`, `backend/src/config/llm-probe.ts`. Lý do: `backend/tsconfig.build.json` không có `include`, và `backend/tsconfig.json:20` đặt `rootDir: "./"`.
  - `npm run build` là `nest build` (`backend/package.json:9`). Việc Nest CLI dùng `tsconfig.build.json` làm mặc định thì chưa kiểm chứng.
  - Gỡ dependency theo spec:128 mà giữ script sẽ làm hỏng build. M1 phải xoá script này, và cả `llm-models.ts`/`llm-probe.ts` nếu không còn ai dùng. Việc gọi thử model chuyển sang `ai/`. Hàm `logLlmCall` (`backend/src/config/llm-models.ts`) đang được `chat.service.ts` dùng, sẽ đi cùng pipeline cũ.
- **C3. Giới hạn 3 index của Atlas free.**
  - Spec:65 ghi bản cũ đang dùng đủ 3 index: `vector_index`, `full_text_search`, `vector_cache`. Tài liệu Atlas xác nhận giới hạn, xem E1.
  - Thứ tự bắt buộc: đo baseline rồi mới đổi index (spec:203, :571).
  - `full_context` ở M1 không cần search index nào trên Atlas. M2 cần index vector và full-text trên `KbChunk`, vẫn trong giới hạn 3.
  - Embedding đổi từ 384 chiều (MiniLM, `test.py:13`) sang 768 chiều (spec:151), nên index mới không dùng lại được index cũ.
  - Runbook M0 chạy A0 trên MongoDB cục bộ (m0plan:253). Muốn chạy lại A0 thì tạo index cũ bằng script ở tag; không cần Atlas.
- **C4. Môi trường dev dùng `mongodb-atlas-local`** (spec:153; M0 ghim tag ở m0plan:270).
  - Compose dev của M0 chỉ chạy hạ tầng; backend và frontend chạy trên máy (m0plan:31). M1 thêm `ai-api` và `ai-worker`.
  - Nếu NestJS chạy ngoài compose thì `ai-api` phải mở cổng ra máy, trái với spec:464 (`ai-api` chỉ nghe trong mạng nội bộ). Người lập kế hoạch phải chọn: đưa `api` vào compose, hoặc ghi rõ ngoại lệ cho dev.
  - Bỏ URL `localhost:3001` (R27) cần proxy cùng origin ở dev: Next rewrites hoặc Caddy dev.
- **C5. Bộ câu hỏi chuẩn hiện có.**
  - M0 giao `sample-v0.jsonl`: 32 câu, `assignment = "sample-ktlt-01"`, `specVersion = "1.1"`, nguồn ghi bằng `sourceSections` (m0plan:186, :195, :28).
  - A0 đo trên bản `.md` của đề mẫu.
  - Để so sánh công bằng, A2 nên nạp bản MD làm file chính. Ảnh hưởng của định dạng là phép đo riêng (plan:95).
  - Bộ đầy đủ khoảng 120 câu trên 3 đề thật (plan:19-21) phụ thuộc câu hỏi mở số 2 (spec:613).
- **C6. Cách chấm của A0 và A2 phải giống nhau.**
  - A0 do hai thành viên chấm tay trong `grading.csv` (m0plan:255).
  - Plan:76 quy định LLM chấm.
  - M1 phải chấm A2 đúng như A0, hoặc chấm lại cả hai bằng LLM kèm kiểm tra kappa (plan:90).
- **C7. M1 không đóng được trước bước tay của M0.** Ngưỡng trích dẫn và ngưỡng độ phủ cần số A0 và kết quả spike. Muốn có số A0, chủ đồ án phải chạy runbook (đo, commit kết quả, gắn tag) (m0plan:35, :307).
- **C8. ID model.**
  - Mặc định của backend cũ ở M0: `GEMINI_MODEL_ANSWER=gemini-3.5-flash-lite`, `GROQ_MODEL_LARGE=openai/gpt-oss-120b`… (m0plan:21; nguồn M0 dẫn chưa được kiểm chứng trong lượt này).
  - `ai/` đặt cấu hình riêng sau lần gọi thử (spec:630) và ghi model thật mỗi lượt (spec:150).
- **C9. Hợp đồng phải ổn định trước khi hai người tách nhánh.** "Sau M1: một người đi M2 → M3, người kia đi M4 → M5" (spec:553). Test hợp đồng trong CI là biện pháp giảm rủi ro được nêu (spec:570). Vì vậy M1 phải giao test hợp đồng.
- **C10. GridFS.** Ở M1, NestJS ghi file và `ai-worker` đọc. Từ M4, `runner` cũng đọc (spec:121).
- **C11. Không chuyển dữ liệu cũ** (spec:47; spec:589 mục 14): phiên cũ chỉ xem, tài liệu cũ nạp lại nếu cần. `Metadata`/`CacheAnswer` không bị đọc nữa. Spec không nói có xoá collection hay không.
- **C12. CI của M0.** `.github/workflows/ci.yml` (Task 6 của M0) có ba job. M1 thêm bước test frontend và job `integration` (R115).
- **C13. `CLAUDE.md:7`** đang mô tả `test.py`. Cần cập nhật khi gỡ file này.
- **C14. Độ trễ đo qua hai đường khác nhau.** A0 đo qua NestJS (`POST /chat/question`), A2 gọi thẳng `ai-api` (plan:52-54). Số độ trễ vì thế không cùng đường đi. Cần nêu rõ trong luận văn, hoặc đo thêm A2 qua route stream của NestJS.

## 23. Mâu thuẫn và chỗ lệch trong tài liệu

- **K1. `policy.maxCodeLines`.** Spec:234 nói `policy` "do NestJS lấy từ `Assignment`", và ví dụ ở spec:230 có `maxCodeLines: 10`. Nhưng danh sách field của `Assignment` (spec:174) không có `maxCodeLines`, còn spec:624 coi "số dòng tối đa của khối code" là ngưỡng cấu hình chung. Chưa rõ giá trị này nằm ở `Assignment` hay ở cấu hình.
- **K2. Trạng thái của ADR.** Spec đã được duyệt (spec:3) và dẫn các ADR như quyết định đã chốt (spec:6). Nhưng bốn ADR vẫn ghi "Trạng thái: đề xuất": adr002:3, adr003:3, adr006:3, adr007:3. Chỉ adr001:3 ghi "đã chọn". Khi có xung đột thì bản thiết kế là căn cứ.
- **K3. Idempotent theo `documentId` và nạp lại.** Spec:214 và :276 nói job nạp idempotent theo `documentId`. Spec:269 lại mô tả "nạp lại" với `ingestRunId` mới. Nếu khoá idempotent chỉ là `documentId` thì không nạp lại được cùng tài liệu. Người lập kế hoạch phải định nghĩa lại: idempotent khi job còn đang chạy, hoặc khoá gồm `documentId` và lượt nạp.
- **K4. Luật thay đổi API kiểu thêm vào.** Spec:64 viết "thay đổi API và schema theo kiểu thêm vào, không phá client cũ trong lúc chuyển"; CLAUDE.md toàn cục cũng đòi backward-compatible. Nhưng spec:248 xoá `POST /chat/question` ngay trong M1, với lý do frontend là client duy nhất.
  - Sau M0 thì có thêm client thứ hai: `a0_runner` (m0plan:216).
  - Hướng giải: chỉ chạy A0 từ tag (C1).
- **K5. Tiêu chí bốn định dạng và việc cắt DOCX.** Tiêu chí xong ghi "cả bốn định dạng" (spec:546). Spec:555 lại cho cắt bộ đọc DOCX khỏi M1. Nếu cắt thì tiêu chí phải giảm còn ba định dạng.
- **K6. Danh sách định dạng và `initial.zip`.** Spec:295 ghi "chỉ nhận file có đuôi trong danh sách", sai định dạng trả 415. Nhưng bước 1 cho tải `initial.zip` (spec:265), `DocumentFile.kind` có `starter`, và enum `format` chỉ có `pdf`/`docx`/`md`/`txt` (spec:175). Đọc đúng câu chữ thì file zip của file khung sẽ bị trả 415 và không có giá trị `format` hợp lệ.
- **K7. `sourcePages` và `sourceSections`.** Ba chỗ cùng giả định `sourcePages` mang `ref`, hoặc so trích dẫn với `sourcePages`:
  - adr007:25: "`sourcePages` ... chứa `ref` của mục khi đề không có trang".
  - plan:44: cùng ý.
  - plan:79: so trích dẫn với `sourcePages`.

  M0 quyết khác (m0plan:28): dùng `sourceSections` (số mục như `"3.2"`), vì `ref` khác nhau giữa bốn bản của cùng đề; M0 còn sửa plan:40. Định nghĩa chỉ số "trích dẫn đúng chỗ" phải theo quyết định của M0 (G11).
- **K8. Trang `app/chatbot`.** Spec:130 bảo bỏ trang này, nhưng nó đã không còn trong code (không có trong `git ls-files frontend/src`).
- **K9. `ai-api` chỉ nghe nội bộ, nhưng backend dev chạy trên máy** (spec:464 so với m0plan:31). Xem C4.
- **K10. ADR 003 viết theo "số trang".** adr003:11 ghi "cả đề gắn số trang ở đầu prompt", adr003:13 ghi "model đưa số trang". ADR 007 đã tổng quát thành `ref` ("'Số trang' trong ADR 003 là trường hợp riêng của `ref`", adr007:13). Câu chữ cũ còn sót, không phải mâu thuẫn thật.
- **K11. Cách chấm của A0 và A2.** plan:76 quy định LLM chấm, còn m0plan:255 chấm A0 bằng tay. Xem C6.
- **K12. Phần 8.1 chưa qua reviewer.** Spec:3 ghi phần nhiều định dạng tài liệu (8.1, mục 19 số 22–25) "chưa qua reviewer". Phần lớn phạm vi M1 dựa vào phần này.
- **K13. FAQ và `documentId`.** `POST /v1/ingestions` nhận "một mục FAQ" nhưng idempotent theo `documentId` (spec:214), mà `FaqEntry` không có `documentId` (spec:179). Ảnh hưởng tới M3.
- **K14. Tên field `section` và `sectionPath`.** Trích dẫn dùng `section` (spec:185), còn `KbPage`/`KbChunk` dùng `sectionPath` (spec:193-194). Cần định nghĩa `section` là tên hiển thị suy ra từ `sectionPath`.
- **K15. `Message.status` và `status` của SSE.** Spec không nói `Message.status` (spec:177) có dùng đúng tập 6 giá trị của `final.status` (spec:240) hay không. Xem G3.

## 24. Câu hỏi mở của chủ đồ án có ảnh hưởng tới M1 (spec mục 20)

- Câu 2 (spec:613): đề thật và quyền dùng. Quyết định bộ câu hỏi chuẩn ngoài đề mẫu, và quyết định spike PDF có "3 đề thật" (spec:622) hay không.
- Câu 3 (spec:614): bản cũ đang chứa đề nào. Quyết định cột baseline.
- Câu 4 (spec:615): ngân sách trả phí. Quyết định số lần chạy tập `test` (plan:103).
- Câu 6 (spec:617): tài liệu phụ. Ảnh hưởng luật "một file chính" và ngân sách token của `full_context`.

## 25. Thông tin bên ngoài đã kiểm chứng trong lượt này

- **E1.** MongoDB Atlas (dịch vụ; trang tài liệu hiện hành, đọc 2026-12-11) ghi: "3 indexes (regardless of the type, `search` or `vector`) on Free clusters", và Flex là 10. Nguồn: https://www.mongodb.com/docs/atlas/atlas-search/about/feature-compatibility/
- **E2.** Caddy 2, chỉ thị `reverse_proxy` (trang tài liệu hiện hành, không ghi bản 2.x cụ thể, đọc 2026-12-11): mặc định proxy buffer một phần và "no periodic flushing is done". Response có `Content-Type: text/event-stream` thì được gửi ngay, bất kể `flush_interval`. Nguồn: https://caddyserver.com/docs/caddyfile/directives/reverse_proxy
  - Việc spec để lại ở spec:629 vẫn phải test thật với cấu hình sẽ dùng.
- Mọi khẳng định khác về thư viện hoặc API bên ngoài trong file này lấy từ spec, plan hoặc m0plan, kèm nguồn họ dẫn: Groq không cho structured output đi cùng streaming (spec:345); token đã cache vẫn tính 1:1 vào hạn mức (spec:341); câu của PyMuPDF về định dạng Office (spec:285); giấy phép của các thư viện đọc (spec:312-315); model bị tắt (plan:64). Tôi **chưa kiểm chứng** các điều này trong lượt này.
