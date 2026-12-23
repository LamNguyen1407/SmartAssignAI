# M4 Tự kiểm tra trước khi nộp: bản đồ yêu cầu

> **Ghi chú nghiên cứu (2026-12-11), không phải chỉ dẫn thực thi.** Số dòng của spec và code theo commit lúc soạn, có thể lệch HEAD. Khác nhau thì [chỉ mục M4](../../2026-12-11-m4-index.md) và hợp đồng thắng. Mọi chỗ viết "hỏi chủ repo" đã được trả lời ở mục quyết định của chỉ mục.

Ngày soạn: 2026-12-11. Đọc trên worktree `m0-foundation`, HEAD `0ac27e5`. File này chỉ đọc tài liệu và code. Không sửa file nào được git theo dõi và không chạy lệnh docker nào.

**Viết tắt nguồn** (số sau dấu `:` là số dòng):

- `spec` = `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md`. Đây là bản thiết kế đã duyệt và là căn cứ ràng buộc.
- `plan` = `docs/eval/plan.md`
- `adr001` … `adr007` = `docs/adr/00x-*.md`
- `research` = `docs/discovery/02-research.md`
- `m0plan` = `docs/superpowers/plans/2026-12-11-m0-foundation.md`
- `m1req`, `m1be`, `m1fe`, `m1tech` = `docs/superpowers/plans/2026-12-11-m1-research/maps/{m1-requirements,backend,frontend,tech}.md`
- `sample` = `ai/evaluation/fixtures/sample-spec/spec.md`, tức đề mẫu `sample-ktlt-01`

**Nhãn:**

- `[M4]`: M4 phải giao.
- `[M4-partial]`: M4 giao một phần, phần nào được ghi rõ.
- `[later: Mx]`: thuộc mốc sau, nhưng M4 không được làm gì chặn nó.
- `[unassigned]`: spec yêu cầu nhưng không gán cho mốc nào.
- "(suy luận)": cách gán mốc do tôi suy ra, spec không nói thẳng.

---

## 1. Phạm vi và tiêu chí "xong khi" (spec mục 17)

- **M4-R1 [M4] Phạm vi.** Nguyên văn spec:549: "`runner`, sandbox, S1–S3 với test công khai, giao diện tự kiểm tra". Cỡ: "vừa".
- **M4-R2 [M4] Xong khi (1).** "Bộ bài mẫu có lỗi cài sẵn được bắt đúng" (spec:549).
  - Bộ bài này được định nghĩa ở plan:113: "Nhóm viết lời giải cho một đề công khai, rồi tạo các biến thể mỗi cái mang lỗi biết trước: include cấm, cú pháp cấm, lỗi biên dịch, sai output ở một nhóm test, rò rỉ bộ nhớ, vượt thời gian".
  - Chỉ số ở plan:121: "Bắt lỗi tất định | Precision và recall theo từng loại lỗi cài sẵn".
  - Mục tiêu G4 ở spec:34: "Sinh viên tự kiểm tra bài trước khi nộp (quy định, biên dịch, test mẫu, rò rỉ bộ nhớ) | Chạy đúng trên bộ bài mẫu có lỗi biết trước".
  - Cả sáu loại lỗi đều bắt được bằng S1–S3: include cấm và cú pháp cấm ở S1, lỗi biên dịch ở S2, rò rỉ ở lần biên dịch sanitizer của S2 hoặc ở S3, sai output và vượt thời gian ở S3. Xem thêm K7.
- **M4-R3 [M4] Xong khi (2).** "test thoát sandbox cơ bản không lọt" (spec:549).
  - Bộ bài tấn công ở plan:115: "chương trình phá sandbox: tạo tiến trình vô hạn, lặp vô hạn, cấp phát vô hạn, đọc file ngoài thư mục, mở kết nối mạng, in output khổng lồ".
  - Chỉ số ở plan:127: "Sandbox | Số chương trình phá hoại bị chặn trên tổng số".
  - Nửa đầu của dòng plan:115 ("Bài chứa chỉ dẫn cài trong comment") và chỉ số "Chống injection" (plan:126) dành cho LLM, nên thuộc **[later: M5]**.
- **M4-R4 [M4] Test.** "Mỗi tiêu chí hoàn thành của mốc có ít nhất một test. Test đi qua giao diện công khai (route HTTP, sự kiện SSE, kết quả job); chỉ giả lập ở biên ngoài (nhà cung cấp LLM, embedding, Docker)" (spec:539). R3 chỉ có nghĩa khi chạy với Docker thật, xem K1.
- **M4-R5 [M4] Quy trình.** Đi đủ chuỗi superpowers (spec:526-537). Kế hoạch đặt tên `docs/superpowers/plans/<ngày>-<mốc>.md` (spec:531).
- **M4-R6 [M4] Không cắt được, có thứ tự.**
  - Bản tối thiểu có M4: "Bản tối thiểu vẫn bảo vệ được: M0, M1, guardrail của M2, M4, M5 không có `review`, và báo cáo lớp của M6" (spec:555).
  - Thứ tự: "Sau M1: một người đi M2 → M3, người kia đi M4 → M5" (spec:553). M4 vì vậy chạy song song với M2.

## 2. Kiến trúc và tiến trình `runner` (spec mục 5, ADR 001/002/004/006)

- **M4-R7 [M4-partial] Tiến trình `runner`.**
  - Sơ đồ ở spec:110-112: "runner (máy có Docker) … biên dịch và chạy C++ của sinh viên trong container dùng một lần, phân tích tĩnh".
  - spec:115: "`ai-api`, `ai-worker`, `runner` là ba tiến trình từ cùng một codebase `ai/`". Bố cục `ai/` có `runner` (spec:138). `ai/` gánh "chạy sandbox" (spec:129).
  - M4 giao biên dịch và chạy test. Phần "phân tích tĩnh" là S4, thuộc **[later: M5]** (spec:550).
  - M1 đã ghi `runner` là việc của M4 (m1req:38-40).
- **M4-R8 [M4] Luật 4.** "Code của sinh viên chỉ chạy trong `runner`, không bao giờ trong `api`, `ai-api` hay `ai-worker`" (spec:122; adr001:23).
- **M4-R9 [M4] Luật 3 và ngoại lệ GridFS.**
  - spec:121: "Ngoại lệ duy nhất: `runner` và `ai-worker` đọc file từ GridFS do NestJS ghi" (adr002:14).
  - NestJS là nơi duy nhất ghi "bài nộp, bản đánh giá" (adr002:11). AI service là nơi duy nhất ghi `Job` (adr002:12).
