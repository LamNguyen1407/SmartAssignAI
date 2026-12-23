# M3c — Backend: phản hồi, chuyển câu hỏi, FAQ, thông báo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Sinh viên đánh dấu đúng/sai và chuyển một câu trả lời cho giảng viên; giảng viên trả lời một lần thành FAQ được nạp vào kho tri thức; sinh viên đã hỏi nhận thông báo trong ứng dụng.

**Architecture:** Ba collection mới do NestJS ghi (`escalations`, `faqentries`, `notifications`) và field `Message.feedback`. Bốn module mới: `message` (route của chủ phiên trên một tin nhắn), `notification`, `faq`, `escalation`. Mọi lời gọi `ai-api` đi qua `AiClientService` của M1e (`backend/src/modules/ai/ai-client.service.ts`); trạng thái nạp FAQ được kéo khi giảng viên đọc danh sách, như `SpecVersionService.syncIngestion` của M1e làm với phiên bản đề. Trả lời câu chuyển, sửa và rút FAQ là **một** chuyển trạng thái nguyên tử trong Mongo, theo sau là các bước idempotent mà lần gọi lại hay lần đọc sau làm nốt (C5, C6).

**Tech Stack:** NestJS 10.4.20, Mongoose 8.18.2, class-validator, class-transformer (bản trong `backend/node_modules`), jest. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) spec mục 5.3, 6.1, 7.1, 7.2, 10, 12.1, 12.2; [chỉ mục M3](2026-12-11-m3-index.md) Q2, Q8-Q12, Q18, Q19, Q24; [phụ lục hợp đồng](2026-12-11-m3-contracts.md) K16, K19, K20, K21, K23, fixture F13, F16–F19; [ADR 002](../../adr/002-ai-service-khong-giu-trang-thai.md).

**Lane `backend`**, plan đầu của lane; sau nó là [M3d](2026-12-11-m3d-backend-reports-spec-versions.md).

## Global Constraints

