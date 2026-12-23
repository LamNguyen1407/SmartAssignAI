# M5f2: Bản đánh giá từ job, giảng viên duyệt và công bố, báo cáo sinh viên trong NestJS (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Nửa sau luồng chế độ đánh giá phía NestJS, nối tiếp [m5f](2026-12-11-m5f-backend-assessment.md) (Task 1–4):
1. Khi đọc bài nộp, NestJS kéo kết quả job về thành một `Assessment` ở trạng thái `draft` (đúng một bản ghi kể cả khi hai lần đọc đua nhau).
2. Giảng viên sửa (giá trị AI vẫn giữ bên cạnh), duyệt, công bố; công bố nhầm thì rút lại, sửa và công bố lại, mỗi lần công bố đều được giữ.
3. Sinh viên đọc được báo cáo đã công bố, không có tên case ẩn.

Số task tiếp từ m5f (D42).

**Architecture:**
- Kết quả được kéo về theo đúng cách M4 làm với tự kiểm tra: đồng bộ với job khi đọc (ADR 002, spec mục 7.1).
- `Assessment` tạo bằng upsert idempotent theo `submissionId` (unique index); lỗi khoá trùng `11000` bỏ qua.
- Sửa bản đánh giá dùng khoá lạc quan `revision`.
- Test view so body với F-M5-5, 6, 7 đã commit sẵn, sau khi thay `id` và mốc thời gian (D43).