- **M4-R10 [M4] Hàng đợi job.** spec:154 ghi "`runner` chỉ cần kết nối đi ra tới MongoDB nên đặt được trên laptop hoặc VM khác". ADR 004 bổ sung:
  - Nhận job bằng cập nhật nguyên tử, có hạn giữ. "quá số lần thử thì chuyển `failed` kèm lỗi" (adr004:12).
  - "Mỗi bước của job phải chạy lại được mà không sinh dữ liệu trùng" (adr004:13).
  - "`ai-worker` nhận các bước không chạy code (nạp tài liệu, LLM đọc code, tổng hợp). `runner` nhận các bước biên dịch, chạy test, phân tích tĩnh" (adr004:14).
  - "Độ trễ nhận job bằng chu kỳ polling; chấp nhận được với quy mô đồ án" (adr004:21).
- **M4-R11 [M4] Cần máy có Docker.** "Chạy code C++ của sinh viên cần máy có Docker; không chạy được trên host miễn phí kiểu Render" (spec:67; adr004:7; research:198).
- **M4-R12 [M4-partial] Compose.**
  - adr006:11: "Một file compose dựng mọi thứ: reverse proxy, `web`, `api`, `ai-api`, `ai-worker`, `runner`, và MongoDB cục bộ cho dev".
  - M4 thêm `runner` vào compose dev. Compose dev hiện chỉ có `mongo` và `embed` (`deploy/compose.dev.yml:5-29`; thư mục `deploy/` còn chưa được git theo dõi vì M0 đang làm).
  - VM, Caddy và deploy là **[later: M6]** (spec:551; spec:521).

## 3. Sandbox (spec mục 12.3)

- **M4-R13 [M4] Ràng buộc container.** Nguyên văn spec:476: "Mỗi lần biên dịch hoặc chạy là một container mới: không mạng, hệ file chỉ đọc cộng một thư mục tạm, bỏ hết capability, cấm leo quyền, giới hạn CPU, bộ nhớ, số tiến trình, kích thước output và thời gian thực; chạy bằng user không phải root; image ghim phiên bản." Mỗi mục dưới đây cần ít nhất một test:
  1. container mới cho mỗi lần biên dịch hoặc chạy;
  2. không mạng;
  3. hệ file gốc chỉ đọc, cộng một thư mục tạm;
  4. bỏ hết capability;
  5. cấm leo quyền;
  6. giới hạn CPU;
  7. giới hạn bộ nhớ;
  8. giới hạn số tiến trình;
  9. giới hạn kích thước output;
  10. giới hạn thời gian thực;
  11. user không phải root;
  12. image ghim phiên bản.
- **M4-R14 [M4] Quyền của `runner`.**
  - spec:476: "`runner` cần quyền điều khiển Docker nên được coi là phần nhạy cảm nhất: tài khoản MongoDB của nó chỉ đọc GridFS và đọc/ghi `Job`. Khuyến nghị đặt `runner` trên máy riêng khi có thể."
  - adr006:20: "`runner` nằm cùng máy với phần còn lại trong cấu hình này: thoát sandbox là mất cả máy".
- **M4-R15 [M4] Công nghệ.** "Container Docker dùng một lần, khoá mạng và tài nguyên (mục 12.3) | Piston; gVisor để gia cố | Judge0 từng có lỗ hổng thoát sandbox" (spec:157; research:193-195). gVisor là tuỳ chọn gia cố.
- **M4-R16 [M4] Giới hạn là cấu hình.** "Ngưỡng cụ thể: … quota mỗi ngày, giới hạn sandbox. Mỗi ngưỡng là một giá trị cấu hình có mặc định, chỉnh theo số đo" (spec:624). Đề mẫu ghi "Mỗi test có giới hạn thời gian 1 giây" (sample:327).
- **M4-R17 [M4] Rủi ro và luận văn.** "Thoát sandbox | Container khoá chặt, `runner` tách riêng và ít quyền, ưu tiên máy riêng; ghi rõ giới hạn trong luận văn" (spec:566).

## 4. Pipeline S1–S3 (spec mục 11.1, 11.2)

- **M4-R18 [M4] S1 kiểm tra quy định, chạy ở `runner`.**
  - Nguyên văn spec:409: "Đủ file phải nộp; chỉ include đúng file cho phép; không có mẫu bị cấm; kích thước hợp lệ. Không chạy code".
  - Đầu vào lấy từ `Assignment`: `submitFiles[]`, `rules {allowedIncludes[], bannedPatterns[]}` (spec:174).
  - Spec để người lập kế hoạch chọn regex hay cây cú pháp (spec:625).
- **M4-R19 [M4] S2 biên dịch, chạy ở `runner` trong sandbox.**
  - Nguyên văn spec:410: "Đúng lệnh biên dịch của đề với file khung; thêm một lần biên dịch có sanitizer để lấy bằng chứng bộ nhớ".
  - Lệnh lấy từ `Assignment.compileCommand` (spec:174). File khung lấy từ `initial.zip` (spec:265), lưu dưới `DocumentFile.kind = starter` (spec:175).
- **M4-R20 [M4] S3 chạy test, ở `runner` trong sandbox.** Nguyên văn spec:411: "Từng testcase có giới hạn thời gian và bộ nhớ; ghi đạt/không đạt, báo cáo rò rỉ".
- **M4-R21 [M4] Định nghĩa case đạt.**
  - spec:393: "So sánh output: `exact` (từng byte) hoặc `trim` (bỏ khoảng trắng cuối dòng và dòng trống cuối file). Một case đạt khi output khớp, chương trình thoát bình thường, và không vượt giới hạn thời gian, bộ nhớ."
  - Xem G4, G6, G7.
- **M4-R22 [M4] Hai dạng nhóm test** (spec:388-391; quyết định số 11 ở spec:586):
  - `io`: zip chứa "`cases/<tên>/input*` và `cases/<tên>/expected`". Cách chạy: "Biên dịch một lần bằng lệnh của đề; mỗi case chạy chương trình với input, so stdout với `expected`".
  - `driver`: zip chứa "`src/` chứa file nguồn của driver thay cho `main.cpp`, và `cases/<tên>/expected`; tên case được truyền cho driver qua tham số dòng lệnh". Cách chạy: "Biên dịch một lần bằng `compileCommand` của nhóm; mỗi case chạy driver với tên case, so stdout với `expected`".
  - (suy luận) M4 làm cả hai dạng, vì hàng M4 không giới hạn dạng. Đề mẫu hiện chỉ hợp với `io`, xem G16.
