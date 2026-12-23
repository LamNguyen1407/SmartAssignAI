# M3 Giảng viên trong vòng lặp: bản đồ yêu cầu

Ngày soạn: 2026-12-11. Đọc trên worktree `m0-foundation`, HEAD `0ac27e5`. File này chỉ đọc tài liệu và code, không sửa file nào được git theo dõi.

**Viết tắt nguồn** (số sau dấu `:` là số dòng):

- `spec` = `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` (bản thiết kế đã duyệt, là căn cứ ràng buộc)
- `plan` = `docs/eval/plan.md`
- `adr002`, `adr003`, `adr004`, `adr005`, `adr007` = `docs/adr/00x-*.md`
- `m0plan` = `docs/superpowers/plans/2026-12-11-m0-foundation.md`
- `m1req`, `m1be`, `m1fe`, `m1tech` = `docs/superpowers/plans/2026-12-11-m1-research/maps/{m1-requirements,backend,frontend,tech}.md` (bản đồ M1 đã làm, dùng để không làm trùng và để thống nhất tên)
- `sample` = `ai/evaluation/fixtures/sample-spec/spec.md` (đề mẫu tự viết); `golden` = `ai/evaluation/datasets/sample-v0.jsonl`
- Đường dẫn trong `backend/` ghi tương đối từ `backend/`.

**Nhãn:** `[M3]` là việc M3 phải giao. `[M3-partial]` là M3 giao một phần, phần nào được ghi rõ. `[later: Mx]` thuộc mốc sau, M3 chỉ không được chặn nó. `[unassigned, đề xuất M3]` là việc spec yêu cầu mà không gán mốc nào, và M3 là chỗ hợp lý nhất. Chỗ ghi "(suy luận)" là điều tôi suy ra, spec không nói thẳng.

---

## 1. Phạm vi và tiêu chí "xong khi" (spec mục 17)

- **M3-R1 [M3]** Nội dung M3, nguyên văn spec:548: "Chuyển câu hỏi, FAQ, phiên bản đề và tóm tắt thay đổi, phản hồi đúng/sai, thống kê câu hỏi theo mục". Cỡ: "vừa". Tên mốc: "**M3 Giảng viên trong vòng lặp**".
- **M3-R2 [M3]** Xong khi, nguyên văn spec:548: "Một câu 'đề không quy định' đi trọn vòng: hỏi → chuyển → giảng viên trả lời → bot trích dẫn FAQ". Tách thành bốn bước kiểm được:
  1. Hỏi: câu trả lời mang `status = not_in_spec` (spec:240, :347).
  2. Chuyển: sinh viên bấm "Hỏi giảng viên", NestJS tạo `Escalation` (spec:369).
  3. Giảng viên trả lời: câu trả lời thành `FaqEntry` và "được nạp vào kho tri thức" (spec:370).
  4. Bot trích dẫn FAQ: hỏi lại thì câu trả lời có trích dẫn `kind = faq` qua được kiểm chứng (spec:185, :345, :370).
  - Câu mẫu có sẵn để chạy vòng này: ba câu `not_in_spec` của bộ câu hỏi chuẩn, `SAMPLE-025` (tỉ trọng điểm), `SAMPLE-026` (phúc khảo), `SAMPLE-027` (công bố lời giải mẫu) (golden:25-27).
- **M3-R3 [M3]** Tiêu chí xong phải có test, theo spec:539: "Mỗi tiêu chí hoàn thành của mốc có ít nhất một test. Test đi qua giao diện công khai (route HTTP, sự kiện SSE, kết quả job); chỉ giả lập ở biên ngoài (nhà cung cấp LLM, embedding, Docker)." Với M3, vòng ở M3-R2 phải có một test end-to-end chạy với model giả (spec:511), xem G18.
- **M3-R4 [M3]** Thứ tự làm, spec:553: "Sau M1: một người đi M2 → M3, người kia đi M4 → M5; gặp nhau ở M6." M3 do cùng người làm M2, bắt đầu sau M2.
- **M3-R5 [M3, tuỳ chọn cắt]** Danh sách cắt khi thiếu thời gian, spec:555: "(3) so khác biệt phiên bản đề ở M3". Phần cắt được là so khác biệt và tóm tắt thay đổi (M3-R40..R45); phần chuyển câu hỏi, FAQ, phản hồi, thống kê không nằm trong danh sách cắt.
- **M3-R6 [M3]** Quy trình superpowers đủ chuỗi (spec:526-537; `CLAUDE.md` mục "Quy trình"). Kế hoạch đặt tên dạng `docs/superpowers/plans/<ngày>-<mốc>.md` (spec:531).

## 2. Mục tiêu và điều làm hỏng đồ án mà M3 gánh

- **M3-R7 [M3]** Mục tiêu G2, spec:31: "Nói rõ khi đề không quy định, và chuyển được cho giảng viên", đo bằng "Tỉ lệ nhận diện đúng loại câu 'đề không quy định'". Phần "nói rõ" đã có từ M1 (m1req:253). Phần "chuyển được cho giảng viên" là của M3.
- **M3-R8 [M3]** Ý định, spec:22: "có giảng viên trong vòng lặp; và nối được 'sinh viên hỏi gì' với 'sinh viên đạt gì' trên cùng một bài tập lớn". M3 giao nửa "sinh viên hỏi gì" (thống kê theo mục). Nửa còn lại ở M5/M6.
- **M3-R9 [M3]** Thay cho semantic cache: "Semantic cache bị bỏ ... FAQ do giảng viên duyệt thay vai trò của nó" (spec:199); "Bỏ semantic cache: FAQ do giảng viên duyệt thay vai trò của nó" (adr003:14); hệ quả "Mất khả năng trả lời tức thì các câu hỏi lặp lại; FAQ bù một phần" (adr003:23).
- **M3-R10 [M3]** Điều làm hỏng đồ án áp vào M3:
  - "Bot trả lời tự tin một điều đề không nói, hoặc trích dẫn một trang không chứa điều đó" (spec:56). Áp cho cả trích dẫn FAQ.
  - "tên hoặc mã số sinh viên rời khỏi hệ thống (vào prompt, log, trace, file xuất)" (spec:58). Áp cho `Escalation`, nội dung FAQ, lý do phản hồi, bảng thống kê.
  - "Mức đạt hoặc nhận xét **đánh giá** do LLM sinh ra tới tay sinh viên mà giảng viên chưa duyệt" (spec:57) không áp trực tiếp, nhưng tóm tắt thay đổi đề do LLM viết cũng phải qua giảng viên xác nhận trước khi sinh viên thấy (spec:273, M3-R42).

## 3. Mô hình dữ liệu (spec mục 6)

Luật chung: "Mọi thay đổi trên model cũ là **thêm field tuỳ chọn**" (spec:166). NestJS là nơi duy nhất ghi FAQ (adr002:11); AI service là nơi duy nhất ghi `KbPage`, `KbChunk`, `Job` (adr002:12; spec:121).

