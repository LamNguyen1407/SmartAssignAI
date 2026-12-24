# M3 Giảng viên trong vòng lặp — hợp đồng giữa các lane (phụ lục của chỉ mục)

> File này thuộc người điều phối như [chỉ mục M3](2026-12-11-m3-index.md) (Bước 0 mục 5) và có hiệu lực như một mục của chỉ mục. Tách riêng để mỗi file dưới khoảng 350 dòng.

**Quan hệ với M1, M2, M4.** Mọi hợp đồng dưới đây **chỉ thêm** vào K1–K10, F1–F8 của [chỉ mục M1](2026-12-11-m1-index.md) và K11–K15, F9–F12 của [chỉ mục M2](2026-12-11-m2-index.md): thêm loại request, field tuỳ chọn, route, mã lỗi; không đổi tên, không bỏ, không đổi kiểu. **F1–F12 không đổi một byte.** M4 đánh số riêng (C1–C11, F-M4-1…F-M4-8) nên K16–K23, F13–F19 không trùng. Request vào `ai-api` vẫn `extra="forbid"`: lane `ai` thêm field/loại mới trước (M3a, M3b), lane `backend` test bằng fixture đã chốt ở đây. Đổi hợp đồng giữa chừng: người điều phối sửa file này trước, commit riêng, báo các lane.

**Định dạng fixture** như M1 (mục "Hợp đồng giữa các lane"): JSON thụt 2 dấu cách, giữ thứ tự khoá như dưới đây, object nhiều dòng, mảng chuỗi viết trên một dòng như F2 của M1, tiếng Việt viết thẳng, kết thúc một `\n`; SSE mỗi dòng kết thúc `\n`, file kết thúc `\n\n`, JSON trong `data:` viết liền như `JSON.stringify`. Id 24 hex là giả, tiền tố `6650a1b2c3d4e5f6012345` (khác tiền tố `665f…` của M1 để không trùng id khi hai bộ fixture cùng nằm trong một thư mục). Ngày giờ do `ai` sinh dạng `"2026-12-11T08:00:00Z"`.

**Chỗ đặt** (hai cặp thư mục của I2, chỉ mục M1; `ai/tests/contract/test_cross_lane_fixtures.py` tự so mọi file trong hai cặp):

| Fixture | `ai/contracts/v1/examples/` (lane ai) | `backend/test/fixtures/ai-contract/` (lane backend) | `backend/test/fixtures/browser-contract/` + `frontend/src/test/fixtures/browser-contract/` |
|---|---|---|---|
| F13 `faq-ingestion-request.json` | M3a Task 1 | M3c Task 2 | — |
| F14 `ingestion-request-with-previous.json` | M3b Task 3 | M3d Task 3 | — |
| F15 `job-succeeded-with-diff.json` | M3b Task 3 | M3d Task 3 | — |
| F16 `job-succeeded-faq.json` | M3a Task 1 | M3c Task 2 | — |
| F17 `feedback-request.json` | M3a Task 5 | M3c Task 2 | — |
| F18 `answer-stream-faq.sse` | M3a Task 4 | M3c Task 2 | — |
| F19 `chat-stream-faq.sse` | — | — | M3c Task 2 (backend), M3e Task 3 (frontend) |

## K16. Nạp một mục FAQ — `POST /v1/ingestions` (thêm loại thứ hai cho K2)