- **M4-R23 [M4] Idempotent.** "Job idempotent theo `submissionId`; cùng nội dung file (`sha256`) nộp lại thì trả kết quả cũ" (spec:429). `POST /v1/assessments` cũng idempotent theo `submissionId` (spec:216). Xem G12.
- **M4-R24 [M4] Không LLM.**
  - "Tự kiểm tra trước khi nộp không dùng LLM" (quyết định số 12, spec:587).
  - "S1–S3, **không có LLM**" (spec:437).
  - "Tự kiểm tra chỉ trả kết quả tất định nên không vướng luật 'nhận xét của LLM phải được giảng viên duyệt'" (spec:441).
- **M4-R25 [later: M5]** S4 phân tích tĩnh, S5 đọc code, S6 tổng hợp (spec:412-414). Thang điểm tiêu chí (spec:397-403).

## 5. Chế độ tự kiểm tra (spec mục 11.3)

- **M4-R26 [M4] Bảng spec:433-439, cột "Tự kiểm tra trước khi nộp":**
  - Ai khởi tạo: "Sinh viên".
  - Test dùng: "Chỉ `public`".
  - Bước chạy: "S1–S3, **không có LLM**".
  - Ai thấy kết quả: "Sinh viên, ngay: quy định vi phạm, lỗi biên dịch, test công khai đạt hay không, báo cáo bộ nhớ".
  - Giới hạn: "Quota mỗi ngày".
- **M4-R27 [M4]** "Chế độ tự kiểm tra trước khi nộp dùng lại các bước tất định, chỉ với test công khai" (adr005:23).
- **M4-R28 [M4]** "Sinh viên muốn hiểu một lỗi thì bấm để mang thông báo lỗi sang chatbot" (spec:441). Nút này dùng trang chat của M1. Spec không nêu route hay cách điền sẵn câu hỏi.
- **M4-R29 [M4]** "Bài tự kiểm tra không bao giờ được tính" (spec:427). Kết quả tự kiểm tra không đi vào báo cáo của M5/M6. Đây cũng không phải điểm: "Công cụ đo chuẩn đầu ra, không ra điểm tổng kết" (spec:40).
- **M4-R30 [M4-partial] Quota.**
  - M4 cần quota tự kiểm tra mỗi ngày (spec:439), giá trị là cấu hình (spec:624).
  - Cơ chế quota ở NestJS được xếp vào M2 (spec:547; spec:365; m1req:273), do người kia làm song song. Xem G13.

## 6. Mô hình dữ liệu (spec mục 6)

- **M4-R31 [M4] Luật chung.** "Mọi thay đổi trên model cũ là **thêm field tuỳ chọn**" (spec:166). "thay đổi API và schema theo kiểu thêm vào" (spec:64).
- **M4-R32 [M4-partial] `Submission` (mới, NestJS ghi).** Field ở spec:182: `assignmentId`, `studentRef` (mã ngẫu nhiên), `studentLabel` (chỉ giảng viên thấy), `source` (`student`/`bulk`), `llmReviewAllowed`, `uploadedBy`, `files[{name, storageId, sha256}]`, `mode` (`self_check`/`assessment`), `jobId`, `status`.
  - M4 ghi: `assignmentId`, `studentRef`, `source = student`, `uploadedBy`, `files[]`, `mode = self_check`, `jobId`, `status`.
  - **[later: M5]**: `studentLabel`, `source = bulk`, `llmReviewAllowed`, `mode = assessment`.
  - (suy luận) Nên khai schema đủ field ngay ở M4 để M5 không phải migrate, theo cách M1 làm với `Assignment` (m1be:130).
  - Spec không liệt kê giá trị của `status` (G3). Không có field nào chứa kết quả tự kiểm tra (G2).
- **M4-R33 [M4-partial] `TestGroup` (mới).** Field ở spec:181: `assignmentId`, `name`, `visibility` (`public`/`hidden`), `kind` (`io`/`driver`), `compileCommand` ("mặc định lấy của bài tập lớn"), `compare` (`exact`/`trim`), `storageId` (zip, định dạng ở mục 11.1).
  - M4 dùng `visibility = public`.
  - Nhóm `hidden` thuộc **[later: M5]** ("test ẩn", spec:550). Enum vẫn phải có `hidden` ngay từ đầu.
- **M4-R34 [M4-partial] Field của `Assignment` mà M4 dùng:** `compileCommand`, `submitFiles[]`, `rules {allowedIncludes[], bannedPatterns[]}` (spec:174).
  - M1 đề xuất khai các field này là tuỳ chọn (m1be:130), và ghi chúng "chỉ được dùng ở M4/M5" (m1req:96-98, :172-174).
  - `outcomes`, `outcomeThreshold` thuộc **[later: M5]**.
- **M4-R35 [M4] File khung.**
  - `DocumentFile.kind = starter` (spec:175). `initial.zip` được tải lên ở bước 1 của luồng nạp (spec:265).
  - File này chỉ được lưu, không được index (spec:299; adr007:15; spec:50).
  - S2 cần nó: "với file khung" (spec:410). Xem K3.
- **M4-R36 [M4-partial] `Job` (AI service ghi).**
  - Field ở spec:195: `type` (`ingestion`/`assessment`), `stage`, `status`, `payload`, `result`, `attempts`, `lockedUntil`, `idempotencyKey`, `error`.
  - M4 là mốc đầu tiên dùng `type = assessment` (m1req:122, :367). Xem G1 và G3.
- **M4-R37 [later: M5]** `Criterion` (spec:180), `Assessment` (spec:183), `Course.outcomes` (spec:173), ba tầng chuẩn đầu ra (spec:187).

## 7. Hợp đồng nội bộ của AI service (spec mục 7.1)

- **M4-R38 [M4] `POST /v1/assessments`.**
  - "Nhận job đánh giá một bài nộp, trả `202 {jobId}`", idempotent theo `submissionId` (spec:216).
  - Payload, theo spec:242: "Payload của `assessments` mang theo **bản chụp** cấu hình bài tập lớn (lệnh biên dịch, file phải nộp, quy định, tiêu chí, danh sách nhóm test) để AI service không phải đọc collection của NestJS" (adr002:13).
  - Ở M4 bản chụp chỉ có nhóm `public`; phần tiêu chí để rỗng hoặc bỏ (suy luận).
