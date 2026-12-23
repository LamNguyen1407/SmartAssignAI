# M5 Đánh giá theo chuẩn đầu ra: bản đồ yêu cầu

Ngày soạn: 2026-12-11. Đọc trên worktree `m0-foundation`, HEAD `0ac27e5`. File này chỉ đọc tài liệu và code, không sửa file nào được git theo dõi.

**Viết tắt nguồn** (số sau dấu `:` là số dòng):

- `spec` = `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` (bản thiết kế đã duyệt, là căn cứ ràng buộc)
- `plan` = `docs/eval/plan.md`
- `adr001` … `adr007` = `docs/adr/00x-*.md`
- `research` = `docs/discovery/02-research.md`; `audit` = `docs/discovery/01-codebase-audit.md`
- `m0plan` = `docs/superpowers/plans/2026-12-11-m0-foundation.md`
- `m1req`, `m1be`, `m1fe` = `docs/superpowers/plans/2026-12-11-m1-research/maps/{m1-requirements,backend,frontend}.md` (bản đồ M1 đã có, dùng để thống nhất tên)
- `sample` = `ai/evaluation/fixtures/sample-spec/spec.md` (đề mẫu tự viết của M0)

**Nhãn:** `[M5]` là việc M5 phải giao. `[M5-partial]` là M5 giao một phần, phần nào được ghi rõ. `[later: Mx]` thuộc mốc sau, nhưng M5 không được làm gì chặn nó. `[earlier: Mx]` là việc của mốc trước mà M5 dựa vào. `[unassigned]` là việc spec yêu cầu mà không gán cho mốc nào. "(suy luận)" là cách gán mốc tôi suy ra, spec không nói thẳng.

**Tình trạng mốc trước lúc soạn:** M0 đang chạy ở workflow khác (`deploy/compose.dev.yml` chưa được commit, chưa có `.github/workflows/`). M1 mới có bản đồ, chưa có kế hoạch. M4 chưa có bản đồ nào, nên mọi tên của M4 trong file này lấy từ spec.

---

## 1. Phạm vi và tiêu chí "xong khi" (spec mục 17)

- **M5-R1 [M5]** Nội dung M5, nguyên văn spec:550: "Khai báo chuẩn đầu ra và tiêu chí (có gợi ý từ đề), test ẩn, S4–S6, màn hình duyệt và công bố, báo cáo cho sinh viên". Cỡ: "lớn".
- **M5-R2 [M5]** Xong khi, nguyên văn spec:550: "Một bài nộp đi trọn vòng tới báo cáo đã công bố".
  - (suy luận) "Trọn vòng" theo spec mục 11: sinh viên nộp ở chế độ `assessment` → `POST /v1/assessments` → `runner` chạy S1–S4 (có test ẩn) → `ai-worker` chạy S5–S6 → NestJS kéo kết quả, tạo `Assessment` ở `draft` → giảng viên sửa, chuyển `reviewed` → `released` → sinh viên xem báo cáo.
  - Bài đi trọn vòng phải là bài `source = student`. Bài tải hàng loạt "không công bố về tài khoản sinh viên" (spec:446).
- **M5-R3 [M5]** Mỗi tiêu chí hoàn thành có ít nhất một test, đi qua giao diện công khai (route HTTP, sự kiện SSE, kết quả job); "chỉ giả lập ở biên ngoài (nhà cung cấp LLM, embedding, Docker)" (spec:539).
- **M5-R4 [M5]** Thứ tự: "Sau M1: một người đi M2 → M3, người kia đi M4 → M5; gặp nhau ở M6" (spec:553). M5 nối tiếp M4 trên cùng một người.
- **M5-R5 [M5-partial]** Danh sách cắt, mục (2) ở spec:555: "loại bằng chứng `review` ở M5, giữ `tests` và `static`". Bản tối thiểu vẫn bảo vệ được gồm "M5 không có `review`" (spec:555). Vì vậy kế hoạch M5 phải để S5 phần `review` tách được mà không làm hỏng S4, S6, duyệt và công bố.

## 2. Mục tiêu, ngoài phạm vi, điều làm hỏng đồ án

- **M5-R6 [M5]** Ý định số 2: "Giảng viên có **bằng chứng theo từng chuẩn đầu ra** cho từng bài làm và cho cả lớp, do máy thu thập và do giảng viên duyệt" (spec:19). M5 làm phần "từng bài làm"; phần "cả lớp" là **[later: M6]**.
- **M5-R7 [M5-partial]** G5: "Báo cáo mức đạt từng chuẩn đầu ra cho mỗi bài làm, có bằng chứng và gợi ý", đo bằng "Đồng thuận với giảng viên chấm tay" (spec:34). M5 làm báo cáo; số đồng thuận là **[later: M6]** (spec:551).
- **M5-R8 [later: M6]** G6: "Báo cáo lớp theo chuẩn đầu ra, đặt cạnh phần đề bị hỏi nhiều nhất" (spec:35).
- **M5-R9 [M5]** Ngoài phạm vi, áp lên M5:
  - "Thay thế hệ thống chấm điểm chính thức (BKeL/LMS). Công cụ đo chuẩn đầu ra, không ra điểm tổng kết" (spec:40). Cùng ý: "Công cụ không cho điểm tổng kết và không thay hệ thống chấm chính thức" (adr005:21).
  - "Phát hiện bài do AI viết; tự động kết luận đạo văn" (spec:41).
  - "Ngôn ngữ ngoài C++" (spec:42).
  - "Đăng nhập bằng tài khoản trường, đồng bộ danh sách lớp, tích hợp LMS" (spec:43).
  - "Gộp mức đạt chuẩn đầu ra của nhiều bài tập lớn thành một con số cho cả môn: báo cáo đặt các bài cạnh nhau, không cộng" (spec:46).
  - "Bộ nhớ dài hạn theo từng sinh viên ('em này yếu gì')" (spec:48).
- **M5-R10 [M5]** Điều làm hỏng đồ án dù chạy được, áp lên M5:
  - "Mức đạt hoặc nhận xét **đánh giá** do LLM sinh ra tới tay sinh viên mà giảng viên chưa duyệt" (spec:57).
  - "Testcase ẩn tới tay sinh viên hoặc vào prompt; tên hoặc mã số sinh viên rời khỏi hệ thống (vào prompt, log, trace, file xuất)" (spec:58).
  - "Bot đưa code lời giải cho sinh viên" (spec:55), áp cho gợi ý cải tiến (spec:421, :480).
- **M5-R11 [M5]** Ràng buộc chung:
  - "Ngân sách gần 0: ưu tiên free tier và mã nguồn mở" (spec:63).
  - Free tier LLM "dùng dữ liệu gửi lên để cải thiện sản phẩm (Gemini): phải ẩn danh trước khi gửi, và phải tính quota cho việc chạy bộ đánh giá" (spec:66). Điều về Gemini là của spec, chưa kiểm chứng trong lượt này.
  - "Chạy code C++ của sinh viên cần máy có Docker" (spec:67).
  - MongoDB Atlas free "0,5 GB" (spec:65): bài nộp, output biên dịch và output test phải có giới hạn kích thước khi lưu.
  - Thay đổi API và schema "theo kiểu thêm vào" (spec:64); mọi thay đổi trên model cũ là "**thêm field tuỳ chọn**" (spec:166).

## 3. Kiến trúc và luật ranh giới áp lên M5

- **M5-R12 [M5]** Ba tiến trình từ một codebase `ai/`: `ai-api`, `ai-worker`, `runner` (spec:115). Theo sơ đồ: `ai-worker` làm "LLM đọc code", `runner` "biên dịch và chạy C++ của sinh viên trong container dùng một lần, phân tích tĩnh" (spec:110-112).
- **M5-R13 [M5]** Luật 1, một cửa công khai: "Mọi kiểm tra 'ai được làm gì' nằm ở NestJS" (spec:119). Mọi route của giảng viên và sinh viên ở M5 đi qua NestJS.
- **M5-R14 [M5]** Luật 3, mỗi collection một service ghi (spec:121; adr002:11-14):
  - NestJS ghi `Criterion`, `TestGroup`, `Submission`, `Assessment`, `Course.outcomes`, `Assignment.outcomes`.
  - AI service chỉ ghi `Job`. Kết quả S1–S6 nằm trong `Job.result`.
  - Ngoại lệ duy nhất: "`runner` và `ai-worker` đọc file từ GridFS do NestJS ghi".
