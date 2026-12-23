# M5f: Đồng ý bản 3, bản chụp đánh giá, nộp đánh giá, S6 bản TS trong NestJS (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Nửa đầu luồng chế độ đánh giá phía NestJS:
1. Người dùng phải đồng ý lại câu chữ bản 3 (có ý về đánh giá bài) trước khi bài được gửi sang LLM.
2. Sinh viên nộp được bài ở chế độ đánh giá; NestJS gửi bản chụp cấu hình (kể cả nhóm test ẩn, dòng có danh tính đã đánh dấu) sang `ai-api`.
3. S6 có bản TypeScript đạt cùng bộ vector với bản Python.

Nửa sau (tạo `Assessment` từ job, giảng viên duyệt, báo cáo sinh viên) ở [m5f2](2026-12-11-m5f2-backend-assessment-review.md). Hai file giữ số task liên tục 1–8 (D42).

**Architecture:**
- Đồng ý dùng lại module `me` của M1 (`ConsentService`, `LlmConsentGuard`, `GET/POST /me/llm-consent`); chỉ tăng `LLM_CONSENT_VERSION` (D36).
- Module mới `backend/src/modules/assessment/`: hàm thuần (dòng có danh tính, bản chụp, S6) và `AssessmentSubmissionService`.
- Route nộp bài vẫn là route của m4d; `mode=assessment` rẽ sang service mới.