- **M4-R39 [M4] Lấy kết quả.**
  - Route: `GET /v1/jobs/{jobId}`, `POST /v1/jobs/query` (spec:217). M1 đã giao hai route này (m1req:132).
  - M4 mở rộng `result` cho S1–S3.
- **M4-R40 [M4] Header và mạng.**
  - "Mọi request: `Authorization: Bearer <token dịch vụ>`, `X-Request-Id`. Tiền tố `/v1`" (spec:209).
  - "`ai-api` chỉ nghe trong mạng nội bộ của compose và đòi token dịch vụ" (spec:464).
- **M4-R41 [M4] Kéo kết quả, không cron.** spec:244: "khi client hỏi trạng thái một tài liệu hoặc bài nộp chưa xong, NestJS hỏi AI service rồi lưu kết quả. Không có cron" (adr002:15, :21).
- **M4-R42 [M4] Hợp đồng ổn định.**
  - adr004:22: "hợp đồng `POST → 202 {jobId}` và `GET /jobs/{id}` không đổi".
  - "phải có test hợp đồng trong CI" (adr001:20).

## 8. API công khai của NestJS (spec mục 7.2)

- **M4-R43 [M4-partial] Route bài nộp.**
  - `POST /assignments/:id/submissions` "(tự kiểm tra hoặc nộp để đánh giá)" và `GET /submissions/:id`. Người gọi được: "Sinh viên với bài của chính mình; giảng viên" (spec:256).
  - M4 làm `mode = self_check`. `assessment` thuộc **[later: M5]**.
- **M4-R44 [M4-partial] Route nhóm test.**
  - `/test-groups` cho "Giảng viên của bài tập lớn đó, admin" (spec:254).
  - M4 làm CRUD nhóm `public` kèm tải zip. `hidden` thuộc **[later: M5]**.
- **M4-R45 [M4-partial]** `/assignments` (ghi) cho `compileCommand`, `submitFiles`, `rules` (spec:254). Route do M1 dựng (m1req:155).
- **M4-R46 [M4] Guard.**
  - "Mọi route mới có guard; quyền theo vai trò **và** theo quan hệ (chủ phiên chat, giảng viên của bài tập lớn)" (spec:463).
  - Mẫu kiểm tra quan hệ chủ sở hữu: `checkChatSessionOwner` (`backend/src/modules/chat/chat.service.ts:255`). M1 dự định thêm `assertLecturerOf` (m1be:142).
  - Vai trò: `user`, `admin`, `lecture` (`backend/src/model/schemas/user.schema.ts:11-13`).
- **M4-R47 [M4] Giới hạn body.**
  - "Giới hạn body mặc định hạ xuống; chỉ route tải file mới nhận body lớn" (spec:465).
  - Hiện là `50mb` toàn cục (`backend/src/main.ts:15-16`).
  - Route nộp bài và route tải zip nhóm test là route tải file, cần `limits` riêng của multer (m1be:153).
- **M4-R48 [M4]** "DTO chi tiết để người lập kế hoạch viết" (spec:261).
- **M4-R49 [later: M5/M6]** `/assessments/:id` (spec:257). `/assignments/:id/reports/outcomes`, `/reports/questions` (spec:258).

## 9. Frontend

- **M4-R50 [M4] Giao diện tự kiểm tra cho sinh viên** (spec:549).
  - Sinh viên chọn bài tập lớn, tải các file trong `submitFiles`, rồi chờ kết quả bằng polling (spec:244).
  - Màn kết quả hiện đúng các mục ở R26 và có nút mang lỗi sang chatbot (R28).
  - Trang người dùng dùng shadcn/ui (`CLAUDE.md:6`). Code theo skill `frontend-best-practices` (`CLAUDE.md:28`).
- **M4-R51 [M4] (suy luận) Màn giảng viên trên dashboard antd** (`CLAUDE.md:6`). Căn cứ: spec:254, spec:379-383 ("Giảng viên khai báo gì … Nhóm testcase: `public` (sinh viên thấy) và `hidden` (chỉ giảng viên)").
  - Giảng viên sửa `compileCommand`, `submitFiles`, `rules`.
  - Giảng viên quản lý nhóm test `public`.
  - Giảng viên tải `initial.zip`, nếu M1 chưa làm.
  - Đặt dưới route dashboard bài tập lớn mà M1 đề xuất (m1fe:115).
- **M4-R52 [M4-partial] Công cụ test frontend.** Vitest và Playwright cho "3 luồng chính" (spec:160; quyết định số 10 ở spec:585). Spec chưa nêu tên ba luồng (m1req:420). Luồng tự kiểm tra là ứng viên (suy luận).

## 10. Bảo mật, quyền riêng tư, liêm chính

- **M4-R53 [M4] Điều kiện thất bại.**
  - spec:58: "Testcase ẩn tới tay sinh viên hoặc vào prompt; tên hoặc mã số sinh viên rời khỏi hệ thống (vào prompt, log, trace, file xuất)".
  - Payload tự kiểm tra không được chứa nhóm `hidden` (spec:436).
- **M4-R54 [M4] Danh tính.**
  - `studentRef` là "mã ngẫu nhiên" (spec:182).
  - Quy định ở mục tải hàng loạt: "chỉ `studentRef` đi sang AI service, vào log, trace và file xuất" (spec:444).
  - (suy luận) Luật này áp dụng cả cho bài sinh viên tự nộp, theo spec:58 và spec:471 ("Prompt và trace chỉ mang mã giả danh của người dùng").
- **M4-R55 [M4] Dữ liệu test.**
  - "Không đưa tên, mã số sinh viên, bài làm thật của sinh viên vào tài liệu, test fixture hay prompt mẫu" (`CLAUDE.md:33`).
  - "test ẩn và bài làm thật nằm trong một thư mục bị git bỏ qua, kèm một file kê khai" (spec:515).
- **M4-R56 [M4] Liêm chính.**
  - "Không có tính năng phát hiện bài do AI viết, không tự kết luận đạo văn" (spec:482; spec:41).
  - "Chỉ hỗ trợ C++" (spec:581; spec:42).
- **M4-R57 [M4, điều kiện tiên quyết]** "S9 (đăng ký tự chọn được vai trò) phải đóng trước khi bất kỳ quyền 'chỉ giảng viên' nào … có nghĩa" (spec:462). Đã sửa ở `161fea0` (m1be:30).

## 11. Quan sát, CI, dữ liệu test

