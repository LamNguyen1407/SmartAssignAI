# M6c Backend: báo cáo lớp và bảng nối hai giai đoạn Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Thêm hai route cho giảng viên vào module `report` mà M3d đã tạo: báo cáo lớp theo chuẩn đầu ra và tiêu chí (spec mục 11.5) và bảng nối mục đề ↔ câu hỏi ↔ tiêu chí (spec mục 11.5), đúng C1, C2 của [hợp đồng M6](2026-12-11-m6-contracts.md) và fixture F-M6-3, F-M6-4.

**Architecture:** M3d Task 1 đã tạo `backend/src/modules/report/{question-report,report.module,report.service,report.controller}.ts` và các spec (N6). M6c **sửa** các file đó, không tạo lại. Phần I/O mới ở `ReportSourceService` (đọc `Assignment`, `Course`, `Criterion`, `Submission`, `Assessment`, `DocumentFile` bằng `find().lean()`); đếm câu hỏi dùng lại I/O và hàm đếm của M3d (`compareKeys` cũng vậy, export thêm): tách `ReportService.loadQuestionInput` khỏi `questions`, cho kết quả qua `rollUpCitations` (M6) rồi `buildQuestionReport` (M3d). Mọi phép tính ở hàm thuần trong `report-math.ts`; điểm hiệu lực và đạt/không đạt qua `effectiveScore`, `passedOf` của M5. Đổi tên field của M3/M5 (Step 0) chỉ sửa `report-source.service.ts`.

**Tech Stack:** NestJS 10.4.20, Mongoose 8.18.2, class-validator, jest 29 + supertest (phiên bản trong `backend/package.json`). Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 6.2, 7.2, 11.1, 11.2, 11.3, 11.5, 12.4; [hợp đồng M6](2026-12-11-m6-contracts.md) C1, C2, quyền chung; [chỉ mục M6](2026-12-11-m6-index.md) P2-P9, P27, P31, P33, P35, P51; [fixture M6](2026-12-11-m6-fixtures.md) F-M6-3, F-M6-4; [Step 0](2026-12-11-m6-step0.md) N6, N7, N13, N21, N22; chỉ mục M5 H2, H4, H5, D9, D24.

## Global Constraints

