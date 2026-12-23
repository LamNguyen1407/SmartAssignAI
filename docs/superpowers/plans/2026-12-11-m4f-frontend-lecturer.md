# M4f Frontend: dashboard cấu hình tự kiểm tra và số job — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Giảng viên của bài khai báo lệnh biên dịch, tệp phải nộp, quy định, bộ khởi đầu và các nhóm test công khai ngay trên trang chi tiết bài tập lớn; admin thấy số job theo loại và trạng thái ở `/dashboard`.

**Architecture:** Ba thẻ mới trong `/dashboard/assignment/[id]`, chỉ hiện khi `canManage` như thẻ tải đề; mỗi thẻ là một component dưới `components/dashboard/self-check/` tự gọi query/mutation và làm mới khoá liên quan. Thẻ số job ở `/dashboard` chỉ hiện (và chỉ gọi API) khi `role === "admin"`.

**Tech Stack:** Next.js 15, React 19, antd, TanStack Query v5, Vitest + Testing Library.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 8 (bộ khởi đầu), 11.1 (giảng viên khai báo), 14 (số job). Hợp đồng: [2026-12-11-m4-contracts.md](2026-12-11-m4-contracts.md) C6–C9; fixture F-M4-5, 6, 8; quyết định D14, D17, D21 của [chỉ mục M4](2026-12-11-m4-index.md).

## Global Constraints

- **Lane `frontend`** (sau [m4e](2026-12-11-m4e-frontend-self-check.md)). Chỉ tạo, sửa file dưới `frontend/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `ai/`, `backend/`: hình dữ liệu là C9, C10 và fixture.
- **Skill bắt buộc:** đọc `.claude/skills/frontend-best-practices/SKILL.md` trước khi viết component; dashboard dùng **antd**, theo mẫu `components/dashboard/assignment/SpecUpload.tsx`, `SpecVersionTable.tsx`, `CreateAssignmentModal.tsx` (kể cả prop `message` của `Alert`). Không thêm dependency.
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock. Review theo pathspec `-- frontend/`.
- **Test:** Vitest theo mẫu `components/dashboard/assignment/spec-version.test.tsx`; chỉ giả service hoặc `axiosClient`; fixture đọc bằng `readJsonFixture`. Không chạy trình duyệt.
- Lỗi qua `getErrorMessage`. Văn bản tiếng Việt. Không tên, MSSV, bài thật.
- Verify: `cd frontend && npx tsc --noEmit && npm test && npm run build`.

## Review Focus

1. Giảng viên không phụ trách bài mở trang chi tiết → không thấy ba thẻ, không gọi route nhóm test → Task 1, 3.
2. Lưu cấu hình bị 400 → giữ nguyên chữ đã nhập, hiện câu của mã lỗi → Task 1.
3. Nhóm `driver` không có lệnh biên dịch riêng → form chặn trước khi gửi → Task 3.
4. `lecture` mở `/dashboard` → không có request `/admin/jobs/stats` → Task 4.

---

### Task 1: Thẻ "Tự kiểm tra": lệnh biên dịch, tệp nộp, quy định

**Files:**
- Create: `frontend/src/components/dashboard/self-check/CheckConfigForm.tsx`, `frontend/src/components/dashboard/self-check/CheckConfigForm.test.tsx`
- Modify: `frontend/src/services/checkConfig.service.ts`, `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx`, `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx`

**Interfaces:**
- Consumes: `CheckConfigView`, `CheckRules`, `checkConfigKeys`, `checkConfigQueryOptions` (m4e Task 1)
- Produces: `updateCheckConfig(assignmentId: string, body: { compileCommand: string | null; submitFiles: string[]; rules: CheckRules }): Promise<CheckConfigView>` (`PUT /assignments/:id/check-config`); `CheckConfigForm({ assignmentId, config }: { assignmentId: string; config: CheckConfigView })`

**Form:** `compileCommand` (`Input`, trống → `null`; gợi ý `g++ -std=c++17 -o app main.cpp`), `submitFiles` (`Select mode="tags"`), `allowedIncludes` (`Select mode="tags"`, ghi kèm dấu `<vector>` hoặc `"charging.h"`; trống = không kiểm), `bannedPatterns` (`Select mode="tags"`, hai lựa chọn có nhãn: `rule:no_main` "Không định nghĩa main", `rule:no_output` "Không in ra màn hình"); `Tag` "Sẵn sàng" / "Chưa đủ cấu hình" theo `ready`. Lưu xong → `setQueryData(checkConfigKeys.detail(id), view)`.

- [ ] **Step 1: Viết test** — F-M4-5 → các ô có đúng giá trị, "Sẵn sàng"; sửa lệnh rồi "Lưu" → `updateCheckConfig` nhận nguyên khối; xoá lệnh → `compileCommand: null`; lỗi 400 `invalid_compile_command` → câu của mã, chữ đã nhập còn (Review Focus 2). `page.test.tsx`: thêm `vi.spyOn` cho `fetchCheckConfig` (file test hiện giả `axiosClient.get` trả trạng thái đồng ý cho **mọi** GET, nên service mới phải được giả riêng); không `canManage` → không có thẻ (Review Focus 1)
- [ ] **Step 2: Chạy `cd frontend && npx vitest run src/components/dashboard/self-check "src/app/(dashboard)"`** — Expected: FAIL
- [ ] **Step 3: Viết code; chạy lại** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- frontend/src/components/dashboard/self-check/CheckConfigForm.tsx frontend/src/components/dashboard/self-check/CheckConfigForm.test.tsx frontend/src/services/checkConfig.service.ts 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx' 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx' && git commit -m "feat(frontend): let lecturers configure self-check" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/dashboard/self-check/CheckConfigForm.tsx frontend/src/components/dashboard/self-check/CheckConfigForm.test.tsx frontend/src/services/checkConfig.service.ts 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx' 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx'`

