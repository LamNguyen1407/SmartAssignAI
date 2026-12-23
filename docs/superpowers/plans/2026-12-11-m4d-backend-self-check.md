# M4d Backend: bài nộp tự kiểm tra, quota, kéo kết quả, số job — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Sinh viên nộp file cho một bài tập lớn ở chế độ `self_check` và đọc được kết quả S1–S3; bài trùng nội dung không chạy lại; mỗi sinh viên tối đa `SELF_CHECK_DAILY_QUOTA` lượt mỗi ngày; giảng viên thấy bài nộp của bài mình; admin thấy số job theo trạng thái.

**Architecture:** Module mới `backend/src/modules/submission/`. `POST` kiểm file, lấy lượt quota, lưu file vào GridFS, ghi `Submission` kèm **bản chụp cấu hình** rồi gọi `POST /v1/assessments`. Không có cron: `GET` đọc `Submission`, nếu còn chờ thì kéo job từ `ai-api` (cùng cách `SpecVersionService.syncIngestion`) và gửi lại bài chưa có `jobId`. `Submission` chỉ tham chiếu bản chụp của chính nó, nên giảng viên sửa cấu hình không ảnh hưởng bài đã nộp.

**Tech Stack:** NestJS 10, Mongoose 8, multer 2 (`FilesInterceptor`), jest + supertest, MongoDB thật cho test tranh chấp (`describeMongo`).

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 6.1 (`Submission`), 7.1 (không cron, idempotent, bản chụp), 7.2, 11.2 (không chạy lại khi nội dung không đổi), 11.3 (tự kiểm tra, quota), 14 (số job). Hợp đồng: [2026-12-11-m4-contracts.md](2026-12-11-m4-contracts.md) C1–C5, C9 (sáu route cuối), C10, C11; fixture F-M4-1…4, 7, 8; quyết định D3, D4, D14, D18, D19, D21, D23 của [chỉ mục M4](2026-12-11-m4-index.md).

## Global Constraints

- **Lane `backend`**, sau [m4c](2026-12-11-m4c-backend-check-config.md) **và sau khi người điều phối đã merge `main` có M2 vào nhánh** (Task 1 Step 1 kiểm). Chỉ tạo, sửa file dưới `backend/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `ai/`, `frontend/`.
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock. Review theo pathspec `-- backend/`.
- **Test:** jest chỉ chạy `src/**/*.spec.ts`; test HTTP dựng `Test.createTestingModule` + supertest + `fakeModel`, `FakeFileStorage`, `startFakeAiServer`, `authCookie`, `listenLocal` theo mẫu `backend/src/modules/assignment/spec-version.controller.spec.ts`; `fakeModel` không có index unique, nên mọi test tranh chấp dùng `describeMongo` + `randomDbName` (`backend/test/helpers/mongo-test.ts`). Mongo đã chạy sẵn, không `up`/`stop`/`down`.
- **File M2 cũng sửa** (`api-error.ts`, `api-error.spec.ts`, `ai-contract.ts`, `.env.example`, `app.module.spec.ts`): chỉ thêm khối ở cuối.
- Lỗi nghiệp vụ qua `apiError`; log chỉ có `requestId`, `submissionId`, mã trạng thái — không token, không tên file, không nội dung bài. Không tên, MSSV, bài thật trong test. Không thêm dependency.
- Verify: `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| M4d-1 | `dedupeKey = sha256Hex(userId + ":" + assignmentId + ":" + mode + ":" + contentKey)`, index unique **partial** `{dedupeKey: {$type: "string"}}`; bài chuyển `failed` thì `dedupeKey = null` | Hai lần bấm nộp đồng thời chỉ ra một bài (D3); bài hỏng cho nộp lại; M5 để `null` cho bài đánh giá |
| M4d-2 | Thứ tự: kiểm hợp lệ → tìm bài trùng → lấy lượt → lưu GridFS → `create` → gửi `ai-api` | Bài trùng và bài sai không tốn lượt; quota tính trước khi tốn tài nguyên |
| M4d-3 | `ai-api` không dùng được lúc nộp: vẫn 201 `queued`, `jobId = null`; lần đọc sau gửi lại. `ai-api` từ chối (400/422): `failed`, `error.code = "internal_error"`, hoàn lượt | Cùng cách bản đề `queued` chưa có job (`SpecVersionService.submitNew`); `POST /v1/assessments` idempotent theo `submissionId` (C5) nên gửi lại an toàn |
| M4d-4 | Request gửi `ai-api` dựng **chỉ** từ `Submission` đã lưu (`files`, `snapshot`, `studentRef`) | Gửi lại sau khi giảng viên đổi cấu hình vẫn đúng bản chụp |
| M4d-5 | Đếm quota hai bước nguyên tử như M2e, service riêng (C11), đồng hồ inject qua `SELF_CHECK_CLOCK` | Test ranh giới ngày; không ghép module submission vào module chat |