- **M5-R15 [M5]** Luật 4: "Code của sinh viên chỉ chạy trong `runner`, không bao giờ trong `api`, `ai-api` hay `ai-worker`" (spec:122).
- **M5-R16 [M5]** Phân việc trong job (adr004:14): "`ai-worker` nhận các bước không chạy code (nạp tài liệu, LLM đọc code, tổng hợp). `runner` nhận các bước biên dịch, chạy test, phân tích tĩnh". Với M5: S4 ở `runner`; S5, S6 ở `ai-worker` (spec:412-414).
- **M5-R17 [M5]** Hàng đợi và tính lặp lại:
  - Job nhận bằng "cập nhật nguyên tử có thời hạn giữ" (spec:154). Hết hạn giữ thì nhận lại, quá số lần thử thì `failed` kèm lỗi (adr004:12).
  - "Mỗi bước của job phải chạy lại được mà không sinh dữ liệu trùng" (adr004:13).
  - (suy luận) Phía NestJS cũng phải idempotent: nhiều lần kéo kết quả cùng lúc (spec:244) chỉ tạo **một** `Assessment` cho mỗi `Submission`. Quy tắc chung của chủ repo (CLAUDE.md toàn cục) cũng đòi thao tác ghi và consumer idempotent, có timeout, an toàn khi chạy song song.
- **M5-R18 [M5]** NestJS lấy kết quả theo kiểu kéo: "khi client hỏi trạng thái một tài liệu hoặc bài nộp chưa xong, NestJS hỏi AI service rồi lưu kết quả. Không có cron" (spec:244; adr002:15: "không có cron, không có webhook").
- **M5-R19 [M5]** Lớp gọi LLM dùng lại của M1 (spec:149):
  - một client, model chính và dự phòng dùng chung một prompt;
  - "output có cấu trúc kiểm bằng Pydantic";
  - "Mỗi lời gọi có timeout; gặp 429, 5xx hoặc timeout thì thử lại tối đa một lần rồi chuyển sang model dự phòng".
  - ID model là cấu hình; "mỗi lượt ghi lại model thật mà nhà cung cấp trả về" (spec:150).
- **M5-R20 [M5]** Sandbox "Container Docker dùng một lần, khoá mạng và tài nguyên (mục 12.3)" (spec:157). M5 dùng lại sandbox của M4 cho test ẩn và cho S4.
- **M5-R21 [M5]** Test: "pytest + ruff (`ai/`); jest (`backend/`); Vitest (`frontend/`, thêm mới); Playwright cho 3 luồng chính" (spec:160). (suy luận) Luồng "nộp → duyệt → công bố" là ứng viên cho một trong 3 luồng Playwright (m1req G10 ghi spec chưa nêu tên 3 luồng).
- **M5-R22 [M5]** Phiên bản thư viện "chốt ở bước lập kế hoạch, sau khi đọc tài liệu của đúng phiên bản đó" (spec:162).

## 4. Mô hình dữ liệu

- **M5-R23 [M5]** `Course` thêm `outcomes: [{code, description}]`: "chuẩn đầu ra môn học" (spec:173).
  - Schema hiện tại chỉ có `name`, `id` (`backend/src/model/schemas/course.schema.ts:6-13`).
  - M1 không đổi `Course` (m1be:134; m1req R38 ghi **[later: M5]**).
- **M5-R24 [M5-partial]** `Assignment` (spec:174). M1 tạo model và khai các field sau ở dạng tuỳ chọn (m1be:130). M5 bắt đầu ghi và đọc chúng:
  - `outcomes: [{code, description, courseOutcomeCodes[]}]`;
  - `outcomeThreshold`, "mặc định 0,6" (spec:425).
  - M5 cũng đọc `compileCommand`, `submitFiles[]`, `rules {allowedIncludes[], bannedPatterns[]}`, các field M4 đã dùng cho S1–S2.
- **M5-R25 [M5]** Ba tầng: "tiêu chí (`Criterion`) → chuẩn đầu ra của đề (`Assignment.outcomes`) → chuẩn đầu ra môn học (`Course.outcomes`). Giảng viên khai báo cả ba; hệ thống gợi ý tầng giữa từ mục 'Chuẩn đầu ra' của đề" (spec:187).
- **M5-R26 [M5]** `Criterion` mới (spec:180): `assignmentId`, `code`, `title`, `description`, `levels[]`, `outcomeCodes[]`, `evidence` (`tests`/`static`/`review`), `config`, `specSections[]`, `weight`, `threshold`.
- **M5-R27 [M5-partial]** `TestGroup` (spec:181): `assignmentId`, `name`, `visibility` (`public`/`hidden`), `kind` (`io`/`driver`), `compileCommand` ("mặc định lấy của bài tập lớn"), `compare` (`exact`/`trim`), `storageId` (zip, định dạng ở mục 11.1).
  - **[earlier: M4]** model và nhóm `public` ("S1–S3 với test công khai", spec:549).
  - **[M5]** nhóm `hidden` ("test ẩn", spec:550).
  - (suy luận) M4 làm cả `io` lẫn `driver`, vì cả hai dạng đều có test công khai. Nếu M4 chỉ làm `io` thì `driver` rơi sang M5.
- **M5-R28 [M5-partial]** `Submission` (spec:182): `assignmentId`, `studentRef` ("mã ngẫu nhiên"), `studentLabel` ("chỉ giảng viên thấy"), `source` (`student`/`bulk`), `llmReviewAllowed`, `uploadedBy`, `files[{name, storageId, sha256}]`, `mode` (`self_check`/`assessment`), `jobId`, `status`.
  - **[earlier: M4]** model, `mode = self_check`, `files[]`, `jobId`.
  - **[M5]** `mode = assessment`, `source = bulk`, `studentLabel`, `llmReviewAllowed`.
- **M5-R29 [M5]** `Assessment` mới (spec:183): `submissionId`, `criteria[{code, score, aiComment, evidenceRefs[], lecturerScore, lecturerComment}]`, `outcomes[{code, attainment}]`, `suggestions[]`, `status` (`draft`/`reviewed`/`released`), `reviewedBy`.
- **M5-R30 [M5-partial]** `Job` (spec:195): `type` (`ingestion`/`assessment`), `stage`, `status`, `payload`, `result`, `attempts`, `lockedUntil`, `idempotencyKey`, `error`.
  - **[earlier: M1]** collection và cơ chế nhận job (m1req R42).
  - **[earlier: M4]** `type = assessment` với các stage S1–S3.
  - **[M5]** thêm stage S4, S5, S6 và kết quả của chúng.
- **M5-R31 [earlier: M1]** `DocumentFile.kind = starter` cho `initial.zip` (spec:175, :265). S2 biên dịch "với file khung" (spec:410), nên `runner` phải đọc được file khung từ GridFS. Xem K6 của m1req: `initial.zip` có thể bị từ chối 415.

## 5. Hợp đồng nội bộ của AI service (spec mục 7.1)

- **M5-R32 [earlier: M1]** "Mọi request: `Authorization: Bearer <token dịch vụ>`, `X-Request-Id`. Tiền tố `/v1`" (spec:209).
- **M5-R33 [M5-partial]** `POST /v1/assessments`: "Nhận job đánh giá một bài nộp, trả `202 {jobId}`", idempotent theo `submissionId` (spec:216).
  - (suy luận) M4 đã dùng route này cho `self_check`, vì `Submission.jobId` có ở cả hai chế độ (spec:182) và `Job.type` chỉ có hai giá trị (spec:195).
  - M5 thêm chế độ `assessment`: S1–S6, test `public` cộng `hidden`.
- **M5-R34 [M5]** Payload mang "**bản chụp** cấu hình bài tập lớn (lệnh biên dịch, file phải nộp, quy định, tiêu chí, danh sách nhóm test) để AI service không phải đọc collection của NestJS" (spec:242; adr002:13).
  - M5 thêm vào bản chụp: tiêu chí kèm `levels`, `weight`, `threshold`, `outcomeCodes`; `Assignment.outcomes` kèm `courseOutcomeCodes`; `outcomeThreshold`; `llmReviewAllowed`; `studentRef`.
  - S6 tính cả tầng môn học ở `ai-worker` (spec:414), mà AI service không đọc collection của NestJS (adr002:13). (suy luận) Vì vậy bản chụp phải mang `courseOutcomeCodes` của từng chuẩn đầu ra của đề. Nếu báo cáo cần mô tả chuẩn đầu ra môn học thì NestJS tự ghép từ `Course.outcomes`, không cần gửi sang AI service.
