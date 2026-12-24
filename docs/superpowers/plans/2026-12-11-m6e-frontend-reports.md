# M6e Frontend: trang báo cáo lớp, nháp gợi ý, xoá dữ liệu, build triển khai Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here. Code frontend theo skill `frontend-best-practices`.

**Goal:** Giảng viên xem báo cáo lớp theo chuẩn đầu ra, bảng nối hai giai đoạn và nháp gợi ý có nhãn AI; sinh viên tự xoá dữ liệu; frontend build thành image chạy sau Caddy. Thẻ số job cho admin là của M4f (C4 của [hợp đồng M6](2026-12-11-m6-contracts.md)).

**Architecture:** M3e đã có trang `frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx` (link về bài, `Card` "Thống kê câu hỏi theo mục" chứa `QuestionReportView`). M6e **sửa** trang đó thành bốn tab antd: Câu hỏi theo mục (nội dung cũ, mặc định), Chuẩn đầu ra, Nối hai giai đoạn, Nháp gợi ý. Gọi API qua `frontend/src/services/report.service.ts` mà M3e Task 1 đã tạo (M6e thêm hàm, không tạo lại), query key và query options thêm vào `frontend/src/services/report.keys.ts` cạnh `questionReportQueryOptions` (N23), TanStack Query và `axiosClient` (`frontend/src/config/axios.config.ts`). Lỗi qua `getErrorMessage` + `API_ERROR_MESSAGES` (`frontend/src/lib/api-error.ts`). Mức đạt và điểm hiện bằng `formatAttainment` của M5 (`frontend/src/lib/assessment.ts:8`), tỉ lệ người bằng `formatRate` của M3e (E1); định dạng còn lại và dựng hàng bảng là hàm thuần trong `frontend/src/lib/report-format.ts`. Test bằng Vitest + Testing Library có sẵn (`frontend/vitest.config.mts`, jsdom), dữ liệu từ bản sao F-M6-3…5 đọc bằng `readJsonFixture` (`frontend/src/test/fixtures.ts`). Không thêm thư viện biểu đồ.

**Tech Stack:** Next.js 15.5.3 App Router, React 19.1, antd 6.7.4, TanStack Query v5, react-toastify, Vitest ^5.1.2, `@testing-library/react` ^16.3.3 (phiên bản trong `frontend/package.json`). Không thêm dependency; không thêm `@playwright/test` vào `frontend/` (E2E ở `e2e/` của M1i, P30).

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 5.5, 6.2, 7.2, 11.4, 11.5, 12.2, 12.4, 15; [hợp đồng M6](2026-12-11-m6-contracts.md) C1-C3, C5, C8; [chỉ mục M6](2026-12-11-m6-index.md) P9, P28, P32, P33, P35, P47, P51; [fixture M6](2026-12-11-m6-fixtures.md) F-M6-3…5; [Step 0](2026-12-11-m6-step0.md) N3, N23; Next.js `output: 'standalone'`: https://nextjs.org/docs/app/api-reference/config/next-config-js/output (Next.js 15, đọc 2026-12-11).

## Global Constraints