**Tech Stack:** NestJS 10, Mongoose 8, class-validator, Node `crypto`, jest + supertest; helper M1: `fakeModel`, `newId` (`backend/test/helpers/fake-model.ts`), `FakeFileStorage` (`backend/test/helpers/fake-file-storage.ts`), `startFakeAiServer`, `readContractJson`, `authCookie`, `listenLocal`. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): 6.1, 7.1, 7.2, 11.2, 11.3, 12.2. Hợp đồng H1, H4–H6, F-M5-1, F-M5-3: [hợp đồng M5](2026-12-11-m5-contracts.md). Quyết định D3–D5, D8, D9, D17, D21–D26, D35, D36, D40: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane `backend`.** Chỉ tạo, sửa file dưới `backend/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `ai/`, `frontend/`; hợp đồng giữa lane chỉ ở [hợp đồng M5](2026-12-11-m5-contracts.md) và [fixture M5](2026-12-11-m5-fixtures.md). Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Test:** `$MONGO_ENV` là `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1`. jest chỉ chạy `src/**/*.spec.ts`; test HTTP theo mẫu `backend/src/modules/submission/submission.controller.spec.ts` (supertest, `fakeModel`, `FakeFileStorage`, `startFakeAiServer`, `authCookie`); `fakeModel` không có index unique nên mọi test tranh chấp dùng `describeMongo` + `randomDbName`. Mongo đã chạy sẵn, không `up`/`stop`/`down`.
- Lỗi nghiệp vụ qua `apiError`; 400 của `ValidationPipe`, 403 của guard và 413 của multer giữ thân mặc định của Nest (D47). Không thêm dependency.
- **Verify:** `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`.
- Sau m5e. `mode=self_check` giữ nguyên hành vi M4; test M4 của module `submission` không đổi.
- **Trước công bố, người nộp chỉ biết bài đã được nhận** (D54); Task 3 áp ngay từ route nộp.
- `studentLabel`, họ tên, `userId`, `username` không bao giờ đi sang `ai-api` hay vào log.

## Cần từ mốc trước

| Nguồn | Tên |
|---|---|
| M1 (code) | `ConsentService` (`hasConsented(userId, minVersion = LLM_CONSENT_VERSION)`, `status`, `give`), `LLM_CONSENT_VERSION = 2`, `LlmConsentGuard` (`backend/src/modules/me/`; `MeModule` export `ConsentService`, `LlmConsentGuard`); `User.llmConsentAt`, `User.llmConsentVersion`, `name`, `username`, `email`, `phoneNumber` (`backend/src/model/schemas/user.schema.ts`) |
| M1 (code) | `AiServiceConfig.chatMaxCodeLines`, `AI_SERVICE_CONFIG` (`backend/src/config/ai-service.ts`); `AssignmentAccess` (`findVisible`, `findManageable`); `AiServiceUnavailableError`; `FileStorage` (`save`, `delete`; `backend/src/modules/storage/file-storage.ts`); `toUserRef(userId, secret)` (`backend/src/modules/chat/user-ref.ts`, gọi `hmacRef`); `apiError` |
| m4d | `Submission` (`backend/src/model/schemas/submission.schema.ts`: `mode`, `source`, `studentRef`, `uploadedBy`, `files[]`, `snapshot`, `snapshotHash`, `contentKey`, `dedupeKey` unique partial `$type: "string"`, `stage`, `status`, `checkResult`, `error`, `jobId`); `canonicalJson`, `sha256Hex` (`backend/src/modules/submission/snapshot-hash.ts`); `buildSelfCheckSnapshot`, `contentKeyOf`, `buildAssessmentRequest` (`…/self-check-snapshot.ts`); `SubmissionService` (`submitSelfCheck`, `toView`, `get`, `sync`, `list`; `…/submission.service.ts`), phần kiểm file nộp, `submitUploadLimits`; route `POST /assignments/:id/submissions` (`…/submission.controller.ts`); `AiClientService.createAssessment(request, requestId)`; `SelfCheckConfig.studentRefSecret` (`SELF_CHECK_CONFIG`) |
| m5e | `CriterionService.listForSnapshot`, `CriterionView`, `DEFAULT_OUTCOME_THRESHOLD`, `Assignment.outcomes`, `Course.outcomes`, mã H6 trong `ERROR_CODES` |

Chưa có ở M4, plan này thêm: `Submission.studentLabel`, `llmReviewAllowed`, `redactedLines`.

## Review Focus

1. **Người đã đồng ý bản 2** (chat từ M1) → `GET /me/llm-consent` trả `consentedAt: null`, nộp đánh giá trả 409 `llm_consent_required`, chat cũng đòi đồng ý lại; sau `POST` thì cả hai chạy → test ở Task 1 và Task 3.
2. **Nộp trùng.** Bấm nộp hai lần cùng nội dung → bài cũ (200, `reused`). Giảng viên đổi trọng số rồi nộp lại cùng bài → job mới. Nộp A, B, rồi A → A là bài mới nhất (D8) → test ở Task 3.
3. **Ẩn dòng có danh tính.** `// Sinh viên: SINH_VIEN_MAU 0000001` (viết hoa, không dấu, gạch dưới) nằm trong `redactedLines`; `x = 10000012;` không bị ẩn nhầm → test ở Task 2.
4. **Request sang `ai-api`** không có họ tên, `userId`, `username`; có nhóm `hidden` và `redactedLines` → test ở Task 3.
5. **S6 bản TS** đạt V1–V11 đúng sai số `1e-9` như bản Python → test ở Task 4.
6. **`ai-api` tắt lúc nộp** → bài ở `queued`, `jobId null`; lần đọc sau gửi lại đúng request cũ (gồm `redactedLines`), không tạo job thứ hai → test ở Task 3.
7. **Hai lần bấm nộp cùng lúc** → đúng một bài, một job, kể cả khi hai lần khác nội dung → test Mongo thật ở Task 3.
8. **Dò test ẩn bằng nộp nhiều lần** → tối đa 5 bài mỗi bài tập lớn, mỗi lúc một bài; response giống hệt nhau ở mọi bước chấm (D22, D54) → test ở Task 3, m5f2 Task 5.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `backend/src/modules/me/consent.service.ts`, `backend/src/modules/me/me.controller.spec.ts` | Đồng ý bản 3 | 1 |
| `backend/src/modules/assessment/{pii-lines,snapshot}.ts`, `backend/src/modules/ai/ai-contract.ts`, F-M5-1 | Dòng ẩn, bản chụp, kiểu H1/H2 | 2 |
| `backend/src/config/assessment.ts`, `backend/src/modules/assessment/{assessment.module,assessment-submission.service}.ts`, schema và route `Submission` của m4d | Nộp đánh giá | 3 |
| `backend/src/modules/assessment/aggregation.ts`, F-M5-3 | S6 bản TS | 4 |

---

### Task 1: Đồng ý bản 3