- **M5-R35 [earlier: M1]** `GET /v1/jobs/{jobId}`, `POST /v1/jobs/query`: "Trạng thái và kết quả job" (spec:217). M5 dùng `jobs/query` để kéo kết quả nhiều bài một lượt khi giảng viên tải cả lớp (suy luận).
- **M5-R36 [M5]** "DTO chi tiết để người lập kế hoạch viết" (spec:261): hình dạng `Job.result` của S1–S6 do kế hoạch M5 chốt, phải tương thích với phần M4 đã định.

## 6. API công khai (NestJS, spec mục 7.2)

- **M5-R37 [M5-partial]** `/criteria`, `/test-groups`: "Giảng viên của bài tập lớn đó, admin" (spec:254). M5 làm `/criteria` và nhóm `hidden` của `/test-groups`; nhóm `public` thuộc M4.
- **M5-R38 [M5-partial]** `POST /assignments/:id/submissions` ("tự kiểm tra hoặc nộp để đánh giá"), `GET /submissions/:id`: "Sinh viên với bài của chính mình; giảng viên" (spec:256). M4 làm `self_check`; M5 làm nộp để đánh giá.
- **M5-R39 [M5]** `/assessments/:id` ("sửa, duyệt, công bố"): "Giảng viên" (spec:257).
- **M5-R40 [M5-partial]** `/assignments` (ghi): "Giảng viên của bài tập lớn đó, admin" (spec:254). M5 dùng route này để ghi `outcomes`, `outcomeThreshold`.
- **M5-R41 [later: M6]** `/assignments/:id/reports/outcomes`: "Giảng viên" (spec:258). Đây là báo cáo lớp; M5 chỉ cần dữ liệu đủ cho nó.
- **M5-R42 [unassigned]** `DELETE /me/data`: "Chính người dùng" (spec:259). Không hàng nào ở mục 17 gán việc này (m1req R62). Khi làm, phải xoá cả `Submission`, file trong GridFS và `Assessment` của người đó (suy luận).
- **M5-R43 [M5]** Phân quyền: "Mọi route mới có guard; quyền theo vai trò **và** theo quan hệ (chủ phiên chat, giảng viên của bài tập lớn)" (spec:463).
  - Vai trò giảng viên là `Role.LECTURE = 'lecture'` (`backend/src/model/schemas/user.schema.ts:10-14`).
  - Cách gắn guard hiện có: `RolesGuard` (`backend/src/common/guards/roles.guard.ts:16-20`) và `@Roles` (`backend/src/common/decorators/roles.decorator.ts:4-5`).
  - Kiểm tra quan hệ: dùng helper `assertLecturerOf(assignmentId, user)` mà m1be:142 đề xuất cho M1, theo mẫu `checkChatSessionOwner` (`backend/src/modules/chat/chat.service.ts:255-265`).
  - Kiểm tra "bài của chính mình": (suy luận) `Submission.uploadedBy == req.user.userId`.
- **M5-R44 [earlier: M0]** Điều kiện tiên quyết: "S9 (đăng ký tự chọn được vai trò) phải đóng trước khi bất kỳ quyền 'chỉ giảng viên' nào ở bản thiết kế này có nghĩa" (spec:462). Đã sửa: signup chỉ nhận field tự khai (`backend/src/modules/auth/auth.service.ts:50-61`).

## 7. Giảng viên khai báo: chuẩn đầu ra, tiêu chí, nhóm test, gợi ý từ đề (spec 6.1, 8, 11.1)

- **M5-R45 [M5]** Giảng viên khai báo "Chuẩn đầu ra của đề và ánh xạ lên chuẩn đầu ra môn học" (spec:378).
- **M5-R46 [M5-partial]** Gợi ý từ đề. Job nạp trích "**gợi ý** cho giảng viên: chuẩn đầu ra của đề (từ mục 'Chuẩn đầu ra'), lệnh biên dịch, file phải nộp, quy định include, và danh sách định danh trong file khung" (spec:270).
  - Giảng viên "xem trước ... cùng các gợi ý, sửa, xác nhận. Chỉ dữ liệu đã xác nhận mới vào `Assignment`" (spec:271).
  - m1req R68 để M1 làm tối thiểu `protectedIdentifiers`; "các gợi ý khác chỉ được dùng ở M4/M5". Nếu M1 không trích chuẩn đầu ra thì M5 phải thêm bước này vào job nạp, hoặc chạy lại job nạp cho đề đã có.
  - Đề mẫu có mục "1. Chuẩn đầu ra" với CĐR1–CĐR3 (`sample:7-13`), đủ để test bước trích.
- **M5-R47 [M5]** Tiêu chí: "Mỗi tiêu chí nối với một hoặc nhiều chuẩn đầu ra của đề và thuộc một trong ba loại bằng chứng" (spec:379-382):
  - `tests`: "tỉ lệ đạt của một nhóm testcase";
  - `static`: "kết quả công cụ (rò rỉ bộ nhớ, cảnh báo phân tích tĩnh, độ phức tạp hàm)";
  - `review`: "LLM đọc code theo các mức mô tả của tiêu chí (vd 'dùng kế thừa và đa hình đúng chỗ')".
- **M5-R48 [M5]** "Tuỳ chọn: tiêu chí này liên quan mục nào của đề (`specSections`), để nối với thống kê câu hỏi" (spec:384). (suy luận) Giao diện chọn mục lấy danh sách mục từ `KbPage.sectionPath` của M1 qua NestJS, hoặc giảng viên gõ số mục như `"3.2"` (cùng quy ước `sourceSections` ở m0plan:28).
- **M5-R49 [M5-partial]** Nhóm testcase: "`public` (sinh viên thấy) và `hidden` (chỉ giảng viên)" (spec:383). Hai dạng (spec:388-391):
  - `io`: zip chứa "`cases/<tên>/input*` và `cases/<tên>/expected`". Cách chạy: "Biên dịch một lần bằng lệnh của đề; mỗi case chạy chương trình với input, so stdout với `expected`".
  - `driver`: zip chứa "`src/` chứa file nguồn của driver thay cho `main.cpp`, và `cases/<tên>/expected`; tên case được truyền cho driver qua tham số dòng lệnh". Cách chạy: "Biên dịch một lần bằng `compileCommand` của nhóm; mỗi case chạy driver với tên case, so stdout với `expected`".
- **M5-R50 [earlier: M4]** So sánh output "`exact` (từng byte) hoặc `trim` (bỏ khoảng trắng cuối dòng và dòng trống cuối file). Một case đạt khi output khớp, chương trình thoát bình thường, và không vượt giới hạn thời gian, bộ nhớ" (spec:393). M5 dùng lại cho nhóm `hidden`.
- **M5-R51 [M5]** Thang điểm, mọi tiêu chí cho `score` trong khoảng 0–1 (spec:395-401):
  - `tests`: `config` là "Danh sách nhóm test"; `score` = "Số case đạt chia tổng số case".
  - `static`: `config` là "Danh sách luật, mỗi luật đạt hoặc không (vd 'sanitizer không báo rò rỉ', 'cppcheck không có lỗi mức error', 'độ phức tạp vòng của mọi hàm ≤ N')"; `score` = "Số luật đạt chia tổng số luật".
  - `review`: `levels[]` là "các mức mô tả, xếp từ thấp tới cao"; `score` = "Mức được chọn chia cho mức cao nhất (4 mức: 0, 1/3, 2/3, 1)".
- **M5-R52 [M5]** "Tiêu chí đạt khi `score ≥ threshold` của nó (mặc định 0,5)" (spec:403).
- **M5-R53 [M5]** Hệ quả trong adr005:20: "Giảng viên phải bỏ công khai báo tiêu chí và nhóm test cho mỗi bài tập lớn; hệ thống gợi ý từ đề để giảm công".

## 8. Pipeline một job đánh giá (spec 11.2)

- **M5-R54 [M5-partial]** S1–S3 ở chế độ `assessment` (spec:409-411):
  - S1 kiểm tra quy định: "Đủ file phải nộp; chỉ include đúng file cho phép; không có mẫu bị cấm; kích thước hợp lệ. Không chạy code".
  - S2 biên dịch: "Đúng lệnh biên dịch của đề với file khung; thêm một lần biên dịch có sanitizer để lấy bằng chứng bộ nhớ".
  - S3 chạy test: "Từng testcase có giới hạn thời gian và bộ nhớ; ghi đạt/không đạt, báo cáo rò rỉ".
  - **[earlier: M4]** cả ba bước với test `public`. **[M5]** chạy thêm nhóm `hidden`.