- **Luật chung:** `.superpowers/sdd/shared-constraints.md` thắng khi lệch với plan này; sau đó là spec, phụ lục hợp đồng, chỉ mục M3, rồi plan này. Cài gói mà task ghi tên: đã duyệt. Plan này không cần cài gì. Bước cần chủ repo hoặc nhà cung cấp thật: không làm, ghi "Pending owner: …" vào báo cáo rồi làm tiếp.
- Lane `backend`: chỉ tạo và sửa file dưới `backend/`. Hợp đồng với `ai-api` là K16, K19, K20 và fixture chép byte-giống vào `backend/test/fixtures/ai-contract/`; hợp đồng với trình duyệt là K21, K23 và F19 ở `backend/test/fixtures/browser-contract/`. File plan thuộc người điều phối; báo cáo ghi ở `.superpowers/sdd/m3/m3c-report.md`. Không push, không đổi nhánh.
- **Review theo lane:** `git log --oneline BASE..HEAD -- backend/`, `git diff --stat BASE..HEAD -- backend/`, `git diff -U10 BASE..HEAD -- backend/`; trước khi báo xong `git status --porcelain -- backend/` và `git diff -- backend/`.
- **Mốc:** spec và kế hoạch đánh giá dẫn theo số mục. Code dẫn theo tên hàm, lớp, khoá; tên đã đối chiếu với nhánh M2 tại `b825f1c`. Lệch với HEAD của nhánh M3 thì code thắng, ghi chỗ lệch vào báo cáo.
- TDD. Test route dựng như `backend/src/modules/chat/chat.stream.spec.ts` (M1f): `Test.createTestingModule` với `{provide: getModelToken(X.name), useValue: fakeModel()}`, `listenLocal(app)` và `fetch` của Node; cookie bằng `authCookie({userId, role})` (`backend/test/helpers/auth.ts`); `ai-api` giả bằng `startFakeAiServer` (`backend/test/helpers/fake-ai-server.ts`); fixture đọc bằng `readContractJson`/`readContractFixture` (`backend/test/helpers/contract-fixtures.ts`). `fakeModel.create` không áp mặc định của schema và không kiểm unique index: service ghi rõ field trạng thái lúc tạo (`status: 'open'`, `ingestStatus: 'queued'`, như `SpecVersionService.upload` ghi `ingestStatus`), còn ca cần unique index hay cập nhật có điều kiện thật (C3, C5, C6; gọi `await Model.init()` để index có trước khi ghi) chạy trên MongoDB bằng `describeMongo` + `MongooseModule.forRoot(uri, {dbName: randomDbName()})`, drop sau test, như `backend/src/modules/course/course-files.mongo.spec.ts`. `fakeModel` đã có `$setOnInsert`, `$inc`, `$in`, `$lt`, `$exists`, `$or`; `findByIdAndUpdate` của nó gán thẳng object (không hiểu `$set`), không có `lean`, `distinct`, `$unset`; lọc `null` không khớp field vắng mặt (dùng `$exists: false`); Task 1 bổ sung `createdAt`/`updatedAt` cho `create` và `_id`, `createdAt`, `updatedAt` cho upsert vì các view cần chúng → service ghi bằng `updateOne({_id}, {$set: …})` hoặc `findOneAndUpdate`, đọc bằng `find`.
- `ValidationPipe` toàn cục **không** transform: route có DTO cần `trim` hay đổi kiểu dùng `@Body(new ValidationPipe({ transform: true }))` như route stream của `chat.controller.ts` (query cũng vậy). Độ dài chuỗi dùng `CodePointLength(min, max)` (`backend/src/common/max-code-points.ts`) kèm `@Transform` trim như `AskQuestionDto`, để khớp cách đếm của `ai-api`.
- Lỗi nghiệp vụ ném bằng `apiError(code, message)` (`backend/src/common/api-error.ts`), thân `{statusCode, code, message}`; mã đúng K21, K23 (Q24).
- Log bằng `Logger` của Nest, một dòng mỗi sự kiện, có `requestId`; không ghi câu hỏi, câu trả lời, lý do phản hồi, `userId` gốc.
- **Commit:** `git add -- <paths> && git commit -m "<message>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>` (lệnh đủ ở từng task); không `git add -A`/`.`, `git stash`, `git reset`, `git checkout -- <path>`; `index.lock: File exists` → đợi 2 giây, chạy lại, tối đa 10 lần.
- **Docker qua Colima:** lane chỉ kiểm `docker compose -f deploy/compose.dev.yml ps mongo` healthy; không `up`/`down`/`restart`, không `colima stop|start|delete`, không Docker Desktop.
- **Hợp đồng chỉ thêm:** field schema mới đều tuỳ chọn hoặc có mặc định; route cũ giữ thân lỗi cũ.
- Không in giá trị `.env*`; không tên, MSSV thật trong fixture.
- Verify: `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build` (không `npm run lint` vì có `--fix`).

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| C1 | "Tin trợ lý v2" = `type === 'assistant'` và có `status`. Chỉ tin này nhận phản hồi và chuyển giảng viên; tin khác → 409 | Tin cũ không có `traceId`, `citations` |
| C2 | Câu hỏi của `Escalation` = tin `user` gần nhất cùng phiên có `_id` nhỏ hơn tin trợ lý (`find({sessionId, type: 'user', _id: {$lt: id}}).sort({_id: -1}).limit(1)`) | `ChatStreamService.finish` (M1f) `insertMany` tin người dùng trước tin trợ lý, `_id` tăng theo thứ tự mảng |
| C3 | Idempotent: `escalate` tìm theo `messageId` trước, chưa có thì `create`; `create` ném mã 11000 (hai lần bấm cùng lúc) → đọc lại, trả 200. `notify` ghi bằng `updateOne(filter, {$setOnInsert: …}, {upsert: true})` trên khoá unique | Bấm hai lần không sinh hai bản ghi (req R56) |
| C4 | `FaqEntry.seq` cấp bằng `findOneAndUpdate({_id}, {$inc: {faqSeq: 1}}, {new: true})` trên `Assignment`, như `specVersionSeq` trong `SpecVersionService.upload` | Hai giảng viên tạo FAQ cùng lúc không trùng `f<seq>` |
| C5 | **Sửa, rút FAQ.** (1) Kiểm quyền; mục không còn `published` thì sang C5a, không kiểm tiếp; còn lại kiểm hết đầu vào ( `spec_not_confirmed`, khoảng phiên bản, dữ liệu cá nhân). (2) Một `updateOne({_id, status: 'published'}, {$set: {status: 'retired', retiredAt, retiredBy, replacement?}})`; `replacement` = `{question, answer, appliesFromVersion}` chỉ khi sửa; không khớp → 409 `faq_retired` (sửa) hoặc 200 (rút). (3) `deleteDocument(cũ)`, thành công → `removedAt`; lỗi → log `faq_removal_deferred`, để lần sau. (4) Có `replacement` → tạo mục mới `published` với `revisionOf` (tìm trước, 11000 → đọc lại), ghi `replacedBy` vào mục cũ. (5) Gửi job nạp mục mới **chỉ khi** không còn mục đã rút nào chờ gỡ (C5b). Các bước 3–5 nằm trong `settle(entry)`, gọi lại bao nhiêu lần cũng ra cùng kết quả | Không lúc nào có hai bản cùng `published` hay cùng ở trong kho; đứt giữa chừng chỉ để lại một khoảng trống ngắn tới lần đọc sau. `ai-api` tắt lúc rút: mục cũ còn trong kho tới khi gỡ được, giao diện nói đúng điều đó (`removalPending`) |
| C5a | `settle` chạy ở: lời gọi `revise`/`retire` ban đầu; gọi lại `revise` của cùng `retiredBy` khi có `replacement` mà `replacedBy` chưa có, hoặc mục mới còn `queued` chưa có `ingestJobId` (→ 201 với nội dung đã lưu; ca khác → 409 `faq_retired`); `retire` gọi lại; `GET /faq`, `GET /faq/:id`, `GET /escalations`. Mục còn dở = `{status: 'retired', $or: [{removedAt: {$exists: false}}, {replacement: {$exists: true}, replacedBy: {$exists: false}}]}`. Lỗi của một mục trong lúc đọc → log `faq_settle_failed`, không làm hỏng lần đọc | Không cron, cùng cách kéo của M1e |
| C5b | Mục `published` chưa có `ingestJobId` được gửi lại ở các lần đọc trên, trừ khi nó có `revisionOf` và bài còn **bất kỳ** mục `retired` nào chưa có `removedAt`. Kiểm cả bài chứ không chỉ mục liền trước, vì sửa hai lần liền (A → B → C) lúc `DELETE` A chưa xong thì C không được vào kho cạnh A. Lần gửi lại đua với `retire` không đưa mục đã rút trở lại: `ai` gỡ vĩnh viễn (K16) | P-m3c-2 của review; K16 |
| C6 | **Trả lời câu chuyển.** (1) Kiểm quyền; câu không còn `open` thì chỉ xét ca gọi lại, không kiểm tiếp; còn lại kiểm hết đầu vào như C5. (2) Giành: `updateOne({_id, status: 'open'}, {$set: {status: 'answered', answeredBy, resolvedAt, resolution: {question, answer, appliesFromVersion}}})`; không khớp và không phải ca gọi lại → 409 `escalation_not_open`, chưa có FAQ nào được tạo. (3) `finish(escalation)`: tạo FAQ từ `resolution` với `sourceEscalationId` (tìm trước, 11000 → đọc lại), ghi `faqEntryId`, gửi job nạp, `notify`, ghi `settledAt`. `finish` idempotent; gọi lại ở: `answer`/`link`/`close` của cùng `answeredBy` khi chưa có `settledAt` (→ mã thành công, nội dung lần đầu thắng), và `GET /escalations` cho mọi câu đã giải quyết thiếu `settledAt` của các bài đang đọc | Hai giảng viên trả lời cùng lúc: người thua không để lại FAQ. Tiến trình chết ở bất kỳ bước nào: lần gọi hoặc lần đọc sau ra đúng một FAQ `published` |
| C6a | Unique index trên `faqentries`: `{sourceEscalationId: 1}` và `{revisionOf: 1}`, mỗi cái với `partialFilterExpression: {<field>: {$exists: true}}`. Mục sửa **không** chép `sourceEscalationId`; index không lọc theo `status` | Nếu lọc `published`, câu chuyển còn dở có FAQ đã bị rút sẽ sinh lại FAQ đó |
| C6b | `link`, `close` cũng giành bằng `updateOne({_id, status: 'open'}, …)` rồi `finish` (chỉ còn bước `notify`, `settledAt`). `notify` ném lỗi → log `escalation_notify_failed`, không ghi `settledAt`, route vẫn thành công | Thông báo không mất; lần đọc sau gửi lại, unique index chặn bản trùng |
| C7 | Người hỏi tìm lúc giải quyết: `Escalation.sessionId → ChatSession.userId`; phiên đã xoá → không thông báo, log `escalation_asker_missing`, vẫn ghi `settledAt` | Q8, Q19 |
| C8 | Gửi điểm sang `ai-api` sau khi lưu Mongo, chỉ khi tin có `traceId`, thân đúng `{traceId, rating}`; `reason` ở lại Mongo. `AiServiceUnavailableError`/`AiServiceRejectedError` → log `feedback_score_failed` kèm `code`, route vẫn 200 | Q11, K19 |
| C9 | Mọi route `/faq`, `/escalations` và báo cáo của M3d: `@UseGuards(AuthJwtGuard, RolesGuard)` + `@Roles(Role.LECTURE, Role.ADMIN)` như `assignment.controller.ts`, rồi `findManageable`. `assignment-access.ts` nhận **đúng** thay đổi của commit M4 `2034550`: `isLecturerOf` thêm `user.role === Role.LECTURE &&`, dòng cuối của `canSee` thành `return isLecturerOf(user, assignment);`. Không thêm hàm nào vào file đó | Cùng luật với phần còn lại của repo; người đã đổi vai mà id còn trong `lecturerIds` không giữ quyền; gộp với M4 không xung đột |
| C10 | `findPersonalData(text): PersonalDataKind[]` (`backend/src/common/personal-data.ts`) dò, **không sửa chữ**. Mẫu có cờ `u`, ranh giới viết bằng lookaround Unicode (vì `\b`, `\w` của JavaScript chỉ biết ASCII): `email`; `phone` = `0` hoặc `+84` theo sau là chín chữ số, cho phép một dấu cách, chấm hoặc gạch giữa các số; `student_id` = nhãn (`MSSV`, `MSV`, `mã số sinh viên`, `mã sinh viên`, `student id`) rồi 5–10 chữ số, giữa hai phần cho phép khoảng trắng, `:`, `=`, `_`, `#`, `-`, "là", "is"; hoặc dãy trần đúng 7–8 chữ số. Chạy trên `question`, `answer` lúc tạo, sửa, trả lời; khớp mà không có `acknowledgePersonalData: true` → 400 `personal_data_found` | Người điều phối chốt: không gì bị sửa âm thầm, một bản cài đặt ở NestJS |
| C10a | Giới hạn, ghi trong chú thích đầu file: **bỏ sót** tên người, tài khoản mạng xã hội, địa chỉ, mã sinh viên có chữ cái, mã ngắn dưới 7 hoặc 9–10 chữ số không nhãn, số viết bằng chữ hoặc nằm trong ảnh, số điện thoại nước khác; **báo nhầm** số tự nhiên 7–8 chữ số (ví dụ `1000000` trong đề). Báo nhầm chỉ tốn một lần đánh dấu xác nhận | Giảng viên là người quyết định; giao diện nhắc cả những thứ bộ dò không thấy (M3e) |
| C11 | `LlmConsentGuard` (`backend/src/modules/me/llm-consent.guard.ts`, `MeModule` export) đứng sau `AuthJwtGuard`, `RolesGuard` ở `POST /faq`, `POST /faq/:id/revise`, `POST /escalations/:id/answer` | K21; cùng luật với route tải đề |
| C12 | `notifyMany` bắt lỗi trùng khoá 11000 của từng upsert và coi là đã có | Hai lời gọi cùng lúc trên một khoá unique có thể làm một upsert ném 11000 |
| C13 | `createIngestion` ném `AiServiceRejectedError` → như nhánh đó của `SpecVersionService.send`: `ingestStatus: 'failed'`, `ingestError {code: 'internal_error', message}`, route vẫn 201; `AiServiceUnavailableError` → log `faq_ingest_deferred`, giữ `queued` | Không có nhánh này thì route trả 500 và mỗi lần đọc lại gửi lại |
| C14 | Schema không đặt `maxlength`; độ dài chỉ kiểm ở DTO bằng `CodePointLength` | `maxlength` của Mongoose đếm đơn vị UTF-16, lệch với DTO và `ai-api`; không schema nào của repo dùng nó |