**Files:**
- Modify: `backend/src/modules/me/consent.service.ts`, `backend/src/modules/me/me.controller.spec.ts`

**Interfaces:**
- Consumes: `ConsentService`, `LLM_CONSENT_VERSION`, `LlmConsentGuard`, `MeController` (M1)
- Produces (H4; m5i Task 1 tăng `LLM_CONSENT_VI.version` lên 3 cùng mốc):
  - `LLM_CONSENT_VERSION = 3`. Hình `GET/POST /me/llm-consent` không đổi (`{consentedAt, version}`), `version` thành 3.
  - Người chỉ đồng ý bản 2 → `hasConsented` `false`, `status().consentedAt` `null`; `POST` ghi thời điểm mới (M1 K9 đã viết sẵn hành vi này). Áp cho mọi chỗ dùng `LlmConsentGuard` (tải đề) và `hasConsented` (chat): cố ý, vì câu chữ bản 3 thay bản 2.
  - Không module mới, không field mới.

- [ ] **Step 1: Sửa `me.controller.spec.ts`** cho bản 3
  - Đổi ghim của M1 (`version: 2` và `expect(LLM_CONSENT_VERSION).toBe(2)` trong ca "starts with consentedAt null and the current version") thành 3; các chỗ khác đã so với `LLM_CONSENT_VERSION`.
  - Người dùng `old` của M1 (seed `llmConsentVersion: LLM_CONSENT_VERSION - 1`, tức bản 2 sau khi tăng) phủ ca này: `GET` → `consentedAt: null`; `hasConsented` → `false`; `POST` → `consentedAt` mới hơn, `llmConsentVersion == 3` (Review Focus 1).
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/me -i`** — Expected: FAIL (`LLM_CONSENT_VERSION` vẫn là 2)
- [ ] **Step 3: Đổi `LLM_CONSENT_VERSION` thành 3**; sửa comment phía trên hằng (bản 3 thêm ý về đánh giá bài, câu chữ ở `frontend/src/const/llmConsent.ts`).
- [ ] **Step 4: Chạy `cd backend && npx jest src/modules -i`** — Expected: PASS; seed "người dùng đã đồng ý bản hiện hành" của `chat.stream.spec.ts` và `spec-version.controller.spec.ts` đã dùng `LLM_CONSENT_VERSION` từ lượt đóng M1 (2026-12-13), nên không sửa hai file này.
- [ ] **Step 5: Chạy verify của Global Constraints** — Expected: PASS
- [ ] **Step 6: Commit**

```bash
git add -- backend/src/modules/me/consent.service.ts backend/src/modules/me/me.controller.spec.ts && git commit -m "feat(backend): require consent to the version 3 LLM notice" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/me/consent.service.ts backend/src/modules/me/me.controller.spec.ts
```

### Task 2: Dòng chứa danh tính và bản chụp đánh giá

**Files:**
- Create: `backend/src/modules/assessment/pii-lines.ts`, `backend/src/modules/assessment/pii-lines.spec.ts`, `backend/src/modules/assessment/snapshot.ts`, `backend/src/modules/assessment/snapshot.spec.ts`
- Modify: `backend/src/modules/ai/ai-contract.ts`

**Interfaces:**
- Consumes: hàm dựng bản chụp và hàm băm của m4d, kiểu `AssessmentRequest` (m4d); `CriterionView` (m5e); `AiServiceConfig.chatMaxCodeLines` (M1)
- Produces:
  - Kiểu trong `ai-contract.ts`: `CriterionSnapshot`, `StaticRule`, `OutcomeSnapshot`; `AssessmentRequest` thêm field H1 (tuỳ chọn); `OutcomeJobResult` mở rộng kiểu kết quả job của M4 bằng field H2 (`static`, `criteria`, `review`, `outcomes`, `outcomeDefs`, `outcomeThreshold`, `suggestions`, `EvidenceRef`).
  - `normalizeForPii(text: string): string`: NFD → bỏ dấu (`\p{M}`) → `đ/Đ` thành `d` → chữ thường → ký tự không phải chữ hay số thành dấu cách → gộp dấu cách.
  - `piiTermsFromUser(u: {name: string; username: string; email: string; phoneNumber?: string | null}): string[]` (field của class `User`): họ tên đã chuẩn hoá khi có ≥ 2 từ; `username` khi dài ≥ 5; phần trước `@` của email khi dài ≥ 5; mọi dãy ≥ 5 chữ số trong các field trên.
  - `piiTermsFromLabel(label: string): string[]` (m5g dùng): sau khi chuẩn hoá và bỏ đuôi của LMS (`assignsubmission file`, `assignsubmission onlinetext`), trả: cả label (khi dài ≥ 5), mọi dãy ≥ 5 chữ số, và mỗi đoạn dài nhất gồm ≥ 2 từ chỉ có chữ liền nhau (`0000001 sinh vien mau` → `sinh vien mau`). (sửa 2026-12-24 sau review m5g: tên thư mục viết liền không dấu ngăn cũng cho term; một từ ≥ 8 chữ, hoặc 5–7 chữ có chữ hoa đứng sau chữ thường, là term; trong đoạn từ 3 từ trở lên, mỗi hai từ liền nhau (dài ≥ 5) cũng là một term; term không có khoảng trắng khớp cả chữ viết có khoảng trắng — `backend/src/modules/assessment/pii-lines.ts`. Sau m5f3: mỗi dãy 2 đến 5 từ liền nhau là một term; term nhiều từ khớp cả dạng viết liền; từ ≥ 5 chữ có hai cụm nguyên âm là term; mã số khớp theo biên chữ số (`SV0000001`). Các dạng còn sót ghi ở đầu file đó.) Thiếu đoạn thứ ba thì dòng `// Họ tên: Sinh Viên Mẫu` của bài cả lớp sẽ tới LLM.
  - `findPiiLines(files: {name: string; content: string}[], terms: string[]): Record<string, number[]>`: số dòng (1-based) mà chuỗi đã chuẩn hoá, bọc thêm dấu cách hai đầu, chứa `" " + term + " "`; **cộng** mọi dòng có phần chú thích (sau `//`, sau `/*`, hoặc nằm trong khối `/* */`), sau khi chuẩn hoá, bắt đầu bằng một nhãn danh tính: `ho ten`, `ho va ten`, `ten sinh vien`, `sinh vien`, `mssv`, `ma so sinh vien`, `ma sinh vien`, `name`, `full name`, `student`. Luật nhãn áp cho mọi bài, không cần `terms`; thà ẩn thừa một dòng chú thích. Code không nằm trong chú thích (`name = x;`) không bị luật này ẩn. File không có dòng nào thì không có khoá. Tách dòng bằng `split('\n')`: số dòng khớp trình biên dịch và `ai-worker` (m5d Task 1).
  - `type AssessmentSnapshot`: phần chung với bản chụp tự kiểm tra của m4d, thêm `mode: 'assessment'`, mọi nhóm test (kể cả `hidden`), `criteria` (sắp theo `code`, bỏ `id`, `assignmentId`, `specSections`, mốc thời gian), `outcomes` (từ `Assignment.outcomes`), `outcomeThreshold` (mặc định `DEFAULT_OUTCOME_THRESHOLD`), `policy: {protectedIdentifiers: Assignment.protectedIdentifiers, maxCodeLines: chatMaxCodeLines}`, `llmReviewAllowed`.
  - `buildAssessmentSnapshot(args: {assignment; testGroups; criteria: CriterionView[]; maxCodeLines: number; llmReviewAllowed: boolean}): AssessmentSnapshot`.
  - `buildOutcomeRequest(snapshot: AssessmentSnapshot, per: {submissionId; studentRef; files; redactedLines}): AssessmentRequest`.
  - `snapshotHash = sha256Hex(canonicalJson(snapshot))`, `contentKey = contentKeyOf(files, snapshotHash)` (m4d).