- **Lane `frontend`**, plan đầu của lane (M6e → m6j), chạy sau m6i (các lane nối tiếp, thứ tự ở [chỉ mục M6](2026-12-11-m6-index.md)). Chỉ sửa trong `frontend/`. Hợp đồng với lane `backend` là C1-C3, C5, C8 và F-M6-3…5 (bản chính đã có ở `backend/test/fixtures/browser-contract/`; lane này chép byte sang `frontend/src/test/fixtures/browser-contract/`). Cắt số 1 (P28) bỏ Task 3 và F-M6-5.
- **Review theo lane:** gói review bằng `git log --oneline BASE..HEAD -- frontend/`, `git diff --stat BASE..HEAD -- frontend/`, `git diff -U10 BASE..HEAD -- frontend/`; trước khi báo xong chạy `git status --porcelain -- frontend/` và `git diff -- frontend/`.
- **Commit** (luật chung chỉ mục M6): đúng lệnh ghi ở bước Commit, dạng `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`; không `git add -A`/`.`; `index.lock: File exists` → đợi 2 giây, chạy lại, tối đa 10 lần, không xoá `index.lock`; path "chỉ khi …" có thật thì thêm vào cả hai danh sách. Không push, không đổi nhánh, không `git stash`.
- **Test:** mock `axiosClient` bằng `vi.spyOn` như `frontend/src/services/consent.service.test.ts`; component bọc `QueryClientProvider` (`retry: false`) như `frontend/src/components/dashboard/assignment/spec-version.test.tsx`. Không backend thật, không key.
- Trang dashboard dùng antd; `Header.tsx` đang dùng antd nên giữ antd. Không `dangerouslySetInnerHTML` cho chữ nào từ API (nháp AI hiện văn bản thuần).
- **Mạng:** không cần. **Fixture:** `test_browser_contract_copies_match` của `ai/tests/contract/test_cross_lane_fixtures.py` đỏ từ M6c Task 2 vì so tập tên file; Task 1 ở đây làm nó xanh lại. Lane này không chạy pytest của `ai/`, kiểm bằng `diff -r` ở Task 1.
- Không in giá trị `env.txt`, `.env*`. Văn bản tiếng Việt, định danh tiếng Anh. Spec dẫn bằng số mục; code dẫn bằng tên hàm.
- Verify lane `frontend`: `cd frontend && npx tsc --noEmit && npm run build && npm test`. Giao diện kiểm thêm bằng UI thật ở M6g Task 3.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| E1 | Mức đạt trung bình, điểm trung bình và ngưỡng dùng `formatAttainment` của M5 (làm tròn **xuống** có sai số, `null` → "Chưa đủ bằng chứng"); tỉ lệ đếm người hay đếm bài (`passRate`, `failRate`, `wrongFeedbackRate`) dùng `formatRate` của M3e (`frontend/src/components/dashboard/report/format-rate.ts`, `null` → `"—"`). Không thêm hàm thứ ba | Trang duyệt bài và báo cáo lớp phải hiện cùng một số: `Math.round` cho 0,666667 ra "67%" cạnh ngưỡng 67% trong khi bài chưa đạt (M5-FR-C1) |
| E2 | Không thư viện biểu đồ; phân bố là 5 ô số có nhãn khoảng | P17; tech M6 mục 6 |
| E3 | Nháp hiển thị trong `<pre>` (giữ xuống dòng), không render Markdown | Không thêm dependency; không chạy HTML do model sinh |
| E4 | Nhãn AI luôn hiện, kể cả sau khi sửa: "Nháp do AI tạo — giảng viên kiểm tra trước khi dùng" và "AI tạo, giảng viên đã sửa" | Spec mục 11.5 |
| E5 | Mục "Xoá tài khoản và dữ liệu của tôi" chỉ hiện với vai trò `user`; hộp xác nhận nêu ba phần: xoá những gì, **còn giữ những gì** (danh sách "Giữ lại" của C8), và câu "Hiện chưa có thời hạn lưu cho phần còn giữ". Câu chữ để ở một hằng `ERASURE_NOTICE`, **chờ chủ repo duyệt** (O8) | Spec mục 7.2, 12.2; P47: nói đúng cái còn lại, không hứa "toàn bộ" |
| E6 | Image chạy `node server.js` từ `.next/standalone`, chép `public` và `.next/static`; `NEXT_PUBLIC_API_BASE_URL` là build arg (`/api` trong compose) | Tài liệu `output` ở Spec: giá trị `NEXT_PUBLIC_` gắn lúc build; `axios.config.ts` đọc biến này, vắng → `http://localhost:3001` |
| E7 | `API_ERROR_MESSAGES` thêm `bridge_empty` "Chưa có số liệu để tạo nháp", `class_too_small` "Cần ít nhất 5 bài đã duyệt để tạo gợi ý", `role_not_supported` "Chỉ tài khoản sinh viên tự xoá được dữ liệu", `auth_rate_limited` "Bạn thử quá nhiều lần, hãy đợi rồi thử lại.", `user_rate_limited` "Bạn gửi câu hỏi quá nhanh. Hãy đợi khoảng một phút rồi thử lại." (m6i T1 không được cắt, còn m6j thì có thể, nên câu nằm ở đây); 403, 404 mặc định của Nest đi qua câu có sẵn của `getErrorMessage`; `ai_unavailable`, `upstream_rejected` đã có (M1g) | P32, P33; không chuỗi rời trong component |
| E8 | `deleteMyData` ở file mới `frontend/src/services/me-data.service.ts` | `consent.service.ts` chỉ lo đồng ý LLM; tên file nói đúng việc |
| E9 | Số `null` có hai nghĩa: tỉ lệ không có mẫu → `—`; số đếm bị che vì ít người (chỉ `codeRequestCount`) → "dưới 5 sinh viên" (`formatCount`) | C2, P51: `null` không phải 0, và người đọc phải biết vì sao không có số |