## Review Focus

1. Sinh viên bấm "Hỏi giảng viên" hai lần (hoặc hai tab) → một `Escalation`, lần hai 200 cùng `id` → Task 4 (có ca Mongo thật).
2. `feedback`/`escalate` trên tin của phiên người khác, tin `user`, tin trợ lý cũ không `status` → 404/409; người lạ không biết tin có tồn tại → Task 3, 4.
3. Giảng viên đọc câu chuyển: không thấy `userId`, `sessionId`, `messageId`; giảng viên bài khác, sinh viên, người đã đổi vai → 403 ở **từng** route `/escalations`, `/faq`, câu chuyển vẫn `open`; admin được phép → Task 6, 7, 8.
4. `ai-api` tắt khi tạo FAQ → FAQ `queued`, lần đọc sau gửi lại; tắt khi sửa/rút → 200/201, `removalPending: true`, mục mới chưa nạp cho tới khi mục cũ được gỡ → Task 6, 7.
5. Hai giảng viên cùng trả lời một câu chuyển → một 201, một 409, đúng **một** FAQ trong `faqentries` và một `documentId` được nạp; tiến trình chết giữa hai bước bất kỳ rồi gọi lại → vẫn đúng một FAQ `published` → Task 8 (Mongo thật).
6. Câu hỏi hoặc câu trả lời có email, số điện thoại, mã số → 400 nêu loại, không bản ghi nào, câu chuyển vẫn `open`; gửi lại kèm xác nhận → lưu nguyên văn → Task 6, 8.
7. Hai `revise` song song, `revise` đua `retire`, `retire` đua lần gửi lại, tiến trình chết giữa hai bước → không bao giờ hai bản `published`, mục đã rút không trở lại kho → Task 7 (Mongo thật).

## Cấu trúc file

| File | Trách nhiệm | Task |
|---|---|---|
| `backend/src/model/schemas/escalation.schema.ts`, `faqEntry.schema.ts`, `notification.schema.ts` (mới); `message.schema.ts`, `assignment.schema.ts`; `backend/src/common/api-error.ts` | Model, hằng, mã lỗi K23 | 1 |
| `backend/src/common/personal-data.ts` (mới) | C10 | 1 |
| `backend/test/helpers/fake-model.ts` | Dấu thời gian, `_id` khi upsert | 1 |
| `backend/src/modules/ai/ai-contract.ts`, `ai-client.service.ts` | Kiểu K16..K20, `sendFeedback` | 2 |
| `backend/src/modules/message/*` (mới) | Phản hồi, chuyển câu hỏi phía sinh viên | 3, 4 |
| `backend/src/modules/notification/*` (mới) | Ghi và đọc thông báo | 5 |
| `backend/src/modules/faq/*` (mới), `assignment-access.ts` | `/faq`: tạo, đọc, đồng bộ; sửa, rút; C9 | 6, 7 |
| `backend/src/modules/escalation/*` (mới) | `/escalations`, view | 4, 8 |

---

### Task 1: Model, mã lỗi, bộ dò dữ liệu cá nhân, `fakeModel`

**Files:**
- Create: `backend/src/model/schemas/escalation.schema.ts`, `backend/src/model/schemas/faqEntry.schema.ts`, `backend/src/model/schemas/notification.schema.ts`, `backend/src/common/personal-data.ts`, `backend/src/common/personal-data.spec.ts`
- Modify: `backend/src/model/schemas/message.schema.ts`, `backend/src/model/schemas/assignment.schema.ts`, `backend/src/model/schemas/schemas.spec.ts`, `backend/src/common/api-error.ts`, `backend/src/common/api-error.spec.ts`, `backend/test/helpers/fake-model.ts`, `backend/src/test-helpers/fake-model.spec.ts`

**Interfaces:**
- Consumes: `ANSWER_STATUSES`, `Citation`, `AnswerChecks` (`message.schema.ts`); `INGEST_STATUSES`, `IngestError` (`document.schema.ts`); `Assignment` (`assignment.schema.ts`); `ERROR_CODES`, `apiError`
- Produces:
  - `ESCALATION_REASONS = ['not_in_spec', 'low_confidence', 'student_flagged'] as const`, `ESCALATION_STATUSES = ['open', 'answered', 'closed'] as const`, `FAQ_STATUSES = ['published', 'retired'] as const`, `NOTIFICATION_KINDS = ['escalation_resolved', 'spec_updated'] as const`, `FEEDBACK_RATINGS = ['correct', 'wrong'] as const`
  - `Escalation` (`escalations`, `timestamps: true`): `assignmentId`, `messageId`, `sessionId` (ObjectId, bắt buộc), `question`, `botAnswer`, `botStatus` (enum `ANSWER_STATUSES`), `reason`, `status` (mặc định `open`), `answeredBy?`, `resolution?` (subschema `_id: false`: `question`, `answer`, `appliesFromVersion`; C6), `faqEntryId?`, `resolutionNote?`, `resolvedAt?`, `settledAt?`. Index `{messageId: 1}` unique; `{assignmentId: 1, status: 1, createdAt: -1}`; `{sessionId: 1}`. Không `maxlength` (C14)
  - `FaqEntry` (`faqentries`, `timestamps: true`): `assignmentId`, `seq` (≥ 1), `question`, `answer`, `appliesFromVersion` (≥ 1), `authorId`, `status` (mặc định `published`), `revisionOf?`, `sourceEscalationId?`, `ingestJobId?`, `ingestStatus` (enum `INGEST_STATUSES`, mặc định `queued`), `ingestError?` (subschema `IngestError` của M1e), `retiredAt?`, `retiredBy?`, `removedAt?`, `replacement?` (cùng subschema với `Escalation.resolution`), `replacedBy?` (C5). Các field `?` không có mặc định `null`, để `$exists` đúng. Index `{assignmentId: 1, seq: 1}` unique; `{assignmentId: 1, status: 1}`; hai unique partial của C6a
  - `Notification` (`notifications`, `timestamps: true`): `userId`, `kind`, `assignmentId`, `subjectId`, `payload` (Mixed), `readAt?`. Index `{userId: 1, kind: 1, subjectId: 1}` unique; `{userId: 1, createdAt: -1}`
  - `Message.feedback?: MessageFeedback` (subschema `_id: false`: `rating` enum, `reason: string | null` mặc định `null`, `updatedAt`); `AnswerChecks` thêm `faqUnits?`, `faqUnitsOmitted?` (`@Prop()`, **không** mặc định, như `codeBlocksReviewed` của K12, để tin cũ không đổi); `Assignment.faqSeq: number` (mặc định 0, `min: 0`, field cuối của lớp)
  - `ERROR_CODES` thêm mười mã K23 ở cuối, sau chú thích `// K23 (M3)`; `api-error.spec.ts`: thêm hằng `K23` (mã → số HTTP), so `Object.keys(ERROR_CODES).sort()` với khoá của `{...CODES, ...K23}` và lặp kiểm status trên hợp đó; bỏ `toHaveLength(15)` và chữ "fifteen" ở tên test, sửa chú thích "Mười lăm mã lỗi…" của `api-error.ts` cho không ghi số. M4 làm cùng kiểu với `C10`, gộp thành `{...CODES, ...C10, ...K23}`
  - `type PersonalDataKind = 'email' | 'phone' | 'student_id'`; `findPersonalData(text: string): PersonalDataKind[]` (C10; không trùng, theo thứ tự của kiểu)
  - `fakeModel`: `create` thêm `createdAt`, `updatedAt` (dữ liệu truyền vào thắng); upsert chèn thêm `_id`, `createdAt`, `updatedAt` khi thiếu. Không đổi gì khác; mọi test đang dùng nó còn xanh