## Review Focus

1. Cùng một sinh viên gửi hai request giống hệt cùng lúc → một `Submission`, một lượt quota, file GridFS thừa bị xoá → Task 4 (Mongo thật).
2. Hai request khác nội dung cùng lúc khi chỉ còn 1 lượt → đúng một 201, một 429 → Task 3, Task 4.
3. Sinh viên A đọc `GET /submissions/<id của B>` → 404; giảng viên của bài khác → 404 → Task 5.
4. Giảng viên sửa lệnh biên dịch giữa lúc nộp và lúc gửi lại → request vẫn mang lệnh cũ → Task 5.
5. `ai-api` chết khi đọc → 200 với trạng thái đang lưu, không 500 → Task 5, 6.

---

### Task 1: Kiểm sau merge M2, cấu hình, mã lỗi 429

**Files:**
- Create: `backend/src/config/self-check.ts`, `backend/src/config/self-check.spec.ts`
- Modify: `backend/src/common/api-error.ts` (khối `C10 (M4)` thêm `self_check_quota_exceeded: 429`), `backend/src/common/api-error.spec.ts` (hằng `C10` thêm mã đó), `backend/.env.example` (khối M4: `STUDENT_REF_SECRET=`, `SELF_CHECK_DAILY_QUOTA=10`, `SUBMIT_FILE_MAX_BYTES=262144`; chú thích ASCII, `STUDENT_REF_SECRET` ghi ">= 32 ky tu"), `backend/src/app.module.spec.ts` (`env.STUDENT_REF_SECRET = randomBytes(32).toString('hex')` cạnh `USER_REF_SECRET`)

**Interfaces:**
- Consumes: `apiError(code, message, extra?)`, `quotaDay(now): { day: string; resetAt: Date }` (`backend/src/common/quota-day.ts`) của M2e
- Produces (Task 3, 4; M5):
  - `export interface SelfCheckConfig { studentRefSecret: string; dailyQuota: number; submitFileMaxBytes: number }`; `export const SELF_CHECK_CONFIG = 'SELF_CHECK_CONFIG'`
  - `export function resolveSelfCheckConfig(env = process.env): SelfCheckConfig` — `STUDENT_REF_SECRET` ≥ 32 ký tự sau `trim`; `SELF_CHECK_DAILY_QUOTA` số nguyên 1..1000, mặc định 10; `SUBMIT_FILE_MAX_BYTES` 1..10485760, mặc định 262144; mọi biến hỏng gom vào một `Error` chỉ nêu **tên** biến (mẫu `resolveAiServiceConfig`)