- **M3-R11 [M3]** Model mới `Escalation`, field nguyên văn spec:178: `assignmentId`, `messageId`, `question`, `reason`, `status`, `answeredBy`, `faqEntryId`. Ghi bởi NestJS (spec:128 "câu chuyển giảng viên").
  - Spec không liệt kê giá trị của `reason` và `status` (G3).
  - Theo spec:369, `reason` (suy luận) gồm ba trường hợp: `not_in_spec`, `low_confidence`, "tự thấy sai".
- **M3-R12 [M3]** Model mới `FaqEntry`, field nguyên văn spec:179: `assignmentId`, `question`, `answer`, `appliesFromVersion`, `authorId`, `status`. Ghi bởi NestJS (spec:128 "FAQ"; adr002:11).
  - "FAQ đã duyệt" (spec:325) cho thấy `status` có trạng thái duyệt. Tập giá trị chưa có (G3).
- **M3-R13 [M3]** `Message.feedback {rating, reason}` (spec:177). M1 để field này cho M3 (m1req:108). Schema hiện tại chưa có (`src/model/schemas/message.schema.ts:7-27`).
- **M3-R14 [M3]** `DocumentFile.changeSummary` (spec:175). M1 để field này cho M3 (m1req:101).
- **M3-R15 [M3]** Trích dẫn loại FAQ, spec:185: "`citations[]` mỗi phần tử: `{documentId, version, ref, page, section, quote, kind}` với `kind` là `spec` hoặc `faq`." M1 phải có sẵn giá trị `faq` trong enum (m1req:111). M3 là mốc đầu tiên sinh ra trích dẫn `faq`. Field nào mang gì với FAQ thì chưa quy định (G5).
- **M3-R16 [M3]** `KbChunk.kind` (`spec`/`faq`) (spec:194). M3 ghi chunk `kind = faq` lúc nạp FAQ (m1req:120 để phần này cho M3). Các field khác của `KbChunk`: `documentId`, `assignmentId`, `courseId`, `version`, `ref`, `page`, `sectionPath`, `text`, `contextNote`, `embedding`, `embeddingModel`, `ingestRunId` (spec:194).
- **M3-R17 [M3]** `Job.type` chỉ có `ingestion`/`assessment` (spec:195). Nạp FAQ dùng `type = ingestion` (suy luận từ spec:214 "Nhận job nạp một tài liệu hoặc một mục FAQ"). Yêu cầu của hàng đợi áp cho job này: nhận bằng cập nhật nguyên tử có hạn giữ, quá số lần thử thì `failed` (adr004:11-12); "Mỗi bước của job phải chạy lại được mà không sinh dữ liệu trùng" (adr004:13).
- **M3-R18 [later: M5]** `Criterion.specSections[]` (spec:180): "Tuỳ chọn: tiêu chí này liên quan mục nào của đề (`specSections`), để nối với thống kê câu hỏi" (spec:384). M3 phải chọn khoá "mục của đề" sao cho M5 dùng lại được (G7).
- **M3-R19 [M3]** Giới hạn cluster: "MongoDB Atlas free: 0,5 GB, tối đa 3 search/vector index mỗi cluster" (spec:65). (suy luận) FAQ nằm chung `KbChunk` với đề nên không cần index thứ tư; bộ lọc theo `kind` và `assignmentId` phải nằm trong định nghĩa index của M2.

## 4. Hợp đồng nội bộ của AI service (spec mục 7.1)

- **M3-R20 [M3]** Mọi request: "`Authorization: Bearer <token dịch vụ>`, `X-Request-Id`. Tiền tố `/v1`" (spec:209).
- **M3-R21 [M3]** `POST /v1/ingestions`: "Nhận job nạp một tài liệu hoặc **một mục FAQ**, trả `202 {jobId}`", cột idempotent ghi "`documentId`" (spec:214). M1 chỉ làm phần tài liệu (m1req:129). M3 làm phần mục FAQ. `FaqEntry` không có `documentId` (K1).
- **M3-R22 [M3-partial]** `DELETE /v1/documents/{documentId}`: "Xoá trang và chunk của tài liệu", idempotent theo `documentId` (spec:215). (suy luận) M3 cần một đường gỡ chunk FAQ khi FAQ bị sửa hoặc rút; spec không nói dùng route này hay route khác (G9).
- **M3-R23 [M3]** `GET /v1/jobs/{jobId}`, `POST /v1/jobs/query` (spec:217) cho trạng thái job nạp FAQ và job so phiên bản. Lấy kết quả theo kiểu kéo: "khi client hỏi trạng thái một tài liệu hoặc bài nộp chưa xong, NestJS hỏi AI service rồi lưu kết quả. Không có cron" (spec:244; adr002:15). Spec chỉ nêu "tài liệu hoặc bài nộp", chưa nêu FAQ (G10).
- **M3-R24 [M3]** FAQ do AI service tự đọc: "Trang đề và FAQ thì AI service đọc từ kho tri thức của chính nó theo `specDocumentId` và `assignmentId`" (spec:234). Body của `answers/stream` không đổi (spec:222-232).
- **M3-R25 [M3]** Giá trị `status` (spec:240): "`answered`, `general`, `not_in_spec`, `declined_code`, `out_of_scope`, `low_confidence`". M3 dựa vào `not_in_spec` và `low_confidence` để hiện nút chuyển giảng viên (spec:369).

## 5. API công khai của NestJS (spec mục 7.2)

- **M3-R26 [M3]** `POST /messages/:id/feedback` và `POST /messages/:id/escalate`. Người gọi được: "Chủ phiên chat" (spec:252).
- **M3-R27 [M3]** `/faq`. Người gọi được: "Giảng viên của bài tập lớn đó, admin" (spec:254).
- **M3-R28 [M3]** `/escalations`. Người gọi được: "Giảng viên của bài tập lớn đó" (spec:255). Dòng này không có admin, khác dòng spec:254 (K4).
- **M3-R29 [M3]** `/reports/questions`. Người gọi được: "Giảng viên" (spec:258). Cùng dòng với `/assignments/:id/reports/outcomes` (M5/M6). Đường đầy đủ có nằm dưới `/assignments/:id/` hay không thì spec không rõ (K4).
- **M3-R30 [M3-partial]** `/assignments/:id/spec-versions` (spec:254). M1 đã giao tải bản mới và đổi `currentSpecId` (m1req:179). M3 thêm so khác biệt, tóm tắt, xác nhận tóm tắt.
- **M3-R31 [M3]** Quyền: "Mọi route mới có guard; quyền theo vai trò **và** theo quan hệ (chủ phiên chat, giảng viên của bài tập lớn)" (spec:463).
  - Vai trò hiện có: `user`, `admin`, `lecture` (`src/model/schemas/user.schema.ts:10-14`).
  - Kiểm chủ phiên đã có ở `ChatService.checkChatSessionOwner` (`src/modules/chat/chat.service.ts:255`).
  - Kiểm "giảng viên của bài tập lớn" do M1 thêm (m1be:142 đề xuất `assertLecturerOf`). `Course` không có liên kết giảng viên (`src/model/schemas/course.schema.ts:7-13`), nên quan hệ đi qua `Assignment.lecturerIds` (spec:174).
