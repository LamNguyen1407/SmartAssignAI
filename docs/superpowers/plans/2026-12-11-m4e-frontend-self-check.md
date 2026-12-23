# M4e Frontend: trang tự kiểm tra của sinh viên — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Sinh viên mở `/self-check`, chọn bài tập lớn, nộp file, thấy tiến độ rồi kết quả (quy định, biên dịch, từng test, bộ nhớ), xem lại các lần trước, biết còn mấy lượt, và bấm một nút để mang một lỗi sang khung chat làm câu hỏi.

**Architecture:** Một trang client dưới route group `(user)`. Dữ liệu server qua TanStack Query (`submission.keys.ts`), hỏi lại 2 giây một lần khi bài còn chờ. Component kết quả là hàm thuần của `SubmissionView`. Lỗi mang sang chatbot đi qua store Zustand trong bộ nhớ (D29), khung chat nhận làm giá trị ban đầu của ô nhập; sinh viên tự bấm gửi.

**Tech Stack:** Next.js 15 App Router, React 19, TanStack Query v5, Zustand, shadcn/ui, Tailwind v4, Vitest + Testing Library.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 11.2 (S1–S3), 11.3 (tự kiểm tra, quota, mang lỗi sang chatbot). Hợp đồng: [2026-12-11-m4-contracts.md](2026-12-11-m4-contracts.md) C3, C9, C10; fixture F-M4-4…8; quyết định D19, D20, D28, D29 của [chỉ mục M4](2026-12-11-m4-index.md).

## Global Constraints