- **Lane `backend`**, plan đầu của lane (M6c → M6d → m6i), chạy sau m6h (các lane nối tiếp, thứ tự ở [chỉ mục M6](2026-12-11-m6-index.md)). Chỉ sửa trong `backend/`. Hợp đồng với lane `frontend` là C1, C2 và F-M6-3, F-M6-4 (bản chính ở `backend/test/fixtures/browser-contract/`, lane `frontend` chép bản sao); không đọc code `frontend/`.
- **Review theo lane:** gói review bằng `git log --oneline BASE..HEAD -- backend/`, `git diff --stat BASE..HEAD -- backend/`, `git diff -U10 BASE..HEAD -- backend/`; trước khi báo xong chạy `git status --porcelain -- backend/` và `git diff -- backend/`.
- **Commit** (luật chung chỉ mục M6): đúng lệnh ghi ở bước Commit, dạng `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`; không `git add -A`/`.`; `index.lock: File exists` → đợi 2 giây, chạy lại, tối đa 10 lần, không xoá `index.lock`; path "chỉ khi …" có thật thì thêm vào cả hai danh sách. Không push, không đổi nhánh, không `git stash`.
- **Test** đi qua route HTTP (`report.controller.spec.ts`, `report.mongo.spec.ts` và `bridge.spec.ts` đều dùng `bootLecturerLoop({controllers, providers}, uri?)` và `loop.call(user, method, path)` → `{status, json, text}` của `backend/test/helpers/lecturer-loop-app.ts:117`; hàm đó đã gắn `ValidationPipe`, `listenLocal`); model Mongoose dùng `fakeModel` (`backend/test/helpers/fake-model.ts`; hiểu `$gt`, `$gte`, `$lt`, `$lte`, `$exists`, `$ne`, `$in`, `$or`; `aggregate` luôn trả `[]`; query có `sort`, `skip`, `limit`, `populate`, `select`, `lean` — N22). Chỉ `report.mongo.spec.ts` (M3) cần MongoDB thật. Jest chỉ chạy `*.spec.ts` dưới `backend/src/`.
- Lỗi nghiệp vụ qua `apiError(code, message)` (`backend/src/common/api-error.ts`); test lỗi assert cả thân `{statusCode, code, message: expect.any(String)}`. 400 của DTO, 401, 403 của `RolesGuard`/`findManageable`, 404 giữ thân mặc định của Nest: `findManageable` ném `ForbiddenException('Không có quyền sửa bài tập lớn này')`, không có mã riêng (`backend/src/modules/assignment/assignment-access.ts`).
- Báo cáo chỉ có số tổng hợp: không trả `studentLabel`, `studentRef`, id bài nộp hay chữ nhận xét. Route `reports/questions` của M3 giữ nguyên hành vi: test M3d (`report.controller.spec.ts`, `question-report.spec.ts`) phải xanh sau mỗi task. Fixture chỉ dùng nhãn giả (`SV-01`…), không tên hay mã số sinh viên.
- **Test chéo đỏ có chủ ý:** từ Task 2 tới M6e Task 1, `test_browser_contract_copies_match` (`ai/tests/contract/test_cross_lane_fixtures.py:91`) FAIL vì so **tập tên file** của hai thư mục `browser-contract` mà F-M6-3, F-M6-4 chưa có bản sao frontend. Lane này không chạy pytest của `ai/`, chỉ ghi ledger.
- Không in giá trị `env.txt`, `.env*`. Văn bản tiếng Việt, định danh tiếng Anh. Spec dẫn bằng số mục; code dẫn bằng tên hàm.
- Verify lane `backend`: `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build` (không `npm run lint`; lane chỉ kiểm `docker compose -f deploy/compose.dev.yml ps mongo` báo `healthy`).

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| R1 | Bài mới nhất của một `(source, studentRef)` là bài `mode = "assessment"` có `createdAt` lớn nhất (hoà thì `_id` lớn hơn). Bài đó chưa có `Assessment` hoặc `status` ngoài tập được tính → vào `pendingCount`, **không** lùi về bài cũ hơn | Spec mục 11.2 "bài nộp chế độ đánh giá mới nhất"; trùng `isLatest` của M5 D24 |
| R2 | Ô phân bố tính bằng số nguyên: `Math.min(4, Math.floor(Math.round(x * 1e6) / 200000))` | `0.6 / 0.2 === 2.9999999999999996` trong JS, chia thẳng làm `0,6` rơi sai ô |
| R3 | `courseOutcomes` lấy `Assessment.outcomes[]` có `level == "course"` của từng bài rồi lấy trung bình; mô tả từ `Course.outcomes` | M5 H5 đã tính mức đạt CĐR môn cho từng bài; spec mục 11.2 |
| R4 | `include` đọc bằng `ReportQueryDto` (`backend/src/model/dtos/report/reportQuery.dto.ts`, khuôn `ListAssignmentsQueryDto`): `@IsOptional() @IsIn(['draft']) include?: 'draft'`; sai → 400 mặc định của `ValidationPipe` | P31; không thêm mã `invalid_query` |
| R5 | `sectionKey(no, depth = 2)` lấy tối đa 2 phần số đầu của khoá số; tiêu đề hàng lấy từ dàn ý đề hiện hành bằng regex `^(\d+(?:\.\d+)*)\.?\s` trên phần tử cuối của `sectionPath` | P7; dàn ý K7 có `sectionPath`, `sectionNo` |
| R6 | `rollUpCitations(messages, depth)`: trích dẫn `kind = 'spec'`, `k = sectionKeyOf(c)`; `k` là khoá số → giữ, đặt `sectionNo = sectionKey(k.key, depth)`; `k` là `label:…` hoặc `null` → bỏ trích dẫn đó; trích dẫn `faq` giữ nguyên. Kết quả đưa thẳng vào `buildQuestionReport` | M3d đếm mỗi tin một lần cho mỗi khoá và đưa tin không còn trích dẫn `spec` vào `unsectioned`; cuộn lên trước khi đếm cho số đúng mà không viết bộ đếm thứ hai |
| R7 | `loadQuestionInput(assignmentId)` là phần I/O của `questions` của M3d, không kiểm quyền; `questions` gọi `findManageable` rồi `loadQuestionInput` rồi `buildQuestionReport` | Một đường đọc `ChatSession` → `Message` → `Escalation` cho trang M3 và bảng nối |
| R8 | Test route so thân response với F-M6-3/F-M6-4 bằng `toEqual` sau khi thay `generatedAt` bằng giá trị của fixture, và kiểm riêng `generatedAt` là ISO có mili giây | P35; không cần đồng hồ giả trong service |
| R9 | Bài đạt một chuẩn đầu ra khi `outcomes[].met === true` mà M5 đã lưu; `passRate` = số `met` / số bài có `attainment` khác `null`. Không so lại `attainment >= threshold`. `outcomeThreshold` trả ra là ngưỡng hiện tại của bài; ngưỡng đổi sau khi chấm thì `met` vẫn theo lúc chấm. Tiêu chí cũng vậy: đạt so với `threshold` lưu trong bản đánh giá; `threshold` trả ra là ngưỡng hiện tại | M5 so bằng `passedOf` có sai số 1e-9; viết `>=` thì trang giảng viên và trang sinh viên có thể nói khác nhau ở 0,6 tính ra |
| R10 | Báo cáo đếm thêm số **sinh viên khác nhau** của mỗi nhóm (`GroupSizes`), chỉ dùng trong server, không trả ra. `codeRequestCount` là `null` khi có 1–4 sinh viên xin code | C2, C3: nhóm dưới 5 người chỉ ra từng người; spec mục 12.4 không cho giảng viên thấy ai xin code |