- [ ] **Step 1: Kiểm merge M2** — `grep -n "export function quotaDay" backend/src/common/quota-day.ts`, `grep -n "extra" backend/src/common/api-error.ts`, `grep -n "setOnInsert" backend/test/helpers/fake-model.ts` đều có dòng khớp; `grep -n "C10 (M4)" backend/src/common/api-error.ts` còn khối của m4c; verify của Global Constraints PASS trước khi sửa gì. Thiếu một trong các thứ này → dừng, trả BLOCKED nêu thứ thiếu; **không** tự tạo lại `quotaDay` hay `extra`
- [ ] **Step 2: Viết test** — `self-check.spec.ts`: đủ secret → mặc định 10 và 262144; thiếu hoặc 31 ký tự → lỗi chứa `STUDENT_REF_SECRET`, không chứa giá trị; `SELF_CHECK_DAILY_QUOTA=0`, `abc` → lỗi có tên biến; hai biến hỏng → một lỗi có hai tên. `api-error.spec.ts`: `apiError('self_check_quota_exceeded', 'x', { limit: 10, resetAt: '2026-12-11T17:00:00.000Z' })` có status 429 và thân `{statusCode: 429, code, message, limit, resetAt}`
- [ ] **Step 3: Chạy `cd backend && npx jest src/config/self-check src/common/api-error`** — Expected: FAIL (module chưa có; mã chưa có)
- [ ] **Step 4: Viết code, sửa `.env.example`, `app.module.spec.ts`; chạy lại** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- backend/src/config/self-check.ts backend/src/config/self-check.spec.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example backend/src/app.module.spec.ts && git commit -m "feat(backend): add self-check configuration and quota error code" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/config/self-check.ts backend/src/config/self-check.spec.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example backend/src/app.module.spec.ts`

### Task 2: Client `ai-api` cho job `assessment`

**Files:**
- Modify: `backend/src/modules/ai/ai-contract.ts` (thêm kiểu ở cuối file), `backend/src/modules/ai/ai-client.service.ts`, `backend/src/modules/ai/ai-client.service.spec.ts`

**Interfaces:**
- Produces (Task 4–7; M5):
  - `ai-contract.ts`: `AssessmentRequest` (C2), `AssessmentResult`, `AssessmentSummary`, `AssessmentBuild`, `AssessmentCase`, `AssessmentGroup` (C3), `AssessmentJobView` (field như `JobView`, thêm `submissionId: string | null`, `result: AssessmentResult | null`), `JobStatsView { counts: { type: string; status: string; count: number; oldestCreatedAt: string }[] }`. `JobView` và `IngestionResult` không đổi (C4)
  - `AiClientService.createAssessment(body: AssessmentRequest, requestId: string): Promise<{ jobId: string }>` — `POST /v1/assessments`; thân 2xx không có `jobId` chuỗi → `AiServiceUnavailableError('unavailable')` như `createIngestion`
  - `queryAssessmentJobs(ids: string[], requestId: string): Promise<AssessmentJobView[]>` — dùng chung phần chia lô 100 với `queryJobs` (tách một hàm private `queryJobBatches<T>`; `queryJobs` giữ chữ ký)
  - `jobStats(requestId: string): Promise<JobStatsView>` — `GET /v1/job-stats`; `request<T>` nhận thêm method `'get'`; `counts` không phải mảng → `AiServiceUnavailableError('unavailable')`

- [ ] **Step 1: Thêm test vào `ai-client.service.spec.ts`** (dùng `startFakeAiServer`)
  - `createAssessment sends F-M4-1 verbatim` — body nhận được `toEqual(readContractJson('ai-contract/assessment-request.json'))`, có `Authorization`, `X-Request-Id`; trả `{jobId}`
  - `createAssessment` với 422 `{code: 'hidden_tests_not_allowed'}` → `AiServiceRejectedError` có `status 422`, đúng `code`; 503 → `AiServiceUnavailableError`; 202 `{}` → `AiServiceUnavailableError`
  - `queryAssessmentJobs` với 101 id → hai request; trả nguyên F-M4-2
  - `jobStats` trả nguyên F-M4-8; phương thức `GET`, không body; 401 → `reason === 'misconfigured'`
- [ ] **Step 2: Chạy `npx jest src/modules/ai/ai-client.service`** — Expected: FAIL (`createAssessment is not a function`)
- [ ] **Step 3: Viết code; chạy lại** — Expected: PASS, test M1 trong file vẫn PASS
- [ ] **Step 4: Commit** — `git add -- backend/src/modules/ai/ai-contract.ts backend/src/modules/ai/ai-client.service.ts backend/src/modules/ai/ai-client.service.spec.ts && git commit -m "feat(backend): call the assessment routes of ai-api" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/ai/ai-contract.ts backend/src/modules/ai/ai-client.service.ts backend/src/modules/ai/ai-client.service.spec.ts`

### Task 3: Quota tự kiểm tra và `GET /self-check/quota`

**Files:**
- Create: `backend/src/model/schemas/selfCheckQuota.schema.ts`, `backend/src/modules/submission/self-check-quota.service.ts`, `backend/src/modules/submission/self-check-quota.spec.ts`, `backend/src/modules/submission/self-check.controller.ts`, `backend/src/modules/submission/submission.module.ts`
- Modify: `backend/src/app.module.ts` (import `SubmissionModule`)

**Interfaces:**
- Consumes: Task 1; `quotaDay`; `AuthUser`, `Role`
- Produces (Task 4):
  - `SelfCheckQuota` (`collection: 'selfcheckquotas'`): `userId` (ObjectId), `day` (string), `count` (number), `createdAt` (Date); index unique `{userId: 1, day: 1}`, TTL `{createdAt: 1}` `expireAfterSeconds: 259200`
  - `SELF_CHECK_CLOCK = 'SELF_CHECK_CLOCK'` (`() => Date`); `interface SelfCheckTicket { userId: string; day: string }`; `interface QuotaStatus { used: number; limit: number | null; remaining: number | null; resetAt: string }`
  - `SelfCheckQuotaService.consume(user: AuthUser): Promise<SelfCheckTicket | null>` — `lecture`/`admin` → `null`, không chạm DB (D19). Bước 1: `updateOne({userId, day}, {$setOnInsert: {count: 0, createdAt: now}}, {upsert: true})`, bỏ qua lỗi `code === 11000`; bước 2: `findOneAndUpdate({userId, day, count: {$lt: limit}}, {$inc: {count: 1}}, {new: true})`; `null` → ném `apiError('self_check_quota_exceeded', message, { limit, resetAt: resetAt.toISOString() })`, `message` = "Bạn đã dùng hết <limit> lượt tự kiểm tra của hôm nay. Lượt được làm mới lúc 00:00 giờ Việt Nam."
  - `refund(ticket: SelfCheckTicket | null): Promise<void>` — `updateOne({userId, day, count: {$gt: 0}}, {$inc: {count: -1}})`; lỗi DB chỉ log `self_check_refund_failed day=<day>`, không ném
  - `status(user: AuthUser): Promise<QuotaStatus>` — không ghi DB
- Route: `GET /self-check/quota` (`AuthJwtGuard`)

- [ ] **Step 1: Viết `self-check-quota.spec.ts`**
  - `fakeModel`, clock `2026-12-11T10:00:00Z`, `dailyQuota 2`: hai lượt được, lượt ba ném 429 với `limit 2`, `resetAt '2026-12-11T17:00:00.000Z'`; `refund` rồi lấy lại được; clock sang `17:00:01Z` → lượt mới (ngày mới); `lecture`, `admin` → `null` và không có bản ghi
  - HTTP: `GET /self-check/quota` khi chưa dùng → `{used: 0, limit: 2, remaining: 2, resetAt: …}`; sau một lượt → `used 1`; `lecture` → `limit null`, `remaining null`; không cookie → 401
  - `describeMongo`: `await model.init()`, 20 `consume` đồng thời với `dailyQuota 5` → đúng 5 thành công, 15 lỗi 429, `count === 5`; có index TTL 259200 và unique (đọc `collection.indexes()`)
- [ ] **Step 2: Chạy `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest src/modules/submission/self-check-quota`** — Expected: FAIL
- [ ] **Step 3: Viết schema, service, controller, module (provider `SELF_CHECK_CONFIG` = `resolveSelfCheckConfig()`, `SELF_CHECK_CLOCK` = `() => new Date()`); chạy lại cùng `npx jest src/app.module`** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- backend/src/model/schemas/selfCheckQuota.schema.ts backend/src/modules/submission/self-check-quota.service.ts backend/src/modules/submission/self-check-quota.spec.ts backend/src/modules/submission/self-check.controller.ts backend/src/modules/submission/submission.module.ts backend/src/app.module.ts && git commit -m "feat(backend): count daily self-check runs per student" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/selfCheckQuota.schema.ts backend/src/modules/submission/self-check-quota.service.ts backend/src/modules/submission/self-check-quota.spec.ts backend/src/modules/submission/self-check.controller.ts backend/src/modules/submission/submission.module.ts backend/src/app.module.ts`