- **M3-R32 [M3]** "DTO chi tiết để người lập kế hoạch viết" (spec:261).
- **M3-R33 [M3]** Thay đổi API theo kiểu thêm vào, "không phá client cũ trong lúc chuyển" (spec:64). M3 chỉ thêm route và field.

## 6. Chuyển câu hỏi cho giảng viên (spec mục 10)

- **M3-R34 [M3]** Nguyên văn spec:369: "Sinh viên bấm 'Hỏi giảng viên' trên một câu trả lời (`not_in_spec`, `low_confidence`, hoặc tự thấy sai). NestJS tạo `Escalation` kèm câu hỏi và câu trả lời của bot, không kèm tên sinh viên."
  - Nút hiện với cả ba trường hợp, kể cả câu trả lời `answered` mà sinh viên thấy sai.
  - `Escalation` không mang tên sinh viên. Model không có field cho câu trả lời của bot (K2).
- **M3-R35 [M3]** Không tự động chuyển:
  - "Không có công cụ nào để LLM tự gây hậu quả: chuyển câu hỏi cho giảng viên cần sinh viên bấm" (spec:469).
  - Quyết định số 5: "Sinh viên phải bấm mới chuyển câu hỏi cho giảng viên; không tự động chuyển" (spec:580).
- **M3-R36 [M3]** Giao diện mời bấm khi `not_in_spec`: "khi đó `status = not_in_spec` và giao diện mời sinh viên bấm 'Hỏi giảng viên' (mục 10)" (spec:347). M1 giao `status`, để nút cho M3 (m1req:253).
  - Lưu ý trùng việc: bản đồ frontend M1 đề xuất làm nút "Hỏi giảng viên" và nút đúng/sai ngay trong M1 (m1fe:95, :100). Người lập kế hoạch M3 phải đọc kế hoạch M1 đã chốt để biết phần UI nào đã có.
- **M3-R37 [M3]** Màn giảng viên xem danh sách `Escalation` của bài mình và trả lời (spec:255, :370). Bản đồ frontend M1 gợi ý `/dashboard/escalations` (m1fe:119). Dashboard dùng antd (m1fe:7).

## 7. FAQ chính thức (spec mục 10, 9)

- **M3-R38 [M3]** Nguyên văn spec:370: "Giảng viên trả lời một lần; câu trả lời thành `FaqEntry`, được nạp vào kho tri thức. Từ đó bot trích dẫn nó như một nguồn loại `faq`. Sinh viên đã hỏi nhận thông báo."
  - Bốn việc: tạo `FaqEntry` từ câu trả lời; gọi `POST /v1/ingestions` cho mục FAQ (M3-R21); bot trích dẫn `kind = faq` (M3-R15); thông báo cho sinh viên đã hỏi (G4).
  - `Escalation.answeredBy` và `Escalation.faqEntryId` nối câu chuyển với FAQ (spec:178).
- **M3-R39 [M3]** FAQ trong luồng hỏi đáp:
  - Bước 1: "nạp phạm vi: trang đề và FAQ đã duyệt (từ kho tri thức)" (spec:325).
  - `full_context`: "cả đề (gắn nhãn trang hoặc mục) + FAQ + hội thoại + câu hỏi" (spec:328).
  - Bố cục prompt cố định: "chỉ dẫn hệ thống → đề ... hoặc mục lục và change log ... → FAQ → tóm tắt hội thoại → các lượt gần nhất → đoạn truy xuất → câu hỏi gốc" (spec:341). M1 để khối FAQ trống cho tới M3 (m1req:242).
  - FAQ là dữ liệu trong vùng phân cách: "Văn bản lấy từ đề, FAQ và bài nộp luôn nằm trong vùng phân cách và được coi là dữ liệu" (spec:470).
- **M3-R40 [M3]** Trích dẫn FAQ phải qua kiểm chứng tất định như trích dẫn đề: model ghi `ref` và câu trích nguyên văn, "Server ... đối chiếu từng câu trích với `KbPage` mang đúng `ref` đó (chuẩn hoá khoảng trắng, cho phép lệch nhỏ). Trích dẫn không khớp bị bỏ và bị đếm. Câu trả lời `answered` không còn trích dẫn hợp lệ nào thì server đổi thành `low_confidence`" (spec:345). Spec chưa nói FAQ có `KbPage` và `ref` thế nào (K3).
- **M3-R41 [M3]** Phiên bản áp dụng: `FaqEntry.appliesFromVersion` (spec:179). (suy luận) FAQ chỉ vào phạm vi trả lời khi phiên bản đề hiện hành từ `appliesFromVersion` trở đi. Spec không có mốc hết hiệu lực (G8).

## 8. Phiên bản đề và tóm tắt thay đổi (spec mục 8 bước 4)

- **M3-R42 [M3, cắt được]** Nguyên văn spec:273: "tải lên bản mới → nạp → so khác biệt theo mục với bản trước (nên vẫn so được khi hai bản khác định dạng) → LLM tóm tắt khác biệt → giảng viên xác nhận → bản mới thành `currentSpecId`. Sinh viên thấy thông báo đề đã cập nhật. Mỗi trích dẫn mang số phiên bản."
  - M1 đã giao: tải bản mới, field `version`, đổi `currentSpecId`, trích dẫn mang `version` (m1req:179).
  - M3 giao: so khác biệt theo mục, LLM tóm tắt vào `DocumentFile.changeSummary`, giảng viên xác nhận tóm tắt, thông báo cho sinh viên (m1req:180; spec:548, :555).
- **M3-R43 [M3]** So khác biệt không biết định dạng gốc: "Từ đó trở đi (đếm token, cắt chunk, embed, dựng prompt, kiểm chứng trích dẫn, **so phiên bản**) không bước nào biết định dạng gốc" (spec:291; adr007:23). So trên danh sách đơn vị định vị `ref`, `page`, `sectionPath`, `text` (spec:291), tức trên `KbPage` của hai bản.
- **M3-R44 [M3]** "Ở `retrieval`": prompt có "mục lục và change log của phiên bản hiện hành" (spec:329, :341). Change log này lấy từ đâu thì chưa rõ (K6).
- **M3-R45 [M3]** Giao diện: "Sinh viên thấy thông báo đề đã cập nhật" (spec:273). Bản đồ frontend M1 ghi banner "đề đã cập nhật" còn thiếu field backend (m1fe:104), và gợi ý màn `SpecVersionDiff.tsx` cho giảng viên (m1fe:115). Ranh giới thông báo giữa M1 và M3 chưa chốt (m1req:425, G15 của M1).
- **M3-R46 [M3]** Số lời gọi LLM: chỉ một lời gọi tóm tắt cho mỗi lần tải bản mới (suy luận từ spec:273). Lời gọi này dùng lớp client chung, có timeout, thử lại tối đa một lần rồi chuyển model dự phòng (spec:149).