- Thân là hợp của hai loại phân biệt bằng `kind`: loại `spec` giữ nguyên K2 (F1 của M1 vẫn 202); loại `faq` = `{kind: "faq", documentId, assignmentId, courseId, version: int ≥ 1 (= appliesFromVersion), faq: {seq: int 1–9999, question: 1–2.000 ký tự, answer: 1–8.000 ký tự}, context: {courseName, assignmentTitle}}`, field lạ → 422 `invalid_request` (handler 422 của M1b). Ở M1, `kind: "faq"` trả 422 (K2); M3 đổi thành nhận — thêm một dạng request hợp lệ, không dạng cũ nào đổi nghĩa.
- `documentId` = `_id` của `FaqEntry` (NestJS). Trả `202 {jobId}`, idempotent theo `documentId` (khoá `idempotency_key("ingestion", documentId)` của M1b). **Văn bản mục FAQ** do `ai` dựng: `"Hỏi: " + <question, mọi khoảng trắng kể cả xuống dòng gộp thành một dấu cách> + "\n\nĐáp: " + <answer đã strip>`; không bên nào sửa chữ của giảng viên. Job là `type: "ingestion"`, đi các stage của M1 (`reading` … `done`). `seq` tối đa 9999 vì mẫu dấu trích dẫn của K6 chỉ nhận bốn chữ số (`[psbf]\d{1,4}`).
- `result` cùng hình `IngestionResultView` của K3: `unitCount = 1`, `chunkCount ≥ 1` (mục dài hơn `CHUNK_MAX_CHARS` bị `build_chunks` tách nhiều chunk), `outline = [{ref: "f<seq>", page: null, sectionPath: ["FAQ <seq>"], sectionNo: null}]`, `warnings = []`, `suggestions.protectedIdentifiers = []`.
- Gỡ: `DELETE /v1/documents/{faqEntryId}` → 204 (K4 giữ nguyên route và mã trả về), idempotent. **Gỡ là vĩnh viễn:** sau 204, `documentId` đó không bao giờ được nạp lại, kể cả khi `POST /v1/ingestions` của nó tới **sau** `DELETE`: `DELETE` để lại một job `failed`/`canceled` giữ khoá idempotent (job đang có, kể cả đã `succeeded`, bị đổi sang trạng thái đó và mất `result`), nên lần nạp muộn trả `202` với chính job ấy, không đổi gì, và không bao giờ nạp lại (M3a A11). (sửa 2026-12-24 sau review: nói rõ trường hợp job đã `succeeded` lúc gỡ) `FaqEntry` và bản đề đều dùng `_id` mới cho mỗi lần tạo nên không cần nạp lại một id đã gỡ.
- Schema: `ai/contracts/v1/faq-ingestion-request.schema.json` (mới, tên trong `CONTRACT_MODELS`); `ingestion-request.schema.json` của M1 giữ nguyên trừ K17.

## K17. Bản đề mới có bản trước

`IngestionRequest` loại `spec` thêm field cuối `previousDocumentId?: ObjectId hex | null`; `null` nghĩa như vắng mặt (`create_ingestion` lưu payload bằng `model_dump`, nên job không có bản trước mang `null`). NestJS chỉ gửi khoá này khi bài đã có `currentSpecId` khác `documentId` đang tải.

## K18. Kết quả job có khác biệt

- `result` thêm hai field cuối: `versionDiff?: {previousDocumentId, previousVersion, sections: VersionDiffSection[], unchangedCount, truncated} | null` và `changeSummaryDraft?: {text, model} | null`. Khi request không có `previousDocumentId`, hai khoá vắng mặt hoặc là `null` (response model của `ai-api` xuất mọi field, kể cả `None`); bên nhận coi hai cách như nhau. F2, F16 không có hai khoá này và không đổi.
- `VersionDiffSection = {status: "changed" | "added" | "removed", oldKey: string | null, newKey: string | null, oldTitle: string | null, newTitle: string | null, ops: {tag: "equal" | "replace" | "delete" | "insert", old: string, new: string}[]}`. Khoá mục có ba dạng: `n:<số mục>` khi tiêu đề bắt đầu bằng số; `t:<tiêu đề chuẩn hoá>` cho tiêu đề khác (chữ thường, gộp khoảng trắng, bỏ dấu Markdown và số thứ tự `1.` đứng ngay sau dấu đầu dòng); `pre:` cho chữ đứng trước tiêu đề đầu tiên (thường gặp ở mọi cặp TXT hoặc PDF, và khi so MD/DOCX với TXT/PDF: khi đó tên tài liệu ở bản MD/DOCX cũng mang khoá này) (M3b B2). Bên nhận coi khoá là chuỗi mờ: không tách, không suy nghĩa, và không dựa vào tính duy nhất vì tiêu đề có thể lặp. (sửa 2026-12-24 sau review: thêm dạng `pre:` và cách chuẩn hoá của `t:`) Mục `changed` có `ops: []` nghĩa là chữ giữ nguyên, chỉ đổi số hoặc tên; khi `truncated` là `true` thì nó cũng có thể là đoạn thay đổi quá dài nên không giữ được. Khoá và tiêu đề dài quá 300 ký tự bị cắt, và khi đó `truncated` là `true`. (sửa 2026-12-24 sau review: nghĩa của `ops: []`, giới hạn 300 ký tự)
- Cảnh báo mới trong `warnings` (`{code, count}` như K3): `previous_version_not_found`, `version_diff_failed`, `change_summary_failed`. `stage` thêm giá trị `comparing` (giữa `storing` và `done`).