### Task 2: Bộ khởi đầu

**Files:**
- Create: `frontend/src/components/dashboard/self-check/StarterUpload.tsx`, `frontend/src/components/dashboard/self-check/StarterUpload.test.tsx`
- Modify: `frontend/src/services/checkConfig.service.ts`, `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx`

**Interfaces:**
- Produces: `uploadStarter(assignmentId, file: File): Promise<StarterView>` (`PUT …/starter`, multipart `file`), `deleteStarter(assignmentId): Promise<void>`; `ZIP_MAX_BYTES = 10_485_760`; `validateZipFile(file: File): string | null` (đuôi `.zip` không phân biệt hoa thường, ≤ 10 MB; Task 3 dùng lại); `StarterUpload({ assignmentId, starter }: { assignmentId: string; starter: StarterView | null })`

**Hành vi:** `Upload.Dragger` với `customRequest` như `SpecUpload`; hiện tên, phiên bản, cỡ của bản đang dùng; "Gỡ" qua `Modal.confirm`; sau khi tải hay gỡ → làm mới `checkConfigKeys.detail(assignmentId)`.

- [ ] **Step 1: Viết test** — `a.rar` và zip 10485761 byte → câu lỗi, không gọi service; zip hợp lệ → `uploadStarter` một lần, khoá được làm mới; `starter` của F-M4-5 → thấy `initial.zip`, "phiên bản 1"; gỡ → xác nhận rồi mới gọi `deleteStarter`; 400 `invalid_zip` → câu của mã
- [ ] **Step 2: Chạy `npx vitest run src/components/dashboard/self-check/StarterUpload.test.tsx`** — Expected: FAIL
- [ ] **Step 3: Viết code; chạy lại cùng `npx vitest run "src/app/(dashboard)"`** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- frontend/src/components/dashboard/self-check/StarterUpload.tsx frontend/src/components/dashboard/self-check/StarterUpload.test.tsx frontend/src/services/checkConfig.service.ts 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx' && git commit -m "feat(frontend): upload the starter kit of an assignment" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/dashboard/self-check/StarterUpload.tsx frontend/src/components/dashboard/self-check/StarterUpload.test.tsx frontend/src/services/checkConfig.service.ts 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx'`

### Task 3: Nhóm test

**Files:**
- Create: `frontend/src/interface/testGroup.interface.ts`, `frontend/src/services/testGroup.service.ts`, `frontend/src/services/testGroup.keys.ts`, `frontend/src/components/dashboard/self-check/TestGroupTable.tsx`, `frontend/src/components/dashboard/self-check/TestGroupFormModal.tsx`, `frontend/src/components/dashboard/self-check/test-group.test.tsx`
- Modify: `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx`, `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx`

**Interfaces:**
- Consumes: `validateZipFile` (Task 2)
- Produces (M5): `TestGroupView` (C9); `fetchTestGroups(assignmentId)`, `createTestGroup(assignmentId, { file, name, kind, compare, compileCommand? })` (multipart; không gửi `visibility`), `updateTestGroup(assignmentId, groupId, { name?, compare?, compileCommand? })`, `replaceTestGroupFile(assignmentId, groupId, file)`, `deleteTestGroup(assignmentId, groupId)`; `testGroupKeys.list(assignmentId)`, `testGroupsQueryOptions(assignmentId)`

**Hành vi:** bảng: tên, loại (`io` "Vào/ra", `driver` "Chương trình kiểm"), cách so, lệnh đang áp dụng (`effectiveCompileCommand`), số case (tên case trong hàng mở rộng), tệp; hành động Sửa, Thay tệp, Xoá (`Modal.confirm`). Modal tạo có đoạn hướng dẫn cấu trúc zip theo C6 (`cases/<tên>/{args,input,expected,exit_code}`, `src/` cho `driver`; `exit_code` 0–119; cả bài tối đa 200 case). `kind = "driver"` bắt buộc `compileCommand` ở cả modal tạo lẫn modal sửa (server trả 400 khi gỡ lệnh). Sửa không đổi được `kind`. Mọi thay đổi → làm mới `testGroupKeys.list`.

- [ ] **Step 1: Viết test** — F-M4-6 → hàng "Ví dụ trong đề", 3 case, lệnh đang áp dụng; danh sách rỗng → "Chưa có nhóm test nào."; tạo `io` → service nhận đúng field, không có `visibility`; `driver` thiếu lệnh → câu bắt buộc, không gọi (Review Focus 3); 400 `invalid_test_group` → câu của mã, modal không đóng; sửa nhóm `io` với lệnh trống → `compileCommand: null`; sửa nhóm `driver` với lệnh trống → câu bắt buộc, không gọi service; xoá → xác nhận rồi gọi; trang: không `canManage` → `fetchTestGroups` không được gọi (Review Focus 1)
- [ ] **Step 2: Chạy `npx vitest run src/components/dashboard/self-check/test-group.test.tsx "src/app/(dashboard)"`** — Expected: FAIL
- [ ] **Step 3: Viết code; chạy lại** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- frontend/src/interface/testGroup.interface.ts frontend/src/services/testGroup.service.ts frontend/src/services/testGroup.keys.ts frontend/src/components/dashboard/self-check/TestGroupTable.tsx frontend/src/components/dashboard/self-check/TestGroupFormModal.tsx frontend/src/components/dashboard/self-check/test-group.test.tsx 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx' 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx' && git commit -m "feat(frontend): manage public test groups" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/interface/testGroup.interface.ts frontend/src/services/testGroup.service.ts frontend/src/services/testGroup.keys.ts frontend/src/components/dashboard/self-check/TestGroupTable.tsx frontend/src/components/dashboard/self-check/TestGroupFormModal.tsx frontend/src/components/dashboard/self-check/test-group.test.tsx 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx' 'frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx'`