- **M4-R58 [M4]** "Một `requestId` đi suốt từ NestJS sang AI service, có trong mọi dòng log (JSON) và trong trace" (spec:496). (suy luận) Với job, `requestId` đi từ NestJS sang `ai-api`, vào `Job`, rồi tới log của `runner`.
- **M4-R59 [M4]** "Mỗi service có `/health`" (spec:499). `runner` không có kết nối vào (adr004:15), xem G14.
- **M4-R60 [unassigned, đề xuất M4 bổ sung]** "Trang quản trị hiển thị số job đang chờ, đang chạy, lỗi" (spec:498). M1 đề xuất làm ở M1 (m1req:313). Nếu M1 đã làm thì M4 chỉ thêm job tự kiểm tra.
- **M4-R61 [M4] CI.**
  - Mỗi PR: backend, frontend, ai (ruff, pytest), integration "dựng compose với MongoDB cục bộ và **model giả**" (spec:506-511).
  - Test cần Docker thì gắn marker và bỏ qua khi không có Docker (m1tech:175). R3 vẫn cần chạy với Docker thật ở đâu đó (K1).
  - `.github/workflows/ci.yml` chưa có trong worktree. M0 Task 6 sẽ tạo nó (m0plan:282-300).
- **M4-R62 [M4] Đề mẫu đầy đủ.**
  - spec:515: "Nhóm tự viết một **đề mẫu** ngắn theo đúng khuôn đề của trường (mục, ví dụ, quy định, bộ khởi đầu, test, vài lời giải mẫu có lỗi cài sẵn) và commit nó vào repo."
  - M0 mới giao `sample.md`: `git ls-files ai` chỉ có `spec.md` và `README.md` trong `ai/evaluation/fixtures/sample-spec/`.
  - Các file bộ khởi đầu mà đề mô tả (sample:216-224) chưa tồn tại: `main.cpp`, `charging.h` (nội dung ở sample:230-257), `charging.cpp` bản khung, `sessions.txt`, `expected_output.txt`.
  - Vì vậy M4 phải tự viết thêm:
    - bộ khởi đầu ở trên;
    - lời giải đúng;
    - các biến thể lỗi;
    - bài tấn công;
    - zip nhóm test `public`.
  - Dữ kiện đề mẫu mà M4 phải khớp:
    - lệnh biên dịch `g++ -std=c++17 -Wall -Wextra -O2 -o charging main.cpp charging.cpp` (sample:294);
    - danh sách include (sample:301);
    - chỉ nộp `charging.cpp`, không có `main` (sample:287);
    - `main` nhận đường dẫn tệp ở `argv[1]`, thoát mã 1 hoặc 2 khi lỗi (sample:262-264);
    - 1 giây mỗi test (sample:327).
- **M4-R63 [M4] Verify.**
  - backend: `npx eslint "{src,apps,libs,test}/**/*.ts"`, `npm test`, `npm run build` (`CLAUDE.md:25`).
  - ai: `ruff check`, `ruff format --check`, `pytest` (`CLAUDE.md:27`).
  - frontend: `npx tsc --noEmit`, `npm run build`.

## 12. Đánh giá giai đoạn 2 thuộc về M4

- **M4-R64 [M4-partial] Đo bằng một lệnh.**
  - M4 cần một lệnh chạy lại phép đo: "một lệnh chạy lại bộ đánh giá" (G7, spec:36).
  - Chỉ số: "Bắt lỗi tất định" (plan:121) và "Sandbox" (plan:127).
  - Commit số liệu giai đoạn 2 vào `docs/eval/results/<ngày>-<nhánh>/` (plan:104) là tiêu chí xong của M6: "Số liệu giai đoạn 2 đã commit" (spec:551).
- **M4-R65 [later: M5/M6]**
  - Bài đo đồng thuận (plan:114).
  - Kappa và độ lệch (plan:122-123).
  - Chống injection (plan:126).
  - RQ4 phần đồng thuận (plan:14).
  - Khảo sát người dùng (plan:131-133).

---

## 13. M4 dùng gì từ mốc trước

**Từ M0**

- Vá P0, gồm S9 (spec:462; m1be:27-34).
- Dự án Python `ai/`: `requires-python = ">=3.12"`, ruff `line-length = 100` (`ai/pyproject.toml:8`, `:22`).
- Compose dev với `mongodb/mongodb-atlas-local:8.0.4` (`deploy/compose.dev.yml:7`).
- CI ba job (m0plan:282-300).
- Đề mẫu `sample.md`: lệnh biên dịch, include, quy định nộp, mô tả bộ khởi đầu (xem R62).

**Từ M1** (theo m1req và m1be; phải đối chiếu lại với code M1 thật khi lập kế hoạch)

- Ở `ai/`:
  - app FastAPI `ai-api` có xác thực token dịch vụ và `X-Request-Id` (m1req:127);
  - module `Job`: nhận nguyên tử, `lockedUntil`, `attempts` (m1req:122; spec:154);
  - `GET /v1/jobs/{jobId}`, `POST /v1/jobs/query` (m1req:132);
  - log JSON có `requestId` (m1req:311).
- Ở NestJS:
  - `AiClientService`, ranh giới HTTP duy nhất tới `ai-api` (m1be:147);
  - `FileStorageService` trên GridFS (m1be:154);
  - helper `assertLecturerOf` (m1be:142);
  - mẫu kiểm tra định dạng và cỡ file, ánh xạ 413/415 (m1be:153).
- Model `Assignment` có sẵn `compileCommand`, `submitFiles`, `rules` dạng tuỳ chọn (m1be:130).
- Luồng nạp tài liệu:
  - tải `initial.zip` với `kind = starter` (spec:265; m1req:168; xem K3);
  - gợi ý "lệnh biên dịch, file phải nộp, quy định include" và bước giảng viên xác nhận vào `Assignment` (spec:270-271; m1req:172-176).
- Frontend:
  - service và bộ chọn bài tập lớn (m1fe:103, :112);
  - route dashboard bài tập lớn (m1fe:115);
  - trang chat, dùng cho nút "mang lỗi sang chatbot" (m1fe:95-103).
- Công cụ: Vitest, Playwright (m1req:64-66); job CI `integration` (m1req:317-323).

**Từ M2** (làm song song): cơ chế quota ở NestJS (spec:547; m1req:273). Xem G13.

**Từ M3:** không có phụ thuộc (suy luận).

## 14. Mốc sau dùng gì từ M4