## K19. Điểm phản hồi — `POST /v1/feedback`

`{traceId: ^[0-9a-f]{32}$, rating: "correct" | "wrong"}` (field lạ, kể cả `comment` → 422) → `202 {scored: boolean}`; `scored = false` khi `ai-api` không bật Langfuse (`build_tracer` trả `NoopTracer`). **Chữ sinh viên gõ trong ô lý do không rời MongoDB:** hợp đồng không có chỗ cho nó, `create_score` gọi không có `comment`. Cần `Authorization` và `X-Request-Id` như mọi route `/v1` (K1). Không có mã lỗi riêng: `Langfuse.create_score` của langfuse 5.3.0 chỉ xếp điểm vào hàng đợi gửi nền và tự bắt lỗi (`langfuse/_client/client.py` trong `ai/.venv`: `create_score` trả sớm khi tắt tracing, xếp hàng bằng `add_score_task`, bắt lỗi rồi log `Error creating score`), nên lỗi gửi điểm chỉ thấy trong log SDK. `traceId` 32 hex vì `_LangfuseHandle.trace_id` lấy từ `client.get_current_trace_id()` (`ai/app/tracing.py`, lớp `_LangfuseHandle`) và SDK coi id khác 32 hex là id cũ (`_is_valid_trace_id`, cùng file).

## K20. Trích dẫn FAQ trong stream trả lời (thêm vào K6)

- Dòng nguồn `- f<seq>: "<câu trích>"` đã được `_SOURCE_LINE` của M1c nhận (`ai/pipelines/answer/final_block.py`, mẫu `[psbf]`); M1 bỏ và đếm mọi `f`, M3 kiểm chứng chúng trên trang FAQ, **chỉ trong phần sau `"\n\nĐáp: "` đầu tiên**: câu trích lấy từ câu hỏi của sinh viên bị bỏ và đếm vào `citationsDropped`. Dấu trong văn bản `[f1]` (mẫu `\[([psbf]\d{1,4})\]` của K6, không đổi).
- Phần tử `citations` loại FAQ: `documentId` = id `FaqEntry`, `version` = `appliesFromVersion`, `ref = "f<seq>"`, `page = null`, `section = "FAQ <seq>"`, `sectionNo = null`, `quote`, `kind = "faq"` (Q4 của chỉ mục).
- `final.checks` thêm `faqUnits` (số mục FAQ nằm trong prompt) và `faqUnitsOmitted` (số mục bị bỏ vì ngân sách), số nguyên ≥ 0, đứng **sau** `codeBlocksReviewed` của K11. Tập khoá của `final` ở cả hai chế độ = tập khoá F9 ∪ {`checks.faqUnits`, `checks.faqUnitsOmitted`}; không có FAQ thì cả hai là 0.
- **Vị trí trong prompt** (spec mục 9): khối `faq` là khối cố định, sau `</lich_su_thay_doi>` (hoặc sau `</muc_luc>` khi đề không có change log) ở `retrieval`, sau `</de_bai>` ở `full_context`; luôn trước tóm tắt hội thoại. FAQ **không** đi qua truy xuất: chunk FAQ mang `documentId` của `FaqEntry` nên `chunk_filter` (lọc `documentId`, `ingestRunId` của đề) không trả nó, và khớp định danh mục chỉ chạy trên trang đề. `retrieval.unitRefs` vì vậy không chứa `f<n>`.

