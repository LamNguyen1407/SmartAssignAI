# M3d — Backend: thống kê câu hỏi theo mục, thông báo đề cập nhật, khác biệt phiên bản — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Giảng viên xem mỗi mục của đề có bao nhiêu câu hỏi, bao nhiêu câu phải chuyển, tỉ lệ bị đánh dấu sai; sinh viên được báo khi đề đổi phiên bản; giảng viên xem khác biệt giữa hai phiên bản và xác nhận tóm tắt trước khi sinh viên thấy.

**Architecture:** Thống kê là hàm thuần TypeScript chạy trên kết quả `find` của `chatsessions`, `messages`, `escalations` (không gọi AI, spec mục 10); không dùng `aggregate` vì `Model.aggregate` của `fakeModel` (`backend/test/helpers/fake-model.ts`) luôn trả `[]` và một bài tập lớn chỉ có vài nghìn tin. Thông báo đề cập nhật gắn vào `SpecVersionService.confirm` của M1e. Khác biệt và nháp tóm tắt do `ai-worker` tính (M3b) và được kéo về `documentfiles` trong `SpecVersionService.applyJob`, cùng lúc với kết quả nạp.

**Tech Stack:** NestJS 10.4.20, Mongoose 8.18.2, class-validator, jest. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) spec mục 6.1, 7.1, 7.2, 8 bước 4, 10, 11.1, 11.5, 12.4; [chỉ mục M3](2026-12-11-m3-index.md) Q9, Q13-Q15; [phụ lục hợp đồng](2026-12-11-m3-contracts.md) K17, K18, K21, fixture F14, F15; [kế hoạch M1e](2026-12-11-m1e-backend-assignments.md).

**Lane `backend`**, sau [M3c](2026-12-11-m3c-backend-escalation-faq.md).

## Global Constraints