## Review Focus

1. Số `null` hiện thành `NaN`, `0` hay ô trống → `—`, hoặc "dưới 5 sinh viên" với số đếm bị che. Test `formatCount explains a hidden count` (Task 1) và `renders dashes for empty classes` (Task 2).
2. Giảng viên không phụ trách (403) hay bài không tồn tại (404) → thông báo rõ từ `getErrorMessage`, không vòng chuyển trang, không bảng "0 bài" giả. Test `shows the API error instead of an empty table` (Task 2).
3. Hàng "Không gắn được mục" mất khi `unmapped` khác 0, hoặc hiện khi bằng 0. Test `toBridgeRows appends unmapped only when non-empty` (Task 1).
4. Chữ trong nháp AI có thẻ `<script>` → hiện nguyên văn, không chạy. Test `renders draft text as plain text` (Task 3).
5. `/health` bị middleware chặn hoặc chuyển hướng → 200 không cookie. Kiểm bằng `curl` trên bản standalone (Task 5); `frontend/src/middleware.ts` chỉ xét `/login`, `/register`, `/dashboard`, `/` và `PROTECTED_PREFIXES` của `frontend/src/lib/routes.ts`; `/health` không nằm trong đó.
6. Tab mới làm mất hoặc đổi trang câu hỏi của M3e → tab mặc định vẫn là "Câu hỏi theo mục", `components/dashboard/report/report.test.tsx` của M3e xanh nguyên.
7. Xoá dữ liệu xong nhưng store hay cache TanStack Query còn dữ liệu của người đó → `queryClient.clear()` và `logout()` của store rồi về `/login`, như `LogoutMutation` đang làm. Test `delete data logs out and redirects` (Task 4).
8. Hộp xoá hứa nhiều hơn việc hệ thống làm → liệt kê phần còn giữ. Test `dialog names what is kept` (Task 4).

## File

| File | Trách nhiệm | Task |
|---|---|---|
| `frontend/src/test/fixtures/browser-contract/{report-outcomes,report-bridge,improvement-draft}.json` (mới) | Bản sao F-M6-3…5 | 1 |
| `frontend/src/interface/report.interface.ts` (mới) | Kiểu C1-C3, C8 | 1 |
| `frontend/src/services/report.service.ts`, `report.keys.ts` (M3e), `report.service.test.ts` (mới); `me-data.service.ts`, `me-data.service.test.ts` (mới) | Gọi API, query key | 1 |
| `frontend/src/lib/api-error.ts`, `api-error.test.ts` | Câu lỗi (E7) | 1 |
| `frontend/src/lib/report-format.ts`, `report-format.test.ts` (mới) | Định dạng, dựng hàng, nhãn nháp | 1 |
| `frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx` (M3e) | Bốn tab | 2, 3 |
| `frontend/src/components/dashboard/report/{OutcomeReport,BridgeTable,ImprovementDrafts}.tsx`, `outcome-report.test.tsx` (mới) | Ba tab mới và test | 2, 3 |
| `frontend/src/components/Header.tsx`, `frontend/src/components/header-delete-data.test.tsx`, `frontend/src/const/erasure-notice.ts` (mới) | Mục "Xoá tài khoản và dữ liệu của tôi" | 4 |
| `frontend/next.config.ts`, `frontend/src/app/health/route.ts`, `frontend/Dockerfile`, `frontend/.dockerignore` | Build triển khai | 5 |

---

### Task 1: Fixture, kiểu, service, mã lỗi, hàm định dạng