## Review Focus

1. Mức đạt đúng bằng biên (0,2; 0,6; 0,8; 1,0) rơi sai ô phân bố hoặc sai đạt/không đạt → `0,6` là đạt và ở ô 3, `1,0` ở ô 4. Test `boundary values bin and pass correctly` (Task 1).
2. Điểm giảng viên sửa bằng mức (`lecturerLevel`) không được dùng, hoặc luật hiệu lực lệch M5 → tiêu chí tính qua `effectiveScore` của M5 và khớp vector dùng chung. Test `criteria agree with shared aggregation vectors` (Task 1).
3. Sinh viên nộp lại: bài cũ đã công bố, bài mới còn `draft` → chỉ bài mới được xét, mặc định vào `pendingCount`. Test `latest submission wins over an older released one` (Task 1).
4. Một tin trích cả `3.2` và `3.2.1` bị đếm hai lần ở hàng `3.2`; tin chỉ trích mục không số lọt vào hàng → một lần ở `3.2`, tin kia ở `unmapped`. Test `rolled-up citations count each message once` (Task 3).
5. Sinh viên hay giảng viên không phụ trách gọi `/reports/outcomes` hoặc `/reports/bridge` → 403, bài họ không thấy được (nháp, đã đóng) → 404, thân không có số nào; admin → 200 như `/reports/questions`. Test `forbids students and other lecturers, allows admins` (Task 2, Task 3).
6. Tách `loadQuestionInput` làm đổi số của `/reports/questions` → test M3d giữ nguyên và xanh; `npx jest src/modules/report` ở mọi task.
7. Mức đạt 0,6 **tính ra** (0,5999999999999999) lệch với trang sinh viên → đạt theo `met` đã lưu. Test `computed boundary attainment follows the stored flag` (Task 1).
8. Lớp nhỏ: số yêu cầu code của một, hai sinh viên bị lộ → `null`. Test `code request count is hidden below five students` (Task 3).

## File

| File | Trách nhiệm | Task |
|---|---|---|
| `backend/src/modules/report/report.types.ts` (mới) | Kiểu C1, C2 và kiểu đầu vào hàm tính | 1 |
| `backend/src/modules/report/report-math.ts`, `report-math.spec.ts` (mới) | Hàm thuần: chọn bài, báo cáo CĐR, khoá mục, cuộn trích dẫn, bảng nối | 1, 3 |
| `backend/src/modules/report/report-source.service.ts` (mới) | Đọc model M5, dàn ý đề | 2, 3 |
| `backend/src/model/dtos/report/reportQuery.dto.ts` (mới) | `ReportQueryDto` (R4) | 2 |
| `backend/src/modules/report/report.service.ts`, `report.controller.ts`, `report.module.ts`, `report.controller.spec.ts` (M3d tạo, M6c sửa) | Quyền, tham số, route; tách `loadQuestionInput` | 2, 3 |
| `backend/src/modules/report/bridge.spec.ts` (mới) | Test HTTP bảng nối | 3 |
| `backend/src/modules/report/report.mongo.spec.ts`, `backend/test/helpers/lecturer-loop-app.ts` (M3) | Provider mới và model M5 trong app test của M3 | 2 |
| `backend/test/helpers/m6-fixtures.ts` (mới) | `buildClassFixture`, `buildBridgeMessages` | 2, 3 |
| `backend/test/fixtures/browser-contract/report-outcomes.json`, `report-bridge.json` (mới) | Bản chính F-M6-3, F-M6-4 | 2, 3 |
| `backend/src/modules/report/question-report.ts` (M3d) | `export` `compareKeys` | 3 |

`backend/src/app.module.ts` không sửa: M3d Task 1 đã import `ReportModule` (N6).

---

### Task 1: Hàm tính báo cáo theo chuẩn đầu ra