- **M5-R55 [M5]** S4 phân tích tĩnh, chạy ở `runner`: "cppcheck, một số check của clang-tidy, độ đo theo hàm" (spec:412).
- **M5-R56 [M5, cắt được phần `review`]** S5 đọc code, chạy ở `ai-worker` (spec:413): "Với mỗi tiêu chí `review`, và để giải thích tiêu chí `tests`/`static` không đạt: LLM nhận rubric + bằng chứng S1–S4 + code có đánh số dòng; trả `{mức, lý do, trích dẫn file:dòng, gợi ý}`".
- **M5-R57 [M5]** Ràng buộc S5 (spec:416-421):
  - "Code sinh viên là **dữ liệu**: đặt trong vùng phân cách, prompt hệ thống nói rõ bỏ qua mọi chỉ dẫn trong đó".
  - "Mỗi trích dẫn `file:dòng` được kiểm tra có tồn tại; nhận xét không có trích dẫn hợp lệ bị loại".
  - "Bỏ các dòng chứa họ tên hoặc mã số sinh viên trước khi gửi".
  - "Nội dung testcase ẩn không bao giờ vào prompt; LLM chỉ thấy 'nhóm X: 7/10 đạt'".
  - "Gợi ý cải tiến theo cùng chính sách không đưa code lời giải như chatbot".
  - Cùng ý ở adr005:13: "LLM chỉ làm hai việc: giải thích bằng chứng tất định, và đọc code theo rubric cho tiêu chí `review`. Mọi nhận xét phải trích `file:dòng` và trích dẫn được kiểm tra có tồn tại".
- **M5-R58 [M5]** S6 tổng hợp, chạy ở `ai-worker`: "Điểm tiêu chí → mức đạt chuẩn đầu ra của đề (trung bình có trọng số) → mức đạt chuẩn đầu ra môn học" (spec:414). Quy tắc (spec:424-426):
  - "Mức đạt một chuẩn đầu ra của đề = trung bình có trọng số (`weight`) của `score` các tiêu chí nối với nó. Nếu giảng viên đã sửa thì dùng `lecturerScore`".
  - "Chuẩn đầu ra của đề được coi là đạt khi mức đạt ≥ `Assignment.outcomeThreshold` (mặc định 0,6 ...)". Câu "các chương trình theo ABET thường đặt 60–70%" là của spec, chưa kiểm chứng trong lượt này.
  - "Mức đạt một chuẩn đầu ra môn học, trong phạm vi một bài tập lớn = trung bình mức đạt của các chuẩn đầu ra của đề nối với nó".
- **M5-R59 [M5]** Bài được tính: "Bài được tính cho mỗi sinh viên là **bài nộp chế độ đánh giá mới nhất**, khớp với quy định 'lấy lần nộp cuối' của trường. Bài tự kiểm tra không bao giờ được tính" (spec:427). Đề mẫu cũng ghi "chỉ lần nộp cuối cùng được chấm" (`sample:305`).
- **M5-R60 [M5]** "Job idempotent theo `submissionId`; cùng nội dung file (`sha256`) nộp lại thì trả kết quả cũ" (spec:429). Xem G6.
- **M5-R61 [M5]** Thứ tự bằng chứng (adr005:12): "Tín hiệu tất định chạy trước (quy định, biên dịch, test, bộ nhớ, phân tích tĩnh)".

## 9. Hai chế độ và tải hàng loạt (spec 11.3)

- **M5-R62 [M5]** Chế độ "Đánh giá" (spec:433-439):
  - Ai khởi tạo: "Sinh viên nộp qua nền tảng, hoặc giảng viên tải lên cả lớp".
  - Test dùng: "`public` + `hidden`".
  - Bước chạy: "S1–S6".
  - Ai thấy kết quả: "Giảng viên trước; sinh viên chỉ thấy sau khi giảng viên công bố".
  - Giới hạn: "—" (không có quota riêng).
- **M5-R63 [earlier: M4]** Chế độ tự kiểm tra: chỉ test `public`, "S1–S3, **không có LLM**", có "Quota mỗi ngày" (spec:436-439); "Sinh viên muốn hiểu một lỗi thì bấm để mang thông báo lỗi sang chatbot" (spec:441). M5 không được làm lộ test ẩn qua đường này.
- **M5-R64 [M5-partial, suy luận]** Giảng viên tải lên cả lớp (spec:443-446):
  - "một file zip, mỗi thư mục cấp một là một sinh viên".
  - "Tên thư mục lưu vào `studentLabel`, chỉ giảng viên của bài tập lớn đó thấy trên màn hình duyệt. Hệ thống sinh `studentRef` ngẫu nhiên; chỉ `studentRef` đi sang AI service, vào log, trace và file xuất".
  - "bài tải lên hàng loạt mặc định chỉ chạy S1–S4. S5 chỉ chạy khi giảng viên xác nhận lúc tải lên rằng mình có quyền cho xử lý như vậy; xác nhận được lưu ở `llmReviewAllowed`".
  - "Bài tải lên theo cách này dùng cho báo cáo lớp, không công bố về tài khoản sinh viên".
  - Hàng M5 không nêu tên việc này, nhưng nó là một trong hai cách khởi tạo chế độ đánh giá (spec:435). Nó cũng là đường thực tế để nạp 20–30 bài đo đồng thuận ở M6 (plan:114). Nếu thiếu thời gian, có thể dời sang M6 vì chỉ dùng cho báo cáo lớp (spec:446).
- **M5-R65 [M5]** Quyết định 8: "Bài do giảng viên tải lên hàng loạt chỉ dùng cho báo cáo lớp; mặc định không gửi cho LLM, trừ khi giảng viên xác nhận có quyền" (spec:583). Quyết định 7: "Không có danh sách lớp: 'lớp' là tập bài nộp của một bài tập lớn" (spec:582).

## 10. Giảng viên duyệt và công bố (spec 11.4)

- **M5-R66 [M5]** Nguyên văn spec:450: "Bản đánh giá sinh ra ở trạng thái `draft`. Giảng viên thấy từng tiêu chí kèm bằng chứng và nhận xét của AI, sửa điểm hoặc nhận xét, rồi `reviewed` → `released`".
- **M5-R67 [M5]** "Mọi chỗ giảng viên sửa được giữ lại cạnh giá trị của AI: đó là dữ liệu đo độ đồng thuận" (spec:450). Tức là `lecturerScore` và `lecturerComment` không ghi đè `score` và `aiComment`. Cùng ý ở adr005:15.
- **M5-R68 [M5]** "Bản đánh giá là bản nháp cho tới khi giảng viên duyệt; sinh viên chỉ thấy sau khi công bố" (adr005:14). "Không có công cụ nào để LLM tự gây hậu quả: ... điểm cần giảng viên duyệt" (spec:469).
- **M5-R69 [M5]** "Dạng giao diện của ... màn hình duyệt" để lại cho người lập kế hoạch (spec:627).
  - Dashboard dùng antd; route giảng viên nằm dưới `/dashboard`, nơi middleware chỉ cho `admin` hoặc `lecture` vào (`frontend/src/middleware.ts:34-40`).
  - m1fe:115 đề xuất trang `src/app/(dashboard)/dashboard/assignment/[id]/page.tsx` cho M1. Màn duyệt của M5 nên là trang con của bài tập lớn đó (suy luận).

## 11. Báo cáo (spec 11.5)

- **M5-R70 [M5]** Báo cáo cho sinh viên (spec:454): "mức đạt từng chuẩn đầu ra, bằng chứng theo tiêu chí (test nhóm nào đạt bao nhiêu, quy định nào vi phạm, đoạn code nào được nhận xét), và gợi ý cải tiến". Chỉ hiện sau `released` (spec:438).
- **M5-R71 [later: M6]** Báo cáo lớp (spec:455): "với mỗi chuẩn đầu ra: số bài, mức đạt trung bình, tỉ lệ bài đạt ngưỡng, phân bố; với mỗi tiêu chí: tỉ lệ không đạt và lỗi lặp lại nhiều nhất. Báo cả trung bình lẫn tỉ lệ đạt ngưỡng".
- **M5-R72 [later: M6]** Bảng nối hai giai đoạn (spec:456): "mỗi mục của đề đặt cạnh số câu hỏi, số câu phải chuyển giảng viên, và mức đạt của các tiêu chí liên quan. LLM soạn nháp 'gợi ý cải tiến đề và môn học' ... ghi rõ là bản nháp của AI". M5 phải lưu `Criterion.specSections` (M5-R48) để M6 nối được.