- [ ] **Step 1: Viết `pii-lines.spec.ts`** (Review Focus 3)
  - Họ tên "Sinh Viên Mẫu" được tìm thấy ở cả ba dòng: `// Họ tên: Sinh Viên Mẫu`, `// SINH_VIEN_MAU`, `/* sinh vien mau */`.
  - `username: "0000001"` → dòng `// MSSV 0000001` bị ẩn; `int x = 10000012;` không bị ẩn.
  - `int mau = 1;` không bị ẩn (họ tên cần ≥ 2 từ liền nhau).
  - `piiTermsFromLabel("0000001_Sinh_Vien_Mau")` chứa `"0000001"`, `"0000001 sinh vien mau"` và `"sinh vien mau"`; `"Sinh Vien Mau_0000001_assignsubmission_file_"` → có `"sinh vien mau"`, không có `"assignsubmission file"`.
  - Với term của label đó, dòng `// Họ tên: Sinh Viên Mẫu` bị ẩn. Với `terms = []`: `// Họ và tên: …`, `/* MSSV: … */`, ` * Student: …` trong khối chú thích, `int x; // Name: …` bị ẩn; `string name = "a";`, `student.print();` không bị ẩn.
- [ ] **Step 2: Viết `snapshot.spec.ts`**
  - `buildOutcomeRequest(...)` với dữ liệu khớp F-M5-1 → `toEqual(readContractJson('ai-contract/assessment-request-assessment-mode.json'))`.
  - Hash không đổi khi đảo thứ tự khoá hay thứ tự tiêu chí đầu vào; đổi khi `weight` của `S1` hoặc `llmReviewAllowed` đổi.
  - Bản chụp không chứa `specSections`, họ tên hay `userId`.