- [ ] **Step 1: Viết test** (`validateSync()` như `schemas.spec.ts` sẵn có): `Escalation` thiếu `messageId` → lỗi; `status` mặc định `open`; `reason: 'x'` → lỗi; `EscalationSchema.indexes()` chứa `[{messageId: 1}, {unique: true}]`; `FaqEntry` `seq: 0` → lỗi, `FaqEntrySchema.indexes()` chứa hai unique partial của C6a; `question` 2.000 emoji hợp lệ; `Notification` `kind: 'x'` → lỗi; `Message` không `feedback` hợp lệ, `feedback.rating: 'up'` → lỗi, `'wrong'` hợp lệ; `Message` với `checks: {citationsDropped: 0, codeBlocksReplaced: 0, faqUnits: 1}` → `toObject().checks.faqUnits === 1`, không truyền → khoá vắng; `personal-data.spec.ts` (bảng `it.each`, dữ liệu tự đặt): `sv.gia@example.com`, `nguyễnvăn@example.com` → `['email']`; `0912345678`, `0912 345 678`, `0912.345.678`, `+84912345678`, `0912345678ạ` → `['phone']`; `MSSV: 20201234`, `MSSV là 2012345`, `MSSV_2012345`, `2012345` → `['student_id']`; chuỗi có cả ba → ba loại; `Nộp trước 23:59, tối đa 10 điểm`, `Mục 3.2, 90.000 đồng`, `ngày 21/09/2026`, `1.000.000 đồng` → `[]`; ca bỏ sót đã biết `SV1234`, `hai không một hai` → `[]` và ca báo nhầm `1000000` → `['student_id']` (khoá giới hạn C10a); chuỗi 8.000 ký tự `a@` lặp lại xong dưới 100 ms; `fake-model.spec.ts`: `create` và upsert trả bản ghi có `_id`, `createdAt`, `updatedAt`; `api-error.spec.ts` theo bảng mới
- [ ] **Step 2: Chạy `cd backend && npx jest src/model/schemas src/common src/test-helpers` — FAIL**
- [ ] **Step 3: Viết schema, mã lỗi, `findPersonalData`, sửa `fakeModel`**
- [ ] **Step 4: Chạy lại — PASS; `npm test` — PASS**
- [ ] **Step 5: Commit**: `git add -- backend/src/model/schemas/escalation.schema.ts backend/src/model/schemas/faqEntry.schema.ts backend/src/model/schemas/notification.schema.ts backend/src/model/schemas/message.schema.ts backend/src/model/schemas/assignment.schema.ts backend/src/model/schemas/schemas.spec.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/src/common/personal-data.ts backend/src/common/personal-data.spec.ts backend/test/helpers/fake-model.ts backend/src/test-helpers/fake-model.spec.ts && git commit -m "feat(backend): add escalation, FAQ entry and notification models" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/escalation.schema.ts backend/src/model/schemas/faqEntry.schema.ts backend/src/model/schemas/notification.schema.ts backend/src/model/schemas/message.schema.ts backend/src/model/schemas/assignment.schema.ts backend/src/model/schemas/schemas.spec.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/src/common/personal-data.ts backend/src/common/personal-data.spec.ts backend/test/helpers/fake-model.ts backend/src/test-helpers/fake-model.spec.ts`

### Task 2: Hợp đồng với `ai-api` và stream có trích dẫn FAQ

**Files:**
- Modify: `backend/src/modules/ai/ai-contract.ts`, `backend/src/modules/ai/ai-client.service.ts`, `backend/src/modules/ai/ai-client.service.spec.ts`, `backend/src/modules/chat/chat.stream.spec.ts`
- Create: `backend/test/fixtures/ai-contract/faq-ingestion-request.json` (F13), `backend/test/fixtures/ai-contract/job-succeeded-faq.json` (F16), `backend/test/fixtures/ai-contract/feedback-request.json` (F17), `backend/test/fixtures/ai-contract/answer-stream-faq.sse` (F18), `backend/test/fixtures/browser-contract/chat-stream-faq.sse` (F19)

**Interfaces:**
- Consumes: `IngestionRequest`, `IngestionResult`, `JobView`, `FinalPayload` (`ai-contract.ts`); `AiClientService.createIngestion/queryJobs`, private `request<T>(method: 'post' | 'delete', path, requestId, data?)`, `classify`; `ChatStreamService.finish`; harness của `chat.stream.spec.ts`
- Produces:
  - `SpecIngestionRequest` = `IngestionRequest` của M1e (giữ `kind: 'spec'`) thêm `previousDocumentId?: string`; `interface FaqIngestionRequest { kind: 'faq'; documentId: string; assignmentId: string; courseId: string; version: number; faq: { seq: number; question: string; answer: string }; context: { courseName: string; assignmentTitle: string } }`; `type AnyIngestionRequest = SpecIngestionRequest | FaqIngestionRequest`; `createIngestion(body: AnyIngestionRequest, requestId)`
  - `VersionDiffResult { previousDocumentId: string; previousVersion: number; sections: VersionDiffSection[]; unchangedCount: number; truncated: boolean }`; `IngestionResult` thêm `versionDiff?: VersionDiffResult | null`, `changeSummaryDraft?: { text: string; model: string } | null`
  - `FeedbackRequest { traceId: string; rating: 'correct' | 'wrong' }`; `AiClientService.sendFeedback(body: FeedbackRequest, requestId: string): Promise<{ scored: boolean }>` qua `request('post', '/v1/feedback', …)`; lỗi phân loại như `classify` của M1e
  - `AnswerChecks` của `ai-contract.ts` thêm `faqUnits?: number`, `faqUnitsOmitted?: number`

- [ ] **Step 1: Viết test**: `createIngestion(<F13>)` → server giả nhận thân có cùng tập khoá (kể cả lồng) với `faq-ingestion-request.json`; `queryJobs` trả F16 nguyên vẹn (`toEqual`); `sendFeedback(<F17>)` → đúng path, header `Authorization`, `X-Request-Id`, thân `toEqual` fixture, trả `{scored: true}`; server trả 503 → `AiServiceUnavailableError`, 422 → `AiServiceRejectedError`. `chat.stream.spec.ts`: server giả phát `answer-stream-faq.sse` → thân response bằng `chat-stream-faq.sse` sau khi thay hai id thật bằng id của fixture (như ca F5→F6, F9→F10 sẵn có của file); tin trợ lý lưu `citations[0].kind === 'faq'`, `page === null`, `sectionNo === null`, `checks.faqUnits === 1`
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/ai src/modules/chat/chat.stream.spec.ts` — FAIL**
- [ ] **Step 3: Viết kiểu và `sendFeedback`; chép nguyên văn năm fixture từ phụ lục**
- [ ] **Step 4: Chạy lại — PASS** (`ChatStreamService.finish` đã chuyển nguyên `final` và lưu `final.checks`; không sửa service)
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/ai/ai-contract.ts backend/src/modules/ai/ai-client.service.ts backend/src/modules/ai/ai-client.service.spec.ts backend/src/modules/chat/chat.stream.spec.ts backend/test/fixtures/ai-contract/faq-ingestion-request.json backend/test/fixtures/ai-contract/job-succeeded-faq.json backend/test/fixtures/ai-contract/feedback-request.json backend/test/fixtures/ai-contract/answer-stream-faq.sse backend/test/fixtures/browser-contract/chat-stream-faq.sse && git commit -m "feat(backend): extend the ai-api client for FAQ ingestion and feedback" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/ai/ai-contract.ts backend/src/modules/ai/ai-client.service.ts backend/src/modules/ai/ai-client.service.spec.ts backend/src/modules/chat/chat.stream.spec.ts backend/test/fixtures/ai-contract/faq-ingestion-request.json backend/test/fixtures/ai-contract/job-succeeded-faq.json backend/test/fixtures/ai-contract/feedback-request.json backend/test/fixtures/ai-contract/answer-stream-faq.sse backend/test/fixtures/browser-contract/chat-stream-faq.sse`