- **Luật chung:** `.superpowers/sdd/shared-constraints.md` thắng khi lệch với plan này; sau đó là spec, phụ lục hợp đồng, chỉ mục M3, rồi plan này. Cài gói mà task ghi tên: đã duyệt. Plan này không cần cài gì. Bước cần chủ repo hoặc nhà cung cấp thật: không làm, ghi "Pending owner: …" vào báo cáo rồi làm tiếp.
- Lane, review theo pathspec `-- backend/`, cách dựng test (`fakeModel`, `listenLocal`/`fetch` hoặc supertest như file spec đang sửa, `describeMongo`), thân lỗi `apiError`, log, Commit, Docker qua Colima và lệnh Verify **như Global Constraints của M3c**. File plan thuộc người điều phối; báo cáo ghi ở `.superpowers/sdd/m3/m3d-report.md`. **Mốc:** spec và kế hoạch đánh giá dẫn theo số mục. Code dẫn theo tên hàm, lớp, khoá; tên đã đối chiếu với nhánh M2 tại `b825f1c`. Lệch với HEAD của nhánh M3 thì code thắng, ghi chỗ lệch vào báo cáo.
- Test của route spec-version thêm vào harness có sẵn của `backend/src/modules/assignment/spec-version.controller.spec.ts` (supertest, `FakeFileStorage`, `startFakeAiServer`), không dựng harness thứ hai.
- Báo cáo chỉ có số tổng hợp: không `userId`, `sessionId`, nội dung câu hỏi hay tên (spec mục 12.4, 2).
- **Hợp đồng chỉ thêm:** `ConfirmSpecDto.changeSummary` tuỳ chọn; `currentSpec.changeSummary` chỉ có mặt khi đã xác nhận, nên test `contract F8` (`assignment.controller.spec.ts`, `toEqual`) giữ nguyên; client M1 không gửi field mới vẫn chạy như cũ.
- Verify: `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| D1 | Chỉ đếm tin trợ lý v2 (`type = 'assistant'`, có `status`) thuộc phiên có `assignmentId` của bài. "Câu hỏi" = một tin trợ lý; "câu chuyển" = tin **còn tồn tại** có `Escalation` (xoá phiên xoá tin nhưng giữ `Escalation`: `ChatService.deleteChatSession`); "được chấm" = có `feedback`; "sai" = `feedback.rating = 'wrong'` | spec mục 10; mọi số của báo cáo cùng một tập tin nhắn nên tỉ lệ đúng |
| D2 | Khoá mục theo Q13; mỗi tin đếm một lần cho mỗi khoá khác nhau trong trích dẫn `kind = 'spec'` của nó; tin không có trích dẫn `spec` nào vào `unsectioned`. Nhãn của khoá = `section` của tin có `_id` lớn nhất | Gộp được qua nhiều phiên bản khi số mục giữ nguyên |
| D3 | `totals` gồm `declinedCode` (đếm `status = 'declined_code'`), `answeredByFaq` (tin có ≥ 1 trích dẫn `kind = 'faq'`) và `byStatus` | spec mục 12.4 (chỉ số gộp xin code); bản đồ yêu cầu M3 mục 22 |
| D4 | Thứ tự của `confirm`: (1) lưu `changeSummary` lên tài liệu (Task 3); (2) khi `currentSpecId` đọc lúc vào route (bài do `AssignmentManageGuard` nạp) khác `null` và khác `documentId`: ghi dấu `noticeDueSince` = lúc đó lên tài liệu `spec` đang xác nhận; (3) đổi `currentSpecId`; (4) còn dấu và bài đang `open` thì gửi `spec_updated` cho người có phiên chat của bài tạo không muộn hơn dấu, gửi xong thì xoá dấu. Lần xác nhận nào cũng gửi khi dấu còn, nên xác nhận lại gửi nốt thông báo mà lần trước mất. Bài không `open` thì không gửi gì và dấu ở lại; mở lại bài không tự gửi, phải xác nhận lại. Người đã có thông báo không nhận bản thứ hai nhờ unique index `{userId, kind, subjectId}` của M3c. Lỗi ghi thông báo → log `spec_update_notify_failed`, `confirm` vẫn 200 | `currentSpecId` đã đổi là trạng thái đúng; thông báo không được làm hỏng nó. **Giới hạn chấp nhận:** đổi v2 → v1 → v2 không báo lại lần hai; xác nhận lại với tóm tắt sửa khác không sửa thông báo cũ (banner chỉ hiện tóm tắt lúc báo); đổi đề lúc bài không `open` mà không xác nhận lại sau khi mở thì sinh viên không được báo. (sửa 2026-12-24 sau review: dấu `noticeDueSince` thay điều kiện "có bản `version` nhỏ hơn"; chỉ báo phiên có từ trước dấu; chỉ gửi khi bài `open`) |
| D5 | `DocumentFile` thêm `previousDocumentId?` (ObjectId, ghi lúc tải lên), `versionDiff?` (Mixed, đúng `VersionDiffResult`), `changeSummary?` (subschema `_id: false`: `text`, `source: 'llm' \| 'lecturer'`, `status: 'draft' \| 'confirmed'`, `model?`, `confirmedBy?`, `confirmedAt?`; mặc định `null`) | `DocumentFile` của M1e chưa có field nào trong ba field này (`backend/src/model/schemas/document.schema.ts`, lớp `DocumentFile`); spec mục 6.1 |
| D6 | `previousDocumentId` = `assignment.currentSpecId` lúc tải lên (bản sinh viên đang thấy), không phải bản có `version` lớn nhất | Tóm tắt nói với sinh viên điều khác so với đề họ đang đọc; bản chưa xác nhận chưa ai thấy |
| D7 | `confirm` nhận `changeSummary?`; có → lưu `status: 'confirmed'`, `source = 'llm'` nếu trùng nguyên văn nháp, không thì `'lecturer'`, `confirmedBy = user.userId`; không gửi → nháp giữ `draft`, sinh viên không thấy. Controller truyền thêm `req.user`, `req.requestId` (tham số cuối, chỉ thêm) | spec mục 8 bước 4 "giảng viên xác nhận" |

## Review Focus

1. Một câu trả lời trích ba đoạn của cùng mục 3.2 → mục 3.2 chỉ tăng 1; trích 3.2 và 3.3 → mỗi mục tăng 1 → Task 1.
2. Câu `not_in_spec` được chuyển không có trích dẫn nào → vẫn được đếm (`unsectioned`); câu chuyển mà tin nhắn đã bị xoá theo phiên không được đếm ở đâu, nên `totals.escalations` có thể nhỏ hơn số `Escalation` của bài → Task 1.
3. Mục không có số ("Ví dụ"), trích dẫn trang PDF chưa có mục (`section` rỗng), mục 3.10 sau 3.9 → khoá và thứ tự đúng → Task 1.
4. Sinh viên mở bài khi nháp tóm tắt chưa xác nhận → không thấy chữ nào của nháp ở bất kỳ route nào → Task 3.
5. Xác nhận lại đúng phiên bản hiện hành → không bản ghi trùng, nhưng gửi nốt thông báo còn thiếu; xác nhận phiên bản đầu tiên → không thông báo → Task 2.

## Cấu trúc file

| File | Trách nhiệm | Task |
|---|---|---|
| `backend/src/modules/report/question-report.ts` (mới) | Hàm thuần `sectionKeyOf`, `buildQuestionReport` | 1 |
| `backend/src/modules/report/report.module.ts`, `report.service.ts`, `report.controller.ts` (mới) | Đọc dữ liệu, quyền, route | 1 |
| `backend/src/modules/assignment/spec-version.service.ts`, `assignment.module.ts`, `assignment.controller.ts` | Thông báo khi đổi đề; `previousDocumentId`; ánh xạ khác biệt; truyền `user` | 2, 3 |
| `backend/src/modules/assignment/spec-diff-view.ts` (mới), `assignment.service.ts` | View khác biệt, `currentSpec.changeSummary` | 3 |
| `backend/src/model/schemas/document.schema.ts`, `backend/src/model/dtos/assignment/confirmSpec.dto.ts` | D5, D7 | 3 |

---

### Task 1: Thống kê câu hỏi theo mục

**Files:**
- Create: `backend/src/modules/report/question-report.ts`, `backend/src/modules/report/question-report.spec.ts`, `backend/src/modules/report/report.module.ts`, `backend/src/modules/report/report.service.ts`, `backend/src/modules/report/report.controller.ts`, `backend/src/modules/report/report.controller.spec.ts`
- Modify: `backend/src/app.module.ts`

**Interfaces:**
- Consumes: `AssignmentAccess.findManageable`, `RolesGuard`, `Roles` (M3c C9; `AssignmentModule` export `AssignmentAccess`); `ChatSession` (`assignmentId`), `Message` (`sessionId`, `type`, `status`, `citations[].kind/section/sectionNo`, `feedback`), `Escalation` (`assignmentId`, `messageId`) model; kiểu `QuestionReport`, `SectionStats` (K21)
- Produces:
  - `interface ReportMessage { id: string; status: string; citations: { kind: string; section: string; sectionNo: string | null }[]; feedback?: { rating: 'correct' | 'wrong' } }`
  - `sectionKeyOf(c: { section: string; sectionNo: string | null }): { key: string; label: string } | null` — Q13: `sectionNo` → khoá đó; `^\s*(\d+(?:\.\d+)*)` khớp `section` → số; `section` khác rỗng → `label:` + NFC, `trim`, gộp khoảng trắng, `toLocaleLowerCase('vi')`; rỗng → `null`
  - `buildQuestionReport(input: { assignmentId: string; messages: ReportMessage[]; escalatedMessageIds: Set<string>; now: Date }): QuestionReport` — D1-D3; `sections` sắp theo số (so từng phần số), khoá `label:` sau cùng theo nhãn
  - `ReportService.questions(user: AuthUser, assignmentId: string): Promise<QuestionReport>` — `findManageable`; `ChatSession.find({assignmentId}).select('_id').exec()` → `Message.find({sessionId: {$in: ids}, type: 'assistant', status: {$exists: true}}).select('status citations feedback').exec()` → `Escalation.find({assignmentId}).select('messageId').exec()`; chỉ đếm câu chuyển có `messageId` trong tập tin vừa đọc (D1)
  - Route `GET /assignments/:id/reports/questions` (`AuthJwtGuard`, `RolesGuard`, `@Roles(Role.LECTURE, Role.ADMIN)`) → 200 `QuestionReport`

- [ ] **Step 1: Viết test**
  - `question-report.spec.ts`: tin trích `3.2. Nhiệm vụ 2…` hai lần và `3.3. …` một lần → `3.2.questions == 1`, `3.3.questions == 1`, `totals.questions == 1`; tin `not_in_spec` không trích dẫn và có trong `escalatedMessageIds` → `unsectioned {questions: 1, escalations: 1}`, `totals.escalations == 1`; `wrong` trên tin trích 3.2 → `3.2 {rated: 1, wrong: 1, wrongRate: 1}`; `correct` → `wrongRate: 0`; không ai chấm → `wrongRate: null`; tin chỉ có trích dẫn `faq` → `unsectioned` và `totals.answeredByFaq == 1`; hai tin `declined_code` → `totals.declinedCode == 2`, `byStatus.declined_code == 2`; `sectionNo: '3.2'` thắng regex; `section: 'Ví dụ'` → `label:ví dụ`; `section: ''`, `sectionNo: null` → không khoá; thứ tự `['3.9', '3.10', '10', 'label:ví dụ']`; hai tin của hai phiên bản cùng mục 3.2 với nhãn khác → một dòng, nhãn của tin sau
  - `report.controller.spec.ts` (fakeModel, `listenLocal`, `authCookie`): giảng viên của bài → 200, đúng khoá `QuestionReport`; tin thuộc phiên của bài khác và tin cũ không `status` không được đếm; thân response không chứa nội dung câu hỏi đã seed, không chứa `userId`; admin → 200; `it.each` giảng viên bài khác, sinh viên, người trong `lecturerIds` có vai `user` (bài `open`) → 403; câu chuyển có tin nhắn đã xoá → không vào `totals.escalations`; bài không có → 404
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/report` — FAIL**
- [ ] **Step 3: Viết code; import `ReportModule` vào `AppModule`**
- [ ] **Step 4: Chạy lại — PASS**
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/report/question-report.ts backend/src/modules/report/question-report.spec.ts backend/src/modules/report/report.module.ts backend/src/modules/report/report.service.ts backend/src/modules/report/report.controller.ts backend/src/modules/report/report.controller.spec.ts backend/src/app.module.ts && git commit -m "feat(backend): report questions per spec section for lecturers" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/report/question-report.ts backend/src/modules/report/question-report.spec.ts backend/src/modules/report/report.module.ts backend/src/modules/report/report.service.ts backend/src/modules/report/report.controller.ts backend/src/modules/report/report.controller.spec.ts backend/src/app.module.ts`

### Task 2: Thông báo đề đã cập nhật

**Files:**
- Modify: `backend/src/modules/assignment/spec-version.service.ts`, `backend/src/modules/assignment/assignment.module.ts`, `backend/src/modules/assignment/assignment.controller.ts`, `backend/src/modules/assignment/spec-version.controller.spec.ts`

**Interfaces:**
- Consumes: `SpecVersionService.confirm(assignment, documentId, dto)`; `AssignmentController.confirmSpec`; `NotificationService.notifyMany(userIds, input)` (M3c Task 5, `NotificationModule` export); `ChatSession` model (đăng ký thêm trong `MongooseModule.forFeature` của `AssignmentModule`)
- Produces:
  - `confirm(assignment, documentId, dto, user: AuthUser, requestId: string)` — controller đổi `@Req() req: { assignment }` thành `@Req() req: RequestWithId & { user; assignment }`
  - Sau khi `findByIdAndUpdate` thành công, theo D4: chỉ gửi khi tài liệu còn dấu `noticeDueSince` và bài đang `open`. Dấu được ghi trước khi đổi `currentSpecId`, khi bản hiện hành lúc vào route khác `null` và khác `documentId`; gửi xong thì đặt lại `null`. `userIds` = `userId` của mọi `ChatSession` có `assignmentId` và `createdAt` không muộn hơn dấu (`find(…).select('userId')`, `notifyMany` tự bỏ trùng) (sửa 2026-12-24 sau review: dấu `noticeDueSince` thay điều kiện "có bản `version` nhỏ hơn"); `notifyMany(userIds, {kind: 'spec_updated', assignmentId, subjectId: documentId, payload: {documentId, version, changeSummary: <text nếu changeSummary.status = 'confirmed', không thì null>}})` trong `try/catch` riêng

- [ ] **Step 1: Viết test** (khối `describe('confirm notifies students')` trong `spec-version.controller.spec.ts`; module test thêm `getModelToken(ChatSession.name)`, `getModelToken(Notification.name)` bằng `fakeModel`): bài có đề v1 hiện hành, hai sinh viên có phiên chat của bài (một người hai phiên), một sinh viên chỉ có phiên bài khác → `confirm` v2 → đúng hai thông báo `spec_updated`, `payload.version == 2`, `payload.changeSummary == null`; `confirm` v2 lần hai → vẫn hai bản ghi, `_id` không đổi; `notifyMany` ném `Error('crash')` ở lần đầu, `confirm` v2 lần hai → đủ hai bản ghi (D4); `confirm` phiên bản đầu tiên của bài mới → không thông báo; thay `NotificationService` bằng bản ném lỗi → `confirm` vẫn 200, `currentSpecId` đã đổi, log `spec_update_notify_failed` có `requestId`; các test `confirm` của M1e còn xanh
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/assignment/spec-version.controller.spec.ts` — FAIL**
- [ ] **Step 3: Viết code; `AssignmentModule` import `NotificationModule`**
- [ ] **Step 4: Chạy lại — PASS; `npm test` — PASS**
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/assignment/spec-version.service.ts backend/src/modules/assignment/assignment.module.ts backend/src/modules/assignment/assignment.controller.ts backend/src/modules/assignment/spec-version.controller.spec.ts && git commit -m "feat(backend): notify students when the current spec changes" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/assignment/spec-version.service.ts backend/src/modules/assignment/assignment.module.ts backend/src/modules/assignment/assignment.controller.ts backend/src/modules/assignment/spec-version.controller.spec.ts`

### Task 3: Khác biệt phiên bản và xác nhận tóm tắt

**Files:**
- Modify: `backend/src/model/schemas/document.schema.ts`, `backend/src/model/schemas/schemas.spec.ts`, `backend/src/model/dtos/assignment/confirmSpec.dto.ts`, `backend/src/modules/assignment/spec-version.service.ts`, `backend/src/modules/assignment/assignment.controller.ts`, `backend/src/modules/assignment/assignment.service.ts`, `backend/src/modules/assignment/spec-version.controller.spec.ts`
- Create: `backend/src/modules/assignment/spec-diff-view.ts`, `backend/test/fixtures/ai-contract/ingestion-request-with-previous.json` (F14), `backend/test/fixtures/ai-contract/job-succeeded-with-diff.json` (F15)

**Interfaces:**
- Consumes: Task 2; `VersionDiffResult`, `IngestionResult.versionDiff/changeSummaryDraft` (M3c Task 2); `buildIngestionRequest(doc, ctx)`, `SpecVersionService.upload/send/applyJob/findSpecVersion/syncIngestion`; `AssignmentService.get` và hàm riêng `currentSpec`; `AssignmentManageGuard`, `RolesGuard`
- Produces:
  - Field D5 trên `DocumentFile`
  - `upload`: `fileModel.create` thêm `previousDocumentId: assignment.currentSpecId ?? undefined` (D6); `buildIngestionRequest` nhận thêm `previousDocumentId?: string` trong tham số `doc` và chỉ đặt khoá `previousDocumentId` (cuối object) khi có; `send` truyền `doc.previousDocumentId` (nên `retry` cũng gửi)
  - `applyJob`, nhánh `succeeded`: `set.versionDiff = result.versionDiff ?? null` (`result` là `IngestionResult`; M4 dùng kiểu `AssessmentJobView` riêng nên không phải thu hẹp kiểu); `result.changeSummaryDraft` khác `null`/`undefined` → `set.changeSummary = {text, source: 'llm', status: 'draft', model}`
  - `toSpecVersionDiffView(doc: DocumentFile, previous: DocumentFile | null): SpecVersionDiffView` (`spec-diff-view.ts`) — không `previousDocumentId` → `state: 'none'`; `queued`/`running` → `'pending'`; `ready` có `versionDiff` → `'ready'`; còn lại → `'unavailable'`; `sections: []`, `unchangedCount: 0`, `truncated: false` khi không `ready`
  - `toView` (chi tiết phiên bản, F7) không thêm field nào; `SpecVersionService.diff(assignment, documentId, requestId): Promise<SpecVersionDiffView>` — đồng bộ như `get` (gọi `syncIngestion` trên bản đó) rồi đọc bản trước
  - Route `GET /assignments/:id/spec-versions/:documentId/diff` với `@UseGuards(AuthJwtGuard, RolesGuard, AssignmentManageGuard)` và `@Roles(Role.LECTURE, Role.ADMIN)` như `getSpec`
  - `ConfirmSpecDto.changeSummary?: IsOptional, IsString, CodePointLength(1, 4000)` với `@Transform` trim (D7; route `confirm` dùng `ValidationPipe({ transform: true })`); `confirm` lưu `changeSummary` **trước** khi đổi `currentSpecId` (D4), nên sinh viên không bao giờ thấy đề mới mà thiếu tóm tắt đã xác nhận, và `payload.changeSummary` của Task 2 có chữ đã xác nhận
  - hàm riêng `currentSpec` của `AssignmentService` thêm khoá `changeSummary` bằng `file.changeSummary.text` chỉ khi `file.changeSummary?.status === 'confirmed'`; không thì **không có khoá** (K21)

- [ ] **Step 1: Viết test** (trong `spec-version.controller.spec.ts`, harness sẵn có):
  - tải v2 khi v1 hiện hành → thân job có cùng tập khoá (kể cả lồng) với `ingestion-request-with-previous.json`, `previousDocumentId` = id v1; tải bản đầu → cùng tập khoá với `ingestion-request.json` của M1 (không `previousDocumentId`); `retry` của v2 sau khi job đầu bị từ chối → vẫn gửi `previousDocumentId`
  - job trả F15 → `GET …/diff` `state: 'ready'`, `sections` `toEqual` `result.versionDiff.sections` của fixture, `changeSummary {source: 'llm', status: 'draft'}`
  - trước `confirm`: sinh viên `GET /assignments/:id` và `GET /notifications` → `JSON.stringify` của thân không chứa chữ của nháp
  - lần ghi `currentSpecId` ném lỗi → `changeSummary` đã lưu, `currentSpecId` cũ, không thông báo; gọi lại → đủ cả ba
  - `confirm` với `changeSummary` đã sửa → `source: 'lecturer'`, `status: 'confirmed'`, `confirmedBy` = giảng viên; sinh viên thấy chữ đó ở `currentSpec.changeSummary` và `payload.changeSummary` của thông báo; `confirm` với chữ trùng nháp → `source: 'llm'`; `changeSummary` 4.001 ký tự → 400; `confirm` không gửi field → chạy như M1e, `currentSpec` không có khoá `changeSummary`; test `contract F8` còn xanh
  - `diff` của bản đầu → `state: 'none'`; job còn `running` → `'pending'`; `succeeded` không có `versionDiff` (`job-succeeded.json` của M1) → `'unavailable'`; sinh viên gọi `diff` → 403
  - `schemas.spec.ts`: `DocumentFile` không có ba field mới vẫn hợp lệ; `changeSummary.status: 'x'` → lỗi
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/assignment src/model` — FAIL**
- [ ] **Step 3: Viết code; chép nguyên văn F14, F15 từ phụ lục**
- [ ] **Step 4: Chạy lại — PASS; chạy Verify — PASS**
- [ ] **Step 5: Commit**: `git add -- backend/src/model/schemas/document.schema.ts backend/src/model/schemas/schemas.spec.ts backend/src/model/dtos/assignment/confirmSpec.dto.ts backend/src/modules/assignment/spec-version.service.ts backend/src/modules/assignment/assignment.controller.ts backend/src/modules/assignment/assignment.service.ts backend/src/modules/assignment/spec-version.controller.spec.ts backend/src/modules/assignment/spec-diff-view.ts backend/test/fixtures/ai-contract/ingestion-request-with-previous.json backend/test/fixtures/ai-contract/job-succeeded-with-diff.json && git commit -m "feat(backend): show spec version diffs and confirm the change summary" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/document.schema.ts backend/src/model/schemas/schemas.spec.ts backend/src/model/dtos/assignment/confirmSpec.dto.ts backend/src/modules/assignment/spec-version.service.ts backend/src/modules/assignment/assignment.controller.ts backend/src/modules/assignment/assignment.service.ts backend/src/modules/assignment/spec-version.controller.spec.ts backend/src/modules/assignment/spec-diff-view.ts backend/test/fixtures/ai-contract/ingestion-request-with-previous.json backend/test/fixtures/ai-contract/job-succeeded-with-diff.json`