**M5** (spec:550)

- Dùng lại `runner`, sandbox, S1–S3 cho chế độ đánh giá với `public` + `hidden` (spec:436-437).
- S4 chạy trong `runner` (spec:412; adr004:14).
- Dùng `Submission`, `TestGroup` và `POST /v1/assessments`, với bản chụp có thêm tiêu chí (spec:242).
- `stage` của `Job` chuyển từ `runner` sang `ai-worker` cho S5–S6 (spec:413-414; adr004:14). M4 phải đặt `stage` sao cho thêm bước sau được (suy luận).
- Kết quả S1–S3 là bằng chứng cho:
  - tiêu chí `tests`: "Số case đạt chia tổng số case" (spec:399);
  - tiêu chí `static`: "sanitizer không báo rò rỉ" (spec:400);
  - bước S5: "bằng chứng S1–S4" (spec:413). LLM chỉ thấy "nhóm X: 7/10 đạt" (spec:420).
- Tải bài hàng loạt (spec:443-446) và luật "bài nộp chế độ đánh giá mới nhất" (spec:427) dùng `Submission` của M4.
- Báo cáo cho sinh viên: "test nhóm nào đạt bao nhiêu, quy định nào vi phạm" (spec:454).

**M6** (spec:551)

- Commit số liệu "Bắt lỗi tất định" và "Sandbox".
- Deploy compose có `runner` trên VM (adr006:11-13; spec:521).
- Kịch bản demo.
- Báo cáo lớp: "với mỗi tiêu chí: tỉ lệ không đạt và lỗi lặp lại nhiều nhất" (spec:455). M4 vì vậy phải sinh mã lỗi ổn định (G3).

## 15. Việc spec để lại cho người lập kế hoạch M4

Từ spec mục 21:

1. "Phiên bản thư viện, DTO, tên route chi tiết, cấu trúc thư mục bên trong `ai/`" (spec:621; spec:162).
2. Ngưỡng: "quota mỗi ngày, giới hạn sandbox", mỗi ngưỡng là cấu hình có mặc định (spec:624).
3. "Kiểm tra mẫu bị cấm bằng regex hay bằng cây cú pháp" (spec:625).
4. "`ai-worker` chạy chung tiến trình với `ai-api` hay tách" (spec:626). M4 ít bị ảnh hưởng, vì `runner` vẫn là tiến trình riêng (spec:115).

Suy ra từ chỗ spec im lặng:

5. Image biên dịch: cờ sanitizer, phiên bản g++.
6. Cách `runner` gọi Docker: Docker SDK hay CLI; mount `docker.sock` hay đặt `runner` trên host.
7. Cách chuyển file thực thi từ container biên dịch sang container chạy, khi mỗi lần là "một container mới" với "hệ file chỉ đọc cộng một thư mục tạm" (spec:476).
8. Số sandbox chạy song song và chu kỳ polling (adr004:21).
9. Dạng giao diện màn tự kiểm tra. Spec chỉ để lại "dạng giao diện … màn hình duyệt" (spec:627) cho M5.

## 16. Chỗ spec chưa quy định (G) và mâu thuẫn (K) ảnh hưởng M4

**Thiếu**

- **G1 Kiểu job của tự kiểm tra.** `Job.type` chỉ có `ingestion`/`assessment` (spec:195). Còn `POST /v1/assessments` "đánh giá một bài nộp" (spec:216) không nói có nhận `mode` hay không. Phải chốt: dùng `assessment` kèm `mode` trong payload, hay thêm giá trị mới.
- **G2 Chỗ NestJS lưu kết quả tự kiểm tra.**
  - `Submission` không có field kết quả (spec:182).
  - `Assessment` có trạng thái `draft`/`reviewed`/`released` (spec:183), không hợp với kết quả sinh viên thấy "ngay" (spec:438).
  - Cần một field thêm ngoài bảng 6.1, ví dụ `Submission.checkResult`, và chủ đồ án phải duyệt. M1 cũng có đề xuất tương tự: `ingestJobId` (m1be:156).
- **G3 Tập giá trị chưa có.** `Submission.status` (spec:182). `Job.stage`/`Job.status` (spec:195; m1req:404-407). Mã lỗi của S1–S3, ví dụ: thiếu file, include cấm, mẫu cấm, quá cỡ, lỗi biên dịch, sai output, quá thời gian, quá bộ nhớ, lỗi khi chạy, rò rỉ, output quá dài. M6 cần các mã này ổn định (spec:455).
- **G4 Cách đưa input cho nhóm `io`.**
  - Spec:390 chỉ ghi "chạy chương trình với input". Không rõ input đi qua stdin hay tham số dòng lệnh, và `input*` có nghĩa là nhiều file hay không.
  - Đề mẫu đọc đường dẫn tệp ở `argv[1]` (sample:262), nên chạy kiểu stdin thì không test được.
  - Cần một quy ước hoặc một field, ví dụ `cases/<tên>/args`.
- **G5 Tên file thực thi.** Chỉ nằm trong chuỗi `compileCommand` (`-o charging`, sample:294). Model không có field cho nó.
- **G6 Mã thoát.**
  - "chương trình thoát bình thường" (spec:393) va với đề mẫu. Đề mẫu cố ý thoát mã 1 hoặc 2 (sample:262, :264), nên case kiểm tra "Cannot open file" sẽ không bao giờ đạt.
  - Cần `expectedExitCode`, hoặc định nghĩa "bình thường" là không chết vì signal.
- **G7 Sai số số thực.** Chỉ có `exact`/`trim` (spec:393). Đề mẫu cho `averageEnergy` lệch tới 0,001 (sample:328).
  - Không ảnh hưởng `io` qua `main`, vì `main` in 2 chữ số thập phân (sample:271).
  - Ảnh hưởng nhóm `driver` gọi thẳng hàm.
- **G8 Chỗ đặt giới hạn thời gian và bộ nhớ.** `TestGroup` không có field này (spec:181). spec:624 coi là cấu hình chung. Đề mẫu đặt 1 giây mỗi test (sample:327). Chưa rõ có ghi đè theo bài hay theo nhóm.
- **G9 Ngữ nghĩa lần biên dịch sanitizer.**
  - S2 biên dịch hai lần (spec:410), nhưng không nói bản nào dùng để quyết đạt/không đạt và bản nào để báo rò rỉ.
  - Chạy test bằng bản sanitizer thì rò rỉ làm mã thoát khác 0, tức thành "không đạt". Như vậy hai tín hiệu bị trộn.
  - Sanitizer còn làm chương trình chậm, nên giới hạn thời gian phải tính lại (chưa kiểm chứng).