### Task 3: Phản hồi đúng/sai

**Files:**
- Create: `backend/src/modules/message/message.module.ts`, `backend/src/modules/message/message.controller.ts`, `backend/src/modules/message/message-actions.service.ts`, `backend/src/modules/message/message.feedback.spec.ts`, `backend/src/model/dtos/message/feedback.dto.ts`
- Modify: `backend/src/app.module.ts`

**Interfaces:**
- Consumes: Task 1, 2; `AuthJwtGuard` (`backend/src/modules/guards/jwt.guard.ts`), `RequestWithId` (`backend/src/common/request-id.middleware.ts`); `ChatSession`, `Message` model; `AiModule`
- Produces:
  - `FeedbackDto { rating: IsIn(FEEDBACK_RATINGS); reason?: IsOptional, Transform(trim, rỗng → undefined), CodePointLength(0, 500) }`
  - `MessageActionsService.loadOwnedMessage(userId: string, messageId: string): Promise<{ message; session }>` — id sai dạng (`isObjectIdOrHexString`), không có, hoặc phiên không thuộc `userId` → 404 `message_not_found`
  - `MessageActionsService.rate(userId, messageId, dto, requestId): Promise<{ messageId; feedback: { rating; reason: string | null; updatedAt: string } }>` — C1 (409 `message_not_rateable`), `updateOne({_id}, {$set: {feedback}})` với `reason: dto.reason ?? null`, rồi C8
  - Route `POST /messages/:id/feedback` → 200 (`@HttpCode(200)`)

- [ ] **Step 1: Viết test**: chủ phiên gửi `{rating: 'wrong', reason: 'Trích sai mục'}` → 200, DB có `feedback`; gửi lại `{rating: 'correct'}` → ghi đè, `reason === null`; server giả nhận **đúng** `{traceId, rating: 'wrong'}` (`toEqual`), thân thô không chứa chuỗi lý do; gửi không có `reason` → bản ghi trong DB có `reason: null`, không vắng khoá; tin `traceId: null` → không gọi `ai-api`; `ai-api` 503 → vẫn 200, log có `feedback_score_failed` và `requestId`, không có chuỗi lý do; người khác → 404 `message_not_found`; id `abc` → 404; tin `user` → 409 `message_not_rateable`; tin trợ lý không `status` → 409; `reason` 501 ký tự → 400; `rating: 'up'` → 400; không cookie → 401
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/message` — FAIL**
- [ ] **Step 3: Viết module, DTO, service, route; import `MessageModule` vào `AppModule`**
- [ ] **Step 4: Chạy lại — PASS**
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/message/message.module.ts backend/src/modules/message/message.controller.ts backend/src/modules/message/message-actions.service.ts backend/src/modules/message/message.feedback.spec.ts backend/src/model/dtos/message/feedback.dto.ts backend/src/app.module.ts && git commit -m "feat(backend): let students mark an answer correct or wrong" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/message/message.module.ts backend/src/modules/message/message.controller.ts backend/src/modules/message/message-actions.service.ts backend/src/modules/message/message.feedback.spec.ts backend/src/model/dtos/message/feedback.dto.ts backend/src/app.module.ts`

### Task 4: Chuyển câu hỏi cho giảng viên (phía sinh viên)

**Files:**
- Create: `backend/src/modules/escalation/escalation-views.ts`, `backend/src/modules/message/message.escalate.spec.ts`, `backend/src/modules/message/message.escalate.mongo.spec.ts`
- Modify: `backend/src/modules/message/message.controller.ts`, `backend/src/modules/message/message-actions.service.ts`, `backend/src/modules/message/message.module.ts`

**Interfaces:**
- Consumes: Task 1, 3; `ChatSession` model: kiểm chủ phiên bằng `exists({_id, userId})`, cùng truy vấn và cùng 404 mặc định như `ChatService.checkChatSessionOwner` (`ChatModule` không export `ChatService`, không inject)
- Produces:
  - Kiểu K21 (`EscalationStudentView`, `EscalationLecturerView`, …) chép vào `escalation-views.ts`; `deriveEscalationReason(status: string): EscalationReason`; `toStudentView(e)`; `toLecturerView(e, assignmentTitle: string)` (đúng khoá, không thêm khoá)
  - `MessageActionsService.escalate(userId, messageId): Promise<{ view: EscalationStudentView; created: boolean }>` — C1 (409 `message_not_escalatable`), C2, C3; chụp `botAnswer = message.content`, `botStatus = message.status`, `assignmentId` từ phiên
  - `MessageActionsService.listForSession(userId, sessionId): Promise<EscalationStudentView[]>` — 404 như `checkChatSessionOwner`
  - Route `POST /messages/:id/escalate` → 201 khi `created`, 200 khi đã có (`res.status`); `GET /chat/sessions/:id/escalations` → 200 (controller của module `message`, không sửa `ChatController`)