**Files:**
- Create: `backend/src/modules/report/report.types.ts`, `backend/src/modules/report/report-math.ts`, `backend/src/modules/report/report-math.spec.ts`

**Interfaces:**
- Consumes: `effectiveScore({score, lecturerScore, lecturerLevel})`, `passedOf(score, threshold)` (`backend/src/modules/assessment/aggregation.ts`, m5f Task 4, N13); `backend/test/fixtures/ai-contract/aggregation-cases.json` (F-M5-3) đọc bằng `readContractJson('ai-contract/aggregation-cases.json')` (`backend/test/helpers/contract-fixtures.ts`).
- Produces:
  - Kiểu `OutcomeReportView`, `BridgeReportView` đúng C1, C2 (khoá theo thứ tự của F-M6-3, F-M6-4)
  - `EvidenceRef` lấy từ `backend/src/modules/ai/ai-contract.ts:357` (ref `test_group` có thêm `visibility`, `static_rule` có thêm `detail`), không khai báo lại
  - `type ReportCriterionScore = Pick<AssessmentCriterion, 'code' | 'threshold' | 'score' | 'lecturerScore' | 'lecturerLevel' | 'evidenceRefs'>` (`backend/src/model/schemas/assessment.schema.ts:16`)
  - `type ReportAssessment = { status: 'draft' | 'reviewed' | 'released'; criteria: ReportCriterionScore[]; outcomes: { level: 'assignment' | 'course'; code: string; attainment: number | null; met: boolean | null }[] }`
  - `type ReportSubmission = { id: string; source: string; studentRef: string; createdAt: Date; assessment: ReportAssessment | null }`
  - `type ReportCriterion = { code: string; title: string; evidence: 'tests' | 'static' | 'review'; outcomeCodes: string[]; threshold: number; specSections: string[] }`
  - `type OutcomeReportInput = { assignmentId: string; now: Date; statuses: ReportAssessment['status'][]; outcomeThreshold: number; outcomes: { code: string; description: string; courseOutcomeCodes: string[] }[]; courseOutcomes: { code: string; description: string }[]; criteria: ReportCriterion[]; submissions: ReportSubmission[] }`
  - `selectLatest(subs: ReportSubmission[]): ReportSubmission[]` (R1); `binIndex(x: number): number` (R2); `round6(x: number | null): number | null`
  - `criterionStats(criterion: ReportCriterion, counted: ReportSubmission[]): { assessedCount: number; missingCount: number; failRate: number | null; meanScore: number | null; failing: ReportCriterionScore[] }` — điểm qua `effectiveScore`, đạt qua `passedOf(score, <threshold lưu trong bản đánh giá>)` như trang duyệt (`assessment-view.ts:68`; R9), không dùng `Criterion.threshold` hiện tại; điểm `null` hoặc tiêu chí không có trong bản đánh giá vào `missingCount`
  - `topIssues(failing: ReportCriterionScore[], limit = 3): { code: string; label: string; count: number }[]` — mã và nhãn theo C1
  - `buildOutcomeReport(input: OutcomeReportInput): OutcomeReportView`

