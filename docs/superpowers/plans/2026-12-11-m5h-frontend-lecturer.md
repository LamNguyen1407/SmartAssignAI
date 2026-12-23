# M5h: Giao diện giảng viên — khai báo, hàng đợi, duyệt và công bố (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Giảng viên làm được các việc sau trong dashboard:
- khai báo chuẩn đầu ra môn và chuẩn đầu ra đề (có gợi ý lấy từ đề);
- khai báo tiêu chí và nhóm test ẩn;
- xem hàng đợi bài nộp đánh giá;
- mở một bản đánh giá: xem bằng chứng, code có đánh số dòng, nhận xét AI; sửa, duyệt, công bố;
- tải bài của cả lớp lên.

**Architecture:**
- Client Component + TanStack Query + `axiosClient`, theo `.claude/skills/frontend-best-practices/SKILL.md`.
- Service và key factory tách theo domain.
- Dashboard dùng antd (`Table`, `Modal`, `Form`), giống trang môn học `frontend/src/app/(dashboard)/dashboard/course/page.tsx`.
- Logic đặt trong hàm thuần ở `src/lib/` để test bằng Vitest (M1g).
- Chỉ gọi các API có trong H4.

**Tech Stack:**
- Next.js 15, React 19, TanStack Query v5, antd, zod, react-toastify (`frontend/package.json`); SweetAlert2 cho các hộp xác nhận ở dashboard (như trang môn học).
- Vitest + Testing Library (M1g Task 1).
- `refetchInterval` nhận một hàm của `query` (https://tanstack.com/query/v5/docs/framework/react/reference/useQuery, v5).
- Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): mục 7.2, 8, 11.1, 11.3, 11.4. Hợp đồng H4, H6, F-M5-5: [hợp đồng M5](2026-12-11-m5-contracts.md). Quyết định D3, D7, D11, D20, D23, D26: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane `frontend`.** Chỉ tạo, sửa file dưới `frontend/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `ai/`, `backend/`; hợp đồng giữa lane chỉ ở [hợp đồng M5](2026-12-11-m5-contracts.md) và [fixture M5](2026-12-11-m5-fixtures.md). Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Quy ước:** skill `.claude/skills/frontend-best-practices/SKILL.md`: service + key factory + `queryOptions`; không `any`; mỗi màn đủ loading, error, empty, success; lỗi qua `getErrorMessage`, không hiện `message` thô của server. Trang người dùng dùng shadcn, dashboard dùng antd. Không thêm dependency hay component shadcn mới.
- **Test:** Vitest, mock ở biên service (`vi.mock`); fixture đọc bằng `readJsonFixture` (`frontend/src/test/fixtures.ts`).
- **Không điểm tổng** ở bất cứ đâu (D26).
- **Verify:** `cd frontend && npx tsc --noEmit && npm test && npm run build`.
- Plan đầu của lane. Màn hình dashboard dùng antd.
- `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx`, `lib/api-error.ts` có thể bị M3 sửa song song: thêm khối nhỏ, không sắp lại.

## Cần từ mốc trước

| Nguồn | Tên |
|---|---|
| M1g | `axiosClient` (default export của `frontend/src/config/axios.config.ts`); `ApiError`, `getErrorMessage`, `API_ERROR_MESSAGES` (`frontend/src/lib/api-error.ts`, test ở `api-error.test.ts`); `assignmentKeys`, `assignmentQueryOptions`, `specVersionsQueryOptions` (`frontend/src/services/assignment.keys.ts`); `assignment.service.ts`, `frontend/src/interface/assignment.interface.ts`; trang `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx`; `readJsonFixture` (`frontend/src/test/fixtures.ts`); Vitest (`npm test` = `vitest run`) |
| M1g | `consentKeys`, `llmConsentQueryOptions`, `getLlmConsent`, `giveLlmConsent`, `LlmConsent` (`frontend/src/services/consent.service.ts`) — dùng lại, không định nghĩa lại |
| M1 backend | `GET /course/:id` (`CourseController`); frontend chưa có hàm gọi route này |
| M4 (code) | `submission.interface.ts` (`SubmissionView`, `SubmissionListItem`, `CheckResult`), `submission.service.ts` (`fetchSubmission`, `submitSelfCheck`), `submission.keys.ts` (`submissionKeys`, `submissionQueryOptions`); `testGroup.{interface,service,keys}.ts`, `frontend/src/components/dashboard/self-check/{TestGroupTable,TestGroupFormModal}.tsx`, `test-group.test.tsx`; khối `C10 (M4)` của `API_ERROR_MESSAGES` |

## Review Focus

1. Lưu đúng lúc người khác vừa sửa bản đánh giá (409 `assessment_conflict`) → hiện thông báo tiếng Việt, tải lại bản mới, không mất chữ đang gõ ở tiêu chí người kia không đụng tới → test ở Task 5.
2. Mức đạt là `null` vì thiếu bằng chứng → hiện "Chưa đủ bằng chứng", không hiện 0% hay `NaN%` → test ở Task 1.
3. S5 hỏng hoặc bị bỏ, tiêu chí hay luật thiếu bằng chứng → màn duyệt và hộp công bố nói rõ, không để giảng viên công bố mà không biết; bài tải lên cả lớp → nút "Công bố" bị khoá và có lời giải thích; bài đã công bố → mọi ô sửa chỉ đọc → test ở Task 5.
4. Hàng đợi có bài đang chấm → tự làm mới mỗi 5 s, ngừng khi không còn bài `queued`/`running` → test ở Task 4.
5. Đăng xuất rồi đăng nhập tài khoản khác trên cùng tab → không còn dữ liệu đã cache của người trước → test ở Task 6.
6. Backend trả mã lỗi lạ → hiện thông báo chung, không lộ message thô; mã thuộc H6 → mỗi mã một câu tiếng Việt riêng → test ở Task 1.

## Cấu trúc file

| Path (dưới `frontend/src/`) | Trách nhiệm | Task |
|---|---|---|
| `interface/{assessment,criterion,outcome}.interface.ts`, `services/{assessment,criterion,outcome}.service.ts`, `services/assessment.keys.ts`, `lib/assessment.ts`, `lib/api-error.ts` | Kiểu H4, gọi API, key factory, định dạng, thông báo lỗi | 1 |
| `app/(dashboard)/dashboard/assignment/[id]/outcomes/page.tsx`, `components/dashboard/assessment/{CourseOutcomesForm,AssignmentOutcomesForm}.tsx`, `lib/outcomes.ts` | Chuẩn đầu ra | 2 |
| `app/(dashboard)/dashboard/assignment/[id]/criteria/page.tsx`, `components/dashboard/assessment/CriterionFormModal.tsx`, `lib/schemas/criterion.schema.ts`, `components/dashboard/self-check/{TestGroupTable,TestGroupFormModal}.tsx`, `services/testGroup.service.ts` | Tiêu chí, nhóm ẩn | 3 |
| `app/(dashboard)/dashboard/assignment/[id]/assessments/page.tsx`, `components/dashboard/assessment/BulkUploadModal.tsx`, `lib/queue.ts` | Hàng đợi, tải cả lớp | 4 |
| `app/(dashboard)/dashboard/assessment/[id]/page.tsx`, `components/dashboard/assessment/{CriterionReviewCard,EvidenceList,SuggestionsEditor,OutcomeTable}.tsx`, `components/assessment/CodeLines.tsx`, `lib/assessmentPatch.ts` | Màn duyệt | 5 |
| `components/Header.tsx`, `components/auth/LoginForm.tsx`, `components/dashboard/{DashboardLayout,dashboard-layout}.tsx` | Xoá cache khi đổi người dùng | 6 |

---

### Task 1: Kiểu, service, định dạng, thông báo lỗi

**Files:**
- Create: `frontend/src/interface/assessment.interface.ts`, `frontend/src/interface/criterion.interface.ts`, `frontend/src/interface/outcome.interface.ts`, `frontend/src/services/assessment.service.ts`, `frontend/src/services/assessment.keys.ts`, `frontend/src/services/criterion.service.ts`, `frontend/src/services/outcome.service.ts`, `frontend/src/lib/assessment.ts`, `frontend/src/lib/assessment.test.ts`, ba fixture `frontend/src/test/fixtures/browser-contract/{assessment-view-draft,submission-view-released,submission-list-assessment}.json` (script)
- Modify: `frontend/src/lib/api-error.ts`, `frontend/src/lib/api-error.test.ts`, `frontend/src/interface/submission.interface.ts`, `frontend/src/services/submission.service.ts`, `frontend/src/services/submission.keys.ts`

**Interfaces:**
- Consumes: H4; `axiosClient`; `getErrorMessage`, `API_ERROR_MESSAGES` (M1g)
- Produces (Task 2–5 và m5i dùng):
  - **Kiểu TS**, đặt tên đúng như H4: `CourseOutcome`, `AssignmentOutcome`, `AssignmentOutcomesView`, `CriterionInput`, `CriterionView`, `StaticRule`, `EvidenceRef`, `SubmissionView`, `SubmissionListItem`, `AssessmentView`, `AssessmentCriterionView`, `AssessmentPatch`, `StudentReport`, `StudentEvidence`, `BulkUploadResult`, `OutcomeRow`. Field M5 của `SubmissionView`/`SubmissionListItem` thêm vào `submission.interface.ts` có sẵn dạng tuỳ chọn (view `self_check` không có các khoá này); `CheckResult` không đổi. Case của nhóm ẩn có `exitCode`, `durationMs` là `null`, nên `AssessmentView.evidence` dùng kiểu riêng.
  - **Key factory:** `outcomeKeys`, `criterionKeys`, `assessmentKeys` (`detail(id)`); `submissionKeys` thêm `assessmentList(assignmentId, filters)` = `[...submissionKeys.list(assignmentId), "assessment", "lecturer", filters]`, `myAssessments(assignmentId)` = `[...submissionKeys.list(assignmentId), "assessment", "mine"]` và `file(viewer: "lecturer" | "student", id, index)`: dữ liệu hai vai trò không bao giờ chung khoá, vì backend trả nội dung khác nhau cho cùng một URL (D57). Huỷ cache `submissionKeys.list(assignmentId)` làm mới cả hai chế độ, mỗi key có `queryOptions` tương ứng. `consentKeys` đã có ở M1g, không thêm.
  - **Service:**
    - Chuẩn đầu ra: `fetchCourse(courseId)` (`GET /course/:id`), `updateCourseOutcomes(courseId, {outcomes, revision})`; `fetchAssignmentOutcomes(assignmentId)` (`GET /assignments/:id/outcomes`), `putAssignmentOutcomes(assignmentId, {outcomes, outcomeThreshold, revision})` (`PUT /assignments/:id/outcomes`, D46).
    - Tiêu chí: `fetchCriteria`, `createCriterion`, `updateCriterion(id, {…, revision})`, `deleteCriterion`.
    - Bài nộp: `fetchAssessmentSubmissions(assignmentId, {source, latestOnly, limit})`, `fetchMyAssessments(assignmentId)` (`mode=assessment&mine=true`), `fetchSubmission(id)` (có sẵn), `fetchSubmissionFile(id, index)`.
    - Bản đánh giá: `fetchAssessment(id)`, `patchAssessment(id, patch)`, `reviewAssessment(id, revision)`, `releaseAssessment(id, revision)`, `withdrawAssessment(id, revision)`.
    - Tải cả lớp: `uploadClassZip(assignmentId, file, llmReviewAllowed)`.
    - `submitForAssessment(assignmentId, files): Promise<SubmissionView>`; bài dùng lại nhận ra bằng `view.reused`. Hai hàm của bài nộp nằm trong `submission.service.ts` có sẵn.
  - **Hàm định dạng:**
    - `formatAttainment(value: number | null): string`: `null` → `"Chưa đủ bằng chứng"`; số → phần trăm làm tròn (`0.8` → `"80%"`, `2/3` → `"67%"`).
    - `isPending(status: string): boolean`: đúng khi status là `queued` hoặc `running`.
    - `assessmentStatusLabel(s)`: `draft` → "Bản nháp", `reviewed` → "Đã duyệt", `released` → "Đã công bố", `pending` → "Đã nhận".
    - `reviewReasonText(reason)`: `not_allowed` → "Bài này không được phép gửi cho mô hình ngôn ngữ", `disabled` → "Bước đọc code đang tắt", `no_targets` → "Không có tiêu chí nào cần đọc code", `invalid_output` → "Mô hình trả kết quả sai định dạng", `provider_unavailable` → "Nhà cung cấp mô hình không phản hồi", `interrupted` → "Tiến trình chấm bị ngắt nhiều lần"; giá trị khác → "Không rõ lý do".
  - **Thông báo lỗi:**
    - `API_ERROR_MESSAGES` thêm khối `H6 (M5)` ở cuối, một câu tiếng Việt cho mỗi mã. Ví dụ `assessment_conflict` → "Bản đánh giá vừa được người khác sửa, trang đã tải lại bản mới"; `assessment_in_progress` → "Bài nộp trước còn đang được xử lý. Hãy thử lại sau ít phút."; `assessment_limit_reached` → "Bạn đã dùng hết số lần nộp đánh giá của bài tập lớn này. Cần nộp thêm thì liên hệ giảng viên.".
    - `getErrorMessage` nối thêm danh sách `codes` khi mã là `outcome_in_use` (đọc `codes` từ `err.response.data` như đang đọc `code`).
    - Mã lạ vẫn đi theo nhánh HTTP của M1g. 413 không có mã (D32) khi tải cả lớp: `BulkUploadModal` tự nêu "Tệp zip tối đa 20 MB", vì câu theo status của M1 nói về 10 MB của tệp đề.

- [ ] **Step 1: Tạo ba fixture của lane** bằng script ở [fixture M5](2026-12-11-m5-fixtures.md) mục "Tạo file", đối số `frontend`.
- [ ] **Step 2: Viết `assessment.test.ts`**
  - `formatAttainment`: `null`, `0.8`, `2/3`, `0` → `"0%"` (Review Focus 2).
  - `isPending`, các nhãn trạng thái, `reviewReasonText` cho sáu lý do và một giá trị lạ.
  - `submissionKeys.assessmentList(...)` và `myAssessments(...)` khác nhau; `file("lecturer", …)` khác `file("student", …)`.
  - F-M5-5 được gán vào kiểu `AssessmentView` và có `criteria[0].effectiveScore`. Kiểm này cho thấy kiểu TS khớp hợp đồng.
- [ ] **Step 3: Thêm vào `api-error.test.ts`**
  - `it.each` qua mọi mã H6 → kết quả khác câu chung và không chứa mã tiếng Anh.
  - `outcome_in_use` với `codes: ["L.O.2"]` → kết quả có `"L.O.2"`.
  - Mã lạ `"weird"` với `message: "raw server text"` → kết quả không chứa `"raw server text"` (Review Focus 6).
- [ ] **Step 4: Chạy `cd frontend && npm test -- src/lib`** — Expected: FAIL
- [ ] **Step 5: Viết kiểu, service, key, `assessment.ts`; sửa `api-error.ts`, `submission.*`**
- [ ] **Step 6: Chạy lại** — Expected: PASS; `npx tsc --noEmit` sạch
- [ ] **Step 7: Commit**

```bash
git add -- frontend/src/interface/assessment.interface.ts frontend/src/interface/criterion.interface.ts frontend/src/interface/outcome.interface.ts frontend/src/services/assessment.service.ts frontend/src/services/assessment.keys.ts frontend/src/services/criterion.service.ts frontend/src/services/outcome.service.ts frontend/src/lib/assessment.ts frontend/src/lib/assessment.test.ts frontend/src/test/fixtures/browser-contract/assessment-view-draft.json frontend/src/test/fixtures/browser-contract/submission-view-released.json frontend/src/test/fixtures/browser-contract/submission-list-assessment.json frontend/src/interface/submission.interface.ts frontend/src/services/submission.service.ts frontend/src/services/submission.keys.ts frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts && git commit -m "feat(frontend): add assessment types, services and error messages" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/interface/assessment.interface.ts frontend/src/interface/criterion.interface.ts frontend/src/interface/outcome.interface.ts frontend/src/services/assessment.service.ts frontend/src/services/assessment.keys.ts frontend/src/services/criterion.service.ts frontend/src/services/outcome.service.ts frontend/src/lib/assessment.ts frontend/src/lib/assessment.test.ts frontend/src/test/fixtures/browser-contract/assessment-view-draft.json frontend/src/test/fixtures/browser-contract/submission-view-released.json frontend/src/test/fixtures/browser-contract/submission-list-assessment.json frontend/src/interface/submission.interface.ts frontend/src/services/submission.service.ts frontend/src/services/submission.keys.ts frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts
```

### Task 2: Màn chuẩn đầu ra

**Files:**
- Create: `frontend/src/app/(dashboard)/dashboard/assignment/[id]/outcomes/page.tsx`, `frontend/src/components/dashboard/assessment/CourseOutcomesForm.tsx`, `frontend/src/components/dashboard/assessment/AssignmentOutcomesForm.tsx`, `frontend/src/lib/outcomes.ts`, `frontend/src/lib/outcomes.test.ts`, `frontend/src/components/dashboard/assessment/AssignmentOutcomesForm.test.tsx`
- Modify: `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx`. Thêm ba liên kết: "Chuẩn đầu ra", "Tiêu chí", "Bài nộp đánh giá".

**Interfaces:**
- Consumes: Task 1 (`fetchAssignmentOutcomes` trả `AssignmentOutcomesView` có `suggestedOutcomes`, `putAssignmentOutcomes`, `fetchCourse`); `assignmentQueryOptions` (M1g, để lấy `courseId`). Không đọc gợi ý từ `SpecVersionView` (D46).
- Produces:
  - `mergeSuggestedOutcomes(current: AssignmentOutcome[], suggested: {code: string; description: string}[]): AssignmentOutcome[]`
    - Thêm những gợi ý chưa có mã trong `current`; so mã sau khi `normalize("NFC")`.
    - Mục mới có `courseOutcomeCodes: []`.
    - Giữ nguyên mọi mục đã có.
  - Trang gồm hai thẻ antd `Card`:
    - **Thẻ 1, chuẩn đầu ra môn:** `Form.List` gồm mã + mô tả, nút "Lưu" gọi `PUT /course/:id/outcomes`.
    - **Thẻ 2, chuẩn đầu ra đề:**
      - `Form.List` gồm mã, mô tả, và `Select mode="multiple"` chọn mã chuẩn đầu ra môn.
      - `InputNumber` cho ngưỡng: 0–1, bước 0.05, mặc định hiển thị 0.6.
      - Nút "Dùng gợi ý từ đề" (ẩn khi `suggestedOutcomes` rỗng) gọi `mergeSuggestedOutcomes` để đưa gợi ý vào form; không tự lưu.
    - Gửi `revision` lúc mở form (`Course.outcomesRevision ?? 0`, `AssignmentOutcomesView.revision`). 409 `edit_conflict` → báo "Người khác vừa sửa mục này. Chép lại phần bạn đang gõ rồi tải bản mới." kèm nút "Tải bản mới"; không tự xoá chữ trong form, không tự gửi lại (D52).
    - Lỗi 409 `outcome_in_use` hiện mã đang được dùng bằng toast.

- [ ] **Step 1: Viết `outcomes.test.ts`**
  - Gợi ý `[CĐR1, CĐR2]`, form đã có `CĐR1` (dạng NFD) với mô tả khác → kết quả 2 mục, `CĐR1` giữ mô tả cũ.
  - Gợi ý rỗng → kết quả giữ nguyên.
  - `AssignmentOutcomesForm.test.tsx`: lưu gửi đúng `revision`; service ném 409 `edit_conflict` → câu báo hiện, chữ đang gõ còn nguyên, service chỉ được gọi một lần.
- [ ] **Step 2: Chạy `cd frontend && npm test -- src/lib/outcomes src/components/dashboard/assessment/AssignmentOutcomesForm`** — Expected: FAIL
- [ ] **Step 3: Viết `outcomes.ts`, hai form, trang; thêm liên kết**
- [ ] **Step 4: Chạy `npm test`, `npx tsc --noEmit`** — Expected: PASS
- [ ] **Step 5: Commit** (path có ngoặc `(` `[` nên giữ trong nháy đơn)

```bash
git add -- 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/outcomes/page.tsx' 'frontend/src/components/dashboard/assessment/CourseOutcomesForm.tsx' 'frontend/src/components/dashboard/assessment/AssignmentOutcomesForm.tsx' 'frontend/src/lib/outcomes.ts' 'frontend/src/lib/outcomes.test.ts' 'frontend/src/components/dashboard/assessment/AssignmentOutcomesForm.test.tsx' 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx' && git commit -m "feat(frontend): let lecturers declare course and assignment outcomes" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/outcomes/page.tsx' 'frontend/src/components/dashboard/assessment/CourseOutcomesForm.tsx' 'frontend/src/components/dashboard/assessment/AssignmentOutcomesForm.tsx' 'frontend/src/lib/outcomes.ts' 'frontend/src/lib/outcomes.test.ts' 'frontend/src/components/dashboard/assessment/AssignmentOutcomesForm.test.tsx' 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx'
```

### Task 3: Màn tiêu chí và nhóm test ẩn

**Files:**
- Create: `frontend/src/app/(dashboard)/dashboard/assignment/[id]/criteria/page.tsx`, `frontend/src/components/dashboard/assessment/CriterionFormModal.tsx`, `frontend/src/lib/schemas/criterion.schema.ts`, `frontend/src/lib/schemas/criterion.schema.test.ts`
- Modify: `frontend/src/components/dashboard/self-check/{TestGroupFormModal,TestGroupTable}.tsx`, `frontend/src/components/dashboard/self-check/test-group.test.tsx`, `frontend/src/services/testGroup.service.ts`. Form **tạo** nhóm có lựa chọn "Công khai"/"Ẩn" (mặc định công khai); form sửa không có, vì API không nhận (m5e Task 5). Bảng có thẻ "Ẩn, sinh viên không thấy". Câu `visibility_not_supported` trong `API_ERROR_MESSAGES` giữ nguyên.

**Interfaces:**
- Consumes: Task 1; danh sách nhóm test (m4f); `fetchAssignmentOutcomes` (Task 1; mã chuẩn đầu ra để chọn)
- Produces:
  - `criterionFormSchema` (zod). Các trường form:
    - `code`, `title`, `description`, `evidence`;
    - `levels: [string, string, string, string]`, chỉ cho `review`;
    - `outcomeCodes`, ít nhất 1 mã;
    - `groups`, chỉ cho `tests`, ít nhất 1 nhóm;
    - `rules`, chỉ cho `static`: ba ô chọn `sanitizer_clean`, `cppcheck_no_errors`, `max_cyclomatic` (kèm `max` 1..100), chọn ít nhất 1 luật;
    - `specSections`: chuỗi phân cách bằng dấu phẩy, mỗi mục khớp `^\d+(\.\d+)*$`;
    - `weight`: lớn hơn 0, tối đa 100, mặc định 1;
    - `threshold`: 0..1, mặc định 0.5.

    Các ràng buộc phụ thuộc `evidence` kiểm trong `superRefine`.
  - `toCriterionInput(values: z.infer<typeof criterionFormSchema>): CriterionInput`:
    - `review` → `config: {}`;
    - `tests` → `config: {groups}`, `levels: []`;
    - `static` → `config: {rules}`, `levels: []`.
  - Trang:
    - antd `Table` với các cột mã, tên, loại, chuẩn đầu ra, trọng số, ngưỡng, mục đề.
    - `Modal` tạo/sửa; khi sửa thì `code` chỉ đọc, gửi `revision` lúc mở; 409 `edit_conflict` xử lý như Task 2.
    - Trước khi gửi, kiểm bằng `criterionFormSchema.safeParse`; lỗi đổ vào `form.setFields`.
    - Xoá phải qua hộp xác nhận SweetAlert2.

- [ ] **Step 1: Viết `criterion.schema.test.ts`**
  - `review` thiếu một mức → lỗi ở `levels`.
  - `tests` không có nhóm → lỗi ở `groups`.
  - `static` không chọn luật nào → lỗi ở `rules`.
  - `max_cyclomatic` bằng 0 → lỗi.
  - `specSections: "3.2, 4"` → `["3.2", "4"]`.
  - `toCriterionInput` với `static` → `config` là `{rules: [{kind: "cppcheck_no_errors"}, {kind: "max_cyclomatic", max: 10}]}` và `levels: []`.
  - `test-group.test.tsx`: chọn "Ẩn" → `createTestGroup` gửi `visibility: "hidden"`; không chọn gì → gửi `"public"`. Hai ca cũ khẳng định "never a visibility" đổi có chủ đích.
- [ ] **Step 2: Chạy `cd frontend && npm test -- src/lib/schemas src/components/dashboard/self-check`** — Expected: FAIL
- [ ] **Step 3: Viết schema, modal, trang; sửa UI nhóm test**
- [ ] **Step 4: Chạy `npm test`, `npx tsc --noEmit`** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/criteria/page.tsx' 'frontend/src/components/dashboard/assessment/CriterionFormModal.tsx' 'frontend/src/lib/schemas/criterion.schema.ts' 'frontend/src/lib/schemas/criterion.schema.test.ts' frontend/src/components/dashboard/self-check/TestGroupFormModal.tsx frontend/src/components/dashboard/self-check/TestGroupTable.tsx frontend/src/components/dashboard/self-check/test-group.test.tsx frontend/src/services/testGroup.service.ts && git commit -m "feat(frontend): add criteria management and hidden test groups" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/criteria/page.tsx' 'frontend/src/components/dashboard/assessment/CriterionFormModal.tsx' 'frontend/src/lib/schemas/criterion.schema.ts' 'frontend/src/lib/schemas/criterion.schema.test.ts' frontend/src/components/dashboard/self-check/TestGroupFormModal.tsx frontend/src/components/dashboard/self-check/TestGroupTable.tsx frontend/src/components/dashboard/self-check/test-group.test.tsx frontend/src/services/testGroup.service.ts
```

### Task 4: Hàng đợi bài nộp đánh giá và tải cả lớp

**Files:**
- Create: `frontend/src/app/(dashboard)/dashboard/assignment/[id]/assessments/page.tsx`, `frontend/src/components/dashboard/assessment/BulkUploadModal.tsx`, `frontend/src/lib/queue.ts`, `frontend/src/lib/queue.test.ts`, `frontend/src/components/dashboard/assessment/BulkUploadModal.test.tsx`

**Interfaces:**
- Consumes: Task 1
- Produces:
  - `queueRefetchInterval(items: SubmissionListItem[] | undefined): number | false`: trả `5000` khi có mục `isPending(status)`, ngược lại `false`. Dùng qua `refetchInterval: (query) => queueRefetchInterval(query.state.data)`.
  - **Trang hàng đợi:**
    - Bộ lọc `source` (tất cả / sinh viên / cả lớp) và ô "Chỉ bài được tính" (`latestOnly`), lưu trong URL `searchParams`.
    - antd `Table` với các cột:
      - tên (`studentLabel`), nguồn, thời điểm;
      - "Bài được tính" (`isLatest`);
      - trạng thái chấm (`status` + `stage`), trạng thái duyệt;
      - mức đạt của từng chuẩn đầu ra (`formatAttainment`, màu theo `met`).
    - Dòng có `assessmentId` dẫn tới `/dashboard/assessment/<id>`.
  - **`BulkUploadModal`**:
    - antd `Upload` nhận một file `.zip`; `beforeUpload` trả `false`, file gửi bằng `uploadClassZip`.
    - `Checkbox` "Tôi xác nhận có quyền cho mô hình ngôn ngữ đọc các bài này", mặc định không chọn. Kèm câu giải thích: nếu không chọn thì chỉ chạy kiểm tra quy định, biên dịch, test và phân tích tĩnh (spec mục 11.3).
    - Kết quả hiện số bài tạo mới, số bài dùng lại, và bảng các thư mục bị bỏ kèm lý do bằng tiếng Việt (gồm `label_too_long` → "Tên thư mục dài quá 100 ký tự").
    - Lỗi 5xx hoặc mất mạng giữa chừng → "Tải lên bị gián đoạn, một số bài có thể đã được tạo. Tải lại cùng tệp để tiếp tục, bài đã có sẽ không tạo lại." Tệp đã chọn vẫn giữ trong hộp.

- [ ] **Step 1: Viết `queue.test.ts`**
  - Có một mục `running` → `5000`.
  - Mọi mục `done` hoặc `failed` → `false`.
  - `undefined` → `false` (Review Focus 4).
  - `BulkUploadModal.test.tsx`: không tick → `uploadClassZip(id, file, false)`; tick → `true`; kết quả có một thư mục bị bỏ → hiện tên thư mục và lý do tiếng Việt; 413 → "Tệp zip tối đa 20 MB"; 500 → câu "Tải lại cùng tệp để tiếp tục", tệp còn được chọn.
  - F-M5-7 qua hàm dựng dòng của bảng → tên "Sinh Viên Mẫu", "Bản nháp", `CĐR1` "83%".
- [ ] **Step 2: Chạy `cd frontend && npm test -- src/lib/queue src/components/dashboard/assessment`** — Expected: FAIL
- [ ] **Step 3: Viết `queue.ts`, trang, modal**
- [ ] **Step 4: Chạy `npm test`, `npx tsc --noEmit`** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/assessments/page.tsx' 'frontend/src/components/dashboard/assessment/BulkUploadModal.tsx' 'frontend/src/lib/queue.ts' 'frontend/src/lib/queue.test.ts' 'frontend/src/components/dashboard/assessment/BulkUploadModal.test.tsx' && git commit -m "feat(frontend): add the lecturer assessment queue and class upload" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/assessments/page.tsx' 'frontend/src/components/dashboard/assessment/BulkUploadModal.tsx' 'frontend/src/lib/queue.ts' 'frontend/src/lib/queue.test.ts' 'frontend/src/components/dashboard/assessment/BulkUploadModal.test.tsx'
```

### Task 5: Màn duyệt và công bố

**Files:**
- Create: `frontend/src/app/(dashboard)/dashboard/assessment/[id]/page.tsx`, `frontend/src/components/dashboard/assessment/CriterionReviewCard.tsx`, `frontend/src/components/dashboard/assessment/EvidenceList.tsx`, `frontend/src/components/dashboard/assessment/SuggestionsEditor.tsx`, `frontend/src/components/dashboard/assessment/OutcomeTable.tsx`, `frontend/src/components/assessment/CodeLines.tsx`, `frontend/src/lib/assessmentPatch.ts`, `frontend/src/lib/assessmentPatch.test.ts`, `frontend/src/components/dashboard/assessment/AssessmentReviewPanel.tsx`, `frontend/src/components/dashboard/assessment/AssessmentReviewPanel.test.tsx`

**Interfaces:**
- Consumes: Task 1; F-M5-5
- Produces:
  - `interface CriterionDraft { lecturerScore: number | null; lecturerLevel: 0 | 1 | 2 | 3 | null; lecturerComment: string | null; aiCommentFlag: 'wrong' | null }`
  - `buildAssessmentPatch(view: AssessmentView, drafts: Record<string, CriterionDraft>, suggestionDrafts: Record<number, {lecturerText: string | null; hidden: boolean}>): AssessmentPatch | null`
    - Chỉ gửi field khác với bản đang có, kèm `revision`.
    - Tiêu chí `review` chỉ gửi `lecturerLevel`; tiêu chí loại khác chỉ gửi `lecturerScore`.
    - Không có gì thay đổi thì trả `null`.
  - `mergeDraftsAfterReload(opened: AssessmentView, reloaded: AssessmentView, drafts: Record<string, CriterionDraft>): Record<string, CriterionDraft>`
    - Dùng sau khi nhận 409 `assessment_conflict`.
    - Giữ bản nháp của tiêu chí có giá trị server không đổi giữa `opened` và `reloaded`.
    - Bỏ bản nháp của tiêu chí mà người khác đã sửa.
  - `reviewActions(view: AssessmentView): {canEdit: boolean; canReview: boolean; canRelease: boolean; canWithdraw: boolean; releaseHint: string | null}`; `canWithdraw` đúng chỉ khi `released`.
  - `missingEvidence(view: AssessmentView): {code: string; title: string; details: string[]}[]`: tiêu chí có `effectiveScore === null`, và tiêu chí `static` chưa được giảng viên sửa mà có luật `ok === null` (`details` là nhãn luật + `detail`).

    | Trạng thái | canEdit | canReview | canRelease | releaseHint |
    |---|---|---|---|---|
    | `released` | false | false | false | null |
    | `draft` | true | true | false | "Cần đánh dấu đã duyệt trước" |
    | `reviewed`, `source === 'student'` | true | false | true | null |
    | `reviewed`, `source === 'bulk'` | true | false | false | "Bài tải lên cả lớp chỉ dùng cho báo cáo lớp" |

  - `CodeLines` (HTML + Tailwind, m5i dùng chung):
    - props `{content: string; highlight: number[]; focusLine?: number}`;
    - số dòng ở cột trái, dòng được trích có nền tô;
    - `scrollIntoView` tới `focusLine`.
  - Trang duyệt:
    - **Đầu trang:** tên, nguồn, trạng thái, nút "Đánh dấu đã duyệt" và "Công bố".
    - **`OutcomeTable`:** chuẩn đầu ra cấp đề và cấp môn, mức đạt, đạt/chưa đạt.
    - **Cảnh báo đầu trang:** `review.status` là `failed` → `Alert` "Mô hình không đọc được bài này: <lý do>. Các tiêu chí đọc code chưa có điểm."; `skipped` → `Alert` thông tin cùng cách; `droppedComments > 0` → "<n> nhận xét của AI bị loại vì trích dẫn sai".
    - **Mỗi `CriterionReviewCard`:**
      - tiêu chí thuộc `missingEvidence` → nhãn "Chưa đủ bằng chứng" kèm từng `detail`; với tiêu chí `static` ghi thêm "Luật chưa đánh giá được đang tính là không đạt";
      - bằng chứng (`EvidenceList`):
        - nhóm test `a/b`; với nhóm ẩn thì mở được danh sách tên case + verdict (D3);
        - luật static đạt/không kèm chi tiết; `evidence.tests.memory.skippedReason == "evidence_untrusted"` → cảnh báo "Bài có mã can thiệp vào công cụ kiểm bộ nhớ, cần xem code";
        - trích dẫn code, bấm vào thì mở file trong `CodeLines`;
      - điểm AI và nhận xét AI;
      - ô sửa: `InputNumber` 0–1, hoặc `Select` 4 mức theo `levels`;
      - ô nhận xét và ô "Nhận xét AI sai".
    - **`SuggestionsEditor`:** sửa chữ hoặc ẩn từng gợi ý.
    - **Nút "Lưu":** gọi `patchAssessment` với kết quả của `buildAssessmentPatch`.
    - **Theo `reviewActions`:** nút và ô bị `disabled`, kèm `Tooltip` hiện `releaseHint`.
    - **"Công bố":** phải qua hộp xác nhận SweetAlert2, nêu rõ "Sinh viên sẽ thấy báo cáo. Muốn sửa sau đó thì phải rút lại.". `missingEvidence` khác rỗng → hộp liệt kê từng tiêu chí dưới câu "Các tiêu chí sau chưa đủ bằng chứng:"; vẫn cho công bố.
    - **"Rút lại công bố"** (chỉ hiện khi `canWithdraw`): hộp xác nhận "Sinh viên sẽ không còn thấy báo cáo cho tới khi bạn công bố lại.", gọi `withdrawAssessment`. Khi `releases` khác rỗng, trang có danh sách "Các lần công bố": số thứ tự, thời điểm công bố, thời điểm rút lại.
    - Còn chỗ sửa chưa lưu thì "Đánh dấu đã duyệt" và "Công bố" bị khoá, gợi ý "Lưu thay đổi trước". Lưu ở trạng thái `reviewed` đưa bản về nháp (H4): hiện câu "Bản đánh giá trở về nháp, cần duyệt lại".
    - `review`, `release`, `withdraw`, `patch` đều gửi `revision` đang có; 409 `assessment_conflict` → tải lại, `mergeDraftsAfterReload`.
    - Nhận xét AI, code, output hiện bằng nút chữ thuần của React; không `dangerouslySetInnerHTML`, không render markdown từ nội dung này.
    - Trang chỉ lấy dữ liệu và bọc `AssessmentReviewPanel` (nhận `view`), để test không cần router.
    - **Nhãn nút** "Lưu", "Đánh dấu đã duyệt", "Công bố", "Rút lại công bố" phải đúng chữ vì E2E ở m5j dùng chúng.

- [ ] **Step 1: Viết `assessmentPatch.test.ts`**
  - **`buildAssessmentPatch`:**
    - Không có thay đổi → `null`.
    - Đổi `lecturerScore` của `T1` → patch chỉ có `T1` và có `revision`.
    - `R1` chọn mức 3 → `{code: "R1", lecturerLevel: 3}`, không có `lecturerScore`.
    - Ẩn gợi ý 0 → `suggestions: [{index: 0, hidden: true}]`.
  - **`mergeDraftsAfterReload`** (Review Focus 1): server đổi `T1` → bỏ nháp `T1`, giữ nháp `S1`.
  - **`reviewActions`** (Review Focus 3): đủ bốn trường hợp `draft`, `reviewed`, `reviewed` + `bulk`, `released`. Dữ liệu dựng từ F-M5-5.
  - **`AssessmentReviewPanel.test.tsx`:** đổi mức `R1` rồi bấm "Lưu" → `patchAssessment(id, {revision: 0, criteria: [{code: "R1", lecturerLevel: 3}]})`; service ném 409 `assessment_conflict` → câu tiếng Việt hiện, chữ đang gõ ở `S1` còn; `source: "bulk"` đã duyệt → "Công bố" `disabled`; `released` → mọi ô `disabled`, có "Rút lại công bố", bấm rồi xác nhận gọi `withdrawAssessment(id, revision)`;
  - **Thiếu bằng chứng** (Review Focus 3; ba ca trong cùng file): `review {status: "failed", reason: "provider_unavailable", droppedComments: 2}` → thấy lý do tiếng Việt và số nhận xét bị loại, không thấy chữ `provider_unavailable`; `R1` có `score`, `effectiveScore` `null` → "Chưa đủ bằng chứng", không "0%"; `S1` có luật `ok: null`, `detail: "cppcheck không đọc được bài"` → nhãn và `detail` hiện, và hộp công bố liệt kê cả `R1` lẫn `S1`.
  - **An toàn khi hiển thị:** nhận xét AI chứa `<img src=x onerror=…>` → hiện nguyên văn, không có thẻ `img`.
- [ ] **Step 2: Chạy `cd frontend && npm test -- src/lib/assessmentPatch src/components/dashboard/assessment`** — Expected: FAIL
- [ ] **Step 3: Viết hàm thuần, component, trang**
- [ ] **Step 4: Chạy verify của Global Constraints** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- 'frontend/src/app/(dashboard)/dashboard/assessment/[id]/page.tsx' 'frontend/src/components/dashboard/assessment/CriterionReviewCard.tsx' 'frontend/src/components/dashboard/assessment/EvidenceList.tsx' 'frontend/src/components/dashboard/assessment/SuggestionsEditor.tsx' 'frontend/src/components/dashboard/assessment/OutcomeTable.tsx' 'frontend/src/components/assessment/CodeLines.tsx' 'frontend/src/lib/assessmentPatch.ts' 'frontend/src/lib/assessmentPatch.test.ts' 'frontend/src/components/dashboard/assessment/AssessmentReviewPanel.tsx' 'frontend/src/components/dashboard/assessment/AssessmentReviewPanel.test.tsx' && git commit -m "feat(frontend): add the assessment review and release screen" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- 'frontend/src/app/(dashboard)/dashboard/assessment/[id]/page.tsx' 'frontend/src/components/dashboard/assessment/CriterionReviewCard.tsx' 'frontend/src/components/dashboard/assessment/EvidenceList.tsx' 'frontend/src/components/dashboard/assessment/SuggestionsEditor.tsx' 'frontend/src/components/dashboard/assessment/OutcomeTable.tsx' 'frontend/src/components/assessment/CodeLines.tsx' 'frontend/src/lib/assessmentPatch.ts' 'frontend/src/lib/assessmentPatch.test.ts' 'frontend/src/components/dashboard/assessment/AssessmentReviewPanel.tsx' 'frontend/src/components/dashboard/assessment/AssessmentReviewPanel.test.tsx'
```

### Task 6: Xoá cache khi đổi người dùng

**Files:**
- Modify: `frontend/src/components/Header.tsx`, `frontend/src/components/dashboard/DashboardLayout.tsx`, `frontend/src/components/dashboard/dashboard-layout.tsx`, `frontend/src/components/auth/LoginForm.tsx`
- Create: `frontend/src/components/session-cache.test.tsx`

**Interfaces:**
- Consumes: `LogoutUser`, `LoginUser` (`frontend/src/services/auth.service.ts`); `useQueryClient`. `QueryClient` duy nhất nằm ở `frontend/src/providers/ReactQueryProvider.tsx` và sống qua các lần chuyển trang, nên hiện giờ dữ liệu của người trước còn lại sau khi đăng xuất.
- Produces (D57): gọi `queryClient.clear()` ngay sau khi `LogoutUser()` thành công, trước `router.push("/login")`, ở cả ba chỗ đăng xuất; và ngay khi `LoginUser` thành công, trước khi chuyển trang (phiên hết hạn thì không đi qua nút đăng xuất). Đăng xuất thất bại thì giữ cache. Trước khi sửa, `grep -rn "LogoutUser\|LoginUser" frontend/src` để chắc không còn chỗ thứ năm.

- [ ] **Step 1: Viết `session-cache.test.tsx`** (Review Focus 5): `QueryClient` có sẵn `submissionKeys.detail("x")` và `submissionKeys.assessmentList("a", {})`; `vi.mock` service và router
  - `Header`: đăng xuất thành công → `getQueryData` của cả hai key là `undefined`; service ném lỗi → dữ liệu còn.
  - `DashboardLayout`: đăng xuất thành công → cache rỗng.
  - `LoginForm`: đăng nhập thành công → cache rỗng trước khi `router.push` được gọi.
- [ ] **Step 2: Chạy `cd frontend && npm test -- src/components/session-cache`** — Expected: FAIL (dữ liệu còn)
- [ ] **Step 3: Sửa bốn file**
- [ ] **Step 4: Chạy verify của Global Constraints** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- frontend/src/components/Header.tsx frontend/src/components/dashboard/DashboardLayout.tsx frontend/src/components/dashboard/dashboard-layout.tsx frontend/src/components/auth/LoginForm.tsx frontend/src/components/session-cache.test.tsx && git commit -m "fix(frontend): drop cached queries when the user changes" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/Header.tsx frontend/src/components/dashboard/DashboardLayout.tsx frontend/src/components/dashboard/dashboard-layout.tsx frontend/src/components/auth/LoginForm.tsx frontend/src/components/session-cache.test.tsx
```

---

## Self-review

- **Phủ spec:**

  | Spec | Nội dung | Ở đâu |
  |---|---|---|
  | mục 7.2 | giảng viên khai báo tiêu chí, test ẩn | Task 2–3 |
  | mục 8 | gợi ý khi xem trước đề | Task 2 |
  | mục 11.3 | tải cả lớp, xác nhận quyền, không công bố | Task 4–5 |
  | mục 11.4 | thấy bằng chứng và nhận xét AI; sửa; `reviewed` → `released`; giữ giá trị AI | Task 5, gửi riêng các field `lecturer*` |

  Báo cáo lớp để M6.
- **Bốn trạng thái:** mỗi trang có loading (`Skeleton`/`Spin`), lỗi có nút thử lại, trạng thái rỗng, và trạng thái có dữ liệu. Kiểm bằng mắt ở runbook m5j.
- **Tên dùng ở m5i:** `CodeLines`, `formatAttainment`, `assessmentStatusLabel`, `submitForAssessment`, `fetchSubmission`, `fetchSubmissionFile`, `StudentReport` (đồng ý: `consentKeys`, `getLlmConsent`, `giveLlmConsent` của M1g).