- [ ] **Step 1: Viết test** (`message.escalate.spec.ts`, fakeModel): tin `not_in_spec` → 201, `reason: 'not_in_spec'`, `status: 'open'`, bản ghi `question` = nội dung tin `user` ngay trước, `botAnswer` = nội dung tin trợ lý; gọi lại → 200 cùng `id`; tin `answered` → `student_flagged`; `low_confidence` → `low_confidence`; bản ghi không có khoá `userId`, response đúng khoá `EscalationStudentView`; người khác → 404; tin `user` → 409; `GET …/escalations` chỉ trả câu chuyển của phiên đó; phiên người khác → 404. `message.escalate.mongo.spec.ts` (`describeMongo`): hai `escalate` song song (`Promise.all`) → một 201, một 200, `escalations.countDocuments() === 1`; hai cặp hỏi–đáp trong một phiên → `question` là câu của đúng cặp (C2 với `_id` thật)
- [ ] **Step 2: Chạy `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' npx jest src/modules/message` — FAIL**
- [ ] **Step 3: Viết code**
- [ ] **Step 4: Chạy lại — PASS**
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/escalation/escalation-views.ts backend/src/modules/message/message.escalate.spec.ts backend/src/modules/message/message.escalate.mongo.spec.ts backend/src/modules/message/message.controller.ts backend/src/modules/message/message-actions.service.ts backend/src/modules/message/message.module.ts && git commit -m "feat(backend): let students escalate an answer to the lecturer" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/escalation/escalation-views.ts backend/src/modules/message/message.escalate.spec.ts backend/src/modules/message/message.escalate.mongo.spec.ts backend/src/modules/message/message.controller.ts backend/src/modules/message/message-actions.service.ts backend/src/modules/message/message.module.ts`

### Task 5: Thông báo trong ứng dụng

**Files:**
- Create: `backend/src/modules/notification/notification.module.ts`, `backend/src/modules/notification/notification.service.ts`, `backend/src/modules/notification/notification.controller.ts`, `backend/src/modules/notification/notification.controller.spec.ts`
- Modify: `backend/src/app.module.ts`

**Interfaces:**
- Consumes: Task 1; `ChatSession` model
- Produces:
  - `interface NotifyInput { kind: NotificationKind; assignmentId: string; subjectId: string; payload: Record<string, unknown> }`
  - `NotificationService.notify(userId, input): Promise<void>` (C3); `notifyMany(userIds: string[], input): Promise<number>` (bỏ trùng, trả số người); `resolveAskerUserId(sessionId): Promise<string | null>` (C7); `list(userId, opts: { unread: boolean }): Promise<NotificationView[]>` (mới nhất trước, ≤ 50); `markRead(userId, id): Promise<void>` (không phải của mình hoặc id sai → 404 `notification_not_found`; đã đọc → giữ `readAt`)
  - Route `GET /notifications?unread=true|false` (chỉ chuỗi `true` là lọc; giá trị khác `true`/`false` → 400), `POST /notifications/:id/read` → 204; module export `NotificationService`

- [ ] **Step 1: Viết test**: `notify` hai lần cùng `subjectId` → một bản ghi; `updateOne` ném mã 11000 → `notify` không ném (C12); `notifyMany(['a','a','b'])` → 2; người A không thấy của B; 60 bản → 50 mới nhất; `unread=true` lọc bản đã đọc; `POST …/read` của B trên bản của A → 404 `notification_not_found`; đọc hai lần → `readAt` không đổi; phần tử response đúng khoá `NotificationView`; không cookie → 401
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/notification` — FAIL**
- [ ] **Step 3: Viết code; import `NotificationModule` vào `AppModule`**
- [ ] **Step 4: Chạy lại — PASS**
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/notification/notification.module.ts backend/src/modules/notification/notification.service.ts backend/src/modules/notification/notification.controller.ts backend/src/modules/notification/notification.controller.spec.ts backend/src/app.module.ts && git commit -m "feat(backend): add in-app notifications" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/notification/notification.module.ts backend/src/modules/notification/notification.service.ts backend/src/modules/notification/notification.controller.ts backend/src/modules/notification/notification.controller.spec.ts backend/src/app.module.ts`

### Task 6: FAQ của bài tập lớn: tạo, đọc, đồng bộ, quyền

**Files:**
- Create: `backend/src/modules/faq/faq.module.ts`, `backend/src/modules/faq/faq.service.ts`, `backend/src/modules/faq/faq.controller.ts`, `backend/src/modules/faq/faq-views.ts`, `backend/src/modules/faq/faq.controller.spec.ts`, `backend/src/model/dtos/faq/createFaq.dto.ts`, `backend/src/model/dtos/faq/listFaq.dto.ts`, `backend/src/modules/assignment/assignment-access.spec.ts`
- Modify: `backend/src/modules/assignment/assignment-access.ts`, `backend/src/app.module.ts`

**Interfaces:**
- Consumes: Task 1, 2; `AssignmentAccess.findManageable`; `AssignmentModule` (export `AssignmentAccess`, `AiModule`); `RolesGuard`, `Roles` (như `assignment.controller.ts`), `LlmConsentGuard`; `DocumentFile`, `Course` model; `AiClientService.createIngestion/queryJobs/deleteDocument`
- Produces:
  - `assignment-access.ts`: đúng hai dòng của C9, không gì khác
  - `CreateFaqDto { assignmentId: IsMongoId; question: CodePointLength(1, 2000); answer: CodePointLength(1, 8000); appliesFromVersion?: IsInt, Min(1); acknowledgePersonalData?: IsOptional, IsBoolean }`; `ListFaqDto { assignmentId: IsMongoId; status?: IsIn(FAQ_STATUSES) }`
  - `toFaqView(e): FaqView` (`ref = 'f' + seq`, `removalPending = e.status === 'retired' && !e.removedAt`)
  - `interface FaqContent { question: string; answer: string; appliesFromVersion: number }`
  - `FaqService.prepare(assignment, input: { question; answer; appliesFromVersion?; acknowledgePersonalData? }): Promise<FaqContent>` — chỉ kiểm, không ghi: chưa có `currentSpecId` → 409 `spec_not_confirmed`; `appliesFromVersion` mặc định = `version` của `DocumentFile` hiện hành, ngoài `[1, specVersionSeq]` → 400 `invalid_applies_from_version`; C10 → 400 `personal_data_found` với `kinds` gộp của hai chuỗi
  - `FaqService.ensureEntry(assignment, content: FaqContent, authorId: string, origin?: { sourceEscalationId: string } | { revisionOf: string }): Promise<FaqEntry>` — có `origin` → `findOne(origin)` trước; chưa có → C4 rồi `create`; `create` ném 11000 → `findOne(origin)` (số `seq` đã cấp bỏ trống, chấp nhận). Không gửi job
  - `FaqService.sendIngestion(entry, assignment, requestId): Promise<void>` — bỏ qua khi mục không `published`, đã có `ingestJobId`, hoặc có `revisionOf` mà bài còn mục `retired` chưa có `removedAt` (C5b); thân `{kind: 'faq', documentId: <id>, assignmentId, courseId, version: appliesFromVersion, faq: {seq, question, answer}, context: {courseName, assignmentTitle}}` (hai tên cắt 200 code point như `truncate` trong `buildIngestionRequest`); thành công → `updateOne({_id, status: 'published'}, {$set: {ingestJobId}})`; lỗi theo C13
  - `FaqService.create(user, dto, requestId): Promise<FaqView>` = `findManageable` → `prepare` → `ensureEntry` → `sendIngestion`
  - `FaqService.sync(assignments: Assignment[], requestId): Promise<void>` — mục `published` còn `queued`/`running` có `ingestJobId` → `queryJobs`, ánh xạ như `SpecVersionService.applyJob` (`succeeded` → `ready`, `failed` → `failed` + `ingestError`, còn lại `running`); mục chưa có `ingestJobId` và chưa `failed` → `sendIngestion`; `ai-api` lỗi → giữ dữ liệu đang có. `list(user, dto, requestId)`, `get(user, id, requestId)` gọi `sync` rồi đọc
  - Route `GET /faq`, `POST /faq`, `GET /faq/:id` theo K21, C9, C11; module export `FaqService`

- [ ] **Step 1: Viết test**
  - `assignment-access.spec.ts`: `lecture` trong `lecturerIds` → quản lý được; `lecture` ngoài `lecturerIds` với bài `open` → 403; cùng id trong `lecturerIds` nhưng vai `user` → `canManage` sai, bài `draft` → 404, bài `open` → 403; admin → được; bài `draft` của người khác → 404
  - `faq.controller.spec.ts`: giảng viên của bài tạo hai FAQ → `seq` 1, 2, `ref` `f1`, `f2`, `appliesFromVersion` = phiên bản hiện hành, `removalPending: false`; thân job ở server giả có cùng tập khoá với `faq-ingestion-request.json`; admin tạo được. Bảng 403 `it.each` trên từng route `GET /faq`, `POST /faq`, `GET /faq/:id` × (giảng viên bài khác, sinh viên đã đồng ý LLM, người trong `lecturerIds` có vai `user`), bài `open` → 403, không bản ghi mới
  - bài chưa có `currentSpecId` → 409 `spec_not_confirmed`; `appliesFromVersion: 0` → 400 (DTO), `= specVersionSeq + 1` → 400 `invalid_applies_from_version`; `question` 2.001 ký tự → 400; giảng viên chưa đồng ý LLM → 409 `llm_consent_required`; cả bốn ca không bản ghi nào
  - `answer` có `lienhe@example.com` → 400 `personal_data_found`, `kinds: ['email']`, không bản ghi, thân lỗi không chứa địa chỉ; gửi lại kèm `acknowledgePersonalData: true` → 201, bản ghi và thân job giữ **nguyên văn** địa chỉ
  - `ai-api` tắt khi tạo → 201 `ingestStatus: 'queued'`, `GET /faq` sau khi bật lại → server nhận job; server trả 422 → 201 `ingestStatus: 'failed'` có `ingestError`, `GET /faq` hai lần sau đó không gửi lại; job trả F16 → `ready`; job `failed` → `failed` có `ingestError`
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/faq src/modules/assignment` — FAIL**
- [ ] **Step 3: Viết code; import `FaqModule` vào `AppModule`**
- [ ] **Step 4: Chạy lại — PASS; `git diff <commit trước task> -- backend/src/modules/assignment/assignment-access.ts` chỉ có hai dòng của C9**
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/faq/faq.module.ts backend/src/modules/faq/faq.service.ts backend/src/modules/faq/faq.controller.ts backend/src/modules/faq/faq-views.ts backend/src/modules/faq/faq.controller.spec.ts backend/src/model/dtos/faq/createFaq.dto.ts backend/src/model/dtos/faq/listFaq.dto.ts backend/src/modules/assignment/assignment-access.spec.ts backend/src/modules/assignment/assignment-access.ts backend/src/app.module.ts && git commit -m "feat(backend): create FAQ entries and ingest them into the knowledge base" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/faq/faq.module.ts backend/src/modules/faq/faq.service.ts backend/src/modules/faq/faq.controller.ts backend/src/modules/faq/faq-views.ts backend/src/modules/faq/faq.controller.spec.ts backend/src/model/dtos/faq/createFaq.dto.ts backend/src/model/dtos/faq/listFaq.dto.ts backend/src/modules/assignment/assignment-access.spec.ts backend/src/modules/assignment/assignment-access.ts backend/src/app.module.ts`

### Task 7: Sửa và rút FAQ

**Files:**
- Create: `backend/src/model/dtos/faq/reviseFaq.dto.ts`, `backend/src/modules/faq/faq.revise.spec.ts`, `backend/src/modules/faq/faq.mongo.spec.ts`
- Modify: `backend/src/modules/faq/faq.service.ts`, `backend/src/modules/faq/faq.controller.ts`

**Interfaces:**
- Consumes: Task 6 (`prepare`, `ensureEntry`, `sendIngestion`, `sync`, `toFaqView`); `AiClientService.deleteDocument`
- Produces:
  - `ReviseFaqDto` = `CreateFaqDto` bỏ `assignmentId`
  - `FaqService.revise(user, id, dto, requestId): Promise<FaqView>` (trả mục mới), `FaqService.retire(user, id, requestId): Promise<FaqView>` theo C5; người thua cuộc đua ở bước 2 → 409 `faq_retired` (`revise`) hoặc 200 với trạng thái đọc lại (`retire`)
  - `FaqService.settle(entry, assignment, requestId): Promise<void>` — bước 3–5 của C5, mỗi bước bỏ qua khi field của nó đã có; `sync` của Task 6 gọi `settle` cho mọi mục còn dở (C5a) **trước** khi gửi lại job
  - Route `POST /faq/:id/revise` (201), `POST /faq/:id/retire` (200) với guard C9; `revise` thêm C11

- [ ] **Step 1: Viết test**
  - `faq.revise.spec.ts` (fakeModel): `revise` → server nhận `DELETE /v1/documents/<cũ>` **trước** `POST /v1/ingestions` của mục mới; mục cũ `retired`, `removalPending: false`; mục mới `seq` kế tiếp, `revisionOf` = id cũ, `sourceEscalationId: null`; `revise` với `appliesFromVersion` ngoài khoảng, hoặc có email mà không xác nhận → 400, không gọi `DELETE`, mục cũ `published`; `DELETE` trả 503 → 201, mục cũ `retired` `removalPending: true`, mục mới `queued`, server **chưa** nhận `POST` của mục mới; bật lại rồi `GET /faq` → `DELETE` cũ, rồi `POST` mới, `removalPending: false`; `retire` khi 503 → 200 `removalPending: true`, `retire` lần hai khi đã bật → gửi lại `DELETE`; `retire` lần ba → không gọi `ai-api`; `revise` mục đã rút hẳn → 409 `faq_retired`; A sửa thành B rồi B thành C khi `DELETE` A trả 503 còn `DELETE` B trả 204 → chưa có `POST` nào cho C; `DELETE` A thành công ở lần đọc sau → có đúng một `POST`, của C; bảng 403 như Task 6 cho hai route này, mục vẫn `published`
  - `faq.mongo.spec.ts` (`describeMongo`, `startFakeAiServer`): hai `revise` song song của hai giảng viên → một 201, một 409, đúng một mục `published`; `revise` song song `retire` → nhiều nhất một `published`, và nếu `revise` thua thì không có mục mới; `ensureEntry` song song cùng `origin` → một bản ghi. **Chết giữa hai bước:** `it.each` các điểm trước mỗi thao tác sau khi đã rút (`deleteDocument`, ghi `removedAt`, tạo mục mới, ghi `replacedBy`, `createIngestion`, ghi `ingestJobId`): `jest.spyOn` cho đúng thao tác đó ném `Error('crash')` một lần → sau lỗi có không quá một mục `published`; rồi phục hồi theo hai cách, mỗi cách một ca (gọi lại `revise` cùng giảng viên; chỉ `GET /faq`) → đúng một mục `published` với nội dung mới, mục cũ có `removedAt`, `POST /v1/ingestions` của mọi lần gọi chỉ mang một `documentId` mới, và lần gọi đầu tiên của nó sau `DELETE` cũ thành công
  - Cùng file: `retire` chen giữa lúc `sync` đang chờ `createIngestion` của chính mục đó (server giả giữ response) → mục `retired`, `DELETE` đã gửi, `ingestJobId` không được ghi; các lần `GET /faq` sau không gửi `POST` cho id đó. Nửa còn lại (nạp muộn không vào kho) do M3a `test_enqueue_after_delete_stays_canceled` chứng minh
- [ ] **Step 2: Chạy `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' npx jest src/modules/faq` — FAIL**
- [ ] **Step 3: Viết code**
- [ ] **Step 4: Chạy lại — PASS**
- [ ] **Step 5: Commit**: `git add -- backend/src/model/dtos/faq/reviseFaq.dto.ts backend/src/modules/faq/faq.revise.spec.ts backend/src/modules/faq/faq.mongo.spec.ts backend/src/modules/faq/faq.service.ts backend/src/modules/faq/faq.controller.ts && git commit -m "feat(backend): revise and retire FAQ entries without duplicates" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/dtos/faq/reviseFaq.dto.ts backend/src/modules/faq/faq.revise.spec.ts backend/src/modules/faq/faq.mongo.spec.ts backend/src/modules/faq/faq.service.ts backend/src/modules/faq/faq.controller.ts`