**Files:**
- Create: `frontend/src/test/fixtures/browser-contract/report-outcomes.json`, `frontend/src/test/fixtures/browser-contract/report-bridge.json`, `frontend/src/test/fixtures/browser-contract/improvement-draft.json`, `frontend/src/interface/report.interface.ts`, `frontend/src/services/me-data.service.ts`, `frontend/src/services/me-data.service.test.ts`, `frontend/src/services/report.service.test.ts`, `frontend/src/lib/report-format.ts`, `frontend/src/lib/report-format.test.ts`
- Modify: `frontend/src/services/report.service.ts`, `frontend/src/services/report.keys.ts`, `frontend/src/lib/api-error.ts`, `frontend/src/lib/api-error.test.ts`

**Interfaces:**
- Consumes: C1-C3, C8; `fetchQuestionReport` (`report.service.ts`), `reportKeys`, `questionReportQueryOptions` (`report.keys.ts`, M3e); `ApiError`, `getErrorMessage`, `API_ERROR_MESSAGES`; `axiosClient`; `readJsonFixture`.
- Produces:
  - Kiểu `OutcomeReportView`, `BridgeReportView`, `ImprovementDraftView`, `DeletedCounts` đúng C1-C3, C8
  - `reportKeys` thêm `outcomes: (id: string, includeDraft: boolean)`, `bridge: (id: string, includeDraft: boolean)`, `drafts: (id: string)` (giữ nguyên khoá của M3e), kèm `outcomeReportQueryOptions(id, includeDraft)`, `bridgeReportQueryOptions(id, includeDraft)`, `draftsQueryOptions(id)` cùng kiểu `questionReportQueryOptions`; `fetchOutcomeReport(id, includeDraft)` → `GET /assignments/${id}/reports/outcomes` có `params: { include: 'draft' }` chỉ khi `includeDraft`; `fetchBridgeReport(id, includeDraft)`; `fetchDrafts(id)`; `createDraft(id)` → `POST …/improvement-drafts` body `{}`; `updateDraft(id, draftId, editedText)` → `PATCH`; mỗi hàm trả `res.data` (K9)
  - `deleteMyData(): Promise<{ deleted: DeletedCounts; gradingJobs: 'erased' | 'pending' }>` → `axiosClient.delete('/me/data')`
  - `API_ERROR_MESSAGES` thêm mã E7
  - `DISTRIBUTION_LABELS = ['0–20%', '20–40%', '40–60%', '60–80%', '80–100%']`
  - `formatCount(n: number | null): string` (`null` → `'dưới 5 sinh viên'`; E9)
  - `type BridgeRow = BridgeReportView['rows'][number] & { key: string }`; `toBridgeRows(view): BridgeRow[]` — thêm hàng `key: 'unmapped'`, `section: '—'`, `title: 'Không gắn được mục'` khi `unmapped` khác 0
  - `draftStatusLabel(d: ImprovementDraftView): string` (E4)

- [ ] **Step 1: Chép fixture** F-M6-3, F-M6-4, F-M6-5: `cp backend/test/fixtures/browser-contract/{report-outcomes,report-bridge,improvement-draft}.json frontend/src/test/fixtures/browser-contract/` ở gốc repo, rồi `diff -r backend/test/fixtures/browser-contract frontend/src/test/fixtures/browser-contract` → không in gì (M6d Task 2 bị cắt thì không có F-M6-5).
- [ ] **Step 2: Viết test**:
  - `report-format.test.ts`: `toBridgeRows appends unmapped only when non-empty` — với `readJsonFixture('report-bridge.json')` hàng cuối `key 'unmapped'`, `questionCount 1`; `formatCount explains a hidden count` — `6` → `'6'`, `0` → `'0'`, `null` → `'dưới 5 sinh viên'`; sửa `unmapped` thành `{0, 0}` → không thêm; `draftStatusLabel` — `ai_draft`/`edited` → đúng hai nhãn E4
  - `report.service.test.ts`: `fetchOutcomeReport('665f00000000000000000601', true)` gọi `axiosClient.get` với `params: { include: 'draft' }`, `false` → không `params.include`; trả đúng `report-outcomes.json`; `createDraft` gửi `{}`; `reportKeys.questions` của M3e không đổi
  - `me-data.service.test.ts`: `deleteMyData` gọi `axiosClient.delete('/me/data')`, trả `res.data`
  - `api-error.test.ts`: `it.each(['bridge_empty', 'class_too_small', 'role_not_supported', 'auth_rate_limited', 'user_rate_limited'])` — `getErrorMessage(new ApiError(…, code))` khác câu chung; `bridge_empty` đúng chuỗi E7