- **Lane `frontend`** (chạy ngay, trước khi merge M2). Chỉ tạo, sửa file dưới `frontend/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `ai/`, `backend/`: hình dữ liệu là C9, C10 và fixture.
- **Skill bắt buộc:** đọc `.claude/skills/frontend-best-practices/SKILL.md` trước khi viết component; trang người dùng dùng **shadcn/ui** (`frontend/src/components/ui/`), không antd. Component có sẵn đủ dùng: `alert`, `badge`, `button`, `card`, `input`, `label`, `select`, `separator`, `skeleton`; không thêm component hay dependency mới.
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock. Review theo pathspec `-- frontend/`.
- **File M2 cũng sửa** (`src/lib/api-error.ts`, `api-error.test.ts`, `components/chat/ChatComposer.tsx`, `ChatPanel.tsx`, `app/(user)/chat/page.tsx`): sửa ít dòng nhất, thêm khối ở cuối, không sắp lại. Không import `src/lib/quota-message.ts` (của M2, chưa có trên nhánh).
- **Test:** Vitest, truy vấn theo vai trò và tên (`getByRole`), `userEvent`; chỉ giả service (`vi.spyOn(service, …)`) hoặc `axiosClient`; `QueryClientProvider` với `retry: false`; fixture đọc bằng `readJsonFixture`. Không chạy trình duyệt hay `next dev` (E2E ở m4g).
- Lỗi hiển thị qua `getErrorMessage`, không bao giờ in `message` thô của server cho lỗi HTTP. Văn bản tiếng Việt; định danh và chú thích code theo file xung quanh. Không tên, MSSV, bài thật.
- Verify: `cd frontend && npx tsc --noEmit && npm test && npm run build`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| E1 | Một trang `/self-check`, bài đang xem là state của trang, không có trang `/submission/[id]` | Đủ cho M4; M5 thêm trang báo cáo |
| E2 | Mọi chuỗi từ bài nộp, trình biên dịch, test hiện bằng text thường trong `<pre>`; không `dangerouslySetInnerHTML`, không Markdown | Log và output do sinh viên điều khiển |
| E3 | Kiểm phía client chỉ để báo sớm (thiếu tên, tên lạ, rỗng, quá 256 KB); server vẫn quyết định | Luật thật ở m4d |
| E4 | Giờ làm mới lượt ghi cố định "00:00 giờ Việt Nam", không định dạng `resetAt` | C11: `resetAt` luôn là 00:00 UTC+7; tránh trùng helper của M2 |
| E5 | Câu hỏi mang sang chat chỉ gồm tên test, dòng, chuỗi mong đợi/nhận được hoặc mã lỗi; không gồm code của sinh viên | Chatbot hỏi về đề; giữ ≤ 2.000 code point |

## Review Focus

1. Output của sinh viên chứa `<img onerror=…>` → hiện nguyên chữ, không thành phần tử → Task 2.
2. Nộp file đúng tên nhưng hoa/thường khác (`Charging.cpp`) → báo tên lạ, không gửi → Task 3.
3. Bấm "Kiểm tra" hai lần nhanh → một request → Task 3.
4. Kết quả về `done` hoặc `failed` → dừng hỏi lại; chuyển bài tập lớn khi đang chờ → không hiện kết quả của bài cũ → Task 4.
5. Mang lỗi sang chat rồi quay lại `/chat` lần sau → ô nhập trống → Task 5.

---

### Task 1: Fixture, kiểu, service, mã lỗi

**Files:**
- Create (fixture, commit riêng trước): `submission-view-done.json`, `check-config-view.json`, `test-groups.json`, `submission-list.json`, `job-stats.json` trong `frontend/src/test/fixtures/browser-contract/`
- Create: `frontend/src/interface/submission.interface.ts`, `frontend/src/interface/checkConfig.interface.ts`, `frontend/src/services/submission.service.ts`, `frontend/src/services/submission.service.test.ts`, `frontend/src/services/submission.keys.ts`, `frontend/src/services/checkConfig.service.ts`, `frontend/src/services/checkConfig.keys.ts`
- Modify: `frontend/src/lib/api-error.ts`, `frontend/src/lib/api-error.test.ts`

**Interfaces:**
- Produces (Task 2–5; m4f; M5):
  - `submission.interface.ts`: `SubmissionStatus`, `Verdict`, `CheckResult` (C3), `BuildResult`, `CaseResult`, `GroupResult`, `MemoryFinding`, `RuleViolation`, `ResultSummary`, `SubmissionView`, `SubmissionListItem`, `QuotaStatus` (C9; ngày là `string`)
  - `checkConfig.interface.ts`: `CheckRules`, `StarterView`, `CheckConfigView`
  - `submission.service.ts`: `submitSelfCheck(assignmentId: string, files: File[]): Promise<SubmissionView>` (FormData: `mode = "self_check"`, mỗi file một field `files`, header `multipart/form-data` như `uploadSpecVersion`); `fetchSubmission(id)`; `fetchSelfCheckSubmissions(assignmentId): Promise<SubmissionListItem[]>` (`params: { mode: "self_check" }`); `fetchSelfCheckQuota(): Promise<QuotaStatus>`
  - `submission.keys.ts`: `submissionKeys = { list: (assignmentId) => ["submissions", "list", assignmentId], detail: (id) => ["submissions", "detail", id], quota: () => ["self-check", "quota"] }`; `submissionQueryOptions(id)`, `submissionListQueryOptions(assignmentId)`, `selfCheckQuotaQueryOptions()`; `submissionRefetchInterval(data?: SubmissionView): number | false` (2000 khi `queued`/`running`)
  - `checkConfig.service.ts`: `fetchCheckConfig(assignmentId)`; `checkConfig.keys.ts`: `checkConfigKeys.detail(assignmentId)`, `checkConfigQueryOptions(assignmentId)`
  - `API_ERROR_MESSAGES` thêm một khối ở cuối (`// C10 (M4)`). `self_check_quota_exceeded` **bắt buộc có**: sau merge M2, 429 không có câu riêng rơi vào `STATUS_MESSAGES[429]`, câu nói về câu hỏi chat:

    | Mã | Câu |
    |---|---|
    | `invalid_compile_command` | Lệnh biên dịch không hợp lệ: chỉ nhận g++ với đúng một -o và tên tệp trong thư mục bài. |
    | `invalid_submit_files` | Danh sách tệp phải nộp không hợp lệ (1–10 tên, đuôi .cpp, .cc, .cxx, .h, .hpp, không trùng). |
    | `invalid_rules` | Quy định không hợp lệ; hãy kiểm lại danh sách thư viện và mẫu cấm. |
    | `invalid_zip` | Tệp zip không đọc được hoặc có mục không an toàn. |
    | `invalid_test_group` | Bộ test không đúng cấu trúc; xem hướng dẫn cấu trúc zip rồi tải lại. |
    | `visibility_not_supported` | Hiện chỉ hỗ trợ nhóm test công khai. |
    | `invalid_mode` | Chế độ nộp bài không hợp lệ. |
    | `missing_files` | Còn thiếu tệp phải nộp. |
    | `unexpected_file` | Có tệp không nằm trong danh sách phải nộp. |
    | `duplicate_file` | Có hai tệp trùng tên. |
    | `empty_file` | Có tệp rỗng. |
    | `self_check_not_configured` | Giảng viên chưa bật tự kiểm tra cho bài tập lớn này. |
    | `self_check_quota_exceeded` | Bạn đã dùng hết lượt tự kiểm tra của hôm nay; lượt mới lúc 00:00 giờ Việt Nam. |

