# M6d Backend: vận hành sau proxy, nháp gợi ý, xoá dữ liệu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

> Tên file giữ nguyên để liên kết không gãy. Phần "tóm tắt job cho admin" đã bỏ: số job là `GET /admin/jobs/stats` của M4 (D14, m4d), xem C4 của [hợp đồng M6](2026-12-11-m6-contracts.md).

**Goal:** Backend chạy được sau Caddy trên laptop HTTP và VM HTTPS (cookie, `/health`, Dockerfile), lưu và sửa nháp gợi ý cải tiến đề có nhãn AI (spec mục 11.5), và cho sinh viên xoá dữ liệu của mình (spec mục 7.2, 12.2).

**Architecture:** Cờ `secure` của cookie đọc từ hàm cấu hình thuần (`COOKIE_SECURE`, vắng thì như cũ). Nháp: `ImprovementDraftService` dựng bảng nối bằng `ReportService.bridge` (M6c), gọi `AiClientService.createImprovementDraft` (C6), lưu `improvementdrafts` với `aiText` bất biến và `editedText` riêng. Xoá dữ liệu: `UserDataService` trong module `me` có sẵn (P34) xoá theo thứ tự cố định từ khoá dẫn xuất tới khoá gốc, tài khoản xoá cuối nên gọi lại được; job ở `ai-api` xoá qua C18, máy đó tắt thì để lại dấu và `AiErasureService` thử lại.

**Tech Stack:** NestJS 10.4.20, Mongoose 8.18.2, `@nestjs/mongoose`, `@nestjs/axios` (`HttpService.axiosRef`), class-validator, class-transformer, jest 29 + supertest (phiên bản trong `backend/package.json`); image `node:22-bookworm-slim` (tag chưa kiểm chứng). Không thêm dependency. M5 đã đặt `GET /me/assessment-submissions` ở `SubmissionController` (`backend/src/modules/submission/submission.controller.ts:77`), nên `MeController` vẫn chỉ có hai route đồng ý LLM; `MeModule` được `SubmissionModule` import, vì vậy `MeModule` không được import `SubmissionModule`.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 6.2, 7.1, 7.2, 11.4, 11.5, 12.1, 12.2, 15; [ADR 006](../../adr/006-deploy-mot-may-docker-compose.md); [hợp đồng M6](2026-12-11-m6-contracts.md) C3, C5, C6, C8, C9, C18; [chỉ mục M6](2026-12-11-m6-index.md) P10, P19, P25, P28, P32-P35, P37, P47, P51; [fixture M6](2026-12-11-m6-fixtures.md) F-M6-1, F-M6-2, F-M6-5; [Step 0](2026-12-11-m6-step0.md) N7, N13, N18, N20, N21.

## Global Constraints