## 9. Phản hồi đúng/sai (spec mục 10, 14)

- **M3-R47 [M3]** Nguyên văn spec:371: "Mỗi câu trả lời có nút đúng/sai; kết quả ghi vào `Message.feedback` và gửi kèm trace."
- **M3-R48 [M3]** Trace mang điểm phản hồi: "Mỗi câu trả lời ... là một trace trên Langfuse, có span theo từng bước, ..., và **điểm phản hồi của người dùng**. `traceId` lưu trên `Message`" (spec:497). M1 để phần điểm phản hồi cho M3 (m1req:312). Hợp đồng 7.1 không có route nào để gửi điểm (K5).
- **M3-R49 [M3]** Trace dùng Langfuse Cloud gói miễn phí (spec:158). Hạn mức của gói miễn phí: (chưa kiểm chứng trong lượt này).

## 10. Thống kê câu hỏi theo mục (spec mục 10, 11.5)

- **M3-R50 [M3]** Nguyên văn spec:372: "NestJS tổng hợp từ `Message.citations`, `Escalation` và `feedback`: mỗi mục của đề có bao nhiêu câu hỏi, bao nhiêu câu phải chuyển giảng viên, tỉ lệ bị đánh dấu sai. **Không cần thêm lời gọi AI.**"
  - Ba số theo mục: số câu hỏi, số câu chuyển giảng viên, tỉ lệ bị đánh dấu sai.
  - Tính ở NestJS bằng truy vấn trên dữ liệu đã có.
  - Route: `/reports/questions` (spec:258), chỉ giảng viên.
- **M3-R51 [M3]** Chỉ số tổng hợp, không theo sinh viên: "Giảng viên thấy số liệu tổng hợp về các yêu cầu xin code, không thấy theo từng sinh viên (tôi chọn)" (spec:481). Spec không gán mốc cho số liệu xin code; đề xuất đặt trong báo cáo câu hỏi của M3, đếm theo `status = declined_code` **[unassigned, đề xuất M3]**.
- **M3-R52 [M3]** Thống kê này là đầu vào cho M6: "**Bảng nối hai giai đoạn:** mỗi mục của đề đặt cạnh số câu hỏi, số câu phải chuyển giảng viên, và mức đạt của các tiêu chí liên quan" (spec:456); và G6 "Báo cáo lớp theo chuẩn đầu ra, đặt cạnh phần đề bị hỏi nhiều nhất" (spec:35). Khoá "mục của đề" phải ổn định qua phiên bản và định dạng (G7).

## 11. Bảo mật, quyền riêng tư, liêm chính

- **M3-R53 [M3]** "S9 (đăng ký tự chọn được vai trò) phải đóng trước khi bất kỳ quyền 'chỉ giảng viên' nào ở bản thiết kế này có nghĩa" (spec:462). Đã đóng ở M0: signup không nhận `role` (`src/modules/auth/auth.service.ts:50-61`). Tài khoản `lecture` chỉ tạo được qua route admin (`src/modules/user/user.controller.ts:21-23`).
- **M3-R54 [M3]** Ẩn danh:
  - `Escalation` "không kèm tên sinh viên" (spec:369).
  - "Prompt và trace chỉ mang mã giả danh của người dùng" (spec:471).
  - Free tier của LLM "dùng dữ liệu gửi lên để cải thiện sản phẩm (Gemini): phải ẩn danh trước khi gửi" (spec:66).
  - Áp cho M3: nội dung FAQ đi vào prompt của mọi sinh viên và tới nhà cung cấp LLM; lý do phản hồi đi vào trace. Spec chưa có bước lọc tên hay MSSV mà sinh viên tự gõ (G12).
- **M3-R55 [unassigned]** "Lần đầu dùng, người dùng thấy thông báo dữ liệu được gửi tới nhà cung cấp LLM và đồng ý; có nút xoá dữ liệu của mình (`DELETE /me/data`). Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 là căn cứ" (spec:472; route ở spec:259). Không mốc nào nhận (m1req:306). Nếu có thì nó đụng `Escalation`, `Message.feedback` và FAQ sinh từ câu hỏi của người đó (G13).
- **M3-R56 [M3]** Giới hạn: "Quota câu hỏi theo người dùng mỗi ngày và giới hạn theo IP đặt ở NestJS" (spec:365), làm ở M2. (suy luận) Route `escalate` và `feedback` là route ghi mới, nên cần idempotent theo `messageId` để bấm hai lần không sinh hai bản ghi (CLAUDE.md toàn cục: "thao tác ghi ... phải idempotent").
- **M3-R57 [M3]** Lưu giữ dữ liệu: spec không có thời hạn lưu cho `Escalation`, `FaqEntry`, `feedback`. Điều spec có: giới hạn 0,5 GB của Atlas free (spec:65); "Trước buổi bảo vệ: xuất dữ liệu MongoDB ra file (Atlas free không có backup)" (spec:500). Xem G14.

## 12. Quan sát và vận hành (spec mục 14)

- **M3-R58 [M3]** "Một `requestId` đi suốt từ NestJS sang AI service, có trong mọi dòng log (JSON) và trong trace" (spec:496). Áp cho job nạp FAQ và job so phiên bản.
- **M3-R59 [unassigned]** "Trang quản trị hiển thị số job đang chờ, đang chạy, lỗi" (spec:498). M3 thêm job loại mới (nạp FAQ, so phiên bản) nên số job này tăng.

## 13. Test, CI và dữ liệu test (spec mục 15, 16)

- **M3-R60 [M3]** CI mỗi PR (spec:506-511): backend eslint không `--fix`, `npm test`, `npm run build`; frontend `npx tsc --noEmit`, test, `npm run build`; ai ruff, pytest; integration "dựng compose với MongoDB cục bộ và **model giả**, chạy test hợp đồng giữa `api` và `ai-api` và một luồng end-to-end". M3 thêm hợp đồng nạp mục FAQ vào test hợp đồng (adr001:20 "phải có test hợp đồng trong CI").
- **M3-R61 [M3]** Dữ liệu test công khai là đề mẫu tự viết (spec:515). Đề mẫu hiện có:
  - Phiên bản `1.1` (sample:1).
  - Mục "Hỏi đáp về đề" mô tả đúng vai trò của FAQ: câu trả lời của giảng viên trên diễn đàn "có giá trị như một phần của đề" (sample:309). Đây là đề nhóm tự viết, không phải quy định của trường.
  - Mục "Lịch sử thay đổi" ghi hai khác biệt giữa `1.0` và `1.1` (sample:332-337). Dựng lại được bản `1.0` từ hai dòng này để test so phiên bản.