## K21. API cho trình duyệt (NestJS)

Guard `AuthJwtGuard` ở mọi route; thời gian ISO 8601 có mili giây (`JSON.stringify(new Date)`). "Chủ phiên" = `ChatSession.userId` của phiên chứa tin nhắn. "Quản lý" = `AuthJwtGuard`, `RolesGuard` với `@Roles(Role.LECTURE, Role.ADMIN)`, rồi `AssignmentAccess.findManageable` (vai `lecture` có `userId ∈ Assignment.lecturerIds`, hoặc admin): sinh viên, người từng là giảng viên nhưng đã đổi vai, giảng viên của bài khác → 403 thân mặc định của Nest; bài không thấy được (`draft` của người khác) hoặc không có → 404 thân mặc định. Route có id câu chuyển hay id FAQ nạp bản ghi trước (không có → 404 có `code`), kiểm quyền theo `assignmentId` của nó, rồi mới đọc hay ghi việc khác. Route gửi văn bản tới nhà cung cấp embedding (`POST /faq`, `POST /faq/:id/revise`, `POST /escalations/:id/answer`) có thêm `LlmConsentGuard` như route tải đề của M1: chưa đồng ý → 409 `llm_consent_required`.

| Route | Ai gọi | Thân gửi | Trả về | Lỗi (ngoài 400 DTO, 401) |
|---|---|---|---|---|
| `POST /messages/:id/feedback` | chủ phiên | `{rating: "correct"\|"wrong", reason?: chuỗi ≤ 500}` | 200 `{messageId, feedback: {rating, reason: string\|null, updatedAt}}` | 404 `message_not_found`; 409 `message_not_rateable` |
| `POST /messages/:id/escalate` | chủ phiên | `{}` | 201 (mới) hoặc 200 (đã có) `EscalationStudentView` | 404 `message_not_found`; 409 `message_not_escalatable` |
| `GET /chat/sessions/:id/escalations` | chủ phiên | — | 200 `EscalationStudentView[]` | 404 (thân mặc định như `checkChatSessionOwner`) |
| `GET /notifications?unread=true\|false` | người đã đăng nhập | — | 200 `NotificationView[]` (≤ 50, mới nhất trước; mặc định `false`) | — |
| `POST /notifications/:id/read` | chủ thông báo | — | 204 | 404 `notification_not_found` |
| `GET /escalations?assignmentId=&status=` | quản lý | — | 200 `EscalationLecturerView[]`, mới nhất trước, ≤ 200; không có `assignmentId` → `lecture`: mọi bài mình dạy (không dạy bài nào → `[]`), admin: mọi bài | 403, 404 |
| `POST /escalations/:id/answer` | quản lý | `{question?: 1–2.000, answer: 1–8.000, appliesFromVersion?: int ≥ 1, acknowledgePersonalData?: boolean}` | 201 `{escalation: EscalationLecturerView, faq: FaqView}`; cùng người gọi lại khi lần trước đứt giữa chừng → 201 với nội dung đã lưu ở lần đầu | 403; 404 `escalation_not_found`; 409 `escalation_not_open`, `spec_not_confirmed`; 400 `invalid_applies_from_version`, `personal_data_found` |
| `POST /escalations/:id/link` | quản lý | `{faqEntryId}` | 200 `EscalationLecturerView` | 403; 404 `escalation_not_found`, `faq_not_found`; 409 `escalation_not_open`, `faq_retired` |
| `POST /escalations/:id/close` | quản lý | `{note: 1–1.000}` | 200 `EscalationLecturerView` | 403; 404 `escalation_not_found`; 409 `escalation_not_open` |
| `GET /faq?assignmentId=&status=` | quản lý | — | 200 `FaqView[]` (đồng bộ trạng thái nạp kiểu kéo, như `SpecVersionService.syncIngestion` của M1e) | 403, 404 (thân mặc định của `findManageable`) |
| `POST /faq` | quản lý | `{assignmentId, question: 1–2.000, answer: 1–8.000, appliesFromVersion?, acknowledgePersonalData?}` | 201 `FaqView` | 403, 404; 409 `spec_not_confirmed`; 400 `invalid_applies_from_version`, `personal_data_found` |
| `GET /faq/:id` | quản lý | — | 200 `FaqView` (đồng bộ) | 403; 404 `faq_not_found` |
| `POST /faq/:id/revise` | quản lý | `{question, answer, appliesFromVersion?, acknowledgePersonalData?}` | 201 `FaqView` (mục mới); cùng người gọi lại khi lần trước đứt giữa chừng → 201 với nội dung đã lưu | 403; 404 `faq_not_found`; 409 `faq_retired`, `spec_not_confirmed`; 400 `invalid_applies_from_version`, `personal_data_found` |
| `POST /faq/:id/retire` | quản lý | — | 200 `FaqView` (idempotent; `removalPending: true` khi chưa gỡ được khỏi kho, lần đọc sau gửi lại) | 403; 404 `faq_not_found` |
| `GET /assignments/:id/reports/questions` | quản lý | — | 200 `QuestionReport` | 403, 404 |
| `GET /assignments/:id/spec-versions/:documentId/diff` | như route spec-version của M1e (`AssignmentManageGuard`) | — | 200 `SpecVersionDiffView` | 404 |
| `POST /assignments/:id/spec-versions/:documentId/confirm` (M1e) | như M1e | thêm `changeSummary?: chuỗi 1–4.000` | như M1e | như M1e |
| `GET /assignments/:id` (M1e) | như M1e | — | `currentSpec` thêm khoá cuối `changeSummary: string` **chỉ khi** giảng viên đã xác nhận tóm tắt; chưa có thì vắng khoá (F8 giữ nguyên) | — |
| `GET /chat/get-messages/:id` (M1f) | như M1f | — | tin trợ lý có thêm `feedback?` | — |

