# M5e: Chuẩn đầu ra, tiêu chí, nhóm test ẩn trong NestJS (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Giảng viên khai báo được ba thứ:
- chuẩn đầu ra môn và chuẩn đầu ra đề, kèm gợi ý trích từ đề;
- tiêu chí chấm nối với chuẩn đầu ra đề;
- nhóm test ẩn mà sinh viên không bao giờ thấy.

**Architecture:**
- `Course` và `Assignment` có thêm field. M1e cố ý không khai báo `outcomes`/`outcomeThreshold` (E1 của [plan m1e](2026-12-11-m1e-backend-assignments.md)), nên plan này thêm dạng tuỳ chọn.
- Collection mới `criteria` có module `criterion` riêng.
- Quyền ghi dùng `AssignmentAccess.findManageable` (M1e). `Course` không gắn giảng viên, nên quyền sửa chuẩn đầu ra môn suy từ bài tập lớn (D12).
- Test đi qua route HTTP bằng supertest với `fakeModel`, giống M1e.

**Tech Stack:** NestJS 10, Mongoose 8, class-validator, jest + supertest. Helper của M1: `authCookie`, `listenLocal` (`backend/test/helpers/auth.ts`), `fakeModel`, `newId` (`backend/test/helpers/fake-model.ts`), `readContractJson` (`backend/test/helpers/contract-fixtures.ts`, đọc `backend/test/fixtures/<name>`), `startFakeAiServer` (`backend/test/helpers/fake-ai-server.ts`). Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): mục 6.1, 7.2, 8, 11.1. Hợp đồng H3, H4, H6, F-M5-4: [hợp đồng M5](2026-12-11-m5-contracts.md). Quyết định D12, D13, D40: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane `backend`.** Chỉ tạo, sửa file dưới `backend/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `ai/`, `frontend/`; hợp đồng giữa lane chỉ ở [hợp đồng M5](2026-12-11-m5-contracts.md) và [fixture M5](2026-12-11-m5-fixtures.md). Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Test:** `$MONGO_ENV` là `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1`. jest chỉ chạy `src/**/*.spec.ts`; test HTTP theo mẫu `backend/src/modules/submission/submission.controller.spec.ts` (supertest, `fakeModel`, `FakeFileStorage`, `startFakeAiServer`, `authCookie`); `fakeModel` không có index unique nên mọi test tranh chấp dùng `describeMongo` + `randomDbName`. Mongo đã chạy sẵn, không `up`/`stop`/`down`.
- Lỗi nghiệp vụ qua `apiError`; 400 của `ValidationPipe`, 403 của guard và 413 của multer giữ thân mặc định của Nest (D47). Không thêm dependency.
- **Verify:** `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`.
- Plan đầu của lane, sau M4 và M2 trên `main`. Mọi field mới tuỳ chọn, có mặc định; `UpdateAssignmentDto`, `AssignmentView`, `SpecVersionView` không đổi khoá (D46).
- `backend/src/app.module.ts`, `assignment.module.ts`, `spec-version.service.ts`, `document.schema.ts` có thể bị M3 sửa song song: thêm khối nhỏ ở cuối danh sách, không sắp lại.

## Cần từ mốc trước

| Nguồn | Thứ cần |
|---|---|
| M1e (code) | `Assignment` (`courseId`, `lecturerIds`), `AssignmentAccess` (`findVisible`, `findManageable`, `canManage`; `AuthUser`) và `AssignmentManageGuard` (`backend/src/modules/assignment/assignment-access.ts`); `UpdateAssignmentDto` (`backend/src/model/dtos/assignment/updateAssignment.dto.ts`), `AssignmentView`; `IngestSummary` (`suggestedProtectedIdentifiers`, `backend/src/model/schemas/document.schema.ts`) và phần ánh xạ `result.suggestions?.protectedIdentifiers` trong `spec-version.service.ts`; `IngestionResult.suggestions` (`backend/src/modules/ai/ai-contract.ts`); `CourseController` dùng `AuthJwtGuard`, `RolesGuard`, `@Roles` |
| M1, M2, M4 (code) | `ERROR_CODES`, `apiError(code, message, extra?)` (`backend/src/common/api-error.ts`; `extra` từ M2) và test liệt kê đủ mã (`backend/src/common/api-error.spec.ts`); `Role` (`USER`, `ADMIN`, `LECTURE`); `fakeModel` |
| m4c (code) | `TestGroup`, `TEST_GROUP_VISIBILITIES` (`backend/src/model/schemas/testGroup.schema.ts`); `TestGroupService` (`list` đã ẩn nhóm `hidden` với sinh viên, `publicGroups`, `create`, `remove`; `backend/src/modules/check-config/test-group.service.ts`); route nhóm test trong `backend/src/modules/check-config/check-config.controller.ts`; `CreateTestGroupDto.visibility`; `makeZip` (`backend/test/helpers/make-zip.ts`), `backend/test/helpers/check-config-app.ts` |
| m4d | `buildSelfCheckSnapshot` (`backend/src/modules/submission/self-check-snapshot.ts`, chỉ lấy nhóm `public`) |


## Review Focus

1. Xoá chuẩn đầu ra môn mà một đề đang nối tới, hoặc xoá chuẩn đầu ra đề mà một tiêu chí đang dùng → 409 `outcome_in_use` kèm danh sách mã, dữ liệu không đổi → test ở Task 2, Task 3.
2. Giảng viên không có bài nào trong môn gọi `PUT /course/:id/outcomes` → 403 → test ở Task 2.
3. Tiêu chí `tests` trỏ tới nhóm test của bài khác (id hợp lệ nhưng không thuộc bài) → 400 `unknown_test_group` → test ở Task 4.
4. Sinh viên gọi mọi route đọc nhóm test, hoặc tự kiểm tra trên bài có nhóm ẩn → response không có nhóm ẩn và request gửi `ai-api` cũng không có → test ở Task 5.
5. Mã `CĐR1` gửi ở dạng NFD (bàn phím Mac) → được lưu dạng NFC và khớp với gợi ý → test ở Task 3.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `backend/src/model/schemas/{course,assignment,criterion}.schema.ts`, `backend/src/common/api-error.ts` | Field mới, collection `criteria`, mã lỗi M5 | 1 |
| `backend/src/model/dtos/outcome-code.ts`, `backend/src/model/dtos/course/updateCourseOutcomes.dto.ts`, `backend/src/modules/course/course-outcomes.service.ts`, `course.controller.ts` | `PUT /course/:id/outcomes` | 2 |
| `backend/src/model/dtos/assignment/outcome.dto.ts`, `backend/src/modules/assignment/{assignment-outcomes.controller.ts,assignment-outcomes.service.ts,assignment.module.ts,spec-version.service.ts}`, `backend/src/modules/ai/ai-contract.ts`, `backend/src/model/schemas/document.schema.ts` | `GET/PUT /assignments/:id/outcomes`, gợi ý (D46) | 3 |
| `backend/src/modules/criterion/*`, `backend/src/model/dtos/criterion/*` | CRUD tiêu chí | 4 |
| `backend/src/modules/check-config/{test-group.service,check-config.module}.ts`, `hidden-test-group.spec.ts` | Nhóm ẩn | 5 |

---

### Task 1: Schema và mã lỗi

**Files:**
- Create: `backend/src/model/schemas/criterion.schema.ts`; bốn file `backend/test/fixtures/ai-contract/{assessment-request-assessment-mode,job-assessment-mode-succeeded,aggregation-cases,job-ingestion-outcomes}.json` và ba file `backend/test/fixtures/browser-contract/{assessment-view-draft,submission-view-released,submission-list-assessment}.json` (script)
- Modify: `backend/src/model/schemas/course.schema.ts` (class `Course`), `backend/src/model/schemas/assignment.schema.ts`, `backend/src/model/schemas/schemas.spec.ts`, `backend/src/common/api-error.ts`, `backend/src/common/api-error.spec.ts`

**Interfaces:**
- Consumes: `Assignment` (M1e E1); `ERROR_CODES`, `apiError` (M1)
- Produces:
  - `ERROR_CODES` thêm mọi mã mới của H6 với đúng số HTTP, thành một khối ở cuối object (M3 có thể cũng thêm). Không thêm mã `forbidden`: 403 dùng `ForbiddenException` với thân mặc định (D47).
  - `Course.outcomes: CourseOutcome[]`, mặc định `[]`. `CourseOutcome { code: string; description: string }` là subdocument `_id: false`.
  - `Assignment.outcomes: AssignmentOutcome[]`, mặc định `[]`. `AssignmentOutcome { code; description; courseOutcomeCodes: string[] }`.
  - `Course.outcomesRevision: number`, `Assignment.outcomesRevision: number`, `Criterion.revision: number`, đều mặc định 0 (D52).
  - `Assignment.outcomeThreshold?: number`, giới hạn 0..1. Khi đọc mà thiếu thì dùng `DEFAULT_OUTCOME_THRESHOLD = 0.6`.
  - Hằng số: `EVIDENCE_TYPES = ['tests', 'static', 'review'] as const`; `STATIC_RULE_KINDS = ['sanitizer_clean', 'cppcheck_no_errors', 'max_cyclomatic'] as const`; `REVIEW_LEVEL_COUNT = 4`; `MAX_CRITERIA_PER_ASSIGNMENT = 50`.
  - `Criterion` (collection `criteria`, `timestamps: true`):
    - `assignmentId: ObjectId` (bắt buộc), `code`, `title`, `description` (mặc định `''`), `evidence` (enum);
    - `levels: string[]`, `outcomeCodes: string[]`, `config: Mixed` (hình dạng kiểm ở DTO), `specSections: string[]`;
    - `weight` mặc định 1, `threshold` mặc định 0.5;
    - index unique `{assignmentId: 1, code: 1}`.

- [ ] **Step 1: Tạo bảy fixture của lane** bằng script ở [fixture M5](2026-12-11-m5-fixtures.md) mục "Tạo file", đối số `backend`. Fixture chưa ai dùng ở task này; các task và plan sau đọc chúng.
- [ ] **Step 2: Thêm test vào `api-error.spec.ts` và `schemas.spec.ts`**
  - `api-error.spec.ts`: danh sách mã mong đợi thêm các mã M5 (mã → HTTP, đúng H6), không bỏ mã cũ.
  - `schemas.spec.ts` (dùng `validateSync`, không kết nối DB):
  - `Course` cũ chỉ có `name`, `id` vẫn hợp lệ, và `outcomes` là `[]`.
  - `Criterion` thiếu `assignmentId` → lỗi; `evidence: 'manual'` → lỗi.
  - `weight` mặc định 1, `threshold` mặc định 0.5.
  - `Assignment.outcomeThreshold: 1.5` → lỗi.
  - `CriterionSchema.indexes()` có `{assignmentId: 1, code: 1}` với `unique: true`.
- [ ] **Step 3: Chạy `cd backend && npx jest src/model/schemas src/common -i`** — Expected: FAIL
- [ ] **Step 4: Viết `criterion.schema.ts`; sửa `course.schema.ts`, `assignment.schema.ts`, `api-error.ts`**
- [ ] **Step 5: Chạy lại** — Expected: PASS
- [ ] **Step 6: Commit**

```bash
git add -- backend/src/model/schemas/criterion.schema.ts backend/src/model/schemas/course.schema.ts backend/src/model/schemas/assignment.schema.ts backend/src/model/schemas/schemas.spec.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/test/fixtures/ai-contract/assessment-request-assessment-mode.json backend/test/fixtures/ai-contract/job-assessment-mode-succeeded.json backend/test/fixtures/ai-contract/aggregation-cases.json backend/test/fixtures/ai-contract/job-ingestion-outcomes.json backend/test/fixtures/browser-contract/assessment-view-draft.json backend/test/fixtures/browser-contract/submission-view-released.json backend/test/fixtures/browser-contract/submission-list-assessment.json && git commit -m "feat(backend): add outcome fields, the criteria collection and M5 error codes" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/criterion.schema.ts backend/src/model/schemas/course.schema.ts backend/src/model/schemas/assignment.schema.ts backend/src/model/schemas/schemas.spec.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/test/fixtures/ai-contract/assessment-request-assessment-mode.json backend/test/fixtures/ai-contract/job-assessment-mode-succeeded.json backend/test/fixtures/ai-contract/aggregation-cases.json backend/test/fixtures/ai-contract/job-ingestion-outcomes.json backend/test/fixtures/browser-contract/assessment-view-draft.json backend/test/fixtures/browser-contract/submission-view-released.json backend/test/fixtures/browser-contract/submission-list-assessment.json
```

### Task 2: Chuẩn đầu ra môn học

**Files:**
- Create: `backend/src/model/dtos/outcome-code.ts`, `backend/src/common/revision-filter.ts`, `backend/src/model/dtos/course/updateCourseOutcomes.dto.ts`, `backend/src/modules/course/course-outcomes.service.ts`, `backend/src/modules/course/course-outcomes.spec.ts`
- Modify: `backend/src/modules/course/course.controller.ts`, `backend/src/modules/course/course.module.ts`

**Interfaces:**
- Consumes: `Course`, `Assignment` (Task 1, M1e); `AuthJwtGuard` (`backend/src/modules/guards/jwt.guard.ts`), `RolesGuard` (`backend/src/common/guards/roles.guard.ts`), `Roles` (`backend/src/common/decorators/roles.decorator.ts`), `Role` (`backend/src/model/schemas/user.schema.ts`); `apiError` có `extra` (M2)
- Produces (H4):
  - `OUTCOME_CODE_PATTERN = /^[\p{L}\p{N}._-]{1,20}$/u` và `normalizeOutcomeCode(v: unknown): unknown` (NFC + `trim` khi `v` là chuỗi), đặt trong `outcome-code.ts`.
  - `UpdateCourseOutcomesDto { outcomes: CourseOutcomeDto[]; revision: number }` (ArrayMaxSize 30; `revision` số nguyên ≥ 0, bắt buộc). `CourseOutcomeDto { code; description: Length(1, 1000) }`; `code` qua `@Transform(normalizeOutcomeCode)` rồi `@Matches(OUTCOME_CODE_PATTERN)`.
  - `CourseOutcomesService.replace(user: {userId: string; role: Role}, courseId: string, dto: UpdateCourseOutcomesDto): Promise<{id: string; name: string; outcomes: CourseOutcome[]; outcomesRevision: number}>`
  - Route `@UseGuards(AuthJwtGuard, RolesGuard)`, `@Put('/:id/outcomes')`, `@Roles(Role.ADMIN, Role.LECTURE)` (cùng cách các route ghi của `CourseController`).
- Quy tắc:
  - không có môn → 404;
  - `lecture` không có bài nào trong môn (`assignmentModel.exists({courseId, lecturerIds: userId})`) → `throw new ForbiddenException()` (403, thân mặc định, D47);
  - mã trùng → 400 `duplicate_code`;
  - có mã bị bỏ mà bài trong môn vẫn có `outcomes[].courseOutcomeCodes` chứa mã đó → 409 `apiError('outcome_in_use', …, {codes})`. Đọc `assignmentModel.find({courseId}).select('outcomes')` rồi lọc trong code: `fakeModel` không hỗ trợ đường dẫn có dấu chấm, và một môn chỉ có vài bài;
  - ghi bằng một lệnh `findOneAndUpdate({_id, outcomesRevision: revisionFilter(revision)}, {$set: {outcomes}, $inc: {outcomesRevision: 1}}, {new: true})`; `null` → 409 `edit_conflict` (D52). `revisionFilter(n)` trong `backend/src/common/revision-filter.ts` trả `n === 0 ? {$in: [0, null]} : n`, vì bản ghi cũ chưa có field. `fakeModel` chưa khớp `null` với field thiếu thì sửa helper kèm test.

- [ ] **Step 1: Viết `course-outcomes.spec.ts`** (khởi động module như M1e)
  - Admin thay bằng `[L.O.1, L.O.2]` → 200; `GET /course/:id` trả `outcomes` đúng thứ tự.
  - Giảng viên có bài trong môn → 200. Giảng viên không có bài → 403, thân không có `code` (Review Focus 2). Sinh viên → 403.
  - `[{code: "L.O.1"}, {code: "L.O.1"}]` → 400 `duplicate_code`.
  - Bài trong môn nối `L.O.2`; gửi danh sách không có `L.O.2` → 409, `codes == ["L.O.2"]`, dữ liệu không đổi (Review Focus 1).
  - `code: "L O 1"` → 400; thiếu `revision` → 400.
  - Hai lần `PUT` cùng `revision: 0` → 200 rồi 409 `edit_conflict`, dữ liệu là của lần đầu; môn cũ không có `outcomesRevision` nhận `revision: 0`. Hai `PUT` song song trên Mongo thật (`describeMongo`) → đúng một 200.
  - Người dùng có vai trò `user` nhưng còn trong `lecturerIds` → 403 (D53).
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/course -i`** — Expected: FAIL (route trả 404)
- [ ] **Step 3: Viết DTO, service, route**
- [ ] **Step 4: Chạy lại** — Expected: PASS, kể cả `course.controller.spec.ts`, `course.service.spec.ts` cũ (`course-files.mongo.spec.ts` bỏ qua khi thiếu `$MONGO_ENV`)
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/model/dtos/outcome-code.ts backend/src/common/revision-filter.ts backend/src/model/dtos/course/updateCourseOutcomes.dto.ts backend/src/modules/course/course-outcomes.service.ts backend/src/modules/course/course-outcomes.spec.ts backend/src/modules/course/course.controller.ts backend/src/modules/course/course.module.ts && git commit -m "feat(backend): let lecturers declare course learning outcomes" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/dtos/outcome-code.ts backend/src/common/revision-filter.ts backend/src/model/dtos/course/updateCourseOutcomes.dto.ts backend/src/modules/course/course-outcomes.service.ts backend/src/modules/course/course-outcomes.spec.ts backend/src/modules/course/course.controller.ts backend/src/modules/course/course.module.ts
```

### Task 3: Chuẩn đầu ra của đề và gợi ý từ đề

**Files:**
- Create: `backend/src/model/dtos/assignment/outcome.dto.ts`, `backend/src/modules/assignment/assignment-outcomes.controller.ts`, `backend/src/modules/assignment/assignment-outcomes.service.ts`, `backend/src/modules/assignment/assignment-outcomes.spec.ts`
- Modify: `backend/src/modules/assignment/assignment.module.ts`, `backend/src/modules/assignment/spec-version.service.ts`, `backend/src/modules/ai/ai-contract.ts`, `backend/src/model/schemas/document.schema.ts`
- Không sửa: `UpdateAssignmentDto`, `AssignmentService.toView`, `SpecVersionService.toView` — F7, F8 của M1 phải giữ nguyên byte (D46).

**Interfaces:**
- Consumes: `AssignmentManageGuard`, `AssignmentAccess.findManageable` (`backend/src/modules/assignment/assignment-access.ts`); `SpecVersionService.applyJob` (M1e Task 5, ánh xạ `JobView` → `DocumentFile`); `Criterion` (Task 1); `OUTCOME_CODE_PATTERN`, `normalizeOutcomeCode` (Task 2).
- Produces (m5f, m5h dùng):
  - `PutAssignmentOutcomesDto {outcomes: AssignmentOutcomeDto[] (ArrayMaxSize 30); outcomeThreshold?: number (Min 0, Max 1); revision: number (số nguyên ≥ 0, bắt buộc)}`; `AssignmentOutcomeDto {code; description: Length(1, 1000); courseOutcomeCodes: string[] (ArrayMaxSize 20, mỗi phần tử NFC + pattern)}`.
  - `AssignmentOutcomesService.get(assignment): Promise<AssignmentOutcomesView>` và `.put(assignment, dto): Promise<AssignmentOutcomesView>`; `AssignmentOutcomesView` đúng H4.
  - `AssignmentOutcomesController`: `GET /assignments/:id/outcomes`, `PUT /assignments/:id/outcomes`, cả hai `@UseGuards(AuthJwtGuard, AssignmentManageGuard)` như route quản lý bài của M1e.
  - `ai-contract.ts`: `IngestionResult.suggestions` thành `{ protectedIdentifiers: string[]; outcomes?: {code: string; description: string}[] }`.
  - `IngestSummary` (`document.schema.ts`) thêm `@Prop` `suggestedOutcomes: {code; description}[]`, mặc định `[]`; `applyJob` ghi `result.suggestions?.outcomes ?? []`. `toView` không đọc field này.
- Quy tắc của `PUT` (thay cả khối):
  - mã trùng sau NFC → 400 `duplicate_code`;
  - `courseOutcomeCodes` có mã không thuộc `Course.outcomes` của môn → 400 `unknown_course_outcome`;
  - mã bị bỏ mà tiêu chí của bài còn dùng → 409 `apiError('outcome_in_use', …, {codes})` (đọc `criterionModel.find({assignmentId})` rồi lọc trong code, cùng lý do Task 2);
  - không gửi `outcomeThreshold` → giữ giá trị đang lưu (thiếu thì 0.6);
  - ghi có điều kiện theo `outcomesRevision` như Task 2; sai → 409 `edit_conflict`.

- [ ] **Step 1: Viết `assignment-outcomes.spec.ts`** (`fakeModel`, `startFakeAiServer`, `authCookie` như `spec-version.controller.spec.ts`)
  - `PUT` với `outcomes: [CĐR1→[L.O.1], CĐR2→[L.O.1, L.O.2]]`, `outcomeThreshold: 0.7` → 200; `GET` trả đúng hai giá trị đó.
  - Bài chưa đặt gì → `GET` trả `{assignmentId, outcomes: [], outcomeThreshold: 0.6, revision: 0, suggestedOutcomes: []}`.
  - Hai `PUT` cùng `revision` → 200 rồi 409 `edit_conflict`, dữ liệu là của lần đầu.
  - `courseOutcomeCodes: ["L.O.9"]` → 400 `unknown_course_outcome`.
  - Tiêu chí đang dùng `CĐR2`; `PUT` bỏ `CĐR2` → 409, thân `{statusCode: 409, code: "outcome_in_use", message, codes: ["CĐR2"]}`, dữ liệu không đổi (Review Focus 1).
  - Mã gửi dạng `"CĐR1".normalize("NFD")` → lưu dạng NFC (Review Focus 5).
  - Fake ai trả F-M5-4 (`documentId` thay bằng id vừa tạo), đề đã thành hiện tại → `GET /assignments/:id/outcomes` có `suggestedOutcomes` 3 mục, mục đầu `code == "CĐR1"`; job theo F2 của M1 → `[]`.
  - `test_spec_version_view_unchanged`: sau khi nạp F-M5-4, thân `GET /assignments/:id/spec-versions/:documentId` không có khoá `suggestedOutcomes` ở `ingestSummary`.
  - Sinh viên gọi `GET` hoặc `PUT` → 403; người có vai trò `user` còn trong `lecturerIds` → 403 (D53).
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/assignment -i`** — Expected: FAIL (`Cannot find module './assignment-outcomes.service'`)
- [ ] **Step 3: Viết DTO, service, controller; khai controller và service trong `AssignmentModule`; sửa `applyJob`, `IngestSummary`, kiểu hợp đồng**
- [ ] **Step 4: Chạy lại** — Expected: PASS; `assignment.controller.spec.ts` ("contract F8") và `spec-version.controller.spec.ts` (F7) vẫn xanh không sửa dòng nào
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/model/dtos/assignment/outcome.dto.ts backend/src/modules/assignment/assignment-outcomes.controller.ts backend/src/modules/assignment/assignment-outcomes.service.ts backend/src/modules/assignment/assignment-outcomes.spec.ts backend/src/modules/assignment/assignment.module.ts backend/src/modules/assignment/spec-version.service.ts backend/src/modules/ai/ai-contract.ts backend/src/model/schemas/document.schema.ts && git commit -m "feat(backend): declare assignment learning outcomes and expose spec suggestions" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/dtos/assignment/outcome.dto.ts backend/src/modules/assignment/assignment-outcomes.controller.ts backend/src/modules/assignment/assignment-outcomes.service.ts backend/src/modules/assignment/assignment-outcomes.spec.ts backend/src/modules/assignment/assignment.module.ts backend/src/modules/assignment/spec-version.service.ts backend/src/modules/ai/ai-contract.ts backend/src/model/schemas/document.schema.ts
```

### Task 4: Tiêu chí chấm

**Files:**
- Create: `backend/src/modules/criterion/{criterion.module.ts,criterion.controller.ts,criterion.service.ts,criterion-rules.ts,criterion.controller.spec.ts,criterion-rules.spec.ts}`, `backend/src/model/dtos/criterion/{createCriterion.dto.ts,updateCriterion.dto.ts}`
- Modify: `backend/src/app.module.ts`

**Interfaces:**
- Consumes: `Criterion` và các hằng (Task 1); `AssignmentAccess.findManageable` (M1e); model `TestGroup` (m4c)
- Produces (H4; m5f đọc tiêu chí để dựng bản chụp):
  - `CreateCriterionDto` theo `CriterionInput` của H4:
    - `code: Matches(/^[A-Za-z0-9._-]{1,20}$/)`, `title: Length(1, 200)`, `description?: MaxLength(2000)`;
    - `evidence: IsIn(EVIDENCE_TYPES)`, `levels?: string[]` (mỗi phần tử Length(1, 300));
    - `outcomeCodes: string[]` (ArrayMinSize 1, ArrayMaxSize 30, NFC), `config: object`;
    - `specSections?: string[]` (mỗi phần tử khớp `/^\d+(\.\d+)*$/`, ArrayMaxSize 20);
    - `weight?: number` (lớn hơn 0, ≤ 100), `threshold?: number` (0..1).
  - `UpdateCriterionDto`: mọi field của `CreateCriterionDto` trừ `code`, đều tuỳ chọn, cộng `revision` bắt buộc; có `code` thì 400. Kiểm hình dạng trên bản đã gộp, rồi `findOneAndUpdate({_id, revision: revisionFilter(revision)}, {$set, $inc: {revision: 1}}, {new: true})`; `null` mà tiêu chí còn → 409 `edit_conflict`.
  - `validateCriterionShape(input: {evidence; levels; config}): {code: 'invalid_levels' | 'invalid_config'} | null` trong `criterion-rules.ts`:
    - `review`: đúng 4 mức và `config` là `{}`;
    - loại khác: `levels` rỗng;
    - `tests`: `config = {groups: string[]}`, ít nhất 1 phần tử, mỗi phần tử là ObjectId hex;
    - `static`: `config = {rules: [...]}`, ít nhất 1 luật; mỗi luật đúng một trong ba `kind`; `max_cyclomatic` có `max` là số nguyên 1..100; không có khoá lạ.
  - `type CriterionView = CriterionInput & {id; assignmentId; revision; createdAt; updatedAt}`; hàm `toCriterionView(doc)`.
  - `CriterionService`: `list(user, assignmentId)`, `create(user, assignmentId, dto)`, `update(user, criterionId, dto)`, `remove(user, criterionId)`, và `listForSnapshot(assignmentId): Promise<CriterionView[]>`. Hàm cuối sắp theo `code` và không kiểm quyền; m5f gọi nó sau khi đã kiểm.
  - Route: `GET`/`POST /assignments/:id/criteria`, `PATCH`/`DELETE /criteria/:id`.
- Quy tắc thêm:
  - `outcomeCodes` phải thuộc `Assignment.outcomes`, nếu không → 400 `unknown_outcome`;
  - `config.groups` phải là `TestGroup` có `assignmentId` của chính bài, nếu không → 400 `unknown_test_group`;
  - quá 50 tiêu chí → 400 `too_many_criteria`;
  - trùng mã → 409 `criterion_exists`, bắt lỗi khoá trùng `11000` của index unique, không đếm trước.

- [ ] **Step 1: Viết `criterion-rules.spec.ts`** (dạng bảng)
  - `review` 3 mức → `invalid_levels`.
  - `tests` có `levels` → `invalid_levels`.
  - `tests` với `groups: []` → `invalid_config`.
  - `static` với `{kind: "clang_tidy"}` → `invalid_config`.
  - `max_cyclomatic` với `max: 0` → `invalid_config`.
  - `{kind: "cppcheck_no_errors", x: 1}` → `invalid_config`.
  - Đầu vào hợp lệ → `null`.
- [ ] **Step 2: Viết `criterion.controller.spec.ts`**
  - Tạo đủ ba loại → 201; `GET` trả danh sách sắp theo `code`.
  - Trùng mã → 409 `criterion_exists`.
  - `outcomeCodes: ["CĐR9"]` → 400 `unknown_outcome`.
  - Nhóm test của bài khác → 400 `unknown_test_group` (Review Focus 3).
  - Tiêu chí thứ 51 → 400 `too_many_criteria`.
  - `PATCH` đổi `weight` → 200, `revision` tăng 1; gửi lại `revision` cũ → 409 `edit_conflict`, `weight` không đổi; `PATCH` có `code` hoặc thiếu `revision` → 400.
  - Giảng viên khác → 403; sinh viên gọi `GET` → 403; vai trò `user` còn trong `lecturerIds` → 403 (D53).
  - `DELETE` → 204.
- [ ] **Step 3: Chạy `cd backend && npx jest src/modules/criterion -i`** — Expected: FAIL
- [ ] **Step 4: Viết module, DTO, service, `criterion-rules.ts`; đăng ký trong `app.module.ts`**
- [ ] **Step 5: Chạy lại** — Expected: PASS
- [ ] **Step 6: Commit**

```bash
git add -- backend/src/modules/criterion backend/src/model/dtos/criterion backend/src/app.module.ts && git commit -m "feat(backend): add assessment criteria linked to learning outcomes" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/criterion backend/src/model/dtos/criterion backend/src/app.module.ts
```

### Task 5: Nhóm test ẩn

**Files:**
- Modify: `backend/src/modules/check-config/test-group.service.ts`, `backend/src/modules/check-config/check-config.module.ts` (model `Criterion`), `backend/src/modules/check-config/test-group.controller.spec.ts` (bỏ đúng ca "a hidden group" → `visibility_not_supported`)
- Create: `backend/src/modules/check-config/hidden-test-group.spec.ts`

**Interfaces:**
- Consumes: `TestGroupService`, `buildSelfCheckSnapshot` (M4); `Criterion` (Task 1)
- Produces:
  - `TestGroupService.create` lưu `visibility: dto.visibility ?? 'public'`. `visibility_not_supported` không còn được trả. `UpdateTestGroupDto` **không** nhận `visibility`: nhóm ẩn không thể thành công khai do bấm nhầm; muốn đổi thì tạo nhóm mới.
  - `list` giữ cách của M4: người không quản lý bài đi qua `publicGroups`, lọc ngay trong truy vấn Mongo.
  - `remove`: một tiêu chí `tests` của bài còn trỏ tới nhóm → 409 `test_group_in_use`. Đọc `criterionModel.find({assignmentId})` rồi lọc trong code.
  - Trần 200 case, 100 MB cộng cả nhóm ẩn, như M4 đã tính trên `others`.
  - Message lỗi trả cho **sinh viên** không bao giờ có tên nhóm ẩn (H4, m5f2 Task 5).
  - Tự kiểm tra có ba lớp chặn nhóm ẩn: `buildSelfCheckSnapshot`, `hidden_tests_not_allowed` của `ai-api`, và `runner` (m5b Task 2).

- [ ] **Step 1: Viết `hidden-test-group.spec.ts`** (Review Focus 4)
  - Giảng viên tạo nhóm `hidden` → 201 với `visibility "hidden"`; giảng viên đọc danh sách → có nhóm ẩn; thiếu `visibility` → `public`.
  - Sinh viên đọc danh sách → không có nhóm ẩn, thân không chứa tên nhóm, tên case, `filename` của nó.
  - Sinh viên tự kiểm tra trên bài có một nhóm `public` và một nhóm `hidden`, fake ai ghi lại request → `testGroups` chỉ có nhóm `public`; thân `SubmissionView` không chứa tên nhóm ẩn.
  - Người có vai trò `user` còn trong `lecturerIds` đọc danh sách → như sinh viên, không có nhóm ẩn; tải, sửa, xoá nhóm → 403 (D53).
  - `PATCH` có `visibility` → 400.
  - Tiêu chí `T1` trỏ tới nhóm ẩn → `DELETE` nhóm đó → 409 `test_group_in_use`, nhóm còn nguyên; xoá tiêu chí rồi `DELETE` lại → 204.
- [ ] **Step 2: Chạy `cd backend && npx jest src/modules/check-config src/modules/submission -i`** — Expected: FAIL ở ca tạo nhóm ẩn và ca 409. Ca nào M4 đã làm thì PASS ngay; ghi vào báo cáo
- [ ] **Step 3: Sửa service, module và ca cũ**
- [ ] **Step 4: Chạy verify của Global Constraints** — Expected: PASS, sạch
- [ ] **Step 5: Commit**

```bash
git add -- backend/src/modules/check-config/test-group.service.ts backend/src/modules/check-config/check-config.module.ts backend/src/modules/check-config/test-group.controller.spec.ts backend/src/modules/check-config/hidden-test-group.spec.ts && git commit -m "feat(backend): keep hidden test groups away from students" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/check-config/test-group.service.ts backend/src/modules/check-config/check-config.module.ts backend/src/modules/check-config/test-group.controller.spec.ts backend/src/modules/check-config/hidden-test-group.spec.ts
```

---

## Self-review

- **Phủ spec:**
  - Mục 6.1 (`Course.outcomes`) và 174 (`Assignment.outcomes`, `outcomeThreshold`): Task 1.
  - Mục 6.1 (`Criterion` đủ field, có `specSections`): Task 1 và Task 4.
  - Mục 6.1 (`TestGroup` `hidden`): Task 5.
  - Mục 7.2 (giảng viên khai báo `/criteria`, `/test-groups`; test ẩn chỉ giảng viên thấy): Task 2–5.
  - Mục 8 (gợi ý chuẩn đầu ra khi xem trước đề): Task 3.
  - Mục 11.1 (ba loại bằng chứng, 4 mức `review`, luật `static`): Task 4.
- **Đầu vào của m5f:** `CriterionService.listForSnapshot`, `DEFAULT_OUTCOME_THRESHOLD`, các hằng tiêu chí. Không có gợi ý tiêu chí (D13).
- **Tên khớp hợp đồng:** khớp H4/H6 của hợp đồng M5: `duplicate_code`, `outcome_in_use`, `unknown_course_outcome`, `criterion_exists`, `unknown_outcome`, `unknown_test_group`, `invalid_levels`, `invalid_config`, `too_many_criteria`, `test_group_in_use`.