### Task 4: `Submission`, bản chụp và `POST /assignments/:id/submissions`

**Files:**
- Create: `backend/src/model/schemas/submission.schema.ts`, `backend/src/modules/submission/snapshot-hash.ts`, `backend/src/modules/submission/self-check-snapshot.ts`, `backend/src/modules/submission/self-check-snapshot.spec.ts`, `backend/src/modules/submission/submission.service.ts`, `backend/src/modules/submission/submission.controller.ts`, `backend/src/modules/submission/submission.controller.spec.ts`, `backend/src/modules/submission/submission.mongo.spec.ts`
- Modify: `backend/src/modules/submission/submission.module.ts`

**Interfaces:**
- Consumes: Task 1–3; `AssignmentAccess.findVisible`, `AssignmentModule`; `CheckConfigModule` (`CheckConfigService.view`, `TestGroupService.publicGroups(assignmentId)`, m4c Task 3, 5); `FILE_NAME_RE` (m4c Task 1); `DocumentFile` (`findById(assignment.currentStarterId)` lấy `storageId`, `filename` của file khung); `FileStorage.save/delete`; `hmacRef`; `decodeFilename` (export ở m4c Task 4)
- Produces (Task 5–6; M5):
  - `Submission` (`timestamps: true`, `collection: 'submissions'`): `assignmentId` ObjectId; `mode: 'self_check' | 'assessment'`; `source: 'student' | 'bulk'` (mặc định `student`); `studentRef: string`; `uploadedBy` ObjectId; `files: {name, size, sha256, storageId}[]`; `snapshot: SelfCheckSnapshot` (Mixed); `snapshotHash`, `contentKey: string`; `dedupeKey: string | null`; `status: 'queued' | 'running' | 'done' | 'failed'`; `stage: string | null`; `checkResult: AssessmentResult | null` (Mixed); `error: {code, message} | null`; `jobId: string | null`. Index: `{dedupeKey: 1}` unique partial (M4d-1); `{assignmentId: 1, mode: 1, uploadedBy: 1, createdAt: -1}`
  - `snapshot-hash.ts`: `canonicalJson(value: unknown): string` (khoá object sắp theo thứ tự chữ cái ở mọi cấp, mảng giữ thứ tự, bỏ `undefined`), `sha256Hex(data: string | Buffer): string`
  - `self-check-snapshot.ts`: `interface SelfCheckSnapshot { mode: 'self_check'; compileCommand: string; submitFiles: string[]; rules: CheckRules; starter: {storageId: string; filename: string} | null; testGroups: {groupId, name, visibility, kind, compileCommand, compare, storageId}[] }`; `buildSelfCheckSnapshot(assignment, starterDoc, groups): SelfCheckSnapshot` (lệnh của nhóm = `group.compileCommand ?? assignment.compileCommand`; chỉ nhóm `public`; `filename` cắt 255 code point); `contentKeyOf(files: {name; sha256}[], snapshotHash: string): string` = `sha256Hex` của các dòng `<name>:<sha256>` đã sắp, rồi tới `snapshotHash`, nối bằng `\n`; `buildAssessmentRequest(submission): AssessmentRequest` (M4d-4)
  - `submitUploadLimits(cfg) = { fileSize: cfg.submitFileMaxBytes + 1, files: 10, fields: 1, fieldSize: 64 }`
  - `SubmissionService.submitSelfCheck(user, assignmentId, mode, files, requestId): Promise<{ view: SubmissionView; reused: boolean }>`; `SubmissionView` đúng C9; `toView(doc, reused = false)`