- [ ] **Step 1: Viết test** `report-math.spec.ts` (đầu vào là dữ liệu của F-M6-3: 3 bài được tính + 1 bài chờ, ngưỡng 0,6, `met` lấy từ mức đạt):
  - `outcome means, pass rate and distribution` — CĐR1 mức đạt `[0.9, 0.5, 0.65]` → `meanAttainment 0.683333`, `passRate 0.666667`, `distribution [0,0,1,1,1]`, `submissionCount 3`
  - `computed boundary attainment follows the stored flag` — mức `(1 * 1 + (2 / 3) * 2 + (1 / 3) * 2) / 5` (ba tiêu chí mức 3, 2, 1, trọng số 1, 2, 2; ra `0.5999999999999999`) với `met true` → `passRate 1`; cùng mức với `met false` → `passRate 0`
  - `course outcomes average stored course-level attainment` — L.O.1 `[0.8, 0.45, 0.533333]` → `meanAttainment 0.594444`, `passRate 0.333333`
  - `criterion pass follows the threshold stored with the assessment` — bản đánh giá lưu `threshold 0.5`, `Criterion.threshold` nay là 0,9, điểm 0,6 → `failRate 0`
  - `criterion fail rate uses the effective score` — C2 ngưỡng 0,5, điểm AI `[1.0, 0.9, 2/3]`, bài thứ hai `lecturerLevel 1` (`lecturerScore 1/3`) → `failRate 0.333333`, `meanScore 0.666667`, `assessedCount 3`
  - `criteria agree with shared aggregation vectors` (`it.each` trên các case của `aggregation-cases.json`) — mỗi case thành một bài `reviewed` → với mỗi tiêu chí, `meanScore` bằng `effectiveScore` kỳ vọng của case (`toBeCloseTo(x, 6)`, `null` khi kỳ vọng `null`), `failRate` bằng `1` khi `passed === false`, `0` khi `true`, `null` khi `null`
  - `boundary values bin and pass correctly` — `binIndex(0.2) === 1`, `binIndex(0.6) === 3`, `binIndex(0.8) === 4`, `binIndex(1) === 4`, `binIndex(0) === 0`; mức 0,6 với ngưỡng 0,6 là đạt
  - `missing scores leave the denominator` — một điểm `null` → `missingCount 1`, `assessedCount 2`; mọi điểm `null` → `failRate null`, `meanScore null`
  - `outcome without data` — CĐR không bài nào có mức → `meanAttainment null`, `passRate null`, `distribution [0,0,0,0,0]`, `submissionCount 0`
  - `latest submission wins over an older released one` — cùng `studentRef`: bài cũ `released`, bài mới `draft` → mặc định không tính bài nào, `pendingCount 1`; `statuses` có `draft` → bài mới được tính
  - `top issues are counted, sorted and capped` — 4 mã với số lần `3,3,2,1` → 3 mã, hai mã bằng nhau sắp theo `code`; ref `test_group` có `passed === total` không tính
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/report/report-math.spec.ts` → FAIL (module chưa có).
- [ ] **Step 3: Viết `report.types.ts`, `report-math.ts`** theo Interfaces, R1–R3, R9; không viết lại luật điểm hiệu lực.
- [ ] **Step 4: Chạy lại** → PASS; `cd backend && npx jest src/modules/report` → mọi test (gồm M3d) PASS; verify lane `backend` → sạch.
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/report/report.types.ts backend/src/modules/report/report-math.ts backend/src/modules/report/report-math.spec.ts && git commit -m "feat(backend): compute class outcome report" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/report/report.types.ts backend/src/modules/report/report-math.ts backend/src/modules/report/report-math.spec.ts`

### Task 2: Route báo cáo theo chuẩn đầu ra

**Files:**
- Create: `backend/src/modules/report/report-source.service.ts`, `backend/src/model/dtos/report/reportQuery.dto.ts`, `backend/test/helpers/m6-fixtures.ts`, `backend/test/fixtures/browser-contract/report-outcomes.json`
- Modify: `backend/src/modules/report/report.module.ts`, `backend/src/modules/report/report.service.ts`, `backend/src/modules/report/report.controller.ts`, `backend/src/modules/report/report.controller.spec.ts`, `backend/src/modules/report/report.mongo.spec.ts`, `backend/test/helpers/lecturer-loop-app.ts`

**Interfaces:**
- Consumes: `buildOutcomeReport` (Task 1); `AssignmentAccess.findManageable(user, id)` (`backend/src/modules/assignment/assignment-access.ts`); `AuthUser` (`backend/src/modules/assignment/assignment-access.ts`); model `Course` (`backend/src/model/schemas/course.schema.ts`), `Criterion`, `Submission`, `Assessment` (M5, N13); `AuthJwtGuard` (`backend/src/modules/guards/jwt.guard.ts`); `MongooseModule.forFeature` như `backend/src/modules/me/me.module.ts`; `fakeModel`, `newId` (`backend/test/helpers/fake-model.ts`), `authCookie`, `listenLocal`, `TEST_JWT_SECRET` (`backend/test/helpers/auth.ts`), `readContractJson`.
- Produces:
  - `ReportQueryDto` (R4)
  - `ReportSourceService.loadOutcomeInput(assignment, statuses: string[], now: Date): Promise<OutcomeReportInput>` — `Submission.find({ assignmentId, mode: 'assessment' }).select('source studentRef createdAt').lean()`, `Assessment.find({ submissionId: { $in } }).select('submissionId status criteria outcomes').lean()` (bắt buộc `select`: `snapshot`, `evidence`, `releases[]` của cả lớp có thể tới hàng chục MB), `Criterion.find({ assignmentId }).lean()`, `Course.findById(courseId).lean()`; bài `self_check` không bao giờ được đọc
  - `ReportService.outcomes(user: AuthUser, assignmentId: string, includeDraft: boolean): Promise<OutcomeReportView>` — `findManageable` trước mọi truy vấn khác
  - Route `GET /assignments/:id/reports/outcomes` (`@Query() query: ReportQueryDto`) trong controller của M3d, cùng guard với `reports/questions`
  - `buildClassFixture(opts?: { includeDraftStudent?: boolean }): { assignment; course; criteria; submissions; assessments; users: { lecturer: AuthUser; otherLecturer: AuthUser; admin: AuthUser; student: AuthUser } }` trong `m6-fixtures.ts` — đúng dữ liệu ghi dưới F-M6-3 (id `665f00000000000000000601` cho bài tập lớn, `…0609` cho nhóm test), thêm 2 bài `self_check` có `Assessment` `released`
  - `backend/test/fixtures/browser-contract/report-outcomes.json` = F-M6-3 nguyên văn