- **Lane `backend`**, sau M6c, trước m6i. Chỉ sửa trong `backend/`. Hợp đồng: với lane `ai` là C6, C18 và F-M6-1, F-M6-2 (lane này chép bản sao vào `backend/test/fixtures/ai-contract/`); với lane `frontend` là C3, C5, C8 và F-M6-5 (bản chính ở `backend/test/fixtures/browser-contract/`). Không đọc code `ai/`, `frontend/`. Cắt số 1 (P28) bỏ Task 2.
- **Review theo lane:** gói review bằng `git log --oneline BASE..HEAD -- backend/`, `git diff --stat BASE..HEAD -- backend/`, `git diff -U10 BASE..HEAD -- backend/`; trước khi báo xong chạy `git status --porcelain -- backend/` và `git diff -- backend/`.
- **Commit** (luật chung chỉ mục M6): đúng lệnh ghi ở bước Commit, dạng `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`; không `git add -A`/`.`; `index.lock: File exists` → đợi 2 giây, chạy lại, tối đa 10 lần, không xoá `index.lock`; path "chỉ khi …" có thật thì thêm vào cả hai danh sách. Không push, không đổi nhánh, không `git stash`.
- **Test** HTTP lắng nghe `127.0.0.1` (`listenLocal`, `backend/test/helpers/auth.ts`); `ai-api` giả bằng `startFakeAiServer` (`backend/test/helpers/fake-ai-server.ts`, cổng 0); model bằng `fakeModel` (hiểu `$gt`, `$gte`, `$lt`, `$lte`, `$exists`, `$ne`, `$in`, `$or`; không `distinct`, không `deleteOne`: xoá bằng `deleteMany`, `findByIdAndDelete`; có `lean`); file bằng `FakeFileStorage` (`backend/test/helpers/fake-file-storage.ts`). Không cần MongoDB thật, không key.
- Lỗi nghiệp vụ qua `apiError(code, message)`; mã mới `bridge_empty` (409), `class_too_small` (409), `role_not_supported` (403) vào `ERROR_CODES` và test liệt kê mã `backend/src/common/api-error.spec.ts` (P33). 400 của DTO, 401, 404 giữ thân mặc định của Nest (M1 I7, P32).
- **Lane không chạy `docker`:** Dockerfile được build và chạy thử ở M6f Task 2, 5.
- Không in giá trị `env.txt`, `.env*`; `backend/.env.example` chỉ thêm tên biến; secret trong test là chuỗi giả viết trong test. Fixture chỉ dùng nhãn giả, không tên hay mã số sinh viên.
- **Fixture:** lane `ai` đã xong trước lane này, nên F-M6-1, F-M6-2 chép byte từ bản chính `ai/contracts/v1/examples/` và so bằng `cmp`. `test_browser_contract_copies_match` còn đỏ tới M6e Task 1 (F-M6-3, F-M6-4 của M6c và F-M6-5 chưa có bản sao frontend); lane này không chạy pytest của `ai/`.
- Văn bản tiếng Việt, định danh tiếng Anh. Spec dẫn bằng số mục; code dẫn bằng tên hàm.
- Verify lane `backend`: `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| D1 | `COOKIE_SECURE` nhận đúng `true`/`false`; vắng **hoặc chuỗi rỗng** → `NODE_ENV === 'production'` (hành vi của `AuthController.login`, `refreshTokens` hiện tại); giá trị khác → lỗi lúc khởi động nêu tên biến | P19; compose truyền biến chưa đặt thành chuỗi rỗng |
| D2 | Mỗi lần bấm tạo là một nháp mới, không khoá trùng | Nháp là bản ghi tham khảo; frontend khoá nút khi đang chờ (M6e Task 3) |
| D3 | `aiText` không bao giờ bị ghi đè; `PATCH` chỉ đổi `editedText`, `status = 'edited'` | Spec mục 11.4, 11.5: giữ bản AI cạnh bản người, ghi rõ là nháp của AI |
| D4 | `AI_DRAFT_TIMEOUT_MS` (75000) đọc bằng `int(...)` trong `resolveAiServiceConfig` như `AI_REQUEST_TIMEOUT_MS`; `AiClientService.request` (private) thêm tham số tuỳ chọn `timeoutMs`, vắng thì `requestTimeoutMs` | Lớn hơn hạn chót phía AI (60 s, M6b B1) để `ai-api` tự trả 504 có mã; diff nhỏ nhất, các lời gọi cũ không đổi |
| D5 | `DELETE /me/data` theo C8. Thứ tự: (0) `User.findById(userId)`, không có → `UnauthorizedException` (`JwtStrategy.validate` trả thẳng payload, không đọc `User`: `backend/src/modules/strategies/jwt.strategy.ts`); (1) bài = `Submission.find({source: 'student', uploadedBy: userId})` → ghi dấu `pendingerasures` cho mọi id bài → `FileStorage.delete` từng `files[].storageId` → `Assessment` theo `submissionId` → `Submission` theo `_id` → `Assessment` theo cùng danh sách `submissionId` **lần nữa** (một lượt đọc danh sách đang bay có thể chèn lại bản đánh giá: upsert ở `AssessmentService.ensureFromJob`); (2) `ChatSession {userId}` → `Escalation` theo `sessionId` → `Message` theo `sessionId` → `ChatSession` → `Message` theo cùng danh sách `sessionId` **lần nữa** (câu trả lời đang phát có thể được lưu giữa hai lần xoá: `finish` của `chat-stream.service.ts`); (3) `Notification`, `ChatQuota`, `SelfCheckQuota`, `RefreshToken`, `ResetToken` theo `userId`; (4) `User`; (5) `AiErasureService.drain` một lượt | Bản ghi con luôn bị xoá trước bản ghi cho biết khoá của nó, nên lỗi giữa chừng thì gọi lại xoá nốt; `FileStorage.delete` không lỗi khi file đã mất (chú thích đầu `backend/src/modules/storage/file-storage.ts`); `Submission.uploadedBy` bắt buộc (`submission.schema.ts`) nên không cần tính lại `studentRef`; `Escalation` không có `userId` (N7) |
| D6 | Không xoá: bài `source = 'bulk'`, `FaqEntry`, nháp cải tiến, trace Langfuse, bản sao lưu đã xuất (lý do ở C8). Job của bài ở `ai/` **không** tự hết hạn (`ai/jobs/queue.py` chỉ có hai index, không TTL) nên phải xoá qua C18 | Bài cả lớp không nối được với tài khoản (M5 D9); FAQ là nội dung giảng viên công bố, có thể giữ chữ của câu hỏi gốc |
| D9 | Gọi C18 **sau** khi `Submission` đã xoá, từ dấu `pendingerasures {submissionId}` (không có id người). `ai-api` tắt → xoá tài khoản vẫn xong, dấu ở lại; thử lại lúc khởi động, mỗi 10 phút và ở lần xoá kế tiếp | Phán quyết 2026-12-24 (P47): người dùng không phải chờ một máy khác; xoá job trước rồi mới xoá bài thì lượt đọc danh sách xen giữa sẽ gửi lại bài |
| D10 | Lớp dưới 5 bài được tính → 409 `class_too_small`, không gọi `ai-api`. Từ 5 bài trở lên, số của nhóm 1–4 người thành `null` trước khi gửi (`suppressSmallGroups`) | P51; M6b B8 |
| D11 | Nháp luôn dựng từ tập mặc định (`reviewed`, `released`), không nhận `include=draft` | Mức chưa duyệt không nên thành lời khuyên sửa đề |
| D7 | Image chạy `node dist/src/main` (script `start:prod` của `backend/package.json`), user `node`, chỉ dependency production | ADR 006; giảm bề mặt |
| D8 | Vai trò kiểm bằng `req.user.role !== Role.USER` trong handler (như `AssignmentService` so `Role.USER`), không thêm guard mới cho một route | Fit repo; `RolesGuard` (`backend/src/common/guards/roles.guard.ts`) trả 403 thân mặc định, C8 cần mã `role_not_supported` |

## Review Focus

1. `COOKIE_SECURE` gõ sai (`yes`, `1`) → ứng dụng dừng lúc khởi động, thông báo có tên biến. Test `rejects unknown COOKIE_SECURE values` (Task 1).
2. `ai-api` chậm hơn timeout → 503 `ai_unavailable` trong thời gian giới hạn, không lưu nháp rỗng. Test `times out to 503 without saving` (Task 2).
3. `PATCH` nháp của bài khác qua đường dẫn của bài mình phụ trách → 404 mặc định, nháp kia không đổi; giảng viên không phụ trách → 403. Test `cannot edit a draft through another assignment` (Task 2).
4. Xoá dữ liệu sinh viên A không đụng dữ liệu sinh viên B hay bài tải hàng loạt cùng lớp. Test `erases only the caller's data` (Task 4).
5. Xoá dở dang → gọi lại xoá nốt, câu chuyển và tin nhắn của A không sót. Test `retry after a partial failure finishes the erase` (Task 4).
6. Request gửi `ai-api` lộ danh tính sinh viên, hoặc sai số mà test không thấy → body bằng đúng F-M6-1, không có `studentLabel`/`studentRef`/`userId` ở khoá lồng nào. Test `draft request equals the contract example`, `draft request carries only aggregate keys` (Task 2).
7. Ba lời gọi `ai-api` cũ đổi timeout sau khi thêm tham số → `ai-client.service.spec.ts` của M1 xanh nguyên. `npx jest src/modules/ai` (Task 2).
8. `ai-api` tắt lúc xoá → tài khoản vẫn xoá xong và job được xoá ở lần thử sau. Test `an unreachable ai-api leaves a mark that a later drain clears` (Task 3), `erasing works while ai-api is down` (Task 4).
9. Lớp 4 bài → không có request nào ra khỏi máy. Test `a class of four gets no draft` (Task 2).