- [ ] **Step 3: Chạy** `cd frontend && npx vitest run src/lib src/services` → test mới FAIL.
- [ ] **Step 4: Viết** interface, service (đúng kiểu hàm `fetchQuestionReport`), mã lỗi, `report-format.ts`.
- [ ] **Step 5: Chạy lại** → PASS; `npm test` (gồm M1g, M3e) → PASS; `npx tsc --noEmit` → sạch.
- [ ] **Step 6: Commit**: `git add -- frontend/src/test/fixtures/browser-contract/report-outcomes.json frontend/src/test/fixtures/browser-contract/report-bridge.json frontend/src/test/fixtures/browser-contract/improvement-draft.json frontend/src/interface/report.interface.ts frontend/src/services/me-data.service.ts frontend/src/services/me-data.service.test.ts frontend/src/services/report.service.test.ts frontend/src/lib/report-format.ts frontend/src/lib/report-format.test.ts frontend/src/services/report.service.ts frontend/src/services/report.keys.ts frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts && git commit -m "feat(frontend): add report types, services and formatting helpers" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/test/fixtures/browser-contract/report-outcomes.json frontend/src/test/fixtures/browser-contract/report-bridge.json frontend/src/test/fixtures/browser-contract/improvement-draft.json frontend/src/interface/report.interface.ts frontend/src/services/me-data.service.ts frontend/src/services/me-data.service.test.ts frontend/src/services/report.service.test.ts frontend/src/lib/report-format.ts frontend/src/lib/report-format.test.ts frontend/src/services/report.service.ts frontend/src/services/report.keys.ts frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts`

### Task 2: Trang báo cáo: chuẩn đầu ra và bảng nối

**Files:**
- Create: `frontend/src/components/dashboard/report/OutcomeReport.tsx`, `frontend/src/components/dashboard/report/BridgeTable.tsx`, `frontend/src/components/dashboard/report/outcome-report.test.tsx`
- Modify: `frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx`

**Interfaces:**
- Consumes: Task 1; `formatRate`, `QuestionReportView` (M3e); `formatAttainment` (`frontend/src/lib/assessment.ts`, M5).
- Produces: `Tabs` key `questions` (mặc định, giữ nguyên `Card` và `QuestionReportView` đang có), `outcomes`, `bridge`, `drafts` (Task 3); tab ẩn không gọi API (antd `Tabs` chỉ render tab đang mở lần đầu); `Switch` "Tính cả bài chưa duyệt" điều khiển `includeDraft` cho tab `outcomes` và `bridge`; `OutcomeReport({ view })`, `BridgeTable({ view })`.
  - Tab `outcomes`: `Statistic` "Số bài được tính" (`studentCount`), "Bài chờ duyệt" (`pendingCount`); `Alert` `warning` khi `includesDrafts`; `Table` CĐR của đề (mã, mô tả, mức đạt trung bình `Progress` có `format={() => formatAttainment(meanAttainment)}`, tỉ lệ đạt `formatRate`, 5 cột theo `DISTRIBUTION_LABELS`), `Table` CĐR môn, `Table` tiêu chí (mã, tên, ngưỡng và điểm trung bình `formatAttainment`, tỉ lệ không đạt `formatRate`, `Tag` `topIssues` "nhãn × số lần", "Thiếu điểm: n" khi `missingCount > 0`); `studentCount === 0` → `Empty` "Chưa có bài nào được duyệt"
  - Tab `bridge`: `Statistic` "Yêu cầu xin code" (`formatCount(codeRequestCount)`, ghi chú "chỉ số tổng, không theo sinh viên"); `Table` hàng `toBridgeRows` (mục, tiêu đề, số câu hỏi, số câu chuyển, tỉ lệ phản hồi sai, tiêu chí `Tag` "C2: 33% không đạt")
  - Lỗi query → `Result` với `getErrorMessage(error)`; không tự chuyển trang
  - Trang chi tiết bài đã có link tới trang này (M3e); không sửa `dashboard/assignment/[id]/page.tsx`