- [ ] **Step 1: Kiểm nền**: `cd backend && npx jest src/modules/report` → PASS (test M3d là mốc so sánh); `grep -n "'lean'" test/helpers/fake-model.ts` → một dòng.
- [ ] **Step 2: Viết test** (thêm `describe('outcomes')` vào `report.controller.spec.ts`, `bootLecturerLoop({ controllers: [ReportController], providers: [ReportService, ReportSourceService] })` ở cả hai `describe`, dữ liệu của `buildClassFixture()` nạp bằng `loop.model(X).insertMany(...)`; chép F-M6-3 từ [fixture M6](2026-12-11-m6-fixtures.md) vào `report-outcomes.json`):
  - `matches the browser contract` — giảng viên trong `lecturerIds` → 200; `{...r.json, generatedAt: fixture.generatedAt}` `toEqual` `readContractJson('browser-contract/report-outcomes.json')`; `r.json.generatedAt` khớp `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/`; bài `self_check` không đổi số
  - `forbids students and other lecturers, allows admins` — bài `open`: vai trò `user` và giảng viên khác → 403, thân không có khoá `outcomes`; bài `draft`: giảng viên khác → 404; admin → 200 (theo cách `it.each` của `report.controller.spec.ts` đang kiểm `questions`)
  - không cookie → 401; id không phải ObjectId hoặc không có → 404
  - `?include=draft` → `basis.studentCount 4`, `basis.includesDrafts true`; `?include=all` → 400
  - `empty class returns nulls not errors` — bài không có bài nộp → 200, `studentCount 0`, mọi `meanAttainment` `null`, `distribution [0,0,0,0,0]`
- [ ] **Step 3: Chạy** `cd backend && npx jest src/modules/report/report.controller.spec.ts` → test mới FAIL, test M3d PASS.
- [ ] **Step 4: Viết code**: `report.module.ts` đăng ký thêm model M5 và `Course`, provider `ReportSourceService`; `lecturer-loop-app.ts` thêm `Criterion`, `Submission`, `Assessment` vào `SCHEMAS` (`:68`; `Course`, `DocumentFile` đã có); `report.mongo.spec.ts` boot với `providers: [ReportService, ReportSourceService]` (không thì Nest không dựng được `ReportService` và cả file đỏ), và thêm ca `outcomes reads real documents`: một bài `assessment` `reviewed` lưu thật, `loop.call(seed.lecturer, 'GET', '/assignments/<id>/reports/outcomes')` → 200, `studentCount 1`; route và `outcomes` trong service/controller có sẵn.
- [ ] **Step 5: Chạy lại** `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest src/modules/report src/common src/modules/faq src/modules/escalation` → PASS (hai module cuối cũng dùng `lecturer-loop-app.ts`); verify lane `backend` → sạch.
- [ ] **Step 6: Commit**: `git add -- backend/src/modules/report/report-source.service.ts backend/src/model/dtos/report/reportQuery.dto.ts backend/test/helpers/m6-fixtures.ts backend/test/fixtures/browser-contract/report-outcomes.json backend/src/modules/report/report.module.ts backend/src/modules/report/report.service.ts backend/src/modules/report/report.controller.ts backend/src/modules/report/report.controller.spec.ts backend/src/modules/report/report.mongo.spec.ts backend/test/helpers/lecturer-loop-app.ts && git commit -m "feat(backend): serve class outcome report to lecturers" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/report/report-source.service.ts backend/src/model/dtos/report/reportQuery.dto.ts backend/test/helpers/m6-fixtures.ts backend/test/fixtures/browser-contract/report-outcomes.json backend/src/modules/report/report.module.ts backend/src/modules/report/report.service.ts backend/src/modules/report/report.controller.ts backend/src/modules/report/report.controller.spec.ts backend/src/modules/report/report.mongo.spec.ts backend/test/helpers/lecturer-loop-app.ts`

### Task 3: Bảng nối hai giai đoạn