- [ ] **Step 3: Chạy `cd backend && npx jest src/modules/assessment -i`** — Expected: FAIL
- [ ] **Step 4: Viết `pii-lines.ts`, `snapshot.ts` và các kiểu**
- [ ] **Step 5: Chạy lại** — Expected: PASS; test bản chụp của m4d vẫn PASS
- [ ] **Step 6: Commit**

```bash
git add -- backend/src/modules/assessment/pii-lines.ts backend/src/modules/assessment/pii-lines.spec.ts backend/src/modules/assessment/snapshot.ts backend/src/modules/assessment/snapshot.spec.ts backend/src/modules/ai/ai-contract.ts && git commit -m "feat(backend): build assessment snapshots and find identity lines" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/assessment/pii-lines.ts backend/src/modules/assessment/pii-lines.spec.ts backend/src/modules/assessment/snapshot.ts backend/src/modules/assessment/snapshot.spec.ts backend/src/modules/ai/ai-contract.ts
```

### Task 3: Nộp bài chế độ đánh giá

**Files:**
- Create: `backend/src/config/assessment.ts`, `backend/src/config/assessment.spec.ts`, `backend/src/modules/assessment/assessment.module.ts`, `backend/src/modules/assessment/assessment-submission.service.ts`, `backend/src/modules/assessment/assessment-submit.spec.ts`
- Create: `backend/src/modules/assessment/assessment-submit.mongo.spec.ts`
- Modify: `backend/src/model/schemas/submission.schema.ts`, `backend/src/modules/submission/{submission.controller,submission.service,submission.module}.ts`, `backend/src/app.module.ts`, `backend/.env.example` (hai biến của `AssessmentConfig`)