`QuestionReport.sections` sắp theo số mục (so từng phần số: `3.9` < `3.10` < `10`), khoá `label:` xếp sau theo nhãn. `wrongRate = wrong / rated`, `null` khi `rated = 0`.

**Độ dài chuỗi** đếm theo code point sau khi `trim` (`CodePointLength`), cùng cách đếm với Pydantic. **Dữ liệu cá nhân trong FAQ:** `POST /faq`, `…/revise`, `…/answer` dò `question` (với `answer` của câu chuyển: câu sẽ dùng, kể cả khi lấy từ câu gốc) và `answer`; khớp mẫu mà thân không có `acknowledgePersonalData: true` → 400 `personal_data_found`, không ghi gì. Không tầng nào tự sửa hay che chữ. Bộ dò chỉ có một bản, ở NestJS (M3c C10); `ai` không dò lại văn bản FAQ. **`feedback.reason`** luôn được lưu, là `null` khi không có lý do.

## K22. Hiển thị trích dẫn FAQ (thêm vào K10)

Trích dẫn `kind = "faq"`: nhãn `"FAQ của giảng viên (" + (section || ref) + ")"`, kèm `"phiên bản {version}"` như K10 (với FAQ, số này là phiên bản đề mà mục FAQ bắt đầu áp dụng). Trích dẫn `kind = "spec"` giữ nguyên K10.

## K23. Mã lỗi mới của NestJS (thêm vào K8)

Thân `{statusCode, code, message}` (I7 của M1), thêm vào hằng `ERROR_CODES` (`backend/src/common/api-error.ts`) và `API_ERROR_MESSAGES` (`frontend/src/lib/api-error.ts`): `message_not_found` (404), `message_not_rateable` (409), `message_not_escalatable` (409), `notification_not_found` (404), `escalation_not_found` (404), `escalation_not_open` (409), `faq_not_found` (404), `faq_retired` (409), `invalid_applies_from_version` (400), `personal_data_found` (400, thân có thêm `kinds: ("email" | "phone" | "student_id")[]`, không rỗng, không trùng, không kèm đoạn chữ khớp; ghi bằng tham số `extra` của `apiError`). Dùng lại của K8: `spec_not_confirmed`, `llm_consent_required`. Khối mới đứng cuối `ERROR_CODES` và cuối `API_ERROR_MESSAGES`, mở đầu bằng chú thích `// K23 (M3)`; test dùng hằng riêng `K23` và so với hợp các bảng, không đếm số cứng, để gộp với khối `C10 (M4)` chỉ là giữ cả hai. K8 của M1 để 403/404 ở thân mặc định của Nest; M3 dùng thân có `code` cho 404 của bản ghi mới (tin nhắn, thông báo, câu chuyển, FAQ); 403 và 404 của `RolesGuard`, `findManageable` giữ thân mặc định ở mọi route.