### Task 8: Giảng viên giải quyết câu chuyển

**Files:**
- Create: `backend/src/modules/escalation/escalation.module.ts`, `backend/src/modules/escalation/escalation.service.ts`, `backend/src/modules/escalation/escalation.controller.ts`, `backend/src/modules/escalation/escalation.controller.spec.ts`, `backend/src/modules/escalation/escalation.mongo.spec.ts`, `backend/src/model/dtos/escalation/answerEscalation.dto.ts`, `backend/src/model/dtos/escalation/linkEscalation.dto.ts`, `backend/src/model/dtos/escalation/closeEscalation.dto.ts`, `backend/src/model/dtos/escalation/listEscalations.dto.ts`
- Modify: `backend/src/app.module.ts`

**Interfaces:**
- Consumes: Task 4 (`toLecturerView`), Task 5 (`NotificationService`), Task 6, 7 (`FaqService.prepare/ensureEntry/sendIngestion/sync`, `toFaqView`); `AssignmentAccess.findManageable`
- Produces:
  - `ListEscalationsDto { assignmentId?: IsMongoId; status?: IsIn(ESCALATION_STATUSES) }`; `AnswerEscalationDto { question?: CodePointLength(1, 2000); answer: CodePointLength(1, 8000); appliesFromVersion?: IsInt, Min(1); acknowledgePersonalData?: IsOptional, IsBoolean }`; `LinkEscalationDto { faqEntryId: IsMongoId }`; `CloseEscalationDto { note: CodePointLength(1, 1000) }`
  - `EscalationService.list(user, dto, requestId): Promise<EscalationLecturerView[]>` — có `assignmentId` → `findManageable`; không có → `lecture`: bài có `lecturerIds` chứa `userId`, admin: mọi bài. Trước khi đọc: `finish` cho tối đa 20 câu đã giải quyết thiếu `settledAt` của các bài đó, rồi `FaqService.sync` (FAQ lưu lúc `ai-api` tắt được gửi lại từ đây, không chờ ai mở trang FAQ); lỗi → log `escalation_resume_failed`, vẫn trả danh sách. Mới nhất trước, ≤ 200; `assignmentTitle` từ các bài đã đọc
  - `EscalationService.answer(user, id, dto, requestId): Promise<{ escalation; faq }>` — không có → 404 `escalation_not_found`; `findManageable(user, escalation.assignmentId)`; rồi C6 với `question = dto.question ?? escalation.question`; `prepare` chạy trên câu sẽ dùng
  - `EscalationService.finish(escalation, assignment, requestId): Promise<void>` — bước 3 của C6, mỗi bước bỏ qua khi field của nó đã có
  - `link(user, id, dto, requestId)` — FAQ khác bài → 404 `faq_not_found`; `retired` → 409 `faq_retired`; `close(user, id, dto, requestId)`; cả hai kiểm quyền như `answer`, theo C6b
  - Thông báo: `notify(asker, {kind: 'escalation_resolved', assignmentId, subjectId: escalationId, payload: {escalationId, messageId, sessionId, status, faq: {id, question, answer} | null, note}})` (C7)
  - Route theo K21