- [ ] **Step 1: Tạo 5 fixture và commit ngay** — từ gốc worktree chạy script ở mục "Tạo file" của [2026-12-11-m4-fixtures.md](2026-12-11-m4-fixtures.md) với đối số `frontend`; Expected: 5 dòng `wrote frontend/src/test/fixtures/…`. Không sửa tay. Commit: `git add -- frontend/src/test/fixtures/browser-contract/submission-view-done.json frontend/src/test/fixtures/browser-contract/check-config-view.json frontend/src/test/fixtures/browser-contract/test-groups.json frontend/src/test/fixtures/browser-contract/submission-list.json frontend/src/test/fixtures/browser-contract/job-stats.json && git commit -m "test(frontend): add the M4 browser contract fixtures" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/test/fixtures/browser-contract/submission-view-done.json frontend/src/test/fixtures/browser-contract/check-config-view.json frontend/src/test/fixtures/browser-contract/test-groups.json frontend/src/test/fixtures/browser-contract/submission-list.json frontend/src/test/fixtures/browser-contract/job-stats.json`
- [ ] **Step 2: Viết test** — `submission.service.test.ts` (giả `axiosClient` như `assignment.service.test.ts`): `submitSelfCheck("a1", [f1, f2])` gọi `POST /assignments/a1/submissions` với FormData có `mode=self_check`, hai `files` đúng tên; `fetchSelfCheckSubmissions` gửi `params.mode`; ba hàm đọc trả `res.data`; `submissionRefetchInterval`: `queued`, `running` → 2000, `done`, `failed`, `undefined` → `false`. `api-error.test.ts`: mảng riêng `M4_CODES` gồm 13 mã, mỗi mã có câu riêng khác câu chung; lỗi axios 429 với `code: "self_check_quota_exceeded"` → `getErrorMessage` có "lượt tự kiểm tra", không có "câu hỏi"
- [ ] **Step 3: Chạy `cd frontend && npx vitest run src/services/submission.service.test.ts src/lib/api-error.test.ts`** — Expected: FAIL
- [ ] **Step 4: Viết code; chạy lại; `npx tsc --noEmit`** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- frontend/src/interface/submission.interface.ts frontend/src/interface/checkConfig.interface.ts frontend/src/services/submission.service.ts frontend/src/services/submission.service.test.ts frontend/src/services/submission.keys.ts frontend/src/services/checkConfig.service.ts frontend/src/services/checkConfig.keys.ts frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts && git commit -m "feat(frontend): add self-check services, types and error messages" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/interface/submission.interface.ts frontend/src/interface/checkConfig.interface.ts frontend/src/services/submission.service.ts frontend/src/services/submission.service.test.ts frontend/src/services/submission.keys.ts frontend/src/services/checkConfig.service.ts frontend/src/services/checkConfig.keys.ts frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts`

### Task 2: Component kết quả

**Files:**
- Create: `frontend/src/const/self-check-labels.ts`, `frontend/src/components/self-check/SelfCheckResult.tsx`, `frontend/src/components/self-check/SelfCheckResult.test.tsx`

**Interfaces:**
- Consumes: Task 1; `Badge`, `Card`, `Alert`
- Produces (Task 4–5; M5):
  - `self-check-labels.ts`: `VERDICT_LABELS: Record<Verdict, string>` (`passed` "Đạt", `wrong_output` "Sai kết quả", `wrong_exit_code` "Sai mã thoát", `runtime_error` "Lỗi khi chạy", `time_limit` "Quá thời gian", `memory_limit` "Quá bộ nhớ", `output_limit` "In quá nhiều", `not_run` "Chưa chạy (cả lượt đã hết giờ)"); `STAGE_LABELS` (`queued` "Đang chờ", `rules` "Kiểm quy định", `compile` "Biên dịch", `tests` "Chạy test", `done` "Xong"); `violationText(v: RuleViolation): string` (`missing_file`, `file_too_large`, `banned_include`, `banned_pattern`; `rule:no_main` → "không được định nghĩa hàm main", `rule:no_output` → "không được in ra màn hình"); `SKIP_REASON_LABELS` (lý do nhóm, gồm `job_time_limit` "Cả lượt đã hết giờ"); `MEMORY_REASON_LABELS` (`sanitizer_build_failed` "Không dựng được bản kiểm bộ nhớ", `run_incomplete` "Có test không kiểm được bộ nhớ vì quá giới hạn hoặc dừng giữa chừng", `leak_check_unavailable` "Hệ thống chưa kiểm được rò rỉ bộ nhớ; điều này không có nghĩa là bài không rò rỉ", hai lý do còn lại dùng câu của nhóm); `FINDING_LABELS`; `JOB_ERROR_LABELS` (`invalid_starter`, `invalid_test_group` → "Bộ test hoặc bộ khởi đầu của bài có lỗi; hãy báo giảng viên."; mã khác → "Hệ thống chấm gặp lỗi; hãy nộp lại sau.")
  - `SelfCheckResult({ submission }: { submission: SubmissionView })`

**Hiển thị:** đang chờ → `role="status"` với nhãn `STAGE_LABELS`; `failed` → `Alert` với `JOB_ERROR_LABELS`; `done` → (1) dòng tóm tắt "Đạt x/y test", quy định, biên dịch, bộ nhớ (`memoryClean: null` → "Chưa kiểm được bộ nhớ" kèm câu của `MEMORY_REASON_LABELS` theo `tests.memory.skippedReason`, kể cả khi `checked = true`; không bao giờ hiện là "sạch"); (2) vi phạm quy định có tên file và số dòng; (3) log biên dịch trong `<pre>` khi có, kèm "đã cắt bớt" khi `logTruncated`; (4) mỗi nhóm một `Card`, mỗi case một dòng có tên, nhãn verdict, thời gian; case không đạt có dòng khác đầu tiên (`diff.line`, mong đợi, nhận được; `null` → "(hết dữ liệu)") và `stderr`; nhóm `skipped` nêu lý do; (5) phát hiện bộ nhớ. Trạng thái không chỉ phân biệt bằng màu.

- [ ] **Step 1: Viết test** — F-M4-4: thấy "Đạt 2/3 test", "charging.cpp", "dòng 3", `<vector>`; case `edge-lines` có "Sai kết quả", "dòng 4", hai chuỗi mong đợi/nhận được; có mục rò rỉ bộ nhớ; `memoryClean: null`, `checked: true`, `skippedReason: "leak_check_unavailable"` → thấy "Chưa kiểm được bộ nhớ" và câu giải thích; case `not_run` và nhóm `job_time_limit` có nhãn; `status: "running", stage: "compile"` → `getByRole("status")` có "Biên dịch"; `failed` với `invalid_test_group` → câu báo giảng viên, không in `error.message`; biên dịch hỏng → log trong trang, nhóm "Bỏ qua"; `actual: "<img src=x onerror=alert(1)>"` → `queryByRole("img")` là `null` và chuỗi hiện nguyên văn (Review Focus 1); mọi khoá verdict và mọi `skippedReason` của C3 có nhãn
- [ ] **Step 2: Chạy `npx vitest run src/components/self-check`** — Expected: FAIL
- [ ] **Step 3: Viết code; chạy lại** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- frontend/src/const/self-check-labels.ts frontend/src/components/self-check/SelfCheckResult.tsx frontend/src/components/self-check/SelfCheckResult.test.tsx && git commit -m "feat(frontend): render self-check results" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/const/self-check-labels.ts frontend/src/components/self-check/SelfCheckResult.tsx frontend/src/components/self-check/SelfCheckResult.test.tsx`