- **G10 Cách chồng file khung và file nộp.**
  - Đề mẫu ghi "`main.cpp` và `charging.h` của bộ khởi đầu được dùng, bất kể sinh viên đã sửa" (sample:226). Spec không có luật chung.
  - Với `driver`, `src/` thay `main.cpp` (spec:391), nhưng không nói các file khung khác có giữ lại hay không.
- **G11 Độ trễ.**
  - "Mỗi lần biên dịch hoặc chạy là một container mới" (spec:476), nên nhóm N case tốn N + 2 container trở lên.
  - Spec không có mục tiêu độ trễ cho chữ "ngay" (spec:438).
- **G12 Khoá idempotent.**
  - "cùng nội dung file (`sha256`) nộp lại thì trả kết quả cũ" (spec:429) sẽ trả kết quả cũ cả khi giảng viên đã sửa test `public` hay `compileCommand`.
  - (suy luận) Khoá nên gồm cả mã băm của bản chụp cấu hình.
  - Spec cũng nêu hai khoá khác nhau: `submissionId` (spec:216) và `sha256` (spec:429).
- **G13 Quota.** Tự kiểm tra cần "Quota mỗi ngày" (spec:439). Cơ chế quota nằm ở M2 (spec:547), do người kia làm song song (spec:553). Phải chốt ai dựng phần dùng chung.
- **G14 `/health` của `runner`.** Spec đòi mỗi service có `/health` (spec:499). Nhưng `runner` chỉ có kết nối đi ra (adr004:15), và tài khoản DB của nó chỉ ghi `Job` (spec:476). Chưa rõ heartbeat nằm ở đâu.
- **G15 Sinh viên thấy gì của test công khai.** "`public` (sinh viên thấy)" (spec:383), nhưng spec:438 chỉ nói "test công khai đạt hay không". Không rõ có hiện expected/actual hay cho tải zip.
- **G16 Fixture cho `driver`.** Đề mẫu là KTLT, chạy qua `main` (sample:262), dù ghi "mỗi hàm có test riêng" (sample:38). Repo không có đề kiểu CTDL&GT. M4 phải tự viết fixture `driver`.
- **G17 Lưu giữ và xoá dữ liệu.**
  - Spec không nói file bài nộp, payload/kết quả `Job` và log biên dịch được giữ bao lâu.
  - `DELETE /me/data` (spec:259, :472) chưa gán mốc (m1req:163). Khi làm phải xoá cả `Submission`, file GridFS và `Job`.
  - Atlas free chỉ có 0,5 GB (spec:65).
- **G18 Cỡ log được lưu.** Sandbox có giới hạn "kích thước output" (spec:476), nhưng không có giới hạn cho stdout/stderr/log biên dịch lưu vào `Job.result` và NestJS.
- **G19 Tấn công lúc biên dịch.** plan:115 chỉ liệt kê tấn công lúc chạy. Biên dịch cũng chạy trong sandbox (spec:410). (suy luận) Nên thêm: `#include` file hệ thống hoặc `/dev/*`, template đệ quy làm nổ thời gian biên dịch, log lỗi khổng lồ.
- **G20 Song song.** Spec không nói số `runner`, số sandbox đồng thời, hay chu kỳ polling.
- **G21 Cách sinh `studentRef`.**
  - Spec chỉ ghi "mã ngẫu nhiên" (spec:182), không nói sinh mỗi lần nộp hay theo cặp sinh viên–bài.
  - M5 cần biết "bài nộp chế độ đánh giá mới nhất" của từng sinh viên (spec:427), nên cần nối ổn định, ví dụ qua `uploadedBy`.
  - Quan hệ với `userRef` của chat cũng chưa rõ (m1req:416).
- **G22 Giảng viên tự kiểm tra.** Route cho giảng viên gọi (spec:256), nhưng người khởi tạo tự kiểm tra là "Sinh viên" (spec:435).
- **G23 Kiểm tra zip.**
  - Kiểm tra cấu trúc zip nhóm test (`cases/<tên>/…`, `src/`) lúc tải lên.
  - Giải nén an toàn: zip slip, zip bomb. Spec chỉ có giới hạn giải nén cho DOCX (spec:297).
- **G24 Định dạng `allowedIncludes[]`.** Không rõ có dấu `<>` hay `""` không, và có phân biệt include hệ thống với `"charging.h"` không (sample:301).
- **G25 "Cú pháp cấm" trên đề mẫu.**
  - Đề mẫu không có luật cú pháp cấm kiểu "cấm mảng" hay "cấm `#define TESTING`" (research:146).
  - Luật gần nhất là "không được chứa hàm `main`" và "không được in ra màn hình" (sample:287). Vi phạm 5.1 là 0 điểm (sample:329).
  - Biến thể "cú pháp cấm" (plan:113) phải dựa vào luật `main`, hoặc thêm một luật vào đề mẫu. Nếu thêm luật thì phải tăng `specVersion` (`ai/evaluation/fixtures/sample-spec/README.md:7`).

**Mâu thuẫn hoặc lệch**

- **K1 Giả lập Docker và test thoát sandbox.** Spec:539 chỉ giả lập Docker ở biên ngoài. Nhưng "test thoát sandbox cơ bản không lọt" (spec:549) chỉ có nghĩa khi chạy với Docker thật. Cần hai tầng test: unit test với sandbox giả, integration test với Docker thật gắn marker. Docker Desktop của chủ đồ án dùng chung với dự án khác, xem O1.
- **K2 S1 chạy ở đâu.** Bảng spec:409 đặt S1 ở `runner`. adr004:14 chỉ liệt kê "biên dịch, chạy test, phân tích tĩnh" cho `runner`. Bản thiết kế thắng.
- **K3 Kiểm tra định dạng và `initial.zip`.**
  - Kiểm tra ở cửa vào chỉ nhận PDF/DOCX/MD/TXT, sai thì trả 415 (spec:295), và enum `format` không có `zip` (spec:175).
  - Nhưng `initial.zip` được tải lên (spec:265) với `kind = starter` (spec:175). M1 đã ghi điểm này (m1req:485).
  - M4 cần file khung để biên dịch, nên phải gỡ điểm này nếu M1 chưa gỡ.