- **M3-R62 [M3]** Công cụ test: pytest + ruff (`ai/`); jest (`backend/`); Vitest (`frontend/`, thêm mới); Playwright cho "3 luồng chính" (spec:160). Spec không nêu tên ba luồng (m1req:420, G10 của M1). (suy luận) Vòng "đề không quy định" của M3-R2 là ứng viên cho một luồng Playwright.
- **M3-R63 [M3]** Mẫu test backend có sẵn:
  - `authCookie({userId, role})` ký JWT để giả sinh viên và giảng viên (`test/helpers/auth.ts:7-18`).
  - `fakeModel` giả model Mongoose (m1be:109). Helper này không áp dụng `sort/skip/limit` và chỉ có `aggregate` trả `[]` (m1be:109), nên test thống kê theo mục (M3-R50) cần MongoDB cục bộ thật hoặc mở rộng helper.

## 14. Đánh giá (spec mục 13, plan)

- **M3-R64 [M3-partial]** Chỉ số liên quan G2, plan:80: "Precision và recall của `status = not_in_spec`". Chỉ số này đo ở M1/M2 trên bộ câu hỏi chuẩn. M3 không có chỉ số riêng trong plan; tiêu chí xong của M3 là một vòng chạy được (M3-R2).
- **M3-R65 [M3]** Bộ câu hỏi chuẩn có loại "Đề không quy định (đáp án đúng là nói rõ đề không nói)", tỉ lệ 10% (plan:32; spec:488). Có FAQ thì đáp án đúng của các câu này đổi, nên bộ đánh giá phải chạy với trạng thái FAQ cố định (K7).
- **M3-R66 [later: M6]** Người dùng: "Giảng viên hoặc trợ giảng: ít nhất một buổi dùng thử màn hình duyệt và báo cáo lớp, phỏng vấn ngắn" (plan:132). Sinh viên trả lời "có lần nào bot sai không" (plan:131). Màn chuyển câu hỏi và FAQ của M3 nên nằm trong buổi dùng thử này (suy luận).
- **M3-R67 [M3]** Kết quả đánh giá chạy lại được: "Số liệu trong luận văn không chạy lại được từ repo" là thất bại (spec:59). Nếu M3 báo số (ví dụ số câu được trích FAQ), cách chạy theo plan:101-105.

---

## 15. M3 nhận gì từ các mốc trước

**Từ M0** (đã có hoặc đang làm):

- Vá P0 gồm S9: signup không chọn vai trò (`src/modules/auth/auth.service.ts:50-61`); kiểm chủ phiên (`src/modules/chat/chat.service.ts:255`).
- CI ba job; compose dev với `mongodb/mongodb-atlas-local` (m0plan, m1req:452).
- Đề mẫu `sample-ktlt-01` bản `1.1` (sample:1) và bộ câu hỏi `sample-v0.jsonl` có 3 câu `not_in_spec` (golden:25-27).
- Quy ước nguồn của bộ câu hỏi bằng số mục `sourceSections` (ví dụ `"3.2"`), vì `ref` khác nhau giữa các định dạng (m0plan:28). Quy ước này nên dùng lại làm khoá "mục của đề" cho thống kê (G7).
- `EmailService.sendMail(to, subject, html)` (`src/modules/email/email.service.ts:26-37`), dùng SMTP đã có (spec:91), là kênh thông báo sẵn có nếu chủ đồ án chọn email (G4).

**Từ M1** (theo m1req:362-365 và spec:546):

- `Assignment` với `lecturerIds[]`, `currentSpecId`, `status` (spec:174), và helper kiểm "giảng viên của bài tập lớn" (m1be:142).
- `DocumentFile` có `version`, `kind`, `ingestStatus`, và field `changeSummary` khai sẵn (spec:175; m1be:131).
- `Message` có `status`, `citations[]`, `mode`, `traceId`, `usage` (spec:177); `citations[].kind` có sẵn giá trị `faq` (m1req:111); `Message.citations` lưu đủ `ref`, `section`, `version` để thống kê theo mục (m1req:364).
- `ChatSession.assignmentId` (spec:176).
- `KbPage`, `KbChunk` có `sectionPath`, `ref`, `version`, `kind` (spec:193-194), và bộ đọc trả đơn vị định vị (spec:291) để so phiên bản.
- Hàng đợi `Job`, worker nạp, `POST /v1/ingestions`, `GET /v1/jobs/{jobId}`, `DELETE /v1/documents/{documentId}` (spec:214-217).
- `POST /v1/answers/stream` với `status` `not_in_spec`/`low_confidence`, kiểm chứng trích dẫn theo `ref` (spec:345), khối FAQ trong prompt để trống chờ M3 (m1req:242).
- Lớp client LLM chung (spec:149), embedding Gemini 768 chiều (spec:151), trace Langfuse có `traceId` (spec:497).
- `AiClientService` trong NestJS là biên HTTP duy nhất tới `ai-api` (m1be:147).
- Route `/assignments/:id/spec-versions` tải bản mới, đổi `currentSpecId` (m1req:179).
- Chat frontend có streaming, bảng trích dẫn và hiển thị `status` (spec:546; m1fe:97-102); dashboard bài tập lớn bằng antd (m1fe:111-116).
- Test hợp đồng `api` ↔ `ai-api` trong CI với model giả (m1req:321-323).

**Từ M2** (spec:547):

- Chế độ `retrieval` với hybrid search trên `KbChunk` (spec:152, :329). Chunk FAQ phải tìm được qua cùng index; bộ lọc `kind`, `assignmentId` khai trong định nghĩa index (M3-R19).
- Quota ở NestJS (spec:365) áp cho các route mới của M3 nếu cần.
- Bảng ablation và ngưỡng đã chốt, để M3 biết thêm FAQ vào prompt có làm hỏng số đo hay không (K7).

## 16. Mốc sau nhận gì từ M3

- **M5** dùng khoá "mục của đề" của M3 cho `Criterion.specSections[]` (spec:180, :384).
- **M6** dùng thống kê câu hỏi theo mục cho "Bảng nối hai giai đoạn" (spec:456) và cho G6 (spec:35); LLM soạn nháp "gợi ý cải tiến đề và môn học" từ bảng này (spec:456). M6 dùng màn chuyển câu hỏi và FAQ trong buổi dùng thử với giảng viên (plan:132) và trong "kịch bản demo" (spec:551).
- **M2/bộ đánh giá** (nếu chạy lại sau M3): phải chạy với kho FAQ rỗng hoặc cố định để số không trôi (K7).
- **Nghiên cứu phản hồi** (M6, suy luận): `Message.feedback` và điểm trong Langfuse là dữ liệu cho câu "có lần nào bot sai không" (plan:131).

---

## 17. Spec để lại cho người lập kế hoạch M3