- [ ] **Step 1: Viết test** `outcome-report.test.tsx`: `opens on the question tab` — render trang → thấy "Thống kê câu hỏi theo mục", `fetchOutcomeReport` chưa được gọi; `OutcomeReport` với `report-outcomes.json` hiện `CĐR1`, `68%` và điểm trung bình C2 `66%` (làm tròn xuống, `formatAttainment`), tỉ lệ đạt `67%` và tỉ lệ không đạt `33%` (`formatRate`), `Nhóm test: biên × 1`, `Bài chờ duyệt` = `1`; `renders dashes for empty classes` — `studentCount 0`, mọi số `null` → `Empty` và không chữ `NaN`; `BridgeTable` với `report-bridge.json` hiện hàng `3.2`, `C2: 33% không đạt`, hàng `Không gắn được mục`, chữ `dưới 5 sinh viên` ở "Yêu cầu xin code"; `shows the API error instead of an empty table` — trang tab với `fetchOutcomeReport` bị `vi.spyOn` ném `ApiError` 403 không có `code` → hiện đúng `getErrorMessage(error)`, không có `Table`.
- [ ] **Step 2: Chạy** `cd frontend && npx vitest run src/components/dashboard/report` → FAIL.
- [ ] **Step 3: Viết** hai component, sửa trang.
- [ ] **Step 4: Chạy lại** → PASS; verify lane `frontend` → sạch.
- [ ] **Step 5: Commit**: `git add -- "frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx" frontend/src/components/dashboard/report/OutcomeReport.tsx frontend/src/components/dashboard/report/BridgeTable.tsx frontend/src/components/dashboard/report/outcome-report.test.tsx && git commit -m "feat(frontend): show class outcome report and section bridge" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- "frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx" frontend/src/components/dashboard/report/OutcomeReport.tsx frontend/src/components/dashboard/report/BridgeTable.tsx frontend/src/components/dashboard/report/outcome-report.test.tsx`

### Task 3: Tab nháp gợi ý (cắt số 1)

**Files:**
- Create: `frontend/src/components/dashboard/report/ImprovementDrafts.tsx`
- Modify: `frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx`, `frontend/src/components/dashboard/report/outcome-report.test.tsx`

**Interfaces:**
- Consumes: `fetchDrafts`, `createDraft`, `updateDraft`, `reportKeys.drafts`, `draftStatusLabel` (Task 1); `getErrorMessage`.
- Produces: `ImprovementDrafts({ assignmentId })` — đọc `studentCount` (không tính bài chưa duyệt) từ `outcomeReportQueryOptions(assignmentId, false)`: dưới 5 → không có nút tạo, thay bằng `Alert` "Ít hơn 5 bài: số liệu có thể chỉ ra từng sinh viên" (P51; server vẫn là nơi quyết định, C3); từ 5 → nút "Tạo nháp gợi ý" (`loading`, `disabled` khi `isPending`); mỗi nháp một mục `Collapse` có `Tag` theo E4, thời điểm tạo, model, `promptVersion`; nội dung `<pre>` của `editedText ?? aiText`; nút "Xem bản AI gốc" khi đã sửa; `Input.TextArea` + "Lưu bản sửa" (`updateDraft`, tối đa 20.000 ký tự, khoá khi rỗng sau `trim`); kết quả qua `toast` với `getErrorMessage`; sau tạo/sửa `invalidateQueries({ queryKey: reportKeys.drafts(id) })`.