## File

| File | Trách nhiệm | Task |
|---|---|---|
| `backend/src/config/cookie.ts`, `cookie.spec.ts` (mới) | `resolveCookieSecure` | 1 |
| `backend/src/modules/auth/auth.controller.ts`, `auth.controller.spec.ts` | Dùng cờ đã giải | 1 |
| `backend/src/modules/health/{health.controller,health.module,health.controller.spec}.ts` (mới), `backend/src/app.module.ts` | `GET /health` | 1 |
| `backend/Dockerfile`, `backend/.dockerignore` (mới) | Image `api` | 1 |
| `backend/src/model/schemas/improvementDraft.schema.ts`, `backend/src/model/dtos/report/updateDraft.dto.ts` (mới) | Collection `improvementdrafts`, DTO | 2 |
| `backend/src/modules/report/improvement-draft.{service,controller,controller.spec}.ts` (mới), `report.module.ts` | Nháp | 2 |
| `backend/src/modules/ai/{ai-contract,ai-client.service}.ts`, `ai-client.draft.spec.ts` (mới), `backend/src/config/ai-service.ts`, `ai-service.spec.ts` | Kiểu C6, lời gọi mới, timeout | 2 |
| `backend/test/fixtures/ai-contract/improvement-draft-{request,response}.json`, `backend/test/fixtures/browser-contract/improvement-draft.json` (mới) | Bản sao F-M6-1, F-M6-2; bản chính F-M6-5 | 2 |
| `backend/test/helpers/m6-fixtures.ts` | Thêm `keyPaths` | 2 |
| `backend/src/common/api-error.ts`, `api-error.spec.ts` | `bridge_empty`, `class_too_small`, `role_not_supported` | 2, 4 |
| `backend/src/model/schemas/pendingErasure.schema.ts`, `backend/src/modules/me/ai-erasure.service.ts`, `ai-erasure.service.spec.ts` (mới) | Dấu và lượt xoá job ở `ai-api` | 3 |
| `backend/src/modules/me/{user-data.service,me-data.controller,me-data.controller.spec}.ts` (mới), `me.module.ts` | `DELETE /me/data` | 4 |
| `backend/src/modules/user/user.{service,module,service.spec}.ts` | Xoá tài khoản kéo theo tin nhắn và thông báo | 4 |
| `backend/.env.example` | Tên biến | 1, 2 |

---

### Task 1: Cookie sau proxy, `/health`, Dockerfile

**Files:**
- Create: `backend/src/config/cookie.ts`, `backend/src/config/cookie.spec.ts`, `backend/src/modules/health/health.controller.ts`, `backend/src/modules/health/health.module.ts`, `backend/src/modules/health/health.controller.spec.ts`, `backend/Dockerfile`, `backend/.dockerignore`
- Modify: `backend/src/modules/auth/auth.controller.ts`, `backend/src/modules/auth/auth.controller.spec.ts`, `backend/src/app.module.ts`, `backend/.env.example`