**Interfaces:**
- Consumes: Task 1–2; `ConsentService.hasConsented` (import `MeModule`); `AssignmentAccess.findVisible`; `CriterionService.listForSnapshot`; `AiClientService.createAssessment`; `FileStorage.save`/`delete`; phần kiểm file của m4d; `toUserRef`
- Produces:
  - `Submission` thêm field tuỳ chọn: `studentLabel: string | null` (mặc định `null`), `llmReviewAllowed: boolean` (mặc định `false`), `redactedLines` (Mixed, mặc định `{}`); index `{assignmentId: 1, mode: 1, source: 1, studentRef: 1, createdAt: -1}`. Bài sinh viên tự nộp lưu `studentLabel = User.name` lúc nộp, chỉ người quản lý bài thấy; `llmReviewAllowed = true` (D21).
  - `dedupeKey = sha256Hex([studentRef, assignmentId, 'assessment', <id bài assessment mới nhất trước đó, hoặc ''>].join(':'))`; bài chuyển `failed` thì `null` (như M4). Mỗi bài nộp nối sau đúng một bài trước, nên nộp A, B, rồi A ra ba bài, còn hai lần nộp song song (cùng hay khác nội dung) chỉ một lần thắng: số bài và luật "mỗi lúc một bài" không vượt được bằng cách gửi đồng thời (D35).
  - `interface AssessmentConfig { submissionViewMaxBytes: number; maxSubmissions: number }`; `resolveAssessmentConfig(env = process.env)` đọc `SUBMISSION_VIEW_MAX_BYTES` (mặc định 1048576) và `ASSESSMENT_MAX_SUBMISSIONS` (số nguyên 1..100, mặc định 5), giá trị sai thì `Error` nêu tên biến (cùng cách `resolveAiServiceConfig` của M1); token `ASSESSMENT_CONFIG`. m5g thêm field bulk vào đây.
  - `AssessmentSubmissionService.submit(user: {userId: string; role: Role}, assignmentId: string, files: Express.Multer.File[], requestId: string): Promise<{view: SubmissionView; reused: boolean}>`, theo thứ tự:
    1. `role !== Role.USER` → `throw new ForbiddenException()` (403, thân mặc định, D47). `findVisible` không thấy bài → 404.
    2. `!(await consent.hasConsented(user.userId))` → 409 `llm_consent_required`. Gọi trong service, không dùng `LlmConsentGuard`: route dùng chung với `self_check`, và `mode` nằm trong multipart nên chỉ đọc được sau multer, tức sau guard.
    3. Bài không `open`, không có tiêu chí, hoặc không có chuẩn đầu ra đề → 409 `assessment_not_ready`.
    4. Kiểm file như tự kiểm tra của m4d (tách phần kiểm của `submitSelfCheck` thành hàm dùng chung nếu nó chưa tách). Dựng bản chụp; tính `snapshotHash`, `contentKey`. `studentRef = hmacRef(studentRefSecret, assignmentId + ":" + userId)`, cùng hàm và cách ghép m4d dùng (D9).
    5. Bài `assessment` **mới nhất** của `(assignmentId, source: 'student', studentRef)` có cùng `contentKey` và `status !== 'failed'` → `{view, reused: true}` (D8). "Mới nhất" là `createdAt` rồi `_id` giảm dần. Không trùng thì xét giới hạn (D22), sau khi gọi `sync` cho bài mới nhất nếu nó còn `queued`/`running` (trạng thái chỉ đổi khi có người đọc): bài đó vẫn chưa xong → 409 `assessment_in_progress`; số bài `source: 'student'` có `status !== 'failed'` đã đủ `maxSubmissions` → 409 `assessment_limit_reached` kèm `limit`. Bài hỏng không tính, vì lỗi là của hệ thống.
    6. `redactedLines = findPiiLines(<file dạng UTF-8>, piiTermsFromUser(user))`; `FileStorage.save` từng file; tạo `Submission {mode: 'assessment', source: 'student', studentRef, uploadedBy, studentLabel, llmReviewAllowed: true, redactedLines, files, snapshot, snapshotHash, contentKey, dedupeKey, status: 'queued'}`. Lỗi thì xoá các file đã lưu; `code === 11000` trên `dedupeKey` → đọc bài thắng: cùng `contentKey` thì trả `reused: true`, khác thì 409 `assessment_in_progress`; lỗi khác ném lại.
    7. Gửi `createAssessment(buildOutcomeRequest(...), requestId)`, lưu `jobId`. Request dựng **chỉ từ bản ghi đã lưu**, để gửi lại lúc đọc cho đúng nội dung cũ. Cùng luật lỗi với M4: `AiServiceUnavailableError` → bài ở `queued`, `jobId null`, trả 201, lần đọc sau gửi lại; `ai-api` từ chối 400/422 → `failed`, `error.code "internal_error"`. `ai-api` idempotent theo `submissionId` nên gửi lại không tạo job thứ hai.
  - `SubmissionService.sync` rẽ theo `mode`: `assessment` dùng `buildOutcomeRequest` khi gửi lại, không có quota để hoàn, **không bao giờ** chép `Job.result` vào `checkResult` (kết quả có tên nhóm và case ẩn). Job `succeeded` ở task này chỉ cập nhật `stage`; m5f2 Task 5 tạo `Assessment` rồi mới đặt `done`.
  - Bước 3 còn trả `assessment_not_ready` khi thiếu lệnh biên dịch hay danh sách file nộp, hoặc một tiêu chí trỏ tới nhóm test hay chuẩn đầu ra không còn: hai lần sửa cấu hình đua nhau không được thành job hỏng.
  - Route `POST /assignments/:id/submissions` của m4d: `mode === 'assessment'` thì gọi service trên; `reused` trả 200 (`@Res({passthrough: true})`), không thì 201. View trả cho người nộp theo D54: `status "queued"`, `stage null`, `error null`, `updatedAt = createdAt`, kể cả khi `ai-api` vừa từ chối. `SelfCheckQuotaService` và bộ đếm quota chat của M2e không bị gọi: S5 không trừ vào lượt hỏi đáp của sinh viên.