### Task 4: Thẻ số job cho admin

**Files:**
- Create: `frontend/src/services/jobStats.service.ts`, `frontend/src/components/dashboard/JobStatsCard.tsx`, `frontend/src/components/dashboard/JobStatsCard.test.tsx`
- Modify: `frontend/src/app/(dashboard)/dashboard/page.tsx`

**Interfaces:**
- Produces (M6): `JobStatsView`, `fetchJobStats(): Promise<JobStatsView>` (`GET /admin/jobs/stats`), `jobStatsQueryOptions()` (khoá `["admin", "jobs", "stats"]`); `JobStatsCard()`

**Hành vi:** bảng hàng theo `type` (`ingestion` "Nạp tài liệu", `assessment` "Kiểm tra bài"; loại lạ hiện nguyên tên), cột theo `status` (`queued`, `running`, `succeeded`, `failed`), ô trống là 0; "chờ lâu nhất từ …" cho `queued`; nút "Làm mới"; không tự hỏi lại. `dashboard/page.tsx` đã là client component nhưng `return` rỗng: thêm nội dung, `role === "admin"` → `<JobStatsCard />`, còn lại một câu mời vào "Bài tập lớn".

- [ ] **Step 1: Viết test** — F-M4-8 → hàng "Kiểm tra bài" có 2 ở "Đang chờ", "Nạp tài liệu" có 5 ở "Thành công"; rỗng → "Chưa có job nào."; 503 `ai_unavailable` → câu của mã và "Làm mới"; trang với `role = "lecture"` → `fetchJobStats` không được gọi (Review Focus 4); `admin` → thấy thẻ
- [ ] **Step 2: Chạy `npx vitest run src/components/dashboard/JobStatsCard.test.tsx`** — Expected: FAIL
- [ ] **Step 3: Viết code; chạy verify đầy đủ của Global Constraints** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- frontend/src/services/jobStats.service.ts frontend/src/components/dashboard/JobStatsCard.tsx frontend/src/components/dashboard/JobStatsCard.test.tsx 'frontend/src/app/(dashboard)/dashboard/page.tsx' && git commit -m "feat(frontend): show job counts to admins" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/services/jobStats.service.ts frontend/src/components/dashboard/JobStatsCard.tsx frontend/src/components/dashboard/JobStatsCard.test.tsx 'frontend/src/app/(dashboard)/dashboard/page.tsx'`

---

## Self-review

- **Phủ spec:** khai báo của giảng viên mục 11.1 (Task 1, 3), bộ khởi đầu mục 8 (Task 2), số job mục 14 (Task 4). Nhóm `hidden` thuộc M5 (D17).
- **Hợp đồng:** F-M4-5 (Task 1, 2), F-M4-6 (Task 3), F-M4-8 (Task 4). **Review Focus:** 4 mục, test ở Task 1, 3, 4. **Số task:** 4.