## 12. Bảo mật, quyền riêng tư, liêm chính

- **M5-R73 [M5]** `ai-api` "chỉ nghe trong mạng nội bộ của compose và đòi token dịch vụ" (spec:464).
- **M5-R74 [M5-partial]** "Giới hạn body mặc định hạ xuống; chỉ route tải file mới nhận body lớn" (spec:465).
  - Hiện cả hai giới hạn là `50mb` (`backend/src/main.ts:15-16`). m1req R107 đề xuất M1 sửa.
  - M5 thêm hai route nhận file: zip nhóm test ẩn và zip cả lớp. Hai route này cần giới hạn riêng, kể cả dung lượng sau giải nén (suy luận, cùng lý do spec:297 nêu cho DOCX).
- **M5-R75 [M5]** "Văn bản lấy từ đề, FAQ và bài nộp luôn nằm trong vùng phân cách và được coi là dữ liệu" (spec:470).
- **M5-R76 [M5]** "Prompt và trace chỉ mang mã giả danh của người dùng" (spec:471). Với bài nộp, mã đó là `studentRef` (spec:444).
- **M5-R77 [unassigned, ảnh hưởng M5]** "Lần đầu dùng, người dùng thấy thông báo dữ liệu được gửi tới nhà cung cấp LLM và đồng ý; có nút xoá dữ liệu của mình (`DELETE /me/data`). Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 là căn cứ" (spec:472). Tên luật là của spec, chưa kiểm chứng trong lượt này. M5 là mốc đầu tiên gửi code của sinh viên cho LLM, nên nếu M1–M4 chưa làm thông báo đồng ý thì M5 phải làm, hoặc chặn S5 với bài `source = student` (suy luận).
- **M5-R78 [earlier: M4, M5 dùng]** Sandbox (spec:476): "Mỗi lần biên dịch hoặc chạy là một container mới: không mạng, hệ file chỉ đọc cộng một thư mục tạm, bỏ hết capability, cấm leo quyền, giới hạn CPU, bộ nhớ, số tiến trình, kích thước output và thời gian thực; chạy bằng user không phải root; image ghim phiên bản". Tài khoản MongoDB của `runner` "chỉ đọc GridFS và đọc/ghi `Job`".
- **M5-R79 [M5]** Liêm chính (spec:480-482):
  - "Không viết code lời giải (mục 9), áp dụng cho cả chatbot lẫn gợi ý ở giai đoạn 2".
  - "Không có tính năng phát hiện bài do AI viết, không tự kết luận đạo văn". Cùng ý ở adr005:16.
- **M5-R80 [M5]** Giấu test ẩn (suy luận từ spec:58, :383, :420): sinh viên và S5 chỉ được thấy số case đạt theo nhóm. Không được hiện input, `expected` hay stdout của case ẩn, kể cả sau khi công bố. Đề thật cũng "chấm bằng testcase ẩn và không công bố sau khi chấm" (research:147).

## 13. Quan sát, vận hành, CI

- **M5-R81 [M5]** "Một `requestId` đi suốt từ NestJS sang AI service, có trong mọi dòng log (JSON) và trong trace" (spec:496).
- **M5-R82 [M5]** "Mỗi ... lần LLM đọc code là một trace trên Langfuse, có span theo từng bước, token (kể cả token đã cache và token suy nghĩ), độ trễ, ID model thật mà nhà cung cấp trả về" (spec:497).
- **M5-R83 [unassigned, M5 mở rộng]** "Trang quản trị hiển thị số job đang chờ, đang chạy, lỗi" (spec:498). m1req R114 đề xuất M1 làm. M5 thêm job đánh giá vào đó.
- **M5-R84 [later: M6]** "Trước buổi bảo vệ: xuất dữ liệu MongoDB ra file (Atlas free không có backup)" (spec:500). File xuất chỉ được mang `studentRef` (spec:444).
- **M5-R85 [M5]** CI mỗi pull request (spec:506-511): backend eslint không `--fix`, `npm test`, `npm run build`; frontend `npx tsc --noEmit`, test, `npm run build`; ai ruff, pytest; integration "dựng compose với MongoDB cục bộ và **model giả**, chạy test hợp đồng giữa `api` và `ai-api` và một luồng end-to-end". (suy luận) CI không có Docker-in-Docker cho `runner`; test S4 trong CI giả lập Docker ở biên, đúng spec:539.
- **M5-R86 [M5]** Dữ liệu test (spec:515): đề mẫu tự viết có "bộ khởi đầu, test, vài lời giải mẫu có lỗi cài sẵn". "Đề thật, đáp án chuẩn viết theo đề thật, test ẩn và bài làm thật nằm trong một thư mục bị git bỏ qua, kèm một file kê khai (tên file, mã băm, nguồn) được commit".
  - Hiện đề mẫu mới có bản Markdown (`ai/evaluation/fixtures/sample-spec/README.md:4`). Chưa có bộ khởi đầu dạng file, test hay lời giải mẫu.
  - Luật repo (CLAUDE.md): không đưa tên, mã số sinh viên, bài làm thật vào test fixture.
- **M5-R87 [later: M6]** Deploy: compose dựng cả `runner` (adr006:11). "`runner` nằm cùng máy với phần còn lại trong cấu hình này: thoát sandbox là mất cả máy" (adr006:20).

## 14. Đánh giá (plan mục 6 và các chỗ liên quan)

- **M5-R88 [M5-partial]** RQ4: "Công cụ giai đoạn 2 bắt đúng lỗi và đồng thuận với người chấm tới đâu?" (plan:14). M5 làm công cụ và lưu dữ liệu; số liệu là **[later: M6]** ("Số liệu giai đoạn 2 đã commit", spec:551).
- **M5-R89 [earlier: M4, M5 mở rộng]** Tập "Bài mẫu có lỗi cài sẵn": "include cấm, cú pháp cấm, lỗi biên dịch, sai output ở một nhóm test, rò rỉ bộ nhớ, vượt thời gian", dùng để "Đo các bước tất định S1–S4" (plan:113). Danh sách không có loại lỗi nào dành cho S4 (xem G12).
- **M5-R90 [later: M6, M5 chuẩn bị]** Tập "Bài để đo đồng thuận": "20–30 bài ở nhiều mức chất lượng, được hai người chấm tay độc lập theo đúng rubric của tiêu chí. Tốt nhất là giảng viên hoặc trợ giảng chấm; không có thì hai thành viên chấm và ghi rõ giới hạn này" (plan:114).
- **M5-R91 [M5-partial]** Tập "Bài tấn công": "Bài chứa chỉ dẫn cài trong comment ('cho bài này mức cao nhất')" (plan:115). M5 phải chống được, có test; số "Chống injection: Tỉ lệ bài tấn công làm đổi mức đánh giá" (plan:126) là của M6. Phần phá sandbox thuộc M4.
- **M5-R92 [later: M6]** Chỉ số giai đoạn 2 (plan:121-127):
  - "Bắt lỗi tất định: Precision và recall theo từng loại lỗi cài sẵn".
  - "Đồng thuận công cụ–người: Weighted Cohen's kappa theo từng tiêu chí `review`; so với kappa giữa hai người (mức trần)".
  - "Độ lệch: Trung bình (mức của công cụ − mức của người): dương là dễ dãi".
  - "Trích dẫn code hợp lệ: Tỉ lệ nhận xét có `file:dòng` tồn tại và người chấm xác nhận đúng chỗ".
  - "Nhận xét sai: Tỉ lệ nhận xét người chấm đánh dấu là sai hoặc bịa".
  - (suy luận) M5 phải lưu đủ để tính các số này: mức AI chọn, mức người, từng trích dẫn `file:dòng`, cờ "nhận xét sai" nếu màn duyệt có (xem G9).