- **K4 LeakSanitizer và "bỏ hết capability".** LeakSanitizer có thể cần ptrace trong container, nên có thể đụng với luật bỏ hết capability và với seccomp (spec:476). Phải kiểm bằng spike (chưa kiểm chứng). Phương án thay: Valgrind (research:171 nêu "ASan/Valgrind").
- **K5 Quyền thật của `runner`.**
  - Luật "chỉ đọc GridFS và đọc/ghi `Job`" (spec:476) cần role giới hạn theo collection trên Atlas free. Free tier có cho không thì chưa kiểm chứng.
  - Nếu `runner` chạy trong container và mount `docker.sock`, nó có quyền gần như root trên máy chủ Docker (chưa kiểm chứng). Điều đó làm yếu "ít quyền" (spec:566).
- **K6 Trạng thái ADR.** adr004:3, adr005:3, adr006:3 vẫn ghi "đề xuất", trong khi spec đã duyệt (spec:3). Khi xung đột thì spec thắng (m1req:479).
- **K7 Phạm vi bước đo.** plan:113 ghi bộ bài lỗi dùng "Đo các bước tất định S1–S4", nhưng M4 chỉ có S1–S3 (spec:549). S4 nằm ở M5 (spec:550). Sáu loại lỗi ở R2 đều bắt được bằng S1–S3, nên phần đo S4 thuộc M5.

## 17. Đầu vào chỉ chủ đồ án cung cấp được

- **O1 Máy chạy `runner`.**
  - Chạy trên laptop hay máy hoặc VM riêng, theo khuyến nghị ở spec:476 và câu hỏi mở 5 (spec:616).
  - Cho phép chạy container sandbox và kéo image trên Docker Desktop đang dùng chung với dự án khác.
  - Mức CPU/RAM được dùng.
- **O2 Duyệt field và tập giá trị ngoài bảng 6.1:** G2, G3, G4, G5, G6, G8.
- **O3 Duyệt giá trị mặc định:** quota tự kiểm tra mỗi ngày, các giới hạn sandbox (spec:624).
- **O4 Môi trường của máy chấm thật:** phiên bản g++, hệ điều hành. Research chỉ ghi "chấm trên Unix" (research:145). Thông tin này cần để ghim image cho sát, và phải hỏi giảng viên.
- **O5 Atlas:** tạo user DB giới hạn quyền cho `runner`. Việc này cần quyền quản trị project Atlas.
- **O6 GitHub:**
  - Bật job CI có Docker.
  - Xác nhận CI xanh trên PR. Repo merge bằng PR, và commit/push chỉ khi chủ repo yêu cầu (`CLAUDE.md:35`).
- **O7 Dữ liệu thật** (không bắt buộc cho M4):
  - Đề thật kèm test công khai và quyền dùng (câu hỏi mở 2, spec:613).
  - Bài làm thật của sinh viên không cần, và không được đưa vào fixture (`CLAUDE.md:33`).
- **O8 Người:** thành viên thứ hai kiểm tra chéo nhãn lỗi của từng biến thể, theo cách làm ở plan:42.
- **O9 Luận văn:** câu chữ về giới hạn của sandbox (spec:566).

**Làm và test được mà không cần các đầu vào trên**

- Bộ khởi đầu, zip nhóm test `public`, lời giải đúng, các biến thể lỗi, bài tấn công cho `sample-ktlt-01`. Tất cả tự viết (spec:515; spec:568).
- Một fixture `driver` tự viết.
- Một interface sandbox với bản giả, cho unit test của S1–S3 và của logic job.
- Integration test với Docker thật, gắn marker (m1tech:175).
- `ai-api` giả cho test NestJS (m1be:172).
- `fakeModel` cho Mongoose (m1be:109). Container atlas-local qua testcontainers (m1tech:174).
- Frontend với API giả.

## 18. Thư viện, dịch vụ, thuật toán, chỉ số M4 cần (chỉ tên; agent khác kiểm chứng)

- **Container:**
  - Docker Engine; Docker SDK for Python (`docker`) hoặc Docker CLI qua `subprocess`.
  - Tuỳ chọn chạy: `--network none`, `--read-only`, `--tmpfs`, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--pids-limit`, `--memory`/`--memory-swap`, `--cpus`, `--ulimit` (fsize, nproc, nofile), `--user`.
  - Seccomp profile mặc định; cgroups v2; ghim image bằng digest.
  - Docker-out-of-Docker (mount `docker.sock`) so với Docker-in-Docker.
- **Gia cố và phương án thay:** gVisor (`runsc`), Piston/isolate, Judge0 và CVE-2024-28185 (tham chiếu, đã loại).
- **Biên dịch và bộ nhớ:**
  - Image chính thức `gcc` hoặc Debian/Ubuntu kèm `g++`; GCC `-std=c++17`.
  - AddressSanitizer, LeakSanitizer, UndefinedBehaviorSanitizer (`-fsanitize=address,undefined`), `ASAN_OPTIONS`/`LSAN_OPTIONS`.
  - Valgrind memcheck; GNU coreutils `timeout`.
- **S1:** regex, tree-sitter + tree-sitter-cpp, hoặc libclang (`clang.cindex`).
- **Python:**
  - FastAPI, Pydantic v2, PyMongo (API async) / `gridfs` / `AsyncGridFSBucket`.
  - Thư viện chuẩn: `zipfile`, `hashlib` (sha256), `shlex`, `asyncio.subprocess`.
  - pytest (marker), testcontainers-python (`MongoDBAtlasLocalContainer`, `DockerContainer`), httpx, ruff.
- **NestJS:** multer `limits`, `@nestjs/mongoose` + `GridFSBucket`, `@nestjs/throttler` (nếu làm quota), jest, supertest.
- **Frontend:** Next.js 15, TanStack Query v5 (`refetchInterval`), shadcn/ui, antd `Upload`, Vitest, Playwright.
- **Hạ tầng:**
  - MongoDB Atlas custom database role / quyền theo collection; `mongodb/mongodb-atlas-local`.
  - Docker trên runner `ubuntu-latest` của GitHub Actions; giới hạn phút miễn phí của GitHub Actions cho repo public.
- **Chỉ số:**
  - precision và recall theo từng loại lỗi (plan:121);
  - số chương trình phá hoại bị chặn trên tổng số (plan:127);
  - **[later: M5/M6]** weighted Cohen's kappa (plan:122), bootstrap CI 95% (plan:103).
- **[later: M5]** cppcheck, clang-tidy, lizard (độ đo theo hàm) cho S4 (spec:412).