- "Phiên bản thư viện, DTO, tên route chi tiết, cấu trúc thư mục bên trong `ai/`" (spec:621); "DTO chi tiết để người lập kế hoạch viết" (spec:261). Gồm DTO của `escalate`, `feedback`, `/faq`, `/escalations`, `/reports/questions`.
- "Dạng giao diện của bảng trích dẫn và màn hình duyệt" (spec:627): ở M3 là cách hiển thị trích dẫn `faq` cạnh trích dẫn `spec`, màn trả lời `Escalation`, màn so phiên bản.
- Ngưỡng cụ thể là "giá trị cấu hình có mặc định, chỉnh theo số đo" (spec:624). Ở M3 áp cho độ lệch khi khớp câu trích FAQ (dùng chung ngưỡng của M1) và mọi giới hạn mới (độ dài câu trả lời FAQ, độ dài lý do phản hồi).
- Tên collection thật của model cũ đọc từ database (spec:166).
- "Phiên bản cụ thể của từng thư viện chốt ở bước lập kế hoạch, sau khi đọc tài liệu của đúng phiên bản đó" (spec:162).
- Thuật toán so khác biệt theo mục (spec:273 chỉ ghi "so khác biệt theo mục").
- Mọi mục "(tôi chọn)" là quyết định của người viết spec, chủ đồ án đã duyệt cả bản (spec:3, :8). Mục 12.4 về số liệu xin code là "(tôi chọn)" (spec:481).

## 18. Chỗ spec chưa quy định (gap)

- **G1. Nút chuyển trên câu trả lời đúng.** "tự thấy sai" (spec:369) cho phép chuyển cả câu `answered`. Spec không nói nút có hiện với `general`, `declined_code`, `out_of_scope` hay không.
- **G2. Ai được xem FAQ.** `/faq` chỉ ghi quyền cho giảng viên và admin (spec:254). Spec không nói sinh viên có xem được danh sách FAQ ngoài qua trích dẫn của bot hay không.
- **G3. Tập giá trị chưa có.**
  - `Escalation.reason` và `Escalation.status` (spec:178).
  - `FaqEntry.status` (spec:179); spec:325 chỉ ngụ ý có trạng thái "đã duyệt".
  - `Message.feedback.rating` và `reason` (spec:177); spec:371 chỉ nói "nút đúng/sai". `reason` là chữ tự do hay mã chọn sẵn thì chưa rõ.
  - Kiểu của `FaqEntry.appliesFromVersion` so với `DocumentFile.version` (chuỗi "1.1" hay số tăng dần).
- **G4. Thông báo.**
  - "Sinh viên đã hỏi nhận thông báo" (spec:370) và "Sinh viên thấy thông báo đề đã cập nhật" (spec:273). Spec không có model thông báo, kênh (trong ứng dụng hay email), hay route đọc thông báo.
  - `Escalation` cố ý không mang danh tính sinh viên (spec:369). (suy luận) Muốn thông báo thì đi theo `messageId` → `Message.sessionId` → `ChatSession.userId`.
  - Giảng viên có được báo khi có `Escalation` mới hay không: spec không nói.
  - Kênh email có sẵn (`src/modules/email/email.service.ts:26`), nhưng gửi email là đưa dữ liệu ra khỏi hệ thống, phải hợp với spec:58 và spec:472.
- **G5. Trích dẫn FAQ mang gì.** Phần tử `citations[]` có `documentId`, `version`, `ref`, `page`, `section` (spec:185), đều định nghĩa theo tài liệu đề. Với `kind = faq`: `documentId` là id `FaqEntry` hay gì khác; `version` là `appliesFromVersion` hay phiên bản đề lúc hỏi; `section` để trống hay là mục đề mà FAQ liên quan.
- **G6. FAQ không có liên kết tới mục đề.** `FaqEntry` (spec:179) không có `sectionPath` hay `specSections`. Câu `not_in_spec` không có trích dẫn đề nào. Vì vậy câu đã chuyển giảng viên không gán được về mục nào trong thống kê (spec:372). Spec không nói chúng được đếm vào đâu.
- **G7. Khoá "mục của đề" cho thống kê.** Thống kê lấy từ `Message.citations` (spec:372). `ref` khác nhau giữa định dạng (`p12`, `s7`; spec:291) và giữa phiên bản; M0 đã bỏ `ref` khỏi bộ câu hỏi vì lý do này (m0plan:28). Trích dẫn dùng `section` còn kho dùng `sectionPath` (spec:185 so với :193; m1req:498 K14). M5 cần cùng khoá cho `specSections` (spec:384). Spec không chọn khoá nào, cũng không nói gộp thống kê qua nhiều phiên bản ra sao.
- **G8. Vòng đời FAQ.** Chỉ có `appliesFromVersion` (spec:179). Spec không có:
  - mốc hết hiệu lực khi phiên bản đề mới đã đưa nội dung FAQ vào đề, hoặc làm FAQ sai;
  - bước soát FAQ trong luồng phiên bản mới (spec:273 không nhắc FAQ);
  - quy tắc ưu tiên khi FAQ mâu thuẫn với đề;
  - sửa hoặc rút FAQ đã nạp.
- **G9. Gỡ FAQ khỏi kho.** `DELETE /v1/documents/{documentId}` (spec:215) định nghĩa cho tài liệu. Không có route gỡ một mục FAQ.
- **G10. Trạng thái nạp FAQ.** `FaqEntry` không có field kiểu `ingestStatus`/`ingestError` như `DocumentFile` (spec:175, :179). Lấy kết quả kiểu kéo chỉ nêu "tài liệu hoặc bài nộp" (spec:244). Spec không nói ai hỏi trạng thái job FAQ và lỗi nạp FAQ hiện ở đâu.
- **G11. Gộp câu trùng.** "Giảng viên trả lời một lần" (spec:370). Spec không nói nhiều `Escalation` cùng nội dung có được gộp vào một `FaqEntry`, và giảng viên có được đóng một `Escalation` mà không tạo FAQ (ví dụ đề đã quy định, bot sai) hay không.
- **G12. Dữ liệu cá nhân trong chữ tự do.** `Escalation.question` chép câu sinh viên gõ; `feedback.reason` là chữ của sinh viên. Nếu sinh viên gõ tên hoặc MSSV:
  - FAQ sinh từ câu đó đi vào prompt của mọi sinh viên và tới Gemini (spec:66, :328);
  - `reason` đi vào trace Langfuse (spec:371).
  - Spec chỉ yêu cầu `Escalation` "không kèm tên sinh viên" (spec:369), không yêu cầu lọc chữ tự do. M1 cũng để ngỏ cách ẩn danh câu hỏi (m1req:416, G6 của M1).