**Tech Stack:** NestJS 10, Mongoose 8, class-validator, jest + supertest; helper M1: `fakeModel`, `newId`, `FakeFileStorage`, `startFakeAiServer`, `readContractJson`, `describeMongo`, `randomDbName` (`backend/test/helpers/mongo-test.ts`). Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): 6.1, 7.1, 7.2, 11.2, 11.3, 11.4, 11.5; [ADR 002](../../adr/002-ai-service-khong-giu-trang-thai.md), [ADR 005](../../adr/005-danh-gia-bang-chung-lai.md). Hợp đồng H2, H4–H6, F-M5-2, F-M5-5, F-M5-6: [hợp đồng M5](2026-12-11-m5-contracts.md). Quyết định D3, D10, D11, D23–D26, D41, D43, D53, D54: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane `backend`.** Chỉ tạo, sửa file dưới `backend/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `ai/`, `frontend/`; hợp đồng giữa lane chỉ ở [hợp đồng M5](2026-12-11-m5-contracts.md) và [fixture M5](2026-12-11-m5-fixtures.md). Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Test:** `$MONGO_ENV` là `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1`. jest chỉ chạy `src/**/*.spec.ts`; test HTTP theo mẫu `backend/src/modules/submission/submission.controller.spec.ts` (supertest, `fakeModel`, `FakeFileStorage`, `startFakeAiServer`, `authCookie`); `fakeModel` không có index unique nên mọi test tranh chấp dùng `describeMongo` + `randomDbName`. Mongo đã chạy sẵn, không `up`/`stop`/`down`.
- Lỗi nghiệp vụ qua `apiError`; 400 của `ValidationPipe`, 403 của guard và 413 của multer giữ thân mặc định của Nest (D47). Không thêm dependency.
- **Verify:** `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`.
- Sau m5f. Người nộp không bao giờ thấy tên nhóm ẩn, tên case, `input`, `expected`, `diff`, `stderr`, `aiLevel`; trước khi công bố không thấy điểm, nhận xét, bước chạy, lỗi hay thời điểm cập nhật nào (D3, D54).

## Cần từ mốc trước

| Nguồn | Tên |
|---|---|
| M1, M2 (code) | `FileStorage` (`save`, `delete`), `GridFsStorage` (`backend/src/modules/storage/`), `FakeFileStorage`; `fakeModel` (`updateOne` có `upsert` và `$setOnInsert` từ M2); `describeMongo`; `AssignmentAccess.findManageable`; `readContractJson` |
| m4d | `SubmissionService.sync`, `get`, `list`, `toView` (`backend/src/modules/submission/submission.service.ts`), `submission.controller.ts`; `SubmissionView`, `SubmissionListItem` |
| m5f | `OutcomeJobResult`, `AssessmentSubmissionService`, `AssessmentModule`, `ASSESSMENT_CONFIG` (`submissionViewMaxBytes`), `levelToScore`, `effectiveScore`, `passedOf`, `aggregateOutcomes`, `OutcomeRow` |

## Review Focus

1. **Đồng bộ song song.** Hai lần đồng bộ cùng thấy job `succeeded` → đúng một `Assessment`, không lỗi trả ra → test Mongo thật ở Task 5 (D41). Hỏng giữa hai lần ghi → lần đọc sau làm nốt, vì `Assessment` ghi trước, `Submission.status = done` ghi sau.
2. **Sửa đồng thời.** Hai lần `PATCH` cùng `revision` → lần sau 409 `assessment_conflict`, sửa của lần trước còn. Sửa sau `released` → 409 → test ở Task 6.
3. **Sinh viên xem bài.** Trước công bố: thân response giống hệt nhau ở mọi bước chấm; không điểm, nhận xét, tên case ẩn, `checkResult`. Sau công bố: có báo cáo nhưng vẫn không tên case, `input`, `expected`; nhận xét AI bị đánh dấu sai thì không hiện → test ở Task 5 và Task 7.
4. **Bài cả lớp không công bố được** (spec mục 11.3) → 409 `bulk_not_releasable` → test ở Task 6.
5. **Bài hỏng vì nhóm ẩn sai định dạng.** `error.message` của job có tên nhóm ẩn → sinh viên vẫn thấy "đã nhận", giảng viên thấy nguyên văn → test ở Task 5.
6. **Sửa sau khi duyệt.** `PATCH` ở `reviewed` → về `draft`, phải duyệt lại mới công bố được; duyệt hay công bố bằng `revision` cũ → 409 → test ở Task 6.
7. **Rút lại.** Rút lại → sinh viên mất báo cáo ngay; công bố lại → chỉ thấy bản mới; lịch sử còn đủ mọi lần → test ở Task 8.
8. **Người tải bài cả lớp bị hạ vai trò** → không đọc được bài hay file nào của lớp → test ở Task 5.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `backend/src/model/schemas/assessment.schema.ts`, `backend/src/modules/assessment/{assessment.service,assessment.controller,assessment-view}.ts`, `backend/src/modules/storage/*`, `backend/test/helpers/fake-file-storage.ts` | Tạo bản đánh giá, giảng viên đọc, danh sách, xem file | 5 |
| `backend/src/modules/assessment/assessment-review.service.ts`, `backend/src/model/dtos/assessment/patchAssessment.dto.ts` | Sửa, duyệt, công bố | 6 |
| `backend/src/modules/assessment/student-report.ts` | Báo cáo sinh viên | 7 |
| `backend/src/modules/assessment/assessment-review.service.ts`, `…/assessment-withdraw.spec.ts` | Rút lại, công bố lại | 8 |

---

### Task 5: Tạo bản đánh giá, giảng viên đọc, danh sách, xem file

**Files:**
- Create: `backend/src/model/schemas/assessment.schema.ts`, `backend/src/modules/assessment/assessment.service.ts`, `backend/src/modules/assessment/assessment.controller.ts`, `backend/src/modules/assessment/assessment-view.ts`, `backend/src/modules/assessment/assessment-read.spec.ts`, `backend/src/modules/assessment/assessment-sync.mongo.spec.ts`
- Modify: `backend/src/modules/storage/file-storage.ts`, `backend/src/modules/storage/gridfs-storage.ts`, `backend/src/modules/storage/gridfs-storage.spec.ts`, `backend/test/helpers/fake-file-storage.ts`, `backend/src/modules/assessment/{assessment.module,assessment-submission.service}.ts`, `backend/src/modules/submission/{submission.service,submission.controller,submission.module}.ts`

**Interfaces:**
- Consumes: m5f; phần đồng bộ job của m4d; `AssignmentAccess` (`canManage`); phần kiểm người nộp của m4d
- Produces:
  - `FileStorage.read(storageId: string): Promise<Buffer | null>` (abstract; `null` khi file không còn). `GridFsStorage` đọc bằng `openDownloadStream` rồi gom thành `Buffer`, lỗi "file not found" của GridFS → `null`; `FakeFileStorage` đọc từ `files`.
  - `Assessment` (collection `assessments`, `timestamps: true`):
    - `submissionId` (unique), `assignmentId`, `source`, `studentRef`;
    - `status` (`draft|reviewed|released`, mặc định `draft`), `revision` (mặc định 0);
    - `criteria[]`: field AI của H2 + `lecturerScore`, `lecturerLevel`, `lecturerComment`, `aiCommentFlag` (mặc định `null`);
    - `outcomeDefs[]`, `outcomes[]` (`OutcomeRow`), `outcomeThreshold`;
    - `suggestions[] {aiText, lecturerText: null, hidden: false}` (D23);
    - `evidence {summary, rules, compile, tests, static}` (Mixed, chép một lần, D3), `review`, `snapshotHash`;
    - `reviewedBy`, `reviewedAt`, `releasedBy`, `releasedAt`;
    - `releases[]` (mặc định `[]`): `{number, revision, releasedAt, releasedBy, withdrawnAt: null, withdrawnBy: null, criteria, outcomes, suggestions}`, bản chụp nội dung lúc công bố (D11). Chỉ thêm vào cuối; chỉ `withdrawnAt`, `withdrawnBy` được điền sau. Index `{assignmentId: 1, status: 1}`.
  - `AssessmentService.ensureFromJob(submission, result: OutcomeJobResult): Promise<void>`: `updateOne({submissionId}, {$setOnInsert: …}, {upsert: true})`; lỗi `code === 11000` thì bỏ qua; mô tả chuẩn đầu ra môn lấy từ `Course.outcomes` lúc tạo. `SubmissionService.sync` gọi hàm này khi job `assessment` `succeeded`, **xong rồi mới** đặt `Submission.status = 'done'`; với `mode = "assessment"` đồng bộ **không** chép `Job.result` vào `Submission.checkResult` (kết quả có tên case ẩn).
  - `toAssessmentView(doc, studentLabel): AssessmentView` theo H4; `effectiveScore`, `effectivePassed` tính lúc đọc.
  - `GET /assessments/:id` → `AssessmentView`. `AssessmentService.findForManager(user, id)`: đọc bản ghi, đọc bài tập lớn, `AssignmentAccess.canManage`; id sai dạng, không có, hoặc không quản lý → cùng một `NotFoundException` (H4). Task 6 và 8 dùng lại hàm này.
  - Danh sách `GET /assignments/:id/submissions` của m4d nhận thêm `mode`, `source`, `latestOnly`, `limit`: giảng viên của bài/admin thấy mọi bài (`limit` ≤ 500); `user` chỉ thấy bài của mình (`limit` mặc định 50); `isLatest` theo D24; `studentLabel`, `assessmentId`, `outcomeSummary` chỉ cho giảng viên/admin; sinh viên ở `mode = "assessment"` có `summary: null`.
  - Chỉ với bài `mode = "assessment"` (D45; view `self_check` giữ đúng khoá của M4 C9): `SubmissionView` của `GET /submissions/:id` thêm `isLatest`, `assessmentId` (giảng viên/admin), `assessmentStatus` (giảng viên: trạng thái thật; người nộp: `released` hoặc `pending`), `report: null` (Task 7 điền). `toView` và danh sách nhận thêm người đọc có quản lý bài hay không; không quản lý thì các khoá riêng của giảng viên là `null`, và `status`, `stage`, `error`, `updatedAt` theo bảng D54 của H4, tính từ `released` hay chưa, không từ `Submission.status`.
  - **Ai là người nộp** (D53): một hàm dùng chung `isStudentOwner(user, submission) = submission.source === 'student' && String(submission.uploadedBy) === String(user.userId)` thay mọi chỗ m4d so `uploadedBy` trong `get`, `list` (gồm `mine=true`), `toView` và `readFile`. Bài `bulk` chỉ người đang quản lý bài thấy.
  - `AssessmentSubmissionService.readFile(user, submissionId, index): Promise<{name: string; content: string}>` (route `GET /submissions/:id/files/:index`): người nộp (`isStudentOwner`), giảng viên của bài, admin; `files[index].size > submissionViewMaxBytes` → 413 `file_too_large` trước khi đọc; `read` trả `null` → 404.

- [ ] **Step 1: Thêm test storage**
  - `gridfs-storage.spec.ts` (Mongo thật, `describeMongo` sẵn có): `save` rồi `read` → cùng byte; `read` id không có → `null`.
- [ ] **Step 2: Viết `assessment-read.spec.ts`** (fakeModel, fake ai trả F-M5-2)
  - `student body does not depend on progress` (D54): cùng một bài, fake ai lần lượt trả job ở `queued`, `compile`, `tests`, `static`, `review`, `aggregate`, `succeeded`, rồi (bài khác) `failed` → thân `GET /submissions/:id` và mục trong danh sách của sinh viên `toEqual` thân nhận lúc vừa nộp; giảng viên thấy `stage` thật.
  - Sinh viên nộp; `GET /submissions/:id` của sinh viên → `assessmentStatus == "pending"`, `report == null`, `checkResult == null`; body không chứa `"verdict"` hay tên case ẩn (Review Focus 3).
  - Giảng viên `GET /assignments/:id/submissions?mode=assessment` → một mục, `assessmentStatus == "draft"`, `studentLabel == "Sinh Viên Mẫu"`, `outcomeSummary` có `CĐR1`.
  - Giảng viên `GET /assessments/:id` → `criteria[R1].aiLevel == 2`, `lecturerScore == null`, `evidence.tests` có tên case ẩn (D3); với `fx = readContractJson('browser-contract/assessment-view-draft.json')`: `{...body, id: fx.id, submissionId: fx.submissionId, assignmentId: fx.assignmentId, createdAt: fx.createdAt}` `toEqual(fx)`. Danh sách so với F-M5-7 cùng cách.
  - Job `failed` có `error {code: "invalid_test_group", message: "nhom-bi-mat: …"}` → sinh viên thấy `error: null`, `assessmentStatus "pending"`, thân không có `"nhom-bi-mat"` hay `"invalid_test_group"` (cả `GET` lẫn danh sách); giảng viên thấy nguyên văn (Review Focus 5).
  - Hai bài của cùng sinh viên → chỉ bài mới `isLatest: true`.
  - `self_check view keeps the M4 keys` (D45): bài `self_check` seed đúng giá trị của F-M4-4 → `GET /submissions/:id` `toEqual(readContractJson('browser-contract/submission-view-done.json'))`; `GET /assignments/:id/submissions?mode=self_check` `toEqual` F-M4-7; thân không có khoá `isLatest`, `assessmentId`, `assessmentStatus`, `report`, `studentLabel`, `outcomeSummary`.
  - Sinh viên khác: `GET /submissions/:id` → 404; đọc file → 404.
  - Người có vai trò `user` còn trong `lecturerIds` (D53) → danh sách chỉ có bài của mình, không `studentLabel`; đọc bài và file của người khác → 404. Bài `bulk` do chính người đó tải lên trước khi bị hạ vai trò → `GET /submissions/:id` 404, đọc file 404, danh sách (có và không có `mine=true`) rỗng (Review Focus 8).
  - Giảng viên đọc file → `{name: "charging.cpp", content}`; file lớn hơn giới hạn → 413 `file_too_large`.
- [ ] **Step 3: Viết `assessment-sync.mongo.spec.ts`** (`describeMongo`, D41; Review Focus 1): model thật trên `AssessmentSchema`, `await model.init()` để có unique index; `Promise.all` hai lần `ensureFromJob` cùng `submission` → không ném lỗi, `countDocuments({submissionId}) == 1`. Gọi lại sau khi giảng viên đã sửa → bản sửa còn nguyên.
- [ ] **Step 4: Chạy `cd backend && $MONGO_ENV npx jest src/modules/storage src/modules/assessment -i`** — Expected: FAIL
- [ ] **Step 5: Viết schema, service, view, controller, `FileStorage.read`; nối vào `sync`, `toView`, `list` của m4d.** Lệch fixture thì sửa code; nghi fixture sai thì dừng và báo (D31).
- [ ] **Step 6: Chạy verify của Global Constraints** — Expected: PASS
- [ ] **Step 7: Commit**

```bash
git add -- backend/src/model/schemas/assessment.schema.ts backend/src/modules/assessment/assessment.service.ts backend/src/modules/assessment/assessment.controller.ts backend/src/modules/assessment/assessment-view.ts backend/src/modules/assessment/assessment-read.spec.ts backend/src/modules/assessment/assessment-sync.mongo.spec.ts backend/src/modules/assessment/assessment-submission.service.ts backend/src/modules/assessment/assessment.module.ts backend/src/modules/storage/file-storage.ts backend/src/modules/storage/gridfs-storage.ts backend/src/modules/storage/gridfs-storage.spec.ts backend/test/helpers/fake-file-storage.ts backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission.controller.ts backend/src/modules/submission/submission.module.ts && git commit -m "feat(backend): create draft assessments from finished jobs and list submissions" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/assessment.schema.ts backend/src/modules/assessment/assessment.service.ts backend/src/modules/assessment/assessment.controller.ts backend/src/modules/assessment/assessment-view.ts backend/src/modules/assessment/assessment-read.spec.ts backend/src/modules/assessment/assessment-sync.mongo.spec.ts backend/src/modules/assessment/assessment-submission.service.ts backend/src/modules/assessment/assessment.module.ts backend/src/modules/storage/file-storage.ts backend/src/modules/storage/gridfs-storage.ts backend/src/modules/storage/gridfs-storage.spec.ts backend/test/helpers/fake-file-storage.ts backend/src/modules/submission/submission.service.ts backend/src/modules/submission/submission.controller.ts backend/src/modules/submission/submission.module.ts
```

### Task 6: Sửa, duyệt, công bố

**Files:**
- Create: `backend/src/modules/assessment/assessment-review.service.ts`, `backend/src/modules/assessment/assessment-review.spec.ts`, `backend/src/model/dtos/assessment/{patchAssessment,assessmentAction}.dto.ts`
- Modify: `backend/src/modules/assessment/assessment-sync.mongo.spec.ts`, `backend/src/modules/assessment/assessment.controller.ts`, `backend/src/modules/assessment/assessment.module.ts`

**Interfaces:**
- Consumes: m5f Task 4; Task 5
- Produces (H4):
  - `PatchAssessmentDto`: đúng `AssessmentPatch` của H4.
  - `AssessmentReviewService.patch(user, id, dto): Promise<AssessmentView>`:
    - lỗi: đã `released` → 409 `assessment_released`; mã tiêu chí lạ → 400 `unknown_criterion`; `index` gợi ý lạ → 400 `unknown_suggestion`; `lecturerLevel` cho tiêu chí không phải `review` → 400 `level_not_allowed`; `lecturerScore` ngoài [0, 1] hoặc gửi cho tiêu chí `review` → 400 `invalid_score`;
    - đặt `lecturerLevel` thì đặt luôn `lecturerScore = levelToScore(level)`; đặt `null` thì xoá cả hai;
    - tính lại `outcomes` bằng `aggregateOutcomes`;
    - ghi `findOneAndUpdate({_id, revision, status: {$ne: 'released'}}, {$set: {criteria, suggestions, outcomes, status: 'draft', reviewedBy: null, reviewedAt: null}, $inc: {revision: 1}}, {new: true})`; `null` thì đọc lại: `released` → 409 `assessment_released`, ngược lại → 409 `assessment_conflict`;
    - giá trị AI (`score`, `aiLevel`, `aiComment`, `aiText`) không bao giờ bị ghi đè (spec mục 11.4).
  - `AssessmentActionDto {revision: number}` (số nguyên ≥ 0, bắt buộc).
  - `review(user, id, revision)`: đang `reviewed` thì trả như cũ; đang `released` → 409 `assessment_released`; ngược lại `findOneAndUpdate({_id, status: 'draft', revision}, {$set: {status: 'reviewed', reviewedBy, reviewedAt}, $inc: {revision: 1}}, {new: true})`; `null` → 409 `assessment_conflict`.
  - `release(user, id, revision)`: `source === 'bulk'` → 409 `bulk_not_releasable`; đang `released` thì trả như cũ; đang `draft` → 409 `assessment_not_reviewed`; ngược lại `findOneAndUpdate({_id, status: 'reviewed', revision}, {$set: {status: 'released', releasedBy, releasedAt}, $push: {releases: <bản chụp, number = releases.length + 1>}, $inc: {revision: 1}}, {new: true})`; `null` → 409 `assessment_conflict`. Điều kiện `revision` bảo đảm bản chụp đúng là bản được công bố và không có hai mục cùng `number`.
  - Route `PATCH /assessments/:id`, `POST /assessments/:id/review`, `POST /assessments/:id/release` (hai route POST trả 200, `@HttpCode(200)` như `POST /me/llm-consent` của M1), đều kiểm bằng `findForManager` (Task 5).

- [ ] **Step 1: Viết `assessment-review.spec.ts`**
  - Dữ liệu như V1. `PATCH {criteria: [{code: "B", lecturerScore: 0.1}]}` → `effectiveScore == 0.1`, `score` AI giữ nguyên, `outcomes` khớp V2.
  - `PATCH {criteria: [{code: "R1", lecturerLevel: 3}]}` → `lecturerScore == 1`. `lecturerLevel` cho `T1` → 400 `level_not_allowed`. `lecturerScore: 1.5` → 400 `invalid_score`.
  - `PATCH` có `aiCommentFlag: "wrong"`, `lecturerComment`, `suggestions: [{index: 0, hidden: true}]` → lưu; `aiComment` còn nguyên.
  - Hai `PATCH` cùng `revision` → lần hai 409 `assessment_conflict` (Review Focus 2).
  - Vòng trạng thái: `release` khi `draft` → 409 `assessment_not_reviewed`; `review` → 200, lần hai → 200; `release` → 200 có `releasedAt`, `releases` có một mục `number 1`, lần hai → 200 cùng `releasedAt`, vẫn một mục; `PATCH` sau đó → 409 `assessment_released`.
  - `PATCH` ở `reviewed` → `status "draft"`, `reviewedAt null`; `release` ngay sau đó → 409 `assessment_not_reviewed`. `review` bằng `revision` cũ → 409 `assessment_conflict`, `status` không đổi (Review Focus 6).
  - Hai `PATCH` song song trên Mongo thật (thêm vào `assessment-sync.mongo.spec.ts`) → đúng một 200, một 409.
  - `source: 'bulk'` → `release` 409 `bulk_not_releasable` (Review Focus 4).
  - Giảng viên khác và sinh viên (kể cả người nộp) và người có vai trò `user` còn trong `lecturerIds` (D53) gọi cả bốn route `/assessments/*` → 404, thân `toEqual` thân của một id không tồn tại.
- [ ] **Step 2: Chạy `cd backend && $MONGO_ENV npx jest src/modules/assessment -i`** — Expected: FAIL
- [ ] **Step 3: Viết DTO, service, route**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/modules/assessment/assessment-review.service.ts backend/src/modules/assessment/assessment-review.spec.ts backend/src/model/dtos/assessment/patchAssessment.dto.ts backend/src/model/dtos/assessment/assessmentAction.dto.ts backend/src/modules/assessment/assessment-sync.mongo.spec.ts backend/src/modules/assessment/assessment.controller.ts backend/src/modules/assessment/assessment.module.ts && git commit -m "feat(backend): let lecturers edit, review and release assessments" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/assessment/assessment-review.service.ts backend/src/modules/assessment/assessment-review.spec.ts backend/src/model/dtos/assessment/patchAssessment.dto.ts backend/src/model/dtos/assessment/assessmentAction.dto.ts backend/src/modules/assessment/assessment-sync.mongo.spec.ts backend/src/modules/assessment/assessment.controller.ts backend/src/modules/assessment/assessment.module.ts
```

### Task 7: Báo cáo cho sinh viên

**Files:**
- Create: `backend/src/modules/assessment/student-report.ts`, `backend/src/modules/assessment/student-report.spec.ts`, `backend/src/modules/assessment/assessment-release-flow.spec.ts`
- Modify: `backend/src/modules/submission/submission.service.ts`

**Interfaces:**
- Consumes: `Assessment` (Task 5), `effectiveScore`, `passedOf` (m5f Task 4)
- Produces (H4; m5i dùng):
  - `toStudentReport(a: AssessmentDocument): StudentReport`: `compileOk` từ `evidence.compile`; `ruleViolations` từ vi phạm trong `evidence.rules`; `outcomes` từ bản ghi; mỗi tiêu chí `score = effectiveScore`, `passed = passedOf(...)`, `comment = lecturerComment ?? (aiCommentFlag === 'wrong' ? null : aiComment)`; `evidence` chỉ ba dạng `StudentEvidence` (bỏ `groupId`, `visibility`; nhóm `hidden` có `name = "Nhóm test ẩn"`); `outcomes` không kèm ngưỡng; `suggestions` là `lecturerText ?? aiText` của các mục `hidden: false`.
  - Báo cáo dựng bằng cách liệt kê từng field, không spread object nguồn: field thêm vào `Assessment` sau này không tự lộ ra.
  - `GET /submissions/:id` có `report` chỉ khi bản đánh giá đang `released` (D10). Bản `released` không sửa được nên nội dung hiện tại luôn bằng mục cuối của `releases`.

- [ ] **Step 1: Viết `student-report.spec.ts`** (từ F-M5-2; Review Focus 3)
  - JSON báo cáo không chứa `"verdict"`, `"cases"`, `"expected"`, `"input"`, `"stdout"`, tên case ẩn, `"hidden-io"`, `"groupId"`, `"visibility"`, `"aiLevel"`.
  - Nhận xét bị đánh dấu `wrong` → `comment == null`; có `lecturerComment` thì dùng nó.
  - Gợi ý bị ẩn thì bỏ; gợi ý có `lecturerText` thì dùng chữ giảng viên.
  - Ở gốc không có khoá `total` hay `grade` (D26).
- [ ] **Step 2: Viết `assessment-release-flow.spec.ts`** (toàn luồng qua HTTP với fake ai): đồng ý → nộp → fake ai trả `succeeded` → giảng viên sửa → duyệt → công bố; sinh viên `GET /submissions/:id` → `report.outcomes` khớp `outcomes` của giảng viên, `report.criteria` đủ mã; body so với F-M5-6 như Task 5 (thay `id`, `assignmentId`, `createdAt`, `updatedAt`, `report.releasedAt`; kiểm riêng `body.updatedAt === body.createdAt`). Trước bước công bố, đọc bằng tài khoản sinh viên ở từng trạng thái `draft`, `reviewed` → `report null`, `assessmentStatus "pending"`. Test không sửa điểm nào để khớp F-M5-6; ca có sửa kiểm riêng.
- [ ] **Step 3: Chạy `cd backend && npx jest src/modules/assessment -i`** — Expected: FAIL
- [ ] **Step 4: Viết `student-report.ts`, điền `report`**
- [ ] **Step 5: Chạy verify của Global Constraints** — Expected: PASS, sạch
- [ ] **Step 6: Commit**

```bash
git add -- backend/src/modules/assessment/student-report.ts backend/src/modules/assessment/student-report.spec.ts backend/src/modules/assessment/assessment-release-flow.spec.ts backend/src/modules/submission/submission.service.ts && git commit -m "feat(backend): show released assessment reports to students" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/assessment/student-report.ts backend/src/modules/assessment/student-report.spec.ts backend/src/modules/assessment/assessment-release-flow.spec.ts backend/src/modules/submission/submission.service.ts
```

### Task 8: Rút lại và công bố lại

**Files:**
- Create: `backend/src/modules/assessment/assessment-withdraw.spec.ts`
- Modify: `backend/src/modules/assessment/assessment-review.service.ts`, `backend/src/modules/assessment/assessment.controller.ts`

**Interfaces:**
- Consumes: Task 5–7
- Produces (H4, D11; m5h Task 5, m5j Task 4):
  - `AssessmentReviewService.withdraw(user, id, revision): Promise<AssessmentView>`: không ở `released` → 409 `assessment_not_released`; ngược lại `findOneAndUpdate({_id, status: 'released', revision}, {$set: {status: 'reviewed', releasedAt: null, releasedBy: null, 'releases.<chỉ số cuối>.withdrawnAt': now, 'releases.<chỉ số cuối>.withdrawnBy': userId}, $inc: {revision: 1}}, {new: true})`; `null` → 409 `assessment_conflict`. Chỉ số cuối là `releases.length - 1` của bản vừa đọc; điều kiện `revision` giữ nó đúng.
  - Route `POST /assessments/:id/withdraw` (200, `AssessmentActionDto`, `findForManager`).
  - Sau khi rút lại, `PATCH`, `review`, `release` chạy theo đúng luật Task 6, không có nhánh riêng. Giá trị AI và các field `lecturer*` không bị xoá.

- [ ] **Step 1: Viết `assessment-withdraw.spec.ts`** (Review Focus 7; qua HTTP, dùng cách dựng luồng của Task 7)
  - Công bố → sinh viên có báo cáo → `withdraw` → `GET /submissions/:id` của sinh viên: `report null`, `assessmentStatus "pending"`, thân `toEqual` thân trước lần công bố đầu.
  - `PATCH` mức `R1` → về `draft`; `release` → 409 `assessment_not_reviewed`; `review`, `release` → sinh viên thấy điểm mới, không thấy điểm cũ.
  - `releases` trong DB có hai mục `number` 1 và 2; mục 1 còn nguyên `criteria` lúc đó và có `withdrawnAt`, `withdrawnBy`; view của giảng viên có hai mục, không có `releasedBy`, `withdrawnBy`; view của sinh viên không có khoá `releases`.
  - `score`, `aiLevel`, `aiComment` không đổi qua cả vòng.
  - `withdraw` khi `draft` hoặc `reviewed` → 409 `assessment_not_released`; `revision` cũ → 409 `assessment_conflict`, sinh viên vẫn thấy báo cáo.
  - `PATCH` khi đang `released` → 409 `assessment_released`.
  - Người nộp, giảng viên khác, người bị hạ vai trò → 404.
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/assessment/assessment-withdraw -i`** — Expected: FAIL (404 route)
- [ ] **Step 3: Viết `withdraw` và route**
- [ ] **Step 4: Chạy verify của Global Constraints** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/modules/assessment/assessment-withdraw.spec.ts backend/src/modules/assessment/assessment-review.service.ts backend/src/modules/assessment/assessment.controller.ts && git commit -m "feat(backend): let lecturers withdraw and re-release a report" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/assessment/assessment-withdraw.spec.ts backend/src/modules/assessment/assessment-review.service.ts backend/src/modules/assessment/assessment.controller.ts
```

---

## Self-review

- **Phủ spec:**

  | Mục | Nội dung | Task |
  |---|---|---|
  | 6.1 | `Assessment` đủ field, thêm `aiLevel`, `lecturerLevel`, `aiCommentFlag`, `revision` | 5 |
  | 7.1 | NestJS kéo kết quả khi client hỏi | 5 |
  | 7.2 | `/assessments/:id` chỉ giảng viên | 5, 6 |
  | 11.2, 11.3 | Test ẩn không tới sinh viên; sinh viên chỉ thấy sau công bố | 5, 7 |
  | 11.2 | Bài mới nhất được tính, tự kiểm tra không tính | 5 |
  | 11.3 | Bài cả lớp không công bố | 6 |
  | 11.4 | Giữ giá trị AI cạnh chỗ sửa; `draft → reviewed → released`; rút lại, lịch sử công bố | 6, 8 |
  | 11.5 | Báo cáo sinh viên | 7 |
- **Tên dùng ở m5g, m5h, m5i:** `AssessmentReviewService.release`, `bulk_not_releasable`, `AssessmentView`, `StudentReport`, `FileStorage.read`.