- [ ] **Step 1: Viết test**
  - `escalation.controller.spec.ts` (fakeModel), quyền: bảng `it.each` trên từng route `GET /escalations?assignmentId=`, `POST …/answer`, `POST …/link`, `POST …/close` × (giảng viên bài khác, sinh viên, người trong `lecturerIds` có vai `user`), bài `open` → 403, câu chuyển vẫn `open`, không FAQ nào; admin làm được cả bốn; `GET /escalations` không `assignmentId`: sinh viên 403, giảng viên chỉ thấy bài mình dạy, không dạy bài nào → `[]`, admin thấy mọi bài; 205 câu → 200 câu mới nhất
  - hành vi: danh sách có câu chuyển, mỗi phần tử đúng khoá `EscalationLecturerView`, không có `userId`/`sessionId`/`messageId`; `answer` → 201, server giả nhận job FAQ, câu chuyển `answered` có `faqEntryId`, FAQ có `sourceEscalationId`; sinh viên đã hỏi `GET /notifications` thấy `escalation_resolved` với `faq.answer`; `answer` có `question` đã sửa → FAQ dùng câu sửa, `escalation.question` giữ nguyên; câu gốc có `MSSV 20201234` và không gửi `question` → 400 `personal_data_found`, `kinds: ['student_id']`, câu chuyển vẫn `open`, không FAQ; gửi `question` đã sửa → 201; giảng viên chưa đồng ý LLM → 409 `llm_consent_required`, câu chuyển vẫn `open`; `answer` lần hai khi đã xong → 409 `escalation_not_open`; id không có → 404 `escalation_not_found`; `link` FAQ `retired` → 409; FAQ bài khác → 404 `faq_not_found`; `close` → thông báo có `note`, `faq: null`; phiên người hỏi đã xoá → 200, không thông báo, log `escalation_asker_missing`; `notify` ném lỗi → vẫn 201, log `escalation_notify_failed`, `GET /escalations` sau đó → có đúng một thông báo; `ai-api` tắt lúc `answer` → 201, bật lại rồi `GET /escalations` → server nhận job của FAQ
  - `escalation.mongo.spec.ts` (`describeMongo`, `startFakeAiServer`): **đua** — hai giảng viên của cùng bài `answer` song song với hai câu trả lời khác nhau, lặp 10 câu chuyển → mỗi câu một 201, một 409, `faqentries.countDocuments({sourceEscalationId}) === 1`, nội dung FAQ là của người nhận 201, server chỉ nhận một `documentId`, một thông báo; cùng một giảng viên gửi hai lần song song → một FAQ
  - cùng file, **chết giữa hai bước**: `it.each` các điểm trước mỗi thao tác sau khi đã giành (tạo FAQ, ghi `faqEntryId`, `createIngestion`, ghi `ingestJobId`, `notify`, ghi `settledAt`): `jest.spyOn` cho đúng thao tác đó ném `Error('crash')` một lần; phục hồi theo hai cách, mỗi cách một ca (cùng giảng viên gọi lại `answer`; người khác `GET /escalations`) → đúng một FAQ `published`, câu chuyển `answered` có `faqEntryId` của nó, một `documentId` được nạp, một thông báo; trong lúc còn dở, giảng viên khác `answer` → 409
- [ ] **Step 2: Chạy `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' npx jest src/modules/escalation` — FAIL**
- [ ] **Step 3: Viết code; import `EscalationModule` vào `AppModule`**
- [ ] **Step 4: Chạy lại — PASS; chạy Verify — PASS**
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/escalation/escalation.module.ts backend/src/modules/escalation/escalation.service.ts backend/src/modules/escalation/escalation.controller.ts backend/src/modules/escalation/escalation.controller.spec.ts backend/src/modules/escalation/escalation.mongo.spec.ts backend/src/model/dtos/escalation/answerEscalation.dto.ts backend/src/model/dtos/escalation/linkEscalation.dto.ts backend/src/model/dtos/escalation/closeEscalation.dto.ts backend/src/model/dtos/escalation/listEscalations.dto.ts backend/src/app.module.ts && git commit -m "feat(backend): let lecturers answer, link or close escalations" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/escalation/escalation.module.ts backend/src/modules/escalation/escalation.service.ts backend/src/modules/escalation/escalation.controller.ts backend/src/modules/escalation/escalation.controller.spec.ts backend/src/modules/escalation/escalation.mongo.spec.ts backend/src/model/dtos/escalation/answerEscalation.dto.ts backend/src/model/dtos/escalation/linkEscalation.dto.ts backend/src/model/dtos/escalation/closeEscalation.dto.ts backend/src/model/dtos/escalation/listEscalations.dto.ts backend/src/app.module.ts`

---

## Self-review

- **Spec coverage:** spec mục 6.1 (`Escalation`) → Task 1, 4, 8; spec mục 6.1 (`FaqEntry`) → Task 1, 6, 7; spec mục 6.1, 10 (`Message.feedback`) → Task 1, 3; spec mục 7.1 (nạp và gỡ mục FAQ) → Task 6, 7; spec mục 7.2 (người gọi) → Task 3-8; spec mục 10 (không kèm tên) → Task 4, 8; spec mục 10 (thông báo) → Task 5, 8; spec mục 12.1 (quyền theo quan hệ) → Task 6-8 (C9), Task 3-4 (chủ phiên).
- **Type consistency:** view đúng khoá K21; `FaqService.prepare/ensureEntry/sendIngestion/sync` dùng ở Task 6, 7, 8; `NotificationService.notify/notifyMany` dùng ở Task 8 và M3d Task 2. Tên đã đối chiếu tại `b825f1c`: `AssignmentAccess.findVisible/findManageable`, `isLecturerOf`, `AiClientService.createIngestion/queryJobs/deleteDocument`, `request`, `classify`, `AiServiceRejectedError`, `AiServiceUnavailableError`, `apiError`, `ERROR_CODES`, `ChatStreamService.finish`, `RolesGuard`, `SpecVersionService.upload/applyJob/syncIngestion`, `fakeModel`, `authCookie`, `listenLocal`, `startFakeAiServer`, `readContractJson`, `readContractFixture`, `describeMongo`, `randomDbName`.
- **Review Focus:** bảy dòng, test ở Task 3, 4, 6, 7, 8.