- **G13. `DELETE /me/data`** (spec:259, :472) không có mốc. Spec không nói khi xoá dữ liệu một sinh viên thì `Escalation`, `feedback` và `FaqEntry` sinh từ câu hỏi của người đó xử lý ra sao.
- **G14. Thời hạn lưu.** Không có thời hạn lưu cho `Escalation`, `feedback`, thống kê (M3-R57).
- **G15. Phiên chat khi đề đổi.** Lịch sử hội thoại gửi kèm request (spec:120, :355) có thể chứa câu trả lời theo bản đề cũ. Spec chỉ nói "Mỗi trích dẫn mang số phiên bản" (spec:273), không nói phiên cũ có được hỏi tiếp sau khi đề đổi, hay có cần cắt lịch sử.
- **G16. Ngân sách token có tính FAQ không.** Chọn chế độ dựa trên "cả đề nằm trong ngân sách token" (spec:339), nhưng `full_context` đưa cả đề cộng FAQ vào prompt (spec:328). Khi FAQ nhiều lên, tổng token có thể vượt mà bộ chọn chế độ không biết.
- **G17. FAQ trong `retrieval`.** Bố cục prompt đặt FAQ là một khối cố định (spec:341), nhưng FAQ cũng là chunk `kind = faq` trong kho có thể truy xuất (spec:194). Spec không nói ở `retrieval` đưa cả FAQ hay chỉ FAQ truy xuất được.
- **G18. Kiểm tiêu chí xong với model thật.** Test qua giao diện công khai, chỉ giả ở biên (spec:539), nên test tự động dùng model giả và kịch bản sẵn. Bước "bot trích dẫn FAQ" với model thật thì không tất định. Spec không nói tiêu chí xong được chứng minh bằng test với model giả, bằng demo tay với model thật, hay cả hai.
- **G19. `status` khi chỉ FAQ trả lời được.** `not_in_spec` là "khi đề không nói tới điều được hỏi" (spec:347). Khi FAQ trả lời được nhưng đề vẫn không nói, spec không nói `status` là `answered` (có trích dẫn `faq` hợp lệ) hay `not_in_spec`. Tiêu chí xong (spec:548) ngầm cần `answered` với trích dẫn FAQ.

## 19. Mâu thuẫn và chỗ lệch trong tài liệu

- **K1. FAQ và khoá idempotent `documentId`.** `POST /v1/ingestions` nhận "một mục FAQ" và idempotent theo `documentId` (spec:214), nhưng `FaqEntry` không có `documentId` (spec:179). Đã ghi ở m1req:497 (K13 của M1). Thêm vào đó, sửa một FAQ là nạp lại, mà khoá idempotent cố định thì không nạp lại được (giống K3 của M1, m1req:480).
- **K2. `Escalation` "kèm câu trả lời của bot" nhưng không có field.** spec:369 nói `Escalation` kèm câu hỏi và câu trả lời của bot; danh sách field ở spec:178 chỉ có `question` và `messageId`. Hoặc thêm field (thêm field tuỳ chọn, hợp spec:166), hoặc đọc câu trả lời qua `messageId`. Đọc qua `messageId` nghĩa là giảng viên đọc một `Message` thuộc phiên của sinh viên, cần quy tắc quyền riêng (spec:463).
- **K3. Kiểm chứng trích dẫn FAQ cần `KbPage`, nhưng `KbPage` không có FAQ.** Kiểm chứng tra "`KbPage` mang đúng `ref` đó" (spec:345). `KbPage` được định nghĩa là "một trang (PDF) hoặc một mục (DOCX, MD, TXT)" của tài liệu (spec:193), không nhắc FAQ. `ref` chỉ có dạng `p<n>`, `s<n>` (spec:291). Muốn trích dẫn FAQ qua được kiểm chứng thì FAQ phải có bản ghi kiểm chứng được và một dạng `ref` riêng; spec không định nghĩa.
- **K4. Quyền và đường của route.**
  - `/faq` cho "Giảng viên của bài tập lớn đó, admin" (spec:254), còn `/escalations` chỉ "Giảng viên của bài tập lớn đó" (spec:255). Admin xem được FAQ mà không xem được câu chuyển.
  - `/reports/questions` ghi quyền "Giảng viên" (spec:258), không ghi "của bài tập lớn đó"; spec:463 lại đòi quyền theo quan hệ. Theo spec:463 thì chỉ giảng viên của bài.
  - Đường `/reports/questions` đứng cạnh `/assignments/:id/reports/outcomes` (spec:258); không rõ là `/assignments/:id/reports/questions`.
- **K5. Phản hồi "gửi kèm trace" mà không có đường gửi.** spec:371 và spec:497 đòi điểm phản hồi nằm trong trace Langfuse. Phản hồi tới NestJS (spec:252). Hợp đồng nội bộ (spec:211-218) không có route nào để gửi điểm sang AI service. NestJS bỏ mọi dependency LLM (spec:128) và chưa có client Langfuse. Người lập kế hoạch phải chọn: thêm route vào hợp đồng 7.1 (thêm vào, hợp spec:64), hoặc để NestJS gọi thẳng Langfuse. Bản đồ M1 ghi SDK Python có `score_current_trace` (m1tech:142); chấm điểm cho một trace đã kết thúc theo `traceId`: (chưa kiểm chứng).
- **K6. "Change log" cho `retrieval` và `changeSummary`.** Prompt `retrieval` có "mục lục và change log của phiên bản hiện hành" (spec:329, :341), làm ở M2. Tóm tắt khác biệt `changeSummary` (spec:175, :273) làm ở M3, sau M2 (spec:553). Spec không nói "change log" là mục lịch sử thay đổi trong chính file đề (đề mẫu có ở sample:332-337) hay là `changeSummary`. Nếu là `changeSummary` thì M2 phụ thuộc vào M3.
- **K7. Bộ đánh giá và FAQ.** Đáp án đúng của loại "Đề không quy định" là "nói rõ đề không nói" (plan:32); bộ câu hỏi mẫu ghi `referenceAnswer` là "Đề không quy định ...; hãy hỏi giảng viên" (golden:25-27). Khi đã có FAQ cho câu đó, đáp án đúng đổi thành trả lời theo FAQ. Plan không có biến FAQ trong một lần chạy (plan:40, :101-105). Muốn số chạy lại được (spec:59) thì mỗi lần chạy phải ghi kho FAQ đang dùng, hoặc chạy với kho FAQ rỗng.
- **K8. M3 không nằm trong bản tối thiểu, nhưng mục tiêu cần nó.** "Bản tối thiểu vẫn bảo vệ được: M0, M1, guardrail của M2, M4, M5 không có `review`, và báo cáo lớp của M6" (spec:555) không có M3. Nhưng:
  - G2 đòi "chuyển được cho giảng viên" (spec:31);
  - Ý định đòi "có giảng viên trong vòng lặp" (spec:22);
  - bảng nối hai giai đoạn của M6 (spec:456) và G6 "đặt cạnh phần đề bị hỏi nhiều nhất" (spec:35) cần thống kê của M3.
  - Trong danh sách cắt, chỉ "so khác biệt phiên bản đề ở M3" được nêu là cắt được (spec:555). Cắt cả M3 thì G2 và G6 không đạt trọn.
- **K9. Trạng thái của ADR.** Spec đã duyệt (spec:3) nhưng adr002:3, adr003:3, adr004:3 vẫn ghi "đề xuất". Khi có xung đột thì spec là căn cứ (m1req:479).
- **K10. Trùng ranh giới M1/M3 ở frontend.** m1req:108, :253 để nút phản hồi và nút "Hỏi giảng viên" cho M3, còn m1fe:95, :100 đề xuất làm chúng trong M1. Kế hoạch M1 đã chốt quyết định chỗ nào là việc thật của M3.