### Task 3: Form nộp bài và dòng quota

**Files:**
- Create: `frontend/src/lib/self-check-files.ts`, `frontend/src/lib/self-check-files.test.ts`, `frontend/src/components/self-check/SelfCheckForm.tsx`, `frontend/src/components/self-check/SelfCheckForm.test.tsx`

**Interfaces:**
- Consumes: Task 1
- Produces (Task 4):
  - `SUBMIT_FILE_MAX_BYTES = 262144`; `validateSubmitFiles(files: File[], submitFiles: string[]): string | null` — câu lỗi đầu tiên theo thứ tự: tên lạ, trùng, rỗng, quá 256 KB, thiếu (nêu tên)
  - `submitErrorMessage(err: unknown): string` — HTTP 413 → "Mỗi tệp tối đa 256 KB."; còn lại `getErrorMessage`
  - `SelfCheckForm({ assignmentId, config, onSubmitted }: { assignmentId: string; config: CheckConfigView; onSubmitted: (view: SubmissionView) => void })`

**Hành vi:** một `<input type="file" multiple>` có `Label` "Chọn tệp bài làm" và danh sách tên phải nộp; `accept` theo đuôi; hiện quy định (thư viện được dùng, mẫu cấm) từ `config.rules`; dòng quota "Còn r/l lượt hôm nay" (`limit null` → "Không giới hạn lượt"); `remaining === 0` → nút "Kiểm tra bài" bị khoá kèm câu làm mới lúc 00:00 giờ Việt Nam; `config.ready === false` → `Alert` câu của `self_check_not_configured`, không có form; đang gửi → nút khoá; thành công → `onSubmitted`, làm mới `submissionKeys.quota()` và `list`, `reused: true` → câu "Bài này giống lần trước nên dùng lại kết quả, không trừ lượt."; lỗi 429 → làm mới quota.