- [ ] **Step 1: Viết test** (thêm vào `outcome-report.test.tsx`): `fetchDrafts` trả `[improvement-draft.json]` → hiện nhãn "Nháp do AI tạo — giảng viên kiểm tra trước khi dùng" và `Mục 3.2`; `renders draft text as plain text` — `aiText` chứa `<script>alert(1)</script>` → `screen.getByText` thấy nguyên chuỗi, `document.querySelector('script')` trong vùng render là `null`; `createDraft` ném `ApiError(409, 'bridge_empty')` → toast có câu E7; `a class of four cannot create a draft` và `a class of five can` — `studentCount` 4 → không có nút, có câu P51; 5 → có nút; nháp cũ vẫn hiện ở cả hai; nút "Lưu bản sửa" khoá khi ô chỉ có khoảng trắng.
- [ ] **Step 2: Chạy** `cd frontend && npx vitest run src/components/dashboard/report` → FAIL.
- [ ] **Step 3: Viết** component và gắn vào tab `drafts`; `grep -rn "dangerouslySetInnerHTML" frontend/src/components/dashboard "frontend/src/app/(dashboard)"` → không có dòng nào.
- [ ] **Step 4: Chạy lại** → PASS; verify lane `frontend` → sạch.
- [ ] **Step 5: Commit**: `git add -- frontend/src/components/dashboard/report/ImprovementDrafts.tsx "frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx" frontend/src/components/dashboard/report/outcome-report.test.tsx && git commit -m "feat(frontend): create and edit labelled AI improvement drafts" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/dashboard/report/ImprovementDrafts.tsx "frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx" frontend/src/components/dashboard/report/outcome-report.test.tsx`

### Task 4: Nút xoá dữ liệu

**Files:**
- Create: `frontend/src/components/header-delete-data.test.tsx`, `frontend/src/const/erasure-notice.ts`
- Modify: `frontend/src/components/Header.tsx`

**Interfaces:**
- Consumes: `deleteMyData` (Task 1); `getErrorMessage`; `role`, `logout()` của `useAuthStore` (`frontend/src/stores/useAuthStore.ts`; `Header` đã đọc `role`).
- Produces: trong `Header`, `userMenuItems` thêm mục `key: 'delete-data'`, nhãn "Xoá tài khoản và dữ liệu của tôi", chỉ khi `role === 'user'` (E5); `handleMenuClick` xử lý `delete-data` trước nhánh `router.push(e.key)`; `Modal.confirm` tiêu đề "Xoá tài khoản và dữ liệu của bạn?", nội dung là `ERASURE_NOTICE` ở file mới `frontend/src/const/erasure-notice.ts` (E5):
    - Xoá: lịch sử hỏi đáp, câu chuyển giảng viên, thông báo, bài nộp cùng kết quả chấm, tài khoản. Không khôi phục được
    - Còn giữ: bài do giảng viên tải lên cho cả lớp; mục FAQ giảng viên đã soạn, có thể chứa câu chữ của bạn; nháp gợi ý cải tiến (chỉ số tổng hợp của lớp); nhật ký kỹ thuật ở Langfuse (mã giả danh, thời điểm, model, số token; không có chữ câu hỏi, `ai/app/tracing.py:3-4`); bản sao lưu đã xuất trước lúc xoá; chữ đã gửi nhà cung cấp LLM
    - Hiện chưa có thời hạn lưu cho phần còn giữ
  ; xác nhận → `deleteMyData` → `queryClient.clear()` và `logout()` của store (hàm này chỉ đặt `user` về `null`; không gọi `LogoutUser` như `LogoutMutation`, vì server đã xoá cookie và tài khoản); `gradingJobs === 'pending'` → toast "Đã xoá tài khoản. Kết quả chấm còn lại sẽ được xoá trong ít phút." → `router.push('/login')`; lỗi → `toast.error(getErrorMessage(err))`.

- [ ] **Step 1: Viết test** `header-delete-data.test.tsx` (mock `next/navigation` `useRouter`, đặt `useAuthStore.setState({ role })`): vai trò `lecture` → không có mục; `delete data logs out and redirects` — vai trò `user`, mở menu, bấm mục, xác nhận → `deleteMyData` được gọi một lần, store `user` là `null`, query đã nạp trước đó không còn trong `queryClient`, `push('/login')`; `dialog names what is kept` — hộp mở ra có đủ sáu mục "Còn giữ" và câu về thời hạn, không có chữ "toàn bộ"; `pending grading jobs are mentioned`; `deleteMyData` ném `ApiError(403, 'role_not_supported')` → toast câu E7, không chuyển trang.
- [ ] **Step 2: Chạy** `cd frontend && npx vitest run src/components/header-delete-data.test.tsx` → FAIL.
- [ ] **Step 3: Viết** phần sửa.
- [ ] **Step 4: Chạy lại** → PASS; verify lane `frontend` → sạch.
- [ ] **Step 5: Commit**: `git add -- frontend/src/components/Header.tsx frontend/src/const/erasure-notice.ts frontend/src/components/header-delete-data.test.tsx && git commit -m "feat(frontend): add self-service data deletion" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/Header.tsx frontend/src/const/erasure-notice.ts frontend/src/components/header-delete-data.test.tsx`