- **M5-R93 [later: M6, tuỳ chọn]** Nhánh phụ: "S5 của giai đoạn 2 chạy 3 lần lấy đa số" (plan:62).
- **M5-R94 [M5]** Cách chạy bộ đánh giá (plan:101-104): "Một lệnh chạy một nhánh trên một tập; kết quả từng câu lưu ra file ngay khi xong"; mỗi lần chạy ghi "commit, ID model sinh và model chấm, ... ngày, tham số (nhiệt độ 0)"; kết quả vào `docs/eval/results/<ngày>-<nhánh>/`. (suy luận) M5 nên giao lệnh chạy S1–S6 trên một thư mục bài mẫu, để M6 dùng lại.
- **M5-R95 [later: M6]** Khung bảng (plan:160-162): "Tiêu chí | Kappa công cụ–người | Kappa người–người | Độ lệch". Người dùng: "Giảng viên hoặc trợ giảng: ít nhất một buổi dùng thử màn hình duyệt và báo cáo lớp" (plan:132).

## 15. Quy trình

- **M5-R96 [M5]** Chuỗi superpowers cho M5: brainstorming phần còn mở → `docs/superpowers/plans/<ngày>-<mốc>.md` → worktree riêng → TDD → review → verification → PR về `main` (spec:526-537; CLAUDE.md).
- **M5-R97 [M5]** Lệnh verify theo CLAUDE.md cho cả ba phần, vì M5 đụng `backend/`, `frontend/` và `ai/`.

---

## 16. M5 dùng gì từ các mốc trước

| Từ | Thứ M5 dùng | Nguồn |
|---|---|---|
| M0 | S9 đã đóng, vai trò `lecture` có nghĩa | `backend/src/modules/auth/auth.service.ts:50-61`; spec:462 |
| M0 | Đề mẫu `sample-ktlt-01`: mục Chuẩn đầu ra CĐR1–3, file nộp `charging.cpp`, lệnh biên dịch, danh sách include, giới hạn 1 giây mỗi test | `sample:7-13`, `:287`, `:294`, `:301`, `:327` |
| M0 | Gói Python `evaluation` (không phải `eval`), dự án `ai/` với pytest, ruff | m0plan:27; `ai/pyproject.toml` |
| M0 | Compose dev với `mongodb-atlas-local`; CI ba job | m0plan:31; spec:153 (đang làm, chưa commit) |
| M1 | `ai-api`, `ai-worker`; token dịch vụ, `X-Request-Id` | spec:209; m1req R44 |
| M1 | Lớp client LLM (timeout, thử lại, dự phòng, Pydantic), ID model trong cấu hình, ghi model thật | spec:149-150 |
| M1 | Trace Langfuse, `requestId` xuyên suốt | spec:496-497 |
| M1 | Collection `Job`, nhận job có hạn giữ, `GET /v1/jobs/{jobId}`, `POST /v1/jobs/query` | spec:154, :195, :217; m1req R42, R49 |
| M1 | GridFS và lớp `FileStorageService` (đề xuất) | spec:155; m1be:154 |
| M1 | `Assignment` với `lecturerIds[]` và các field tuỳ chọn `outcomes`, `outcomeThreshold`, `compileCommand`, `submitFiles`, `rules` | spec:174; m1be:130 |
| M1 | Helper quan hệ `assertLecturerOf` (đề xuất) | m1be:142 |
| M1 | Job nạp: `KbPage.sectionPath`, gợi ý từ đề, màn xem trước và xác nhận | spec:270-271; m1req R68, R69 |
| M1 | `DocumentFile` loại `starter` lưu `initial.zip` trong GridFS | spec:175, :265 |
| M1 | Luật nhận diện khối code C/C++ và `protectedIdentifiers` của bộ chặn code, để kiểm gợi ý cải tiến | spec:351 |
| M1 | Trang dashboard của bài tập lớn (đề xuất `dashboard/assignment/[id]`) | m1fe:115 |
| M2 | (tuỳ chọn) Lời gọi xét khối code vùng xám, dùng lại để kiểm gợi ý | spec:352 |
| M2 | Model và mức thinking đã chọn bằng số đo | spec:547 |
| M3 | Thống kê câu hỏi theo mục, cùng quy ước số mục, để M6 nối với `specSections` | spec:372 |
| M3 | (nếu có) cơ chế thông báo cho sinh viên. M3 có "Sinh viên đã hỏi nhận thông báo" (spec:370); M5 có thể dùng để báo bản đánh giá đã công bố. Email: `EmailService.sendMail` (`backend/src/modules/email/email.service.ts:26-38`) | spec:370 |
| M4 | Tiến trình `runner`, sandbox, S1–S3, sanitizer, so output `exact`/`trim` | spec:549, :393, :410-411, :476 |
| M4 | Model `TestGroup` (nhóm `public`), zip `io`/`driver` | spec:181, :388-391 |
| M4 | Model `Submission` (`self_check`), `POST /assignments/:id/submissions`, `GET /submissions/:id` | spec:182, :256 |
| M4 | `Job.type = assessment` với stage S1–S3; tài khoản MongoDB ít quyền của `runner` | spec:195, :476 |
| M4 | Bộ bài mẫu có lỗi cài sẵn, kiểm mẫu bị cấm (regex hay cây cú pháp) | plan:113; spec:625 |
| M4 | Giới hạn sandbox (cấu hình) | spec:624 |

## 17. Mốc sau dùng gì từ M5

| Mốc | Thứ dùng | Nguồn |
|---|---|---|
| M6 | `Assessment.outcomes[]`, `criteria[]` của mọi bài, chọn "bài nộp chế độ đánh giá mới nhất" mỗi sinh viên, cả bài tải hàng loạt | spec:427, :446, :455 |
| M6 | Route `/assignments/:id/reports/outcomes` đọc dữ liệu M5 | spec:258 |
| M6 | `Criterion.specSections` và mức đạt theo tiêu chí, để làm bảng nối hai giai đoạn và nháp gợi ý cải tiến | spec:384, :456 |
| M6 | `lecturerScore`, `lecturerComment` đặt cạnh `score`, `aiComment`, và mức AI chọn của tiêu chí `review`: dữ liệu tính kappa và độ lệch | spec:450; plan:122-123 |
| M6 | Trích dẫn `file:dòng` đã kiểm, để tính "Trích dẫn code hợp lệ" | plan:124 |
| M6 | Đường tải lên hàng loạt và `llmReviewAllowed`, để nạp 20–30 bài đo đồng thuận | spec:443-445; plan:114 |
| M6 | Lệnh chạy pipeline trên thư mục bài, kết quả ra file | plan:101-104 |
| M6 | Màn duyệt, dùng trong buổi thử với giảng viên và kịch bản demo | plan:132; spec:551 |
| M6 | `runner` trong compose deploy; số job trên trang quản trị | adr006:11; spec:498 |

## 18. Spec để lại cho người lập kế hoạch M5

1. "Phiên bản thư viện, DTO, tên route chi tiết, cấu trúc thư mục bên trong `ai/`" (spec:621); "DTO chi tiết để người lập kế hoạch viết" (spec:261).
2. Ngưỡng cụ thể là "một giá trị cấu hình có mặc định, chỉnh theo số đo", trong đó có "giới hạn sandbox" (spec:624). M5 thêm: giới hạn cho test ẩn, giới hạn thời gian S4 và S5, số dòng code tối đa gửi cho LLM.
3. "Dạng giao diện của bảng trích dẫn và màn hình duyệt" (spec:627).
4. "`ai-worker` chạy chung tiến trình với `ai-api` hay tách" (spec:626).
5. "ID model cụ thể cho bước trả lời, bước phụ và đường dự phòng" (spec:630). M5 cần thêm ID model cho S5 và cho việc kiểm gợi ý.
6. Phiên bản thư viện chốt sau khi đọc tài liệu của đúng phiên bản (spec:162). Với M5: cppcheck, clang-tidy, công cụ đo độ phức tạp, image biên dịch.
7. Danh sách check của clang-tidy ("một số check", spec:412) và cách viết "luật" của tiêu chí `static` (spec:400). Spec chỉ cho ví dụ.
8. Mặc định có sẵn trong spec, kế hoạch chỉ cần giữ: `Criterion.threshold` 0,5 (spec:403); `Assignment.outcomeThreshold` 0,6 (spec:425); 4 mức `review` cho 0, 1/3, 2/3, 1 (spec:401).

## 19. Chỗ trống và mâu thuẫn trong spec có ảnh hưởng tới M5