**Route:** `@UseGuards(AuthJwtGuard) @UseInterceptors(FilesInterceptor('files', 10)) @Post('assignments/:id/submissions')`, `@Body('mode') mode`, `@Res({ passthrough: true }) res` để đặt 200 khi `reused`, mặc định 201.

**Luật của `submitSelfCheck`** (đúng thứ tự): `mode !== 'self_check'` → 400 `invalid_mode` → `access.findVisible` (404) → `view.ready === false` → 409 `self_check_not_configured` → kiểm file: không file hoặc thiếu tên nào của `submitFiles` → 400 `missing_files` (message liệt kê tên thiếu); tên ngoài `submitFiles` → `unexpected_file`; trùng tên → `duplicate_file`; `size === 0` → `empty_file` (tên lạ kiểm trước, rồi trùng, rỗng, thiếu) → dựng bản chụp, `snapshotHash = sha256Hex(canonicalJson(snapshot))`, `contentKey`, `dedupeKey` → `findOne({dedupeKey})` có → trả bài đó `reused: true` → `quota.consume` → `storage.save` từng file (`{assignmentId, kind: 'submission'}`) → `create` → gửi `createAssessment` (M4d-3) → đọc lại, trả view. Lỗi ở `save`/`create`: xoá mọi file đã lưu, `refund`, rồi: `code === 11000` trên `dedupeKey` → đọc bài thắng, trả `reused: true`; lỗi khác → ném lại.