### Task 5: Build standalone, `/health`, Dockerfile

**Files:**
- Create: `frontend/src/app/health/route.ts`, `frontend/Dockerfile`, `frontend/.dockerignore`
- Modify: `frontend/next.config.ts` (đang rỗng)

**Interfaces:**
- Produces: `next.config.ts` `output: 'standalone'`; `GET /health` → `Response.json({ status: 'ok' })` (C5); Dockerfile ba stage `node:22-bookworm-slim` (tag chưa kiểm chứng): `deps` (`npm ci`), `build` (`ARG NEXT_PUBLIC_API_BASE_URL`, `ENV` cùng tên, `npm run build`), `run` (chép `.next/standalone`, `.next/static` vào `.next/static`, `public`; `ENV PORT=3000 HOSTNAME=0.0.0.0`; `USER node`; `EXPOSE 3000`; `HEALTHCHECK` `node -e` fetch `http://127.0.0.1:3000/health`; `CMD ["node", "server.js"]`); `.dockerignore`: `node_modules`, `.next`, `.env*`, `env.txt`, `test-results`.

- [ ] **Step 1: Kiểm trước** (bước "fail" của task build): `cd frontend && npm run build && ls .next/standalone/server.js` → không có file (chưa `standalone`).
- [ ] **Step 2: Sửa** `next.config.ts`, thêm route `health`, Dockerfile, `.dockerignore`.
- [ ] **Step 3: Chạy** `cd frontend && npx tsc --noEmit && npm run build` → sạch; `ls .next/standalone/server.js` có file.
- [ ] **Step 4: Chạy thử standalone**: `cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/` rồi chạy nền `PORT=3999 HOSTNAME=127.0.0.1 node .next/standalone/server.js`, ghi PID; `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3999/health` → `200` (không cookie), `curl -s http://127.0.0.1:3999/health` → `{"status":"ok"}`; dừng đúng PID đã ghi. Cổng 3999 bận → chọn cổng trống khác, ghi vào ledger.
- [ ] **Step 5: Commit**: `git add -- frontend/src/app/health/route.ts frontend/Dockerfile frontend/.dockerignore frontend/next.config.ts && git commit -m "build(frontend): produce a standalone image with health route" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/app/health/route.ts frontend/Dockerfile frontend/.dockerignore frontend/next.config.ts`

---

## Self-review

1. **Spec coverage**: mục 11.5 → Task 2 (hai tab) + Task 3 (nhãn E4); mục 11.4 (bản AI cạnh bản sửa) → Task 3 "Xem bản AI gốc"; mục 12.4 → `codeRequestCount`; mục 7.2, 12.2 → Task 4; mục 15 (một máy, compose) → Task 5; mục 5.5 (Vitest) → mọi task. Số job (mục 14) thuộc M4f.
2. **Step scan:** hàm thuần và component có test với chuỗi chính xác lấy từ fixture.
3. **Type consistency:** kiểu Task 1 khớp C1-C3, C8 và F-M6-3…5; `reportKeys` giữ khoá M3e; mã lỗi chỉ gồm mã có trong `ERROR_CODES` sau M6 (không `ai_rejected`, `invalid_query`, `draft_not_found`). `class_too_small` do M6d Task 2 thêm ở backend, `user_rate_limited` và `auth_rate_limited` do m6i Task 1, 2.
4. **Không lặp code mốc khác:** không tạo lại `report.service.ts`, không `formatRate` riêng, không cài Vitest, không `@playwright/test` trong `frontend/`.
5. **Review Focus:** 8 dòng; bảy dòng có test Vitest, một dòng kiểm bằng `curl` và E2E M6g.
6. **Proportion:** năm task nhỏ, không thân component viết sẵn.