**Interfaces:**
- Consumes: `configureApp(app)` (`backend/src/app.setup.ts`); `listenLocal`.
- Produces:
  - `resolveCookieSecure(env: NodeJS.ProcessEnv): boolean` (D1); ném `Error` có chuỗi `COOKIE_SECURE`
  - `AuthController` giải cờ một lần lúc khởi tạo, dùng cho cả bốn lời gọi `response.cookie(...)` trong `login` và `refreshTokens`; `logout` không đổi
  - `GET /health` (không guard) → 200 `{ status: 'ok' }` khi `connection.readyState === 1` (`@InjectConnection()`; giá trị 1 = connected theo https://mongoosejs.com/docs/api/connection.html#Connection.prototype.readyState, chưa kiểm chứng cho 8.18), ngược lại 503 `{ status: 'unavailable' }` (C5)
  - Image: hai stage `node:22-bookworm-slim`; build `npm ci` + `npm run build`; chạy `npm ci --omit=dev`, chép `dist/`, `USER node`, `EXPOSE 3001`, `HEALTHCHECK` gọi `node -e` fetch `http://127.0.0.1:3001/health`, `CMD ["node", "dist/src/main"]`
  - `.dockerignore`: `node_modules`, `dist`, `coverage`, `.env*`, `env.txt`

- [ ] **Step 1: Viết test**:
  - `cookie.spec.ts`: `{}` → `false`; `{ NODE_ENV: 'production', COOKIE_SECURE: '' }` → `true` (như vắng); `{ NODE_ENV: 'production' }` → `true`; `{ NODE_ENV: 'production', COOKIE_SECURE: 'false' }` → `false`; `{ COOKIE_SECURE: 'true' }` → `true`; `rejects unknown COOKIE_SECURE values` — `'yes'` → ném, message chứa `COOKIE_SECURE`
  - `health.controller.spec.ts`: connection giả `readyState 1` → 200 `{status:'ok'}`; `readyState 0` → 503 `{status:'unavailable'}`; không cookie vẫn 200
  - `auth.controller.spec.ts` thêm một ca: `COOKIE_SECURE=false` với `NODE_ENV=production` → `Set-Cookie` của `accessToken` không có `Secure` (đặt và khôi phục `process.env` trong test)
- [ ] **Step 2: Chạy** `cd backend && npx jest src/config/cookie.spec.ts src/modules/health src/modules/auth` → test mới FAIL.
- [ ] **Step 3: Viết code**; thêm `COOKIE_SECURE` vào `backend/.env.example` (không giá trị); viết Dockerfile và `.dockerignore`.
- [ ] **Step 4: Chạy lại** → PASS; verify lane `backend` → sạch.
- [ ] **Step 5: Commit**: `git add -- backend/src/config/cookie.ts backend/src/config/cookie.spec.ts backend/src/modules/health/health.controller.ts backend/src/modules/health/health.module.ts backend/src/modules/health/health.controller.spec.ts backend/Dockerfile backend/.dockerignore backend/src/modules/auth/auth.controller.ts backend/src/modules/auth/auth.controller.spec.ts backend/src/app.module.ts backend/.env.example && git commit -m "feat(backend): run behind a reverse proxy with health check and image" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/config/cookie.ts backend/src/config/cookie.spec.ts backend/src/modules/health/health.controller.ts backend/src/modules/health/health.module.ts backend/src/modules/health/health.controller.spec.ts backend/Dockerfile backend/.dockerignore backend/src/modules/auth/auth.controller.ts backend/src/modules/auth/auth.controller.spec.ts backend/src/app.module.ts backend/.env.example`

### Task 2: Nháp gợi ý cải tiến (cắt số 1)

**Files:**
- Create: `backend/src/model/schemas/improvementDraft.schema.ts`, `backend/src/model/dtos/report/updateDraft.dto.ts`, `backend/src/modules/report/improvement-draft.service.ts`, `backend/src/modules/report/improvement-draft.controller.ts`, `backend/src/modules/report/improvement-draft.controller.spec.ts`, `backend/src/modules/ai/ai-client.draft.spec.ts`, `backend/test/fixtures/ai-contract/improvement-draft-request.json`, `backend/test/fixtures/ai-contract/improvement-draft-response.json`, `backend/test/fixtures/browser-contract/improvement-draft.json`
- Modify: `backend/src/modules/ai/ai-contract.ts`, `backend/src/modules/ai/ai-client.service.ts`, `backend/src/config/ai-service.ts`, `backend/src/config/ai-service.spec.ts`, `backend/src/modules/report/report.module.ts`, `backend/src/modules/report/report-math.ts`, `backend/src/modules/report/report-math.spec.ts`, `backend/test/helpers/m6-fixtures.ts`, `backend/src/common/api-error.ts`, `backend/src/common/api-error.spec.ts`, `backend/.env.example`; một dòng `draftTimeoutMs` ở chín chỗ dựng `AiServiceConfig` có kiểu (thiếu thì `ts-jest` không biên dịch): `backend/test/helpers/submission-app.ts`, `backend/test/helpers/lecturer-loop-app.ts`, `backend/src/modules/chat/chat.stream.spec.ts`, `backend/src/modules/chat/chat.limits.spec.ts`, `backend/src/modules/assignment/assignment-outcomes.spec.ts`, `backend/src/modules/assignment/spec-version.controller.spec.ts`, `backend/src/modules/message/message.feedback.spec.ts`, `backend/src/modules/ai/ai-client.service.spec.ts`, `backend/src/modules/ai/ai-client.stream.spec.ts`

**Interfaces:**
- Consumes: `ReportService.bridgeWithGroups`, `ReportService.outcomes`, `MIN_GROUP_SIZE`, `GroupSizes`, `criterionStats`, `buildClassFixture({copies})`, `buildBridgeMessages(…, {copies})` (M6c); `assignmentTitle` = `Assignment.title`, `specVersion` = `DocumentFile.version` của `currentSpecId`; `AssignmentAccess.findManageable` (N7); `AiClientService`, `AiServiceUnavailableError`, `AiServiceRejectedError {status, code}`, `AiServiceConfig`, `resolveAiServiceConfig`; `startFakeAiServer`, `sendJson` (`backend/test/helpers/fake-ai-server.ts`); `readContractJson` (`backend/test/helpers/contract-fixtures.ts`); `toUserRef` (`backend/src/modules/chat/user-ref.ts`) và cách `ChatService` dựng `userRef`, `policy {protectedIdentifiers, maxCodeLines}` cho `AnswerRequest` (M1f); `RequestWithId` (`backend/src/common/request-id.middleware.ts`).
- Produces:
  - `AiServiceConfig.draftTimeoutMs: number` (D4)
  - Kiểu TS `ImprovementDraftRequest`, `ImprovementDraftResponse` trong `ai-contract.ts`, đúng F-M6-1, F-M6-2
  - `AiClientService.createImprovementDraft(body: ImprovementDraftRequest, requestId: string): Promise<ImprovementDraftResponse>` — `this.request('post', '/v1/reports/improvement-draft', requestId, body, this.config.draftTimeoutMs)`; phân loại lỗi qua `wrap` có sẵn
  - Schema `ImprovementDraft { assignmentId: ObjectId (index), createdBy: ObjectId, aiText: string, editedText: string | null, status: 'ai_draft' | 'edited', model: string, promptVersion: string, traceId: string | null, sourceSnapshot: { rows: number; generatedAt: Date } }`, `timestamps: true`; index `{ assignmentId: 1, createdAt: -1 }`
  - `ImprovementDraftService.create(user, assignmentId, requestId)`, `list(user, assignmentId)`, `update(user, assignmentId, draftId, editedText)` — cả ba `findManageable` trước; `toView(doc): ImprovementDraftView` (`aiGenerated: true` luôn, thứ tự khoá như F-M6-5)
  - `UpdateDraftDto { editedText: string }` — `@Transform(trim) @IsString() @Length(1, 20000)` (khuôn `askQuestion.dto.ts`)
  - Route theo C3; `ERROR_CODES` thêm `bridge_empty: 409`, `class_too_small: 409`
  - `suppressSmallGroups(view: BridgeReportView, groups, outcomes: OutcomeReportView): { rows; unmapped; outcomes }` (hàm thuần trong `report-math.ts`): `questionCount` khi `1 ≤ askers < 5`, `escalationCount` khi `1 ≤ escalators < 5`, `wrongFeedbackRate` khi `raters < 5` → `null`; tiêu chí có `assessedCount < 5` → `failRate`, `meanScore` `null`; chuẩn đầu ra có `submissionCount < 5` → `meanAttainment`, `passRate` `null`; số 0 giữ là 0
  - Thứ tự kiểm của `create`: quyền → `basis.studentCount < 5` → 409 `class_too_small` ("Cần ít nhất 5 bài đã duyệt để tạo gợi ý, hiện có n.") → bảng nối rỗng → 409 `bridge_empty` → gọi `ai-api`
  - `keyPaths(obj: unknown): string[]` trong `m6-fixtures.ts` — đường dẫn mọi khoá lồng, phần tử mảng ghi `[]` (`rows[].criteria[].code`), sắp tăng, không trùng
  - `backend/test/fixtures/browser-contract/improvement-draft.json` = F-M6-5 nguyên văn

- [ ] **Step 1: Chép fixture**: F-M6-1, F-M6-2 bằng `cp ai/contracts/v1/examples/improvement-draft-{request,response}.json backend/test/fixtures/ai-contract/` (chạy ở gốc repo); F-M6-5 nguyên văn từ [fixture M6](2026-12-11-m6-fixtures.md) (thụt 2, kết thúc một `\n`).
- [ ] **Step 2: Viết test** `ai-client.draft.spec.ts` (server giả): header `Authorization`, `X-Request-Id` đúng; 200 → trả đúng `readContractJson('ai-contract/improvement-draft-response.json')`; 422 `{code:'empty_table'}` → `AiServiceRejectedError` có `code`; `draftTimeoutMs = 200`, `requestTimeoutMs = 5000` và server không trả → `AiServiceUnavailableError` trong < 2 s; `keyPaths({a: {b: 1}, c: [{d: 2}]})` → `['a', 'a.b', 'c', 'c[].d']`. `ai-service.spec.ts`: `AI_DRAFT_TIMEOUT_MS` vắng → 75000, `'0'` → lỗi nêu tên biến. `api-error.spec.ts`: danh sách mã có `bridge_empty`, `class_too_small`.
- [ ] **Step 3: Viết test** `improvement-draft.controller.spec.ts` (lớp giả từ `buildClassFixture({copies: 2})` + `buildBridgeMessages(…, {copies: 2})`: 6 bài được tính; `startFakeAiServer` trả F-M6-2):
  - giảng viên `POST` → 201; `{...body, id: fixture.id, createdAt: fixture.createdAt, updatedAt: fixture.updatedAt}` `toEqual` `readContractJson('browser-contract/improvement-draft.json')` (luật so sánh của [fixture M6](2026-12-11-m6-fixtures.md)); `body.id` là 24 hex, `body.createdAt` khớp ISO có mili giây
  - `draft request equals the contract example` — body server giả nhận, sau khi thay `requestId` và `userRef` bằng giá trị của fixture, `toEqual` `readContractJson('ai-contract/improvement-draft-request.json')`; `userRef` nhận được khớp `^[0-9a-f]{16,64}$`
  - `a class of four gets no draft` — 4 bài được tính → 409, thân có `code: 'class_too_small'`, server giả không nhận request nào, collection rỗng; 5 bài → 201; 4 bài được tính cộng 3 bài `draft` → vẫn 409 (D11)
  - `small groups leave as null` (`report-math.spec.ts`): 4 người hỏi → `questionCount null`, 5 → số thật, 0 → 0; tiêu chí có 4 bài có điểm trong lớp 6 bài → `failRate null`
  - `draft request carries only aggregate keys` — `keyPaths` của body server giả nhận ⊆ `keyPaths` của F-M6-1; không khoá nào tên `studentLabel`, `studentRef`, `userId`
  - 5 bài được tính, không câu hỏi và không `specSections` → bảng nối rỗng → 409, thân `{statusCode: 409, code: 'bridge_empty', message: expect.any(String)}`, server giả không nhận request nào
  - `times out to 503 without saving` — server giả không trả, `draftTimeoutMs 200` → 503 `ai_unavailable`, collection rỗng
  - server giả 422 → 502 `upstream_rejected`
  - `PATCH` `{editedText: 'Bản sửa'}` → 200, `status 'edited'`, `aiText` không đổi; `'   '` → 400; 20.001 ký tự → 400
  - `cannot edit a draft through another assignment` — nháp của bài B, `PATCH /assignments/A/reports/improvement-drafts/:idB` → 404; id sai dạng → 404; giảng viên không phụ trách gọi route nháp bất kỳ → 403; admin → 200
  - `GET` khi có 21 nháp → 20, mới nhất trước; sinh viên → 403
- [ ] **Step 4: Chạy** `cd backend && npx jest src/modules/ai src/modules/report src/config src/common` → test mới FAIL.
- [ ] **Step 5: Viết code** (D4); log một dòng mỗi lần tạo (`requestId`, `assignmentId`, kết quả, thời gian), không log nội dung nháp; thêm `AI_DRAFT_TIMEOUT_MS` vào `backend/.env.example`.
- [ ] **Step 6: Chạy lại** lệnh Step 4 → PASS (gồm test M1 của `ai-client.service.spec.ts`, M3d, M6c); verify lane `backend` → sạch.
- [ ] **Step 7: Commit**: `git add -- backend/src/model/schemas/improvementDraft.schema.ts backend/src/model/dtos/report/updateDraft.dto.ts backend/src/modules/report/improvement-draft.service.ts backend/src/modules/report/improvement-draft.controller.ts backend/src/modules/report/improvement-draft.controller.spec.ts backend/src/modules/ai/ai-client.draft.spec.ts backend/test/fixtures/ai-contract/improvement-draft-request.json backend/test/fixtures/ai-contract/improvement-draft-response.json backend/test/fixtures/browser-contract/improvement-draft.json backend/src/modules/ai/ai-contract.ts backend/src/modules/ai/ai-client.service.ts backend/src/config/ai-service.ts backend/src/config/ai-service.spec.ts backend/src/modules/report/report.module.ts backend/src/modules/report/report-math.ts backend/src/modules/report/report-math.spec.ts backend/test/helpers/m6-fixtures.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example backend/test/helpers/submission-app.ts backend/test/helpers/lecturer-loop-app.ts backend/src/modules/chat/chat.stream.spec.ts backend/src/modules/chat/chat.limits.spec.ts backend/src/modules/assignment/assignment-outcomes.spec.ts backend/src/modules/assignment/spec-version.controller.spec.ts backend/src/modules/message/message.feedback.spec.ts backend/src/modules/ai/ai-client.service.spec.ts backend/src/modules/ai/ai-client.stream.spec.ts && git commit -m "feat(backend): store AI improvement drafts beside lecturer edits" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/improvementDraft.schema.ts backend/src/model/dtos/report/updateDraft.dto.ts backend/src/modules/report/improvement-draft.service.ts backend/src/modules/report/improvement-draft.controller.ts backend/src/modules/report/improvement-draft.controller.spec.ts backend/src/modules/ai/ai-client.draft.spec.ts backend/test/fixtures/ai-contract/improvement-draft-request.json backend/test/fixtures/ai-contract/improvement-draft-response.json backend/test/fixtures/browser-contract/improvement-draft.json backend/src/modules/ai/ai-contract.ts backend/src/modules/ai/ai-client.service.ts backend/src/config/ai-service.ts backend/src/config/ai-service.spec.ts backend/src/modules/report/report.module.ts backend/src/modules/report/report-math.ts backend/src/modules/report/report-math.spec.ts backend/test/helpers/m6-fixtures.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example backend/test/helpers/submission-app.ts backend/test/helpers/lecturer-loop-app.ts backend/src/modules/chat/chat.stream.spec.ts backend/src/modules/chat/chat.limits.spec.ts backend/src/modules/assignment/assignment-outcomes.spec.ts backend/src/modules/assignment/spec-version.controller.spec.ts backend/src/modules/message/message.feedback.spec.ts backend/src/modules/ai/ai-client.service.spec.ts backend/src/modules/ai/ai-client.stream.spec.ts`

### Task 3: Xoá job chấm ở `ai-api`, có dấu thử lại (không được cắt)

**Files:**
- Create: `backend/src/model/schemas/pendingErasure.schema.ts`, `backend/src/modules/me/ai-erasure.service.ts`, `backend/src/modules/me/ai-erasure.service.spec.ts`
- Modify: `backend/src/modules/ai/ai-client.service.ts`, `backend/src/modules/ai/ai-client.service.spec.ts`, `backend/src/modules/me/me.module.ts`

**Interfaces:**
- Consumes: C18; `AiClientService.deleteDocument` làm khuôn; `AiServiceUnavailableError`; `startFakeAiServer`.
- Produces:
  - `AiClientService.deleteAssessment(submissionId: string, requestId: string): Promise<void>` → `DELETE /v1/assessments/{submissionId}`
  - `PendingErasure { submissionId: string (unique), createdAt }`, collection `pendingerasures`; không có id hay tên của người
  - `AiErasureService.mark(submissionIds: string[]): Promise<void>` (upsert từng id, gọi lại không nhân đôi); `drain(requestId: string): Promise<{ done: number; left: number }>` — đọc tối đa 100 dấu cũ nhất, mỗi dấu gọi `deleteAssessment` rồi mới xoá dấu; `AiServiceUnavailableError` → dừng ở dấu đó, phần còn lại giữ nguyên, không ném; lỗi khác → log, sang dấu sau
  - Chạy `drain` khi ứng dụng khởi động (không chặn khởi động) và mỗi 10 phút (`setInterval(...).unref()`, dọn ở `onModuleDestroy`). Hai tiến trình cùng chạy vẫn đúng vì C18 idempotent. Log `ai_erasure done=… left=…`, không ghi id bài

- [ ] **Step 1: Viết test** `ai-erasure.service.spec.ts`: `an unreachable ai-api leaves a mark that a later drain clears` — server giả tắt → `{done: 0, left: 2}`, hai dấu còn; bật lại → `{done: 2, left: 0}`, server nhận đúng hai `DELETE`; `marking twice keeps one mark`; `a crash after the call repeats it safely` — xoá dấu ném lỗi → lần sau gọi lại, 204; `the timer is stopped with the module`; `the log carries no submission id`. `ai-client.service.spec.ts`: `deleteAssessment` gửi đúng đường dẫn, token, `X-Request-Id`; ngoài 2xx phân loại như `deleteDocument`.
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/me src/modules/ai` → test mới FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane `backend` → sạch.
- [ ] **Step 5: Commit**: `git add -- backend/src/model/schemas/pendingErasure.schema.ts backend/src/modules/me/ai-erasure.service.ts backend/src/modules/me/ai-erasure.service.spec.ts backend/src/modules/ai/ai-client.service.ts backend/src/modules/ai/ai-client.service.spec.ts backend/src/modules/me/me.module.ts && git commit -m "feat(backend): erase grading jobs on ai-api with a retryable mark" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/pendingErasure.schema.ts backend/src/modules/me/ai-erasure.service.ts backend/src/modules/me/ai-erasure.service.spec.ts backend/src/modules/ai/ai-client.service.ts backend/src/modules/ai/ai-client.service.spec.ts backend/src/modules/me/me.module.ts`

### Task 4: `DELETE /me/data`

**Files:**
- Create: `backend/src/modules/me/user-data.service.ts`, `backend/src/modules/me/me-data.controller.ts`, `backend/src/modules/me/me-data.controller.spec.ts`
- Modify: `backend/src/modules/me/me.module.ts`, `backend/src/modules/user/user.service.ts`, `backend/src/modules/user/user.service.spec.ts`, `backend/src/modules/user/user.module.ts`, `backend/src/common/api-error.ts`, `backend/src/common/api-error.spec.ts`

**Interfaces:**
- Consumes: `AiErasureService` (Task 3); model `User`, `Role` (`backend/src/model/schemas/user.schema.ts`), `ChatSession {userId}`, `Message {sessionId}`, `RefreshToken {userId}`, `ResetToken {userId}` (`backend/src/model/schemas/`); `Escalation {sessionId}`, `Notification {userId}` (M3c, N7); bộ đếm `chatquotas` (M2e) và `selfcheckquotas` (M4) (N20); `Submission {source, uploadedBy, files[].storageId}`, `Assessment {submissionId}` (N13); `FileStorage` (DI token, `StorageModule`), `FakeFileStorage`; `MeController`, `fakeModel`, `authCookie`, `listenLocal`, `TEST_JWT_SECRET`.
- Produces:
  - `type DeletedCounts = { chatSessions: number; messages: number; escalations: number; notifications: number; quotas: number; tokens: number; submissions: number; assessments: number; files: number; account: number }`
  - `UserDataService.erase(userId: string): Promise<DeletedCounts>` theo D5; mỗi bước `deleteMany` theo khoá, số đếm từ `deletedCount`
  - `MeDataController` (tên mới, file riêng, `@Controller('me')`, `@UseGuards(AuthJwtGuard)`): thêm vào `MeController` thì `me.controller.spec.ts`, vốn chỉ dựng `ConsentService`, không khởi động được nữa. `@Delete('data') @HttpCode(200)`: `req.user.role !== Role.USER` → 403 `role_not_supported` (D8); 200 `{ deleted: DeletedCounts, gradingJobs: 'erased' | 'pending' }` (`pending` khi `drain` còn dấu), `response.clearCookie('accessToken')`, `response.clearCookie('refreshToken')` như `AuthController.logout` (`@Res({ passthrough: true })`); log một dòng `requestId` + số đếm, không `userId`
  - `UserService.deleteUser` (admin xoá tài khoản, `backend/src/modules/user/user.service.ts:75`): hôm nay xoá phiên chat nhưng để lại `Message` của các phiên đó và `Notification` của người đó (M3-FR-B4). Thêm: đọc id phiên trước, rồi `Message.deleteMany({sessionId: {$in}})`, `Notification.deleteMany({userId})`, xoá `User` **sau cùng**. Không xoá bài nộp, bản đánh giá, câu chuyển (dữ liệu lớp học, admin không được hỏi); hình response không đổi
  - `MeModule` đăng ký `MeDataController`, thêm các model trên bằng `MongooseModule.forFeature`, import `StorageModule`, provider `UserDataService`; `ERROR_CODES` thêm `role_not_supported: 403`

- [ ] **Step 1: Viết test** `me-data.controller.spec.ts` (cách dựng như `me.controller.spec.ts`; secret giả viết trong test; sinh viên A, B; A có 2 phiên, 3 tin nhắn, 1 câu chuyển gắn `sessionId` phiên 1, 1 thông báo, 1 bản ghi `chatquotas`, 1 bản ghi `selfcheckquotas`, 1 refresh token; A có 2 bài `source 'student'`, `uploadedBy = A`: bài `self_check` 2 file không có `Assessment`, bài `assessment` 1 file và 1 `Assessment`; B có 1 phiên, 1 bài; một bài `source 'bulk'` nhãn `SV-01` cùng lớp, `uploadedBy` = giảng viên):
  - A gọi → 200 `deleted` `{chatSessions:2, messages:3, escalations:1, notifications:1, quotas:2, tokens:1, submissions:2, assessments:1, files:3, account:1}`; `Set-Cookie` xoá hai cookie
  - `erases only the caller's data` — dữ liệu của B và bài `bulk` còn nguyên; `FakeFileStorage` chỉ mất ba file của A
  - gọi lại bằng cookie cũ → 401 (vì `User` không còn, D5 bước 0), không `deleteMany` nào chạy
  - `erasing removes the grading jobs` — server giả nhận `DELETE /v1/assessments/{id}` cho hai bài của A, không cho bài của B; `gradingJobs: 'erased'`
  - `erasing works while ai-api is down` — 200, `gradingJobs: 'pending'`, hai dấu `pendingerasures`, mọi dữ liệu khác của A đã mất
  - `an assessment created during the erase does not stay` — `Submission.deleteMany` giả chèn lại một `Assessment` của bài đó → sau khi xoá không còn
  - `user.service.spec.ts`: `deleting an account removes its messages and notifications` — admin xoá A → không còn `Message` của phiên A, `Notification` của A; của B và bài nộp của A còn nguyên
  - `an answer saved during the erase does not stay` — `ChatSession.deleteMany` giả chèn thêm một `Message` của phiên đó → sau khi xoá không còn tin nào của phiên
  - `retry after a partial failure finishes the erase` — `Message.deleteMany` ném lỗi lần đầu → 500, `User` và `ChatSession` của A còn; lần hai → 200, `Message`, `ChatSession`, `Escalation` của A đều hết
  - vai trò `lecture`, `admin` → 403 `{statusCode: 403, code: 'role_not_supported', message: expect.any(String)}`; không cookie → 401
  - `api-error.spec.ts`: danh sách mã có `role_not_supported`; `me.controller.spec.ts` (M1f) vẫn xanh
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/me src/modules/user src/common` → test mới FAIL.
- [ ] **Step 3: Viết code**; chỉ log số đếm và `requestId`.
- [ ] **Step 4: Chạy lại** → PASS; verify lane `backend` → sạch.
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/me/user-data.service.ts backend/src/modules/me/me-data.controller.spec.ts backend/src/modules/me/me-data.controller.ts backend/src/modules/me/me.module.ts backend/src/modules/user/user.service.ts backend/src/modules/user/user.service.spec.ts backend/src/modules/user/user.module.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts && git commit -m "feat(backend): let students erase their own data" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/me/user-data.service.ts backend/src/modules/me/me-data.controller.spec.ts backend/src/modules/me/me-data.controller.ts backend/src/modules/me/me.module.ts backend/src/modules/user/user.service.ts backend/src/modules/user/user.service.spec.ts backend/src/modules/user/user.module.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts`

---

## Self-review

1. **Spec coverage**: mục 11.4, 11.5 (nháp có nhãn, giữ bản AI cạnh bản sửa) → Task 2; mục 7.2, 12.2 (xoá dữ liệu) → Task 3, 4; mục 12.1 (secret, `ai-api` nội bộ) → `.env.example` chỉ tên, Task 2 qua `AiClientService`; mục 15 (image, VM sau proxy) → Task 1; P19 → D1. Số job (mục 14) thuộc M4.
2. **Step scan:** test có số và mã lỗi cụ thể; thân hàm không viết sẵn.
3. **Type consistency:** `ImprovementDraftView` khớp C3 và F-M6-5; `DeletedCounts`, `gradingJobs` khớp C8; `deleteAssessment` khớp C18; `keyPaths` chỉ ở `m6-fixtures.ts`; không mã `ai_rejected`, `draft_not_found`.
4. **Review Focus:** 9 dòng, mỗi dòng có test ở task sở hữu.
5. **Proportion:** bốn task; Dockerfile chỉ mô tả lệnh, build thử ở M6f.