---

## Self-review

- **Spec coverage:** spec mục 10 (ba số theo mục, không gọi AI) → Task 1; spec mục 12.4 (số xin code gộp) → Task 1 (D3); spec mục 7.2 (quyền báo cáo) → Task 1; spec mục 8 bước 4 (giảng viên xác nhận, sinh viên được báo) → Task 2, 3; spec mục 6.1 (`changeSummary`) → Task 3; spec mục 7.1 (kéo kết quả khi đọc, không cron) → Task 3 dùng lại `syncIngestion`/`applyJob`. Khoá mục dùng chung với M5 `specSections` (spec mục 11.1) và M6 (spec mục 11.5) theo Q13.
- **Type consistency:** `QuestionReport`, `SectionStats`, `SpecVersionDiffView`, `NotificationView` đúng K21; `VersionDiffResult` từ M3c Task 2; `notifyMany` đúng chữ ký M3c Task 5. Tên đã đối chiếu tại `b825f1c`: `SpecVersionService.confirm/upload/send/applyJob/syncIngestion/findSpecVersion`, `buildIngestionRequest`, `AssignmentController.confirmSpec/getSpec`, `AssignmentManageGuard`, `RolesGuard`, `AssignmentService.get` và `currentSpec`, `ConfirmSpecDto`, `DocumentFile`.
- **Review Focus:** năm dòng, test ở Task 1, 2, 3.