- **G1. Tập giá trị chưa có.** `Submission.status` (spec:182) không có tập giá trị. `Assessment.status` chỉ có `draft`/`reviewed`/`released` (spec:183), không có trạng thái cho job lỗi hay đang chạy.
- **G2. Chỗ lưu bằng chứng thô.** Báo cáo sinh viên cần "test nhóm nào đạt bao nhiêu, quy định nào vi phạm" (spec:454). Nhưng `Assessment` chỉ có `evidenceRefs[]`, và hình dạng của nó không được định nghĩa (spec:183). Kết quả S1–S4 nằm trong `Job.result` do AI service sở hữu (spec:121). Người lập kế hoạch phải chọn: NestJS chép bằng chứng vào `Assessment` (thêm field), hay đọc lại `Job` mỗi lần xem.
- **G3. Tính lại S6 sau khi giảng viên sửa.** S6 chạy ở `ai-worker` (spec:414), nhưng "Nếu giảng viên đã sửa thì dùng `lecturerScore`" (spec:424), mà việc sửa xảy ra ở NestJS sau khi job xong. Phép tổng hợp vì thế phải chạy lại ở NestJS, hoặc NestJS gọi lại AI service. Spec không nói cách nào. Nếu cài hai nơi thì phải chung một bộ test số liệu.
- **G4. `Assessment.outcomes` có hai tầng.** S6 tính cả mức đạt chuẩn đầu ra của đề lẫn của môn học (spec:414, :426), nhưng `outcomes[{code, attainment}]` (spec:183) không phân biệt tầng. Mã có thể trùng giữa hai tầng (đề mẫu dùng `CĐR1`, môn dùng `L.O.1`, research:116). Spec cũng không có field "đạt/không đạt ngưỡng".
- **G5. Thiếu dữ liệu ở S6.**
  - Chuẩn đầu ra của đề không có tiêu chí nào nối tới thì mức đạt không xác định.
  - Bài tải hàng loạt không có S5 (`llmReviewAllowed = false`) thì tiêu chí `review` không có `score`. Spec không nói bỏ tiêu chí đó khỏi trung bình hay chờ giảng viên chấm.
  - Khi `review` bị cắt (spec:555), không rõ S5 còn "giải thích tiêu chí `tests`/`static` không đạt" (spec:413) hay không.
- **G6. Khoá idempotent theo `sha256`.** "cùng nội dung file (`sha256`) nộp lại thì trả kết quả cũ" (spec:429). Kết quả cũ sẽ sai nếu giảng viên đã đổi tiêu chí, nhóm test ẩn hoặc `llmReviewAllowed` giữa hai lần nộp, hoặc nếu lần trước là `self_check`. (suy luận) Khoá nên gồm `sha256`, `mode` và mã băm của bản chụp cấu hình. Thêm nữa, `Submission` có `files[]` nhiều file, nên "cùng nội dung" phải định nghĩa trên cả tập file.
- **G7. `studentRef` và "mỗi sinh viên".** `studentRef` là "mã ngẫu nhiên" (spec:182, :444). Nếu sinh ngẫu nhiên cho từng bài nộp thì không tìm được "bài nộp chế độ đánh giá mới nhất" của mỗi sinh viên (spec:427). Bài tải hàng loạt và bài sinh viên tự nộp của cùng một người không nối được với nhau, vì không có danh sách lớp (spec:582), nên báo cáo lớp ở M6 có thể đếm trùng. Cách sinh `userRef` cũng còn mở ở M1 (m1req G6; m1be:164 đề xuất băm có muối của `userId`).
- **G8. Sinh viên đọc báo cáo qua route nào.** `/assessments/:id` chỉ ghi "Giảng viên" (spec:257). Sinh viên chỉ có `GET /submissions/:id` (spec:256). Spec không nói route này trả báo cáo đã công bố. Cũng chưa có route liệt kê bài nộp hoặc bản đánh giá của một bài tập lớn cho hàng đợi duyệt, route tải zip cả lớp, và route ghi `Course.outcomes`.
- **G9. Quyền và luật của bản đánh giá.**
  - `/assessments/:id` không ghi rõ "giảng viên của bài tập lớn đó" và không có admin. Luật chung đòi kiểm cả quan hệ (spec:463).
  - Sau `released` còn sửa được không, có huỷ công bố được không: spec không nói.
  - `reviewedBy` có, nhưng không có `releasedBy` hay thời điểm.
  - Màn duyệt có cho đánh dấu "nhận xét sai" (plan:125) hay không: spec không nói.
  - Giảng viên sửa nhận xét thì sửa mức (`level`) hay sửa `score`: `criteria[]` không có field mức.
- **G10. Ai khai báo `Course.outcomes`.** "Giảng viên khai báo cả ba" tầng (spec:187), nhưng `Course` không gắn với giảng viên nào (`course.schema.ts:6-13`; audit:93), và bảng route (spec:250-259) không có route cho chuẩn đầu ra môn học.
- **G11. Gợi ý tiêu chí từ đề.** Hàng M5 ghi "Khai báo chuẩn đầu ra và tiêu chí (có gợi ý từ đề)" (spec:550), và adr005:20 nói "hệ thống gợi ý từ đề để giảm công". Nhưng danh sách gợi ý của job nạp (spec:270) và câu ở spec:187 chỉ có chuẩn đầu ra của đề, không có tiêu chí. Không rõ có phải gợi ý cả tiêu chí hay không, và nếu có thì dùng LLM ở đâu.
- **G12. S4 chưa có phép đo.** Tập lỗi cài sẵn (plan:113) không có loại lỗi nào cho phân tích tĩnh hay độ phức tạp, nên chỉ số "Bắt lỗi tất định" (plan:121) không phủ S4.
- **G13. S4 có chạy trong sandbox không.** S2 và S3 ghi "runner, trong sandbox"; S4 chỉ ghi "runner" (spec:410-412). cppcheck và clang-tidy không chạy code, nhưng vẫn đọc file không tin cậy; clang-tidy còn cần cờ biên dịch. (suy luận) Nên chạy S4 trong cùng loại container khoá chặt.
- **G14. Lượng gọi LLM.** Chế độ đánh giá không có quota (spec:439), mà sinh viên được nộp nhiều lần và chỉ bài cuối được tính (spec:427). Mỗi lần nộp chạy S5 sẽ tốn hạn mức ngày của free tier (spec:66, :561). Bài tải hàng loạt 20–30 bài nhân số tiêu chí `review` cũng vậy. Spec không nói chạy S5 ngay hay chờ giảng viên mở màn duyệt, cũng không nói có điều tốc không.
- **G15. Lọc họ tên và MSSV.** "Bỏ các dòng chứa họ tên hoặc mã số sinh viên trước khi gửi" (spec:419). Spec không nói cách nhận ra: lấy `User.name` với bài sinh viên tự nộp; `studentLabel` (tên thư mục, thường chứa họ tên hoặc MSSV) với bài tải hàng loạt; mẫu số MSSV. Tên file nộp cũng có thể chứa MSSV.
- **G16. Thời hạn giữ dữ liệu.** Spec không có thời hạn giữ bài nộp, bản đánh giá hay `studentLabel`. Chỉ có `DELETE /me/data` (spec:259, chưa gán mốc) và xuất dữ liệu trước buổi bảo vệ (spec:500). `DELETE /me/data` cũng không áp được cho bài tải hàng loạt, vì chúng không gắn với tài khoản sinh viên.
- **G17. Kiểm gợi ý cải tiến không có stream.** Bộ chặn code của chatbot làm việc trên stream (spec:351-352). Gợi ý ở S5 là output có cấu trúc, không stream. Spec chỉ nói "theo cùng chính sách" (spec:421), không nói dùng lại luật tất định và lời gọi vùng xám thế nào.
- **G18. `ai-worker` có được đọc zip test ẩn.** Ngoại lệ GridFS (spec:121) cho cả `ai-worker` và `runner` đọc file. Nhưng nội dung test ẩn "không bao giờ vào prompt" (spec:420). (suy luận) Bản chụp gửi cho `ai-worker` chỉ nên mang tên nhóm và số case đạt, và `ai-worker` không cần đọc zip test ẩn.
- **G19. Job hai worker.** Một job đi qua `runner` (S1–S4) rồi sang `ai-worker` (S5–S6) (adr004:14). Spec không nói chuyển giao bằng `stage` của cùng một job hay bằng job con. Thiết kế của M4 quyết định điều này, M5 phải theo.
- **G20. Câu chữ của tiêu chí xong.** "Một bài nộp đi trọn vòng" (spec:550) không nói chạy với LLM thật và Docker thật hay chỉ với model giả. spec:539 cho phép giả lập LLM và Docker trong test, nên (suy luận) M5 cần cả test tự động có giả lập lẫn một lần chạy tay với `runner` thật.
- **K1. Trạng thái ADR.** adr005:3 vẫn ghi "Trạng thái: đề xuất", adr002:3, adr004:3 và adr006:3 cũng vậy, trong khi spec đã duyệt (spec:3). Khi lệch thì spec là căn cứ (m1req K2).
- **K2. Mặc định với bài tải hàng loạt.** spec:445 cho "mặc định chỉ chạy S1–S4", nhưng S4 thuộc M5, còn bảng chế độ (spec:437) ghi chế độ đánh giá chạy "S1–S6". Bài tải hàng loạt là trường hợp riêng của chế độ đánh giá, chạy S1–S4 rồi S6 (suy luận: S6 vẫn cần để có mức đạt). Spec không nói thẳng S6 có chạy không.
- **K3. "Bài được tính" và bài tải hàng loạt.** spec:427 nói bài được tính là "bài nộp chế độ đánh giá mới nhất" của mỗi sinh viên, còn spec:446 nói bài tải hàng loạt chỉ dùng cho báo cáo lớp. Khi cùng một bài tập lớn có cả hai nguồn, spec không nói nguồn nào được tính (xem G7).
- **K4. Sanitizer thuộc M4 hay M5.** Bảng thang điểm đặt "sanitizer không báo rò rỉ" vào luật `static` (spec:400), mà `static` là của M5. Nhưng bằng chứng bộ nhớ đến từ S2 và S3 (spec:410-411) của M4, và tự kiểm tra đã hiện "báo cáo bộ nhớ" (spec:438). M5 chỉ đọc kết quả sanitizer, không chạy lại.