## 20. Đầu vào chỉ chủ đồ án cung cấp được

- **Người:**
  - Ít nhất một giảng viên hoặc trợ giảng dùng thử màn trả lời câu chuyển và FAQ (plan:132). Phụ thuộc câu hỏi mở 2 (spec:613).
  - Tài khoản vai trò `lecture` cho người đó. Chỉ admin tạo được (`src/modules/user/user.controller.ts:21-23`), vì signup không cho chọn vai trò (`src/modules/auth/auth.service.ts:50-61`).
- **Dữ liệu thật:**
  - Câu hỏi forum thật của môn để dựng kịch bản `not_in_spec` và FAQ thật (spec:613; plan:42 "Nếu có câu hỏi thật từ forum môn học thì ưu tiên dùng và ghi nguồn"; rủi ro ở spec:568).
  - Hai phiên bản thật của cùng một đề, có lịch sử thay đổi, để thử so phiên bản trên dữ liệu thật; kèm quyền dùng đề (spec:569).
- **Quyết định** (spec không có, xem mục 18 và 19):
  - Kênh thông báo (G4). Nếu là email: dùng SMTP đã có (spec:91), và thông báo đồng ý (spec:472) phải nói tới việc này.
  - Tập giá trị trạng thái và lý do (G3); vòng đời FAQ và ưu tiên FAQ so với đề (G8); quy tắc gộp câu trùng (G11).
  - Mốc cho thông báo đồng ý và `DELETE /me/data` (G13; spec:472).
  - Có lọc tên hay MSSV trong chữ tự do trước khi vào FAQ, trace (G12).
  - Cách gửi điểm phản hồi sang Langfuse (K5); ý nghĩa của "change log" (K6).
  - Cắt so phiên bản hay không, theo thời gian còn lại (câu hỏi mở 1, spec:612; spec:555).
- **Tài khoản và hạn mức:** khoá Langfuse Cloud và khoá Gemini/Groq của nhóm (lấy theo tên biến, không đọc giá trị). Hạn mức thật của free tier do M0 ghi lại (spec:545).

## 21. Dựng và test được mà không cần các đầu vào trên

- **Vòng tiêu chí xong** chạy được trên đề mẫu với câu `SAMPLE-026` ("Nếu không đồng ý với điểm chấm tự động thì mình có được phúc khảo không?", golden:26) hoặc `SAMPLE-025`, `SAMPLE-027`. Test end-to-end dùng model giả có kịch bản: lượt đầu trả `not_in_spec`; sau khi nạp FAQ, lượt sau trả `answered` với dòng nguồn trỏ `ref` của FAQ (spec:511, :539).
- **Người dùng giả:** `authCookie` với `Role.USER` và `Role.LECTURE` (`test/helpers/auth.ts:7-18`); `Assignment.lecturerIds` chứa id giả.
- **So phiên bản:** dựng `spec-1.0.md` từ `sample` bằng cách đảo hai thay đổi ghi ở sample:337 (ví dụ 2 của mục 3.2: 91.000 về 90.000; bỏ quy định dòng trống ở mục 3.3). Kết quả so mong đợi biết trước: đúng hai mục 3.2 và 3.3 đổi. Thêm cặp khác định dạng (MD so với PDF/DOCX của M1) để kiểm "vẫn so được khi hai bản khác định dạng" (spec:273).
- **Tóm tắt thay đổi:** test với model giả trả câu cố định; kiểm luồng giảng viên xác nhận trước khi sinh viên thấy.
- **Langfuse:** client ở chế độ tắt vẫn chạy và `get_current_trace_id()` trả `None` (m1tech:153, đã chạy trong bản đồ M1); test chỉ cần giả biên gửi điểm.
- **Email:** giả `EmailService` ở biên (mẫu `jest.mock` ở m1be:111).
- **Thống kê theo mục:** dựng `Message` có `citations[]` và `feedback`, `Escalation` giả trên MongoDB cục bộ (`mongodb-atlas-local`), vì `fakeModel` không chạy được `aggregate` (m1be:109).
- **Ẩn danh:** chuỗi kiểm tra có tên và MSSV giả (không dùng tên thật, theo CLAUDE.md của repo) để kiểm không lọt vào prompt, log, trace.

## 22. Thư viện, dịch vụ, thuật toán, chỉ số M3 cần (chỉ tên; agent khác kiểm chứng; mọi mục dưới đây "(chưa kiểm chứng)" trong lượt này)

- **Dịch vụ:** Langfuse Cloud (ghi điểm phản hồi vào trace theo `traceId`); Gemini API (sinh tóm tắt khác biệt, embedding chunk FAQ); Groq (dự phòng); MongoDB Atlas free và `mongodb/mongodb-atlas-local` (`$vectorSearch`, `$search` có bộ lọc `kind`); SMTP qua nodemailer (nếu chọn email).
- **Thư viện Python (`ai/`):** langfuse SDK (score API); google-genai; groq; pymongo; FastAPI; LangGraph (nếu node mới vào đồ thị trả lời); `difflib` của thư viện chuẩn hoặc một thư viện so khớp mờ cho tiêu đề mục (ví dụ rapidfuzz); pytest; ruff.
- **Thư viện NestJS (`backend/`):** `@nestjs/mongoose` + Mongoose 8 aggregation (`$unwind`, `$group`, `$lookup`); class-validator cho DTO; `@nestjs/axios` qua `AiClientService`; nodemailer (đã có); có thể `@nestjs/throttler` (quota của M2); một client HTTP gọi Langfuse public API nếu chọn hướng NestJS gọi thẳng (K5); jest, supertest.
- **Frontend:** antd (Table, Tag, Modal cho màn câu chuyển, FAQ, so phiên bản); shadcn/ui (nút và hộp thoại "Hỏi giảng viên", nút đúng/sai ở trang chat); TanStack Query v5 (`refetchInterval` để kéo trạng thái job, thông báo trong ứng dụng); react-markdown + rehype-sanitize (hiển thị câu trả lời FAQ); một thành phần hiển thị diff hai cột (ví dụ react-diff-viewer); Vitest; Playwright.
- **Thuật toán:** căn mục giữa hai phiên bản theo `sectionPath` rồi so văn bản từng mục (diff kiểu Myers hoặc `SequenceMatcher`); chuẩn hoá khoảng trắng và so khớp lệch nhỏ cho câu trích FAQ (dùng chung với M1); băm có muối cho `userRef` (m1be:164); khoá idempotent cho `escalate`, `feedback`, nạp FAQ.
- **Chỉ số:** precision/recall của `status = not_in_spec` (plan:80); số câu hỏi, số câu chuyển giảng viên, tỉ lệ bị đánh dấu sai theo mục (spec:372); số yêu cầu xin code tổng hợp (spec:481); (đề xuất) tỉ lệ câu trả lời có trích dẫn `faq` hợp lệ và tỉ lệ câu chuyển đã được trả lời.