- [ ] **Step 1: Viết `self-check-snapshot.spec.ts`** — `canonicalJson({b: 1, a: [{d: 1, c: 2}]}) === '{"a":[{"c":2,"d":1}],"b":1}'`; đổi thứ tự file không đổi `contentKey`, đổi một byte sha đổi `contentKey`; đổi `compileCommand`, `storageId` của nhóm test, `rules` đều đổi `snapshotHash`; nhóm `hidden` không vào bản chụp; `buildAssessmentRequest` của một `Submission` dựng từ các id F-M4-1 `toEqual(readContractJson('ai-contract/assessment-request.json'))`
- [ ] **Step 2: Viết `submission.controller.spec.ts`**
  - nộp hợp lệ → 201, `status 'queued'`, `reused false`; fake `ai-api` nhận đúng một `POST /v1/assessments` với `submissionId` = id trả về, `studentRef === hmacRef(secret, assignmentId + ':' + userId)`; thân trả về không có `studentRef`, `snapshot`, `storageId`, `uploadedBy`
  - nộp lại y hệt → 200, `reused true`, cùng `id`, quota không tăng, `ai-api` không nhận thêm request
  - bài trước `failed` (`dedupeKey null`) → nộp lại ra bài mới 201
  - mỗi mã 400 của C10 (`invalid_mode`, `missing_files`, `unexpected_file`, `duplicate_file`, `empty_file`) và 409 `self_check_not_configured`: đúng thân lỗi, quota không đổi, `FakeFileStorage.files.size === 0`
  - file `submitFileMaxBytes + 1` byte → 413; đúng `submitFileMaxBytes` → 201; bài `draft` với sinh viên → 404
  - hết lượt → 429 `{statusCode, code, message, limit, resetAt}`, không lưu file; `lecture` của bài không bị đếm
  - `ai-api` 503 → 201 `queued`, `jobId` trong DB là `null`; `ai-api` 422 → 201 với `status 'failed'`, `error.code 'internal_error'`, lượt được hoàn, `dedupeKey null`
  - `storage.failNextSave` → 500, lượt được hoàn, không còn file
- [ ] **Step 3: Viết `submission.mongo.spec.ts`** (`describeMongo`, model thật, `init()` trước) — 5 request giống hệt đồng thời → một bản ghi, quota `count === 1`, bốn trả `reused: true`, `FakeFileStorage` chỉ còn file của bài thắng (Review Focus 1); 3 bài khác nhau đồng thời với `dailyQuota 1` → một 201, hai 429 (Review Focus 2); hai bài `dedupeKey: null` cùng tồn tại
- [ ] **Step 4: Chạy `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest src/modules/submission`** — Expected: FAIL
- [ ] **Step 5: Viết schema, ba file thuần, service, controller, module (`MulterModule.registerAsync` với `submitUploadLimits`); chạy lại** — Expected: PASS
- [ ] **Step 6: Commit** — `git add -- backend/src/model/schemas/submission.schema.ts backend/src/modules/submission/snapshot-hash.ts backend/src/modules/submission/self-check-snapshot.ts backend/src/modules/submission/self-check-snapshot.spec.ts backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission.controller.ts backend/src/modules/submission/submission.controller.spec.ts backend/src/modules/submission/submission.mongo.spec.ts backend/src/modules/submission/submission.module.ts && git commit -m "feat(backend): accept self-check submissions with snapshot and dedupe" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/submission.schema.ts backend/src/modules/submission/snapshot-hash.ts backend/src/modules/submission/self-check-snapshot.ts backend/src/modules/submission/self-check-snapshot.spec.ts backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission.controller.ts backend/src/modules/submission/submission.controller.spec.ts backend/src/modules/submission/submission.mongo.spec.ts backend/src/modules/submission/submission.module.ts`

### Task 5: `GET /submissions/:id`: kéo kết quả

**Files:**
- Create: `backend/src/modules/submission/submission-read.spec.ts`
- Modify: `backend/src/modules/submission/submission.service.ts`, `backend/src/modules/submission/submission.controller.ts`

**Interfaces:**
- Consumes: Task 2, 4; `SelfCheckQuotaService.refund` (Task 3), `quotaDay`; `AssignmentAccess.canManage`
- Produces (Task 6; M5): `SubmissionService.get(user, submissionId, requestId): Promise<SubmissionView>`; `private sync(docs: Submission[], requestId): Promise<boolean>`