- [ ] **Step 1: Viết test** — `self-check-files.test.ts`: từng câu lỗi; `Charging.cpp` với `["charging.cpp"]` → tên lạ (Review Focus 2); 262144 byte hợp lệ, 262145 không. `SelfCheckForm.test.tsx`: chọn đúng file, bấm nút → `submitSelfCheck("a1", [file])` một lần, `onSubmitted` nhận view; bấm đúp khi promise còn treo → một lần gọi (Review Focus 3); file sai → không gọi, thấy câu lỗi; `remaining 0` → nút khoá; `limit null` → "Không giới hạn lượt"; lỗi 429 có `code` → câu của mã, quota được đọc lại; 413 → câu 256 KB; `ready false` → không có ô chọn file; `reused` → câu dùng lại
- [ ] **Step 2: Chạy `npx vitest run src/lib/self-check-files.test.ts src/components/self-check/SelfCheckForm.test.tsx`** — Expected: FAIL
- [ ] **Step 3: Viết code; chạy lại** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- frontend/src/lib/self-check-files.ts frontend/src/lib/self-check-files.test.ts frontend/src/components/self-check/SelfCheckForm.tsx frontend/src/components/self-check/SelfCheckForm.test.tsx && git commit -m "feat(frontend): add the self-check submission form" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/lib/self-check-files.ts frontend/src/lib/self-check-files.test.ts frontend/src/components/self-check/SelfCheckForm.tsx frontend/src/components/self-check/SelfCheckForm.test.tsx`

### Task 4: Trang `/self-check`, lịch sử, điều hướng

**Files:**
- Create: `frontend/src/components/self-check/SelfCheckHistory.tsx`, `frontend/src/app/(user)/self-check/page.tsx`, `frontend/src/app/(user)/self-check/page.test.tsx`, `frontend/src/middleware.test.ts`
- Modify: `frontend/src/middleware.ts` (`protectedRoutes` thêm `"/self-check"`), `frontend/src/components/Header.tsx` (menu người dùng thêm hai mục trước mục `/dashboard`: `/chat` "Hỏi đáp đề bài", `/self-check` "Tự kiểm tra bài"; `handleMenuClick` có sẵn đã điều hướng theo khoá)

**Interfaces:**
- Consumes: Task 1–3; `fetchOpenAssignments`, `assignmentKeys.list({ status: "open" })`
- Produces (Task 5; m4g Task 3): `SelfCheckHistory({ items, selectedId, onSelect })`; trang có `Select` nhãn "Bài tập lớn", nút "Kiểm tra bài", tiêu đề "Tự kiểm tra bài làm"

**Hành vi:** layout `(user)` là `h-screen overflow-hidden` nên trang tự cuộn: gốc `h-[calc(100vh-80px)] overflow-y-auto`. Chọn bài → `checkConfigQueryOptions`, `submissionListQueryOptions`; `submissionId: string | null` là state, đặt lại `null` khi đổi bài; nộp xong hoặc chọn trong lịch sử thì đặt; `useQuery({ ...submissionQueryOptions(id), enabled: id !== null, refetchInterval: (q) => submissionRefetchInterval(q.state.data) })`; chuyển sang `done`/`failed` → làm mới danh sách. Đang tải, lỗi (kèm "Thử lại"), rỗng ("Chưa có lần kiểm tra nào.") đều có trạng thái riêng. Mỗi mục lịch sử là `button` có thời gian, trạng thái, "x/y test".

- [ ] **Step 1: Viết test** — `page.test.tsx` (giả service): chọn bài → thấy form theo F-M4-5 và hai mục lịch sử của F-M4-7; bấm mục thứ hai → `fetchSubmission` với id đó, thấy "Đạt 2/3 test"; nộp → `fetchSubmission` được gọi lại sau 2 s khi `running` (fake timers), dừng khi `done`; đổi bài khi đang chờ → kết quả cũ biến mất (Review Focus 4); không có bài mở → câu "Chưa có bài tập lớn nào đang mở."; `fetchCheckConfig` lỗi → câu lỗi và nút "Thử lại". `middleware.test.ts` (`// @vitest-environment node`): `/self-check` không cookie → chuyển tới `/login`
- [ ] **Step 2: Chạy `npx vitest run "src/app/(user)/self-check" src/middleware.test.ts`** — Expected: FAIL
- [ ] **Step 3: Viết code; chạy lại** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- frontend/src/components/self-check/SelfCheckHistory.tsx 'frontend/src/app/(user)/self-check/page.tsx' 'frontend/src/app/(user)/self-check/page.test.tsx' frontend/src/middleware.ts frontend/src/middleware.test.ts frontend/src/components/Header.tsx && git commit -m "feat(frontend): add the self-check page and navigation" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/self-check/SelfCheckHistory.tsx 'frontend/src/app/(user)/self-check/page.tsx' 'frontend/src/app/(user)/self-check/page.test.tsx' frontend/src/middleware.ts frontend/src/middleware.test.ts frontend/src/components/Header.tsx`

### Task 5: Mang lỗi sang chatbot

**Files:**
- Create: `frontend/src/stores/useChatDraftStore.ts`, `frontend/src/lib/self-check-question.ts`, `frontend/src/lib/self-check-question.test.ts`, `frontend/src/app/(user)/chat/page.test.tsx`
- Modify: `frontend/src/components/self-check/SelfCheckResult.tsx`, `frontend/src/components/self-check/SelfCheckResult.test.tsx`, `frontend/src/app/(user)/self-check/page.tsx`, `frontend/src/app/(user)/self-check/page.test.tsx`, `frontend/src/components/chat/ChatComposer.tsx`, `frontend/src/components/chat/ChatComposer.test.tsx`, `frontend/src/components/chat/ChatPanel.tsx`, `frontend/src/app/(user)/chat/page.tsx`

**Interfaces:**
- Produces:
  - `useChatDraftStore`: `{ draft: { assignmentId: string; question: string } | null; setDraft(draft): void; clearDraft(): void }`, không `persist`
  - `self-check-question.ts`: `questionForViolation(v)`, `questionForCompile(build)` (dòng lỗi đầu tiên có `error:`), `questionForCase(groupName, c)`, `questionForFinding(f)` → chuỗi ≤ 2.000 code point (cắt phần trích, không cắt câu hỏi), kết bằng "Phần nào của đề nói về yêu cầu này?"
  - `SelfCheckResult` thêm prop tuỳ chọn `onAsk?: (question: string) => void`; có prop thì mỗi vi phạm, lỗi biên dịch, case không đạt, phát hiện bộ nhớ có nút "Hỏi chatbot về lỗi này"
  - `ChatComposer`, `ChatPanel` thêm prop tuỳ chọn `initialValue?: string` (`useState(initialValue ?? "")`)

**Luồng:** nút → `setDraft({ assignmentId, question })` → `router.push("/chat")`. `ChatPage`: `const [draft] = useState(() => useChatDraftStore.getState().draft)` (chỉ đọc: React StrictMode gọi hàm khởi tạo hai lần), `assignmentId` khởi tạo từ `draft?.assignmentId ?? null`, `useEffect(() => useChatDraftStore.getState().clearDraft(), [])`, truyền `initialValue={draft?.question}` cho `ChatPanel`. Không tự gửi. `ChatPanel` hiện composer sau khi tải xong trạng thái đồng ý, nên giá trị phải giữ ở state của trang. Nếu `ChatPage` đã có `page.test.tsx` thì thêm vào file đó.

- [ ] **Step 1: Viết test** — `self-check-question.test.ts`: câu của case `edge-lines` (F-M4-4) có tên nhóm, tên case, "dòng 4", hai chuỗi; `expected` 3.000 ký tự → ≤ 2.000 code point và vẫn kết bằng câu hỏi; `SelfCheckResult.test.tsx`: không `onAsk` → không nút; có → bấm nút của `edge-lines` gọi đúng chuỗi; trang tự kiểm tra: bấm nút → store có đúng `assignmentId`, `push("/chat")`; `ChatComposer.test.tsx`: `initialValue` hiện trong ô, sửa và gửi được, không tự gửi; `chat/page.test.tsx`: store có draft → ô "Câu hỏi" có chữ và bài được chọn, store thành `null`; dựng lại trang → ô trống (Review Focus 5)
- [ ] **Step 2: Chạy `npx vitest run src/lib/self-check-question.test.ts src/components "src/app/(user)"`** — Expected: FAIL
- [ ] **Step 3: Viết code; chạy verify đầy đủ của Global Constraints** — Expected: PASS
- [ ] **Step 4: Commit** — `git add -- frontend/src/stores/useChatDraftStore.ts frontend/src/lib/self-check-question.ts frontend/src/lib/self-check-question.test.ts frontend/src/components/self-check/SelfCheckResult.tsx frontend/src/components/self-check/SelfCheckResult.test.tsx 'frontend/src/app/(user)/self-check/page.tsx' 'frontend/src/app/(user)/self-check/page.test.tsx' frontend/src/components/chat/ChatComposer.tsx frontend/src/components/chat/ChatComposer.test.tsx frontend/src/components/chat/ChatPanel.tsx 'frontend/src/app/(user)/chat/page.tsx' 'frontend/src/app/(user)/chat/page.test.tsx' && git commit -m "feat(frontend): carry a self-check failure into the chat" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/stores/useChatDraftStore.ts frontend/src/lib/self-check-question.ts frontend/src/lib/self-check-question.test.ts frontend/src/components/self-check/SelfCheckResult.tsx frontend/src/components/self-check/SelfCheckResult.test.tsx 'frontend/src/app/(user)/self-check/page.tsx' 'frontend/src/app/(user)/self-check/page.test.tsx' frontend/src/components/chat/ChatComposer.tsx frontend/src/components/chat/ChatComposer.test.tsx frontend/src/components/chat/ChatPanel.tsx 'frontend/src/app/(user)/chat/page.tsx' 'frontend/src/app/(user)/chat/page.test.tsx'`

---

## Self-review

- **Phủ spec mục 11.3:** thấy kết quả ngay (Task 2, 4), quota (Task 3), mang lỗi sang chatbot (Task 5). Mục 11.2 S1–S3: Task 2.
- **Hợp đồng:** F-M4-4, 5, 7 dùng ở test; 13 mã C10 có câu riêng.
- **Review Focus:** 5 mục, test ở Task 2–5. **Số task:** 5.