## Kiểu TypeScript (chép y nguyên vào `backend/src/modules/*/…-views.ts` và `frontend/src/interface/lecturerLoop.interface.ts`)

```ts
type EscalationStatus = 'open' | 'answered' | 'closed';
type EscalationReason = 'not_in_spec' | 'low_confidence' | 'student_flagged';
type FeedbackRating = 'correct' | 'wrong';
interface MessageFeedback { rating: FeedbackRating; reason: string | null; updatedAt: string }
interface EscalationStudentView { id: string; messageId: string; reason: EscalationReason; status: EscalationStatus; createdAt: string; resolvedAt: string | null }
interface EscalationLecturerView { id: string; assignmentId: string; assignmentTitle: string; question: string; botAnswer: string; botStatus: string; reason: EscalationReason; status: EscalationStatus; faqEntryId: string | null; resolutionNote: string | null; createdAt: string; resolvedAt: string | null }
interface FaqView { id: string; assignmentId: string; seq: number; ref: string; question: string; answer: string; appliesFromVersion: number; status: 'published' | 'retired'; ingestStatus: 'queued' | 'running' | 'ready' | 'failed'; ingestError: { code: string; message: string } | null; revisionOf: string | null; sourceEscalationId: string | null; removalPending: boolean; createdAt: string; updatedAt: string }
type PersonalDataKind = 'email' | 'phone' | 'student_id';
type NotificationView =
  | { id: string; kind: 'escalation_resolved'; assignmentId: string; createdAt: string; readAt: string | null; payload: { escalationId: string; messageId: string; sessionId: string; status: 'answered' | 'closed'; faq: { id: string; question: string; answer: string } | null; note: string | null } }
  | { id: string; kind: 'spec_updated'; assignmentId: string; createdAt: string; readAt: string | null; payload: { documentId: string; version: number; changeSummary: string | null } };
interface SectionStats { questions: number; escalations: number; rated: number; wrong: number; wrongRate: number | null }
interface QuestionReport { assignmentId: string; generatedAt: string; totals: SectionStats & { declinedCode: number; answeredByFaq: number; byStatus: Record<'answered' | 'general' | 'not_in_spec' | 'declined_code' | 'out_of_scope' | 'low_confidence', number> }; sections: (SectionStats & { key: string; label: string })[]; unsectioned: SectionStats }
interface VersionDiffSection { status: 'changed' | 'added' | 'removed'; oldKey: string | null; newKey: string | null; oldTitle: string | null; newTitle: string | null; ops: { tag: 'equal' | 'replace' | 'delete' | 'insert'; old: string; new: string }[] }
interface SpecVersionDiffView { documentId: string; version: number; previous: { documentId: string; version: number } | null; state: 'none' | 'pending' | 'ready' | 'unavailable'; sections: VersionDiffSection[]; unchangedCount: number; truncated: boolean; changeSummary: { text: string; source: 'llm' | 'lecturer'; status: 'draft' | 'confirmed' } | null }
```

`previousDocumentId`, `sections`, `changeSummary` của `SpecVersionDiffView` chỉ tới giảng viên. `EscalationLecturerView` không có `userId`, `sessionId`, `messageId` hay tên (spec mục 10). `FaqView.removalPending` = `status` là `retired` mà NestJS chưa nhận 204 của `DELETE` (bot có thể còn dùng mục đó). `assignmentTitle` để bảng câu chuyển hiện tên bài mà không gọi thêm route.

## Fixture