**Luật:** id sai dạng hoặc không có → 404; người đọc phải là `uploadedBy` hoặc `canManage` bài đó, không thì 404 (không 403, không lộ bài tồn tại). Người nộp vẫn đọc được khi bài tập lớn đã `archived`. `sync`: bài `queued` không `jobId` → gửi lại (M4d-3); lần gửi lại này bị `ai-api` từ chối → `updateOne({_id, status: 'queued', jobId: null}, {$set: {status: 'failed', …, dedupeKey: null}})` và **chỉ khi** `modifiedCount === 1` mới `refund({userId: uploadedBy, day: quotaDay(createdAt).day})` (ngày nộp, không phải ngày đọc; hai lần đọc đồng thời chỉ hoàn một lượt; giảng viên không có bản ghi quota nên lệnh hoàn không khớp gì); bài `queued`/`running` có `jobId` → `queryAssessmentJobs`; bỏ qua job có `submissionId` khác. Ánh xạ: `queued`/`running` → `status`, `stage` của job; `succeeded` có `result` → `done`, `stage 'done'`, `checkResult = result`; `failed` → `failed`, `error {code, message}`, `dedupeKey null`. Ghi bằng `updateOne({_id, status: <trạng thái đã đọc>}, {$set})`, không ghi khi không đổi. Lỗi `ai-api` → log một dòng, trả dữ liệu đang có.

- [ ] **Step 1: Viết `submission-read.spec.ts`**
  - `matches browser-contract/submission-view-done.json` — seed `Submission` theo F-M4-4 ở `status 'running'`, `updatedAt` của fixture; fake `ai-api` trả F-M4-2 cho `POST /v1/jobs/query`; `GET` bằng người nộp → `toEqual(readContractJson('browser-contract/submission-view-done.json'))` (gồm `checkResult` nguyên khối)
  - job `running`, `stage 'compile'` → `status 'running'`, `stage 'compile'`, `checkResult null`
  - F-M4-3 → `failed`, `error.code 'invalid_test_group'`, `dedupeKey null` trong DB
  - bài `done` → không gọi `ai-api`
  - người khác → 404; giảng viên của bài → 200; giảng viên bài khác → 404; id `x` → 404 (Review Focus 3)
  - bài `queued` không `jobId`, sau đó đổi `assignment.compileCommand` → `GET` gửi lại request với lệnh trong bản chụp (Review Focus 4), `jobId` được lưu
  - bài `queued` không `jobId`, nộp hôm trước, `ai-api` 422 khi `GET` → `failed`, `dedupeKey null`, quota của **ngày nộp** giảm 1, quota hôm nay không đổi; `GET` lần nữa không giảm thêm
  - `ai-api` đóng cổng → 200 trạng thái cũ (Review Focus 5)
- [ ] **Step 2: Chạy `npx jest src/modules/submission/submission-read`** — Expected: FAIL (404 route)
- [ ] **Step 3: Viết code; chạy lại** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission.controller.ts backend/src/modules/submission/submission-read.spec.ts && git commit -m "feat(backend): pull self-check results when a submission is read" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission.controller.ts backend/src/modules/submission/submission-read.spec.ts`

### Task 6: `GET /assignments/:id/submissions`

**Files:**
- Create: `backend/src/modules/submission/submission-list.spec.ts`
- Modify: `backend/src/modules/submission/submission.service.ts`, `backend/src/modules/submission/submission.controller.ts`

**Interfaces:**
- Produces (M5): `SubmissionService.list(user, assignmentId, mode, requestId): Promise<SubmissionListItem[]>`; `SubmissionListItem` đúng C9

**Luật:** `mode` thiếu hoặc khác `self_check` → 400 `invalid_mode`; `findVisible` (404); `canManage` → mọi bài của `mode`, không thì chỉ `uploadedBy = user`; sắp `createdAt` giảm dần, `limit(50)`; `sync` một lần cho các bài đang chờ trong trang rồi đọc lại; `summary = checkResult?.summary ?? null`, `errorCode = error?.code ?? null`, `files` chỉ có `name`; không trả id người nộp.

- [ ] **Step 1: Viết `submission-list.spec.ts`** — `matches browser-contract/submission-list.json` (seed hai bài theo F-M4-7, `toEqual`); sinh viên không thấy bài người khác, giảng viên của bài thấy cả hai; 51 bài → 50 mới nhất; hai bài đang chờ → đúng **một** `POST /v1/jobs/query` có hai id; `mode=x` và thiếu `mode` → 400; bài `draft` với sinh viên → 404; `ai-api` chết → 200
- [ ] **Step 2: Chạy `npx jest src/modules/submission/submission-list`** — Expected: FAIL
- [ ] **Step 3: Viết code; chạy lại** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission.controller.ts backend/src/modules/submission/submission-list.spec.ts && git commit -m "feat(backend): list self-check submissions of an assignment" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission.controller.ts backend/src/modules/submission/submission-list.spec.ts`