- [ ] **Step 1: Viết `assessment.spec.ts` của config** (mặc định, giá trị sai nêu tên biến) **và `assessment-submit.spec.ts`** (fake ai ghi lại request; `FakeFileStorage`; người dùng seed `llmConsentVersion: LLM_CONSENT_VERSION`)
  - Chưa đồng ý → 409 `llm_consent_required`; không file nào được lưu. Người chỉ đồng ý bản 2 → cũng 409 (Review Focus 1).
  - Đã đồng ý, bài đủ cấu hình → 201. Fake ai nhận đúng một request có `mode: "assessment"`, `llmReviewAllowed: true`, nhóm `hidden`, `redactedLines` chứa dòng họ tên; body không chứa họ tên, `userId`, `username`; header có `x-request-id` (Review Focus 4).
  - Nộp lại cùng file → 200 `reused: true`, cùng `id`, fake ai không nhận thêm request. Nộp A, B, rồi A → lần ba 201 với `id` mới. Đổi `weight` rồi nộp lại cùng file → 201 `id` mới (Review Focus 2).
  - Fake ai trả 503 → 201 `status: "queued"`; fake ai sống lại, `GET /submissions/:id` → fake ai nhận đúng một request bằng request lẽ ra gửi lúc nộp, gồm `redactedLines` (Review Focus 6). Fake ai trả 422 → bản ghi `failed`, `internal_error`, còn thân 201 giống hệt ca thành công (trừ `id`, thời điểm); nộp lại → 201 bài mới.
  - Job `succeeded` với F-M5-2 → bản ghi `Submission` không có `checkResult`, thân response không có `"hidden-io"`.
  - Giảng viên nộp `mode=assessment` → 403. Bài không có tiêu chí, hoặc tiêu chí trỏ tới nhóm test đã xoá → 409 `assessment_not_ready`.
  - Giới hạn (Review Focus 8; `maxSubmissions: 2`): bài trước còn `running` → nộp file khác 409 `assessment_in_progress`, không lưu file nào; fake ai báo bài trước xong → 201 ngay ở lần nộp sau, không cần ai đọc trước; bài thứ ba → 409 `assessment_limit_reached`, `limit: 2`; nộp lại đúng nội dung bài mới nhất vẫn 200 `reused`; một bài `failed` không chiếm lượt; sinh viên khác, bài tập lớn khác có giới hạn riêng. Sau mọi lần nộp, collection quota của tự kiểm tra và của chat rỗng. `mode=self_check` vẫn như M4.
  - `assessment-submit.mongo.spec.ts` (`describeMongo`, D41; Review Focus 7): `Promise.all` hai lần `submit` cùng nội dung → một bản ghi, hai view cùng `id`, đúng một view `reused: true`, không file mồ côi trong `FakeFileStorage`; hai lần `submit` **khác** nội dung → một 201, một 409 `assessment_in_progress`, một bản ghi, không file mồ côi.