**Khi M4 vào `main` trước hoặc sau M3:** M4 thêm `submissionId: null` vào `JobView` và cho phép đúng khoá đó vắng mặt ở F2, F3 trong `test_examples_validate`. M3b đổi test đó sang `exclude_unset=True`, cách này chấp nhận cả `submissionId` vắng ở F2, F3, F15, F16 (field có mặc định `null`); lúc merge giữ bản `exclude_unset`. `test_real_job_response_has_the_keys_of_fixture_f2` khi đó cộng thêm `submissionId`. Không sửa fixture nào.

**F13 — `faq-ingestion-request.json`:**

```json
{
  "kind": "faq",
  "documentId": "6650a1b2c3d4e5f601234510",
  "assignmentId": "6650a1b2c3d4e5f601234501",
  "courseId": "6650a1b2c3d4e5f601234502",
  "version": 1,
  "faq": {
    "seq": 1,
    "question": "Nếu không đồng ý với điểm chấm tự động thì mình có được phúc khảo không?",
    "answer": "Có. Gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày kể từ khi công bố điểm; giảng viên chấm lại bằng tay."
  },
  "context": {
    "courseName": "Kỹ thuật lập trình",
    "assignmentTitle": "Trạm sạc xe điện"
  }
}
```

**F14 — `ingestion-request-with-previous.json`**:

```json
{
  "kind": "spec",
  "documentId": "6650a1b2c3d4e5f601234521",
  "assignmentId": "6650a1b2c3d4e5f601234501",
  "courseId": "6650a1b2c3d4e5f601234502",
  "storageId": "6650a1b2c3d4e5f601234530",
  "version": 2,
  "format": "md",
  "filename": "spec-1.1.md",
  "language": "vi",
  "context": {
    "courseName": "Kỹ thuật lập trình",
    "assignmentTitle": "Trạm sạc xe điện"
  },
  "previousDocumentId": "6650a1b2c3d4e5f601234520"
}
```

**F15 — `job-succeeded-with-diff.json`** (`outline` rút còn một mục cho ngắn):

```json
{
  "jobId": "6650a1b2c3d4e5f601234540",
  "type": "ingestion",
  "status": "succeeded",
  "stage": "done",
  "attempts": 1,
  "documentId": "6650a1b2c3d4e5f601234521",
  "error": null,
  "result": {
    "ingestRunId": "6650a1b2c3d4e5f601234550",
    "unitCount": 26,
    "chunkCount": 31,
    "specTokens": 7200,
    "tokenEstimate": "chars/3.0",
    "outline": [
      {
        "ref": "s8",
        "page": null,
        "sectionPath": ["Bài tập lớn Kỹ thuật lập trình: Trạm sạc xe điện (phiên bản 1.1)", "3. Nhiệm vụ", "3.2. Nhiệm vụ 2: Tính tiền một phiên sạc"],
        "sectionNo": "3.2"
      }
    ],
    "warnings": [],
    "suggestions": {
      "protectedIdentifiers": ["calculateFee"]
    },
    "embeddingModel": "gemini-embedding-2",
    "versionDiff": {
      "previousDocumentId": "6650a1b2c3d4e5f601234520",
      "previousVersion": 1,
      "sections": [
        {
          "status": "changed",
          "oldKey": "n:3.2",
          "newKey": "n:3.2",
          "oldTitle": "3.2. Nhiệm vụ 2: Tính tiền một phiên sạc",
          "newTitle": "3.2. Nhiệm vụ 2: Tính tiền một phiên sạc",
          "ops": [
            {
              "tag": "equal",
              "old": "… Tổng 90.600 đồng, làm tròn lên thành",
              "new": "… Tổng 90.600 đồng, làm tròn lên thành"
            },
            {
              "tag": "replace",
              "old": "90.000.",
              "new": "91.000."
            }
          ]
        }
      ],
      "unchangedCount": 25,
      "truncated": false
    },
    "changeSummaryDraft": {
      "text": "- Mục 3.2: kết quả ví dụ 2 đổi từ 90.000 thành 91.000.",
      "model": "fake-aux"
    }
  },
  "createdAt": "2026-12-11T08:00:00Z",
  "updatedAt": "2026-12-11T08:00:20Z"
}
```