### Task 7: `GET /admin/jobs/stats`

**Files:**
- Create: `backend/src/modules/admin/admin-jobs.controller.ts`, `backend/src/modules/admin/admin.module.ts`, `backend/src/modules/admin/admin-jobs.controller.spec.ts`
- Modify: `backend/src/app.module.ts` (import `AdminModule`)

**Interfaces:**
- Consumes: `AiClientService.jobStats` (Task 2), `AiModule`
- Produces (m4f Task 4; M6): route trả `JobStatsView` nguyên từ `ai-api`; `@UseGuards(AuthJwtGuard, RolesGuard) @Roles(Role.ADMIN)`; `AiServiceUnavailableError` hoặc `AiServiceRejectedError` → log một dòng, `apiError('ai_unavailable', 'Dịch vụ AI tạm thời không dùng được, thử lại sau')`

- [ ] **Step 1: Viết test** — admin → 200 `toEqual(readContractJson('browser-contract/job-stats.json'))` khi fake `ai-api` trả F-M4-8; `lecture`, `user` → 403; không cookie → 401; `ai-api` 503 → 503 `ai_unavailable`
- [ ] **Step 2: Chạy `npx jest src/modules/admin`** — Expected: FAIL
- [ ] **Step 3: Viết code; chạy verify đầy đủ của Global Constraints** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- backend/src/modules/admin/admin-jobs.controller.ts backend/src/modules/admin/admin.module.ts backend/src/modules/admin/admin-jobs.controller.spec.ts backend/src/app.module.ts && git commit -m "feat(backend): show job counts to admins" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/admin/admin-jobs.controller.ts backend/src/modules/admin/admin.module.ts backend/src/modules/admin/admin-jobs.controller.spec.ts backend/src/app.module.ts`

---

## Self-review

- **Phủ spec:** `Submission` mục 6.1 (Task 4); không cron, idempotent, bản chụp mục 7.1 (Task 4–5); không chạy lại khi nội dung không đổi mục 11.2 (Task 4); quota, thấy ngay mục 11.3 (Task 3–5); số job mục 14 (Task 7).
- **Hợp đồng:** sáu route cuối của C9; F-M4-1 (Task 2, 4), F-M4-2, 3, 4 (Task 5), F-M4-7 (Task 6), F-M4-8 (Task 2, 7) có test.
- **Pending owner:** O7 — `STUDENT_REF_SECRET` trong `backend/.env` thật; implementer không mở hay sửa `.env`.
- **Review Focus:** 5 mục, test ở Task 3–6. **Số task:** 7.

## Sửa sau review (người điều phối, 2026-12-23)

- **Task 6, `GET /assignments/:id/submissions`:** thêm query tuỳ chọn `mine` (C9 đã sửa). `mine=true` → mọi vai trò, kể cả người quản lý bài, chỉ nhận bài có `uploadedBy` bằng người gọi; điều kiện này nằm trong câu truy vấn, trước giới hạn 50. Vắng `mine` → như cũ. Giá trị khác `true` → 400 theo DTO. Test qua route: giảng viên quản lý bài gọi có `mine=true` chỉ thấy bài của chính mình trong khi không có `mine` thì thấy bài của sinh viên; sinh viên gọi có và không có `mine` cho cùng kết quả. Lý do: trang `/self-check` của frontend (M4e) gọi `mine=true` để mục "Các lần kiểm tra trước" không lẫn bài của sinh viên khác khi người dùng là giảng viên hay admin.
- **Bản chụp cấu hình (C2):** `starter.filename` lưu ở backend không giới hạn độ dài (M4c); khi dựng bản chụp phải cắt còn 255 ký tự.