**Files:**
- Create: `backend/src/modules/report/bridge.spec.ts`, `backend/test/fixtures/browser-contract/report-bridge.json`
- Modify: `backend/src/modules/report/question-report.ts` (chỉ `export` `compareKeys`), `backend/src/modules/report/report-math.ts`, `backend/src/modules/report/report-math.spec.ts`, `backend/src/modules/report/report-source.service.ts`, `backend/src/modules/report/report.service.ts`, `backend/src/modules/report/report.controller.ts`, `backend/src/modules/report/report.module.ts`, `backend/test/helpers/m6-fixtures.ts`

**Interfaces:**
- Consumes: Task 1–2; `ReportMessage`, `sectionKeyOf`, `buildQuestionReport`, kiểu `QuestionReport` (M3d; N6); truy vấn của `ReportService.questions` (M3d); `DocumentFile.ingestSummary.outline[{ref, page, sectionPath, sectionNo}]` của đề hiện hành (`Assignment.currentSpecId`, K7).
- Produces:
  - `ReportService.loadQuestionInput(assignmentId: string): Promise<{ messages: ReportMessage[]; escalatedMessageIds: Set<string>; askerOf: Map<string, string> }>` (R7; `askerOf`: id tin → `ChatSession.userId`: thêm `userId` vào `select` của truy vấn phiên và `sessionId` vào `select` của truy vấn tin, `report.service.ts:38`, `:47`; kiểu trả đúng tham số `buildQuestionReport`, `question-report.ts:70`); `questions` gọi nó, hành vi không đổi
  - `sectionKey(no: string, depth = 2): string | null`; `outlineTitles(outline: { sectionPath: string[] }[]): Map<string, string>` (R5)
  - `rollUpCitations(messages: ReportMessage[], depth: number): ReportMessage[]` (R6); thứ tự hàng dùng `compareKeys` của `question-report.ts` (thêm từ khoá `export`, không sửa thân)
  - `buildBridgeReport(input: { assignmentId: string; now: Date; depth: number; titles: Map<string, string>; questions: QuestionReport; criteria: ReportCriterion[]; counted: ReportSubmission[] }): BridgeReportView` — hàng = hợp của `questions.sections[].key` (khoá số) và `sectionKey` của `specSections` mọi tiêu chí; ánh xạ theo C2; số tiêu chí qua `criterionStats` (Task 1)
  - `const MIN_GROUP_SIZE = 5` (`report-math.ts`); `type GroupSizes = { askers: number; escalators: number; raters: number }`; `groupSizes(messages, escalatedMessageIds, askerOf): { sections: Map<string, GroupSizes>; unmapped: GroupSizes; codeAskers: number }` — đếm sinh viên khác nhau (R10)
  - `ReportService.bridgeWithGroups(user, assignmentId, includeDraft): Promise<{ view: BridgeReportView; groups: ReturnType<typeof groupSizes> }>` cho M6d T2; `bridge` trả `view`
  - `ReportService.bridge(user, assignmentId, includeDraft): Promise<BridgeReportView>` — `findManageable` → `loadQuestionInput` → `rollUpCitations(…, 2)` → `buildQuestionReport` → `buildBridgeReport`; route `GET /assignments/:id/reports/bridge` (`ReportQueryDto`)
  - `buildClassFixture({ copies?: number })` và `buildBridgeMessages(fixture, { copies?: number })`: nhân bản bài nộp, phiên và tin với `studentRef`, id và sinh viên mới; `copies: 2` cho lớp 6 bài, 6 người hỏi (dữ liệu của F-M6-1)
  - `buildBridgeMessages(fixture)` trong `m6-fixtures.ts`: `ChatSession`, `Message`, `Escalation` (và phản hồi `Message.feedback.rating` như M3 lưu) đúng dữ liệu ghi dưới F-M6-4
  - `backend/test/fixtures/browser-contract/report-bridge.json` = F-M6-4 nguyên văn