**F16 — `job-succeeded-faq.json`:**

```json
{
  "jobId": "6650a1b2c3d4e5f601234541",
  "type": "ingestion",
  "status": "succeeded",
  "stage": "done",
  "attempts": 1,
  "documentId": "6650a1b2c3d4e5f601234510",
  "error": null,
  "result": {
    "ingestRunId": "6650a1b2c3d4e5f601234551",
    "unitCount": 1,
    "chunkCount": 1,
    "specTokens": 63,
    "tokenEstimate": "chars/3.0",
    "outline": [
      {
        "ref": "f1",
        "page": null,
        "sectionPath": ["FAQ 1"],
        "sectionNo": null
      }
    ],
    "warnings": [],
    "suggestions": {
      "protectedIdentifiers": []
    },
    "embeddingModel": "fake-embedding"
  },
  "createdAt": "2026-12-11T08:05:00Z",
  "updatedAt": "2026-12-11T08:05:02Z"
}
```

**F17 — `feedback-request.json`:**

```json
{
  "traceId": "0af7651916cd43dd8448eb211c80319c",
  "rating": "wrong"
}
```

**F18 — `answer-stream-faq.sse`** (`ai-api` → NestJS; không có ping, không có `memory` để phép suy ra F19 chỉ là thêm hai id):

```text
event: step
data: {"name":"load_scope"}

event: step
data: {"name":"generate"}

event: delta
data: {"text":"Có. Theo FAQ của giảng viên, bạn gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày kể từ khi công bố điểm [f1]."}

event: step
data: {"name":"verify_citations"}

event: final
data: {"status":"answered","answer":"Có. Theo FAQ của giảng viên, bạn gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày kể từ khi công bố điểm [f1].","citations":[{"documentId":"6650a1b2c3d4e5f601234510","version":1,"ref":"f1","page":null,"section":"FAQ 1","sectionNo":null,"quote":"Gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày kể từ khi công bố điểm","kind":"faq"}],"mode":"full_context","usage":{"inputTokens":7310,"outputTokens":52,"cachedTokens":0,"thinkingTokens":0,"llmCalls":1,"model":"fake-answer","provider":"fake"},"traceId":null,"suggestedTitle":null,"checks":{"citationsDropped":0,"codeBlocksReplaced":0,"codeBlocksReviewed":0,"faqUnits":1,"faqUnitsOmitted":0},"retrieval":null}

```

**F19 — `chat-stream-faq.sse`** (NestJS → trình duyệt; suy ra từ F18 theo "Khung SSE" của chỉ mục M1 như F6 từ F5: giữ mọi khung, thêm hai id vào cuối object `final`; hai id trùng F6 và là hàng thứ ba của `DERIVED` trong `ai/tests/contract/test_cross_lane_fixtures.py`, M3f Task 1):

```text
event: step
data: {"name":"load_scope"}

event: step
data: {"name":"generate"}

event: delta
data: {"text":"Có. Theo FAQ của giảng viên, bạn gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày kể từ khi công bố điểm [f1]."}

event: step
data: {"name":"verify_citations"}

event: final
data: {"status":"answered","answer":"Có. Theo FAQ của giảng viên, bạn gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày kể từ khi công bố điểm [f1].","citations":[{"documentId":"6650a1b2c3d4e5f601234510","version":1,"ref":"f1","page":null,"section":"FAQ 1","sectionNo":null,"quote":"Gửi yêu cầu phúc khảo trên hệ thống trong vòng 3 ngày kể từ khi công bố điểm","kind":"faq"}],"mode":"full_context","usage":{"inputTokens":7310,"outputTokens":52,"cachedTokens":0,"thinkingTokens":0,"llmCalls":1,"model":"fake-answer","provider":"fake"},"traceId":null,"suggestedTitle":null,"checks":{"citationsDropped":0,"codeBlocksReplaced":0,"codeBlocksReviewed":0,"faqUnits":1,"faqUnitsOmitted":0},"retrieval":null,"messageId":"665f00000000000000000704","userMessageId":"665f00000000000000000703"}

```