- [ ] **Step 2: Chạy `cd backend && $MONGO_ENV npx jest src/config/assessment.spec.ts src/modules/assessment -i`** — Expected: FAIL
- [ ] **Step 3: Viết cấu hình và service; sửa schema, `sync` và route của m4d; đăng ký `AssessmentModule`**
- [ ] **Step 4: Chạy verify của Global Constraints** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/config/assessment.ts backend/src/config/assessment.spec.ts backend/src/modules/assessment/assessment.module.ts backend/src/modules/assessment/assessment-submission.service.ts backend/src/modules/assessment/assessment-submit.spec.ts backend/src/app.module.ts backend/src/modules/assessment/assessment-submit.mongo.spec.ts backend/src/model/schemas/submission.schema.ts backend/src/modules/submission/submission.controller.ts backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission.module.ts backend/.env.example && git commit -m "feat(backend): accept assessment submissions with consent and reuse" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/config/assessment.ts backend/src/config/assessment.spec.ts backend/src/modules/assessment/assessment.module.ts backend/src/modules/assessment/assessment-submission.service.ts backend/src/modules/assessment/assessment-submit.spec.ts backend/src/app.module.ts backend/src/modules/assessment/assessment-submit.mongo.spec.ts backend/src/model/schemas/submission.schema.ts backend/src/modules/submission/submission.controller.ts backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission.module.ts backend/.env.example
```

### Task 4: S6 bản TypeScript

**Files:**
- Create: `backend/src/modules/assessment/aggregation.ts`, `backend/src/modules/assessment/aggregation.spec.ts`

**Interfaces:**
- Produces (m5f2 dùng; bản Python cùng quy tắc ở m5c Task 1–2):
  - `levelToScore(level: 0 | 1 | 2 | 3): number`
  - `effectiveScore(c: {score: number | null; lecturerScore: number | null; lecturerLevel: number | null}): number | null` theo H5.
  - `EPSILON = 1e-9`; `passedOf(score: number | null, threshold: number): boolean | null`: `score >= threshold - EPSILON`; `met` dùng cùng cách (H5)
  - `aggregateOutcomes(criteria: {weight: number; outcomeCodes: string[]; effectiveScore: number | null}[], outcomes: {code: string; description: string; courseOutcomeCodes: string[]}[], threshold: number, courseDescriptions: Record<string, string>): OutcomeRow[]`
  - `OutcomeRow = {level: 'assignment' | 'course'; code: string; description: string; attainment: number | null; met: boolean | null}`; thứ tự hàng theo H5.

- [ ] **Step 1: Viết `aggregation.spec.ts`**: `it.each` trên các case; `attainment` so bằng `Math.abs(a - b) <= tolerance` (đọc `tolerance` từ file); so `met`, `passed`, `effectiveScore`; thêm `levelToScore(2) === 2 / 3` (Review Focus 5).
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/assessment/aggregation.spec.ts -i`** — Expected: FAIL
- [ ] **Step 3: Viết `aggregation.ts`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/modules/assessment/aggregation.ts backend/src/modules/assessment/aggregation.spec.ts && git commit -m "feat(backend): recompute outcome attainment from shared vectors" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/assessment/aggregation.ts backend/src/modules/assessment/aggregation.spec.ts
```

---

## Self-review

- **Phủ spec:**

  | Mục | Nội dung | Task |
  |---|---|---|
  | 6.1 | `Submission` có `studentRef`, `studentLabel` | 3 |
  | 7.1 | Payload mang bản chụp cấu hình | 2, 3 |
  | 11.2 | Bỏ dòng có họ tên, MSSV trước khi gửi | 2, 3 |
  | 11.2 | S6 | 4 |
  | 11.2 | Nộp lại cùng nội dung trả bài cũ | 3 (D8) |
  | 11.3 | Chế độ đánh giá chạy S1–S6; giới hạn 5 bài là bổ sung đã duyệt (spec mục 6.8) | 3 |
  | 12.2 | Thông báo và đồng ý trước khi gửi bài cho LLM | 1, 3 |
- **Tên dùng ở m5f2, m5g:** `piiTermsFromLabel`, `findPiiLines`, `buildAssessmentSnapshot`, `buildOutcomeRequest`, `ASSESSMENT_CONFIG`, `AssessmentConfig`, `Submission.studentLabel`, `Submission.llmReviewAllowed`, `levelToScore`, `effectiveScore`, `passedOf`, `aggregateOutcomes`, `OutcomeRow`.
- **Khớp M1/M4:** module `me` của M1 dùng lại, chỉ đổi hằng (D36); M4 D3 (`contentKey`, `snapshotHash`) và D18 (`studentRef`) giữ nguyên.