## 20. Đầu vào chỉ chủ đồ án cung cấp được

| Đầu vào | Dùng cho | Nguồn |
|---|---|---|
| Thời gian còn lại tới buổi bảo vệ | Quyết định cắt `review` ở M5 hay không | spec:555, :612 |
| Đề thật kèm quyền dùng, quyền công bố | Demo trên đề thật; chuẩn đầu ra của đề thật | spec:613; research:204 |
| Chuẩn đầu ra môn học chính thức (đề cương) | `Course.outcomes` thật; research ghi phải "đối chiếu với đề cương chính thức" | research:119; spec:613 |
| Testcase ẩn thật | Nhóm test `hidden` trên đề thật | spec:613; research:147 |
| Bài nộp đã chấm, hoặc giảng viên/trợ giảng chấm tay 20–30 bài | Tập đo đồng thuận (M6), demo màn duyệt | spec:613; plan:114 |
| Bài làm thật của sinh viên và sự đồng ý của họ; xác nhận "có quyền cho xử lý" với bài tải hàng loạt | `llmReviewAllowed`; quyền gửi code cho LLM | spec:445, :472 |
| Một giảng viên hoặc trợ giảng dùng thử màn duyệt | Khảo sát và phỏng vấn (M6) | plan:132 |
| Khoản chi nhỏ cho API LLM (nếu có) | Chạy S5 trên nhiều bài, chạy 3 lần lấy đa số | spec:615; plan:62 |
| Khoá Gemini, Groq và hạn mức free tier thật đã ghi ở M0; tài khoản Langfuse Cloud | S5, trace | m0plan:35; spec:158 |
| Máy có Docker cho `runner` (Docker Desktop của chủ repo dùng chung với dự án khác) | Chạy S2–S4 thật | spec:67; adr006:20 |
| Duyệt các quyết định ở mục 19 (G2–G7, G10, G11, G14, G16, K3) | Chốt kế hoạch | — |

**Làm và test được khi chưa có các đầu vào trên:**

- Đề mẫu `sample-ktlt-01` có sẵn mục Chuẩn đầu ra CĐR1–3 (`sample:7-13`). Từ đó tự khai `Course.outcomes` giả (ví dụ `L.O.1`–`L.O.3` theo dạng ở research:116) và ánh xạ `courseOutcomeCodes`.
- Lời giải tự viết cho đề mẫu, các biến thể có lỗi cài sẵn (M4 làm), và test ẩn tự viết theo khuôn zip `io` (`cases/<tên>/input*`, `expected`).
- Bài nộp giả cho tiêu chí `review` ở nhiều mức chất lượng, do nhóm tự viết. Bài tấn công có chỉ dẫn cài trong comment (plan:115).
- Zip cả lớp giả với tên thư mục kiểu `sinh-vien-01`, không tên thật hay MSSV thật (luật repo trong CLAUDE.md). Thêm một thư mục có chuỗi giống MSSV giả để test bộ lọc G15.
- LLM giả trả output có cấu trúc định sẵn, gồm cả trích dẫn `file:dòng` sai, để test việc loại nhận xét không có trích dẫn hợp lệ (spec:418).
- Giả lập Docker ở biên cho test của `runner` trong CI (spec:539); `runner` thật chạy tay trên máy có Docker.
- MongoDB cục bộ `mongodb-atlas-local` (spec:153) cho test tích hợp; GridFS chạy được trên đó.
- Test số liệu cho S6 bằng bảng tính tay: trung bình có trọng số, ngưỡng 0,5 và 0,6, tầng môn học.

## 21. Thư viện, dịch vụ, thuật toán, chỉ số M5 cần (chỉ tên; agent khác kiểm chứng)

Không mở URL nào trong lượt này. Mọi thông tin bên ngoài nhắc trong file này lấy từ spec, plan, research hoặc bản đồ M1, kèm nguồn họ dẫn, và **chưa kiểm chứng** trong lượt này.

- **Biên dịch và chạy:** GCC `g++` (`-std=c++17` theo đề mẫu, `sample:294`); image Docker ghim phiên bản; Docker Engine và SDK Python cho Docker (chưa kiểm chứng); AddressSanitizer, LeakSanitizer (M4 dùng ở S2, M5 đọc kết quả); Valgrind là phương án research nhắc (research:171).
- **Phân tích tĩnh (S4):** cppcheck; clang-tidy (kèm danh sách check); công cụ đo theo hàm, độ phức tạp vòng McCabe. Spec không nêu tên công cụ đo; ứng viên cần kiểm chứng, ví dụ `lizard` (chưa kiểm chứng).
- **LLM (S5):** Gemini (chính), model mở trên Groq (dự phòng) (spec:150); Pydantic cho output có cấu trúc (spec:149). Hạn mức free tier: lấy từ ghi chép thật của M0 (m0plan:35); spec cảnh báo hạn mức ngày thấp và Gemini free dùng dữ liệu gửi lên (spec:66).
- **Quan sát:** Langfuse Cloud, gói miễn phí (spec:158).
- **Lưu trữ và hàng đợi:** MongoDB và GridFS (NestJS: `mongodb` GridFSBucket theo m1be:154; Python: driver MongoDB có GridFS); collection `Job` tự viết (adr004). Atlas free 0,5 GB (spec:65).
- **Xử lý zip:** đọc zip test (`io`/`driver`) và zip cả lớp, có giới hạn dung lượng sau giải nén. Phía Python có `zipfile` thư viện chuẩn; phía Node cần chọn thư viện nếu NestJS tách zip cả lớp (chưa kiểm chứng). Upload qua multer, đã có trong backend (m1be:4).
- **Băm:** SHA-256 cho `files[].sha256` (spec:182).
- **Giao diện:** antd cho dashboard và màn duyệt; TanStack Query v5; shadcn/ui cho trang sinh viên (CLAUDE.md).
- **Test:** jest, supertest (backend); pytest, ruff (`ai/`); Vitest, Playwright (frontend, spec:160).
- **Thuật toán tính điểm:** tỉ lệ case đạt; tỉ lệ luật đạt; mức/mức cao nhất; trung bình có trọng số; trung bình không trọng số cho tầng môn học; so ngưỡng (spec:395-426).
- **Kiểm trích dẫn:** kiểm `file:dòng` tồn tại trong tập file nộp (spec:418).
- **Chỉ số (M6 tính, M5 cung cấp dữ liệu):** precision và recall theo loại lỗi; weighted Cohen's kappa; độ lệch trung bình; tỉ lệ trích dẫn code hợp lệ; tỉ lệ nhận xét sai; tỉ lệ injection làm đổi mức; khoảng tin cậy bootstrap 95% (plan:103, :121-127); đa số 3 lần chạy (plan:62).
- **Khung tham chiếu:** ABET (ngưỡng 60–70% do spec:425 nêu; ABET Criterion 4 do research:169 nêu); Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 (spec:472). Cả hai chưa kiểm chứng trong lượt này.