- [ ] **Step 1: Viết test** trong `report-math.spec.ts`:
  - `section keys roll up to depth 2` — `sectionKey('3.2.1') === '3.2'`, `sectionKey('3') === '3'`, `sectionKey('Phụ lục A') === null`
  - `rolled-up citations count each message once` — tin A trích `3.2` và `3.2.1. Ví dụ`, tin B chỉ trích mục `Phụ lục` không số, tin C chỉ trích FAQ → sau `rollUpCitations` + `buildQuestionReport`: hàng `3.2` `questions 1`; `unsectioned.questions 2`
  - `sorts sections numerically` — mục `3.10`, `3.9`, `4`, `3.2.1` → thứ tự `3.2`, `3.9`, `3.10`, `4`
  - `maps question stats onto rows` — `QuestionReport` có `3.2 {questions 10, escalations 1, rated 6, wrong 1, wrongRate 1/6}`, `totals.declinedCode 7`, `codeAskers 5` → hàng `3.2` `questionCount 10`, `escalationCount 1`, `wrongFeedbackRate 0.166667`; `codeRequestCount 7`; `wrongRate null` → `wrongFeedbackRate null`
  - `code request count is hidden below five students` — `declinedCode 9` từ 4 sinh viên → `null`; từ 5 → 9; `declinedCode 0` → 0
  - `group sizes count people, not messages` — một sinh viên hỏi ba câu ở `3.2` → `askers 1`
  - `criteria join rows through specSections once` — C1 `specSections ['3.2', '3.2.1']` → xuất hiện một lần ở hàng `3.2` với `failRate`, `meanScore` bằng `criterionStats`
  - `rows exist with only questions or only criteria` — mục `2.2` chỉ có câu hỏi, `3.4` chỉ có tiêu chí → hai hàng; `title` từ `outlineTitles`, thiếu → `null`
- [ ] **Step 2: Viết test** `bridge.spec.ts` (HTTP; model M5 từ `buildClassFixture`, tin nhắn từ `buildBridgeMessages`; chép F-M6-4 vào `report-bridge.json`): `matches the browser contract` (cách so như Task 2); `forbids students and other lecturers, allows admins` như Task 2 (thân không có khoá `rows`); `?include=draft` đổi `failRate` khi có bài `draft`; `GET …/reports/questions` trên cùng dữ liệu trả đúng `buildQuestionReport` gọi trực tiếp trên dữ liệu đó (không đổi sau khi tách `loadQuestionInput`).
- [ ] **Step 3: Chạy** `cd backend && npx jest src/modules/report` → test mới FAIL, test M3d PASS.
- [ ] **Step 4: Viết code** theo Interfaces và R5–R7, R10.
- [ ] **Step 5: Chạy lại** → PASS (gồm test M3d); verify lane `backend` → sạch.
- [ ] **Step 6: Commit**: `git add -- backend/src/modules/report/bridge.spec.ts backend/test/fixtures/browser-contract/report-bridge.json backend/src/modules/report/question-report.ts backend/src/modules/report/report-math.ts backend/src/modules/report/report-math.spec.ts backend/src/modules/report/report-source.service.ts backend/src/modules/report/report.service.ts backend/src/modules/report/report.controller.ts backend/src/modules/report/report.module.ts backend/test/helpers/m6-fixtures.ts && git commit -m "feat(backend): join question statistics with criterion results by spec section" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/report/bridge.spec.ts backend/test/fixtures/browser-contract/report-bridge.json backend/src/modules/report/question-report.ts backend/src/modules/report/report-math.ts backend/src/modules/report/report-math.spec.ts backend/src/modules/report/report-source.service.ts backend/src/modules/report/report.service.ts backend/src/modules/report/report.controller.ts backend/src/modules/report/report.module.ts backend/test/helpers/m6-fixtures.ts`

---

## Self-review

1. **Spec coverage**: mục 11.5 (mỗi CĐR: số bài, mức trung bình, tỉ lệ đạt, phân bố; tiêu chí: tỉ lệ không đạt, lỗi lặp lại) → Task 1-2; mục 11.5 (bảng nối) → Task 3; mục 11.2 (CĐR môn) → R3; mục 11.2 (bài mới nhất) → R1; mục 11.3 (bài cả lớp dùng cho báo cáo) → P4 `include=draft`; mục 12.4 (yêu cầu xin code dạng tổng) → `codeRequestCount`, R10; mục 7.2 (quyền giảng viên) → quyền chung, Task 2-3. Nháp gợi ý ở M6d.
2. **Step scan:** test mang số cụ thể; R2 là phép tính duy nhất được ghi vì test và chữ ký không ngăn được lỗi số thực.
3. **Type consistency:** `ReportSubmission`, `ReportCriterion`, `criterionStats` dùng chung ở Task 1-3 và M6d Task 2; `ReportMessage`, `QuestionReport` là kiểu của M3d, không định nghĩa lại; thân route khớp F-M6-3, F-M6-4 từng khoá.
4. **Không lặp code mốc khác:** không bộ đếm câu hỏi riêng, không `effectiveScore` riêng, không mã `invalid_query`.
5. **Review Focus:** 8 dòng, mỗi dòng có test ở task sở hữu.
6. **Proportion:** ba task, không thân hàm viết sẵn.
