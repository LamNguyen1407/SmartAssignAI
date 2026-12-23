# M5i: Giao diện sinh viên — đồng ý bản 3, nộp đánh giá, báo cáo (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Sinh viên đồng ý câu chữ bản 3 (có ý về đánh giá bài), nộp bài ở chế độ `assessment`, theo dõi bài đã nộp, và đọc báo cáo sau khi giảng viên công bố.

**Architecture:**
- Trang người dùng viết bằng shadcn/ui, không antd.
- Đồng ý dùng lại nguyên bộ của M1: `LLM_CONSENT_VI`, `LlmConsentCard`, `llmConsentQueryOptions`. Task 1 chỉ tăng `version` lên 3 và sửa câu chữ (D36).
- Logic là hàm thuần ở `frontend/src/lib/`; component có Testing Library khi có hành vi đáng kiểm.
- Dùng lại kiểu, service, key, hàm định dạng, `CodeLines` của m5h và phần nộp file của M4. Sinh viên chỉ thấy `report` (H4); frontend không lọc thêm vì backend đã bỏ phần ẩn (D3).

**Tech Stack:** Next.js 15.5, React 19, TanStack Query v5, shadcn/ui (`frontend/src/components/ui/`), Tailwind v4, Vitest + Testing Library. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): mục 11.2, 11.3, 11.5, 12.2. Hợp đồng H4, H6, F-M5-6: [hợp đồng M5](2026-12-11-m5-contracts.md). Quyết định D3, D10, D21, D24, D26, D36: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane `frontend`.** Chỉ tạo, sửa file dưới `frontend/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `ai/`, `backend/`; hợp đồng giữa lane chỉ ở [hợp đồng M5](2026-12-11-m5-contracts.md) và [fixture M5](2026-12-11-m5-fixtures.md). Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Quy ước:** skill `.claude/skills/frontend-best-practices/SKILL.md`: service + key factory + `queryOptions`; không `any`; mỗi màn đủ loading, error, empty, success; lỗi qua `getErrorMessage`, không hiện `message` thô của server. Trang người dùng dùng shadcn, dashboard dùng antd. Không thêm dependency hay component shadcn mới.
- **Test:** Vitest, mock ở biên service (`vi.mock`); fixture đọc bằng `readJsonFixture` (`frontend/src/test/fixtures.ts`).
- **Không điểm tổng** ở bất cứ đâu (D26).
- **Verify:** `cd frontend && npx tsc --noEmit && npm test && npm run build`.
- Sau m5h.
- Câu chữ đồng ý chỉ nói điều code làm được; không tự đổi câu đã ghi ở Task 1.

## Cần từ mốc trước

| Nguồn | Tên |
|---|---|
| M1 (code) | `LLM_CONSENT_VI` (`frontend/src/const/llmConsent.ts`: `version` 2, 4 ý), `LlmConsentCard` (`frontend/src/components/chat/LlmConsentCard.tsx`, props `{onAccepted}`) và `LlmConsentCard.test.tsx` (đang khẳng định 4 ý và `version` 2), `consentKeys.llm()`, `llmConsentQueryOptions` (`frontend/src/services/consent.service.ts`), `ApiError`, `getErrorMessage`, `readJsonFixture`; `frontend/src/middleware.ts` (mảng `protectedRoutes`) |
| M4 (code) | `validateSubmitFiles`, `submitErrorMessage` (`frontend/src/lib/self-check-files.ts`); `checkConfigQueryOptions` (`frontend/src/services/checkConfig.keys.ts`; view có `ready`, `submitFiles`); `SelfCheckForm.tsx` (khuôn một ô chọn nhiều file, chặn nộp hai lần); trang `frontend/src/app/(user)/self-check/page.tsx` |
| m5h | Kiểu H4 (`StudentReport`, `StudentEvidence`, field M5 của `SubmissionView`, `SubmissionListItem`); `submitForAssessment`, `fetchMyAssessments`, `fetchSubmissionFile` (`frontend/src/services/submission.service.ts`); `submissionKeys` (`myAssessments`, `file("student", …)`); `submissionQueryOptions`; `formatAttainment`, `assessmentStatusLabel`, (`frontend/src/lib/assessment.ts`); `CodeLines`; F-M5-6 đã tạo ở m5h Task 1 |

## Review Focus

1. Sinh viên đồng ý bản 2 (trước M5) mở trang nộp → backend trả `consentedAt: null` → thẻ đồng ý hiện lại với ý mới → test ở Task 2.
2. `POST` nộp trả 409 `llm_consent_required` (phiên bản đổi khi trang đang mở) → trang hiện lại thẻ đồng ý, không báo lỗi chung → test ở Task 2.
3. Nộp lại đúng nội dung cũ (`reused: true`) → câu "dùng lại kết quả lần nộp trước" → test ở Task 2.
4. Báo cáo có `score = null`, `comment = null`, luật `ok = null` → "Chưa đủ bằng chứng"/"chưa đủ dữ liệu", bỏ khối nhận xét → test ở Task 3.
5. Trích dẫn trỏ tới file không đọc được (404, 413) → khung code hiện thông báo, phần còn lại của báo cáo vẫn hiện → test ở Task 3.

## Cấu trúc file

| Path (dưới `frontend/src/`) | Trách nhiệm | Task |
|---|---|---|
| `const/llmConsent.ts`, `lib/routes.ts`, `middleware.ts` | Đồng ý bản 3, route bảo vệ | 1 |
| `lib/assessmentSubmit.ts`, `components/assessment/{AssessmentSubmitForm,MyAssessmentList,AssessmentSubmitPanel}.tsx`, `app/(user)/assignment/[id]/assessment/page.tsx` | Nộp, danh sách bài của mình | 2 |
| `lib/studentReport.ts`, `components/assessment/{StudentReportView,EvidenceItem,CodeExcerpt}.tsx`, `app/(user)/submission/[id]/page.tsx` | Báo cáo | 3 |

---

### Task 1: Đồng ý bản 3 và route bảo vệ

**Files:**
- Create: `frontend/src/lib/routes.ts`, `frontend/src/lib/routes.test.ts`
- Modify: `frontend/src/const/llmConsent.ts`, `frontend/src/components/chat/LlmConsentCard.test.tsx`, `frontend/src/middleware.ts`

**Interfaces:**
- Produces:
  - `LLM_CONSENT_VI.version = 3` (bằng `LLM_CONSENT_VERSION` của m5f Task 1). Sửa chú thích đầu file: "Wording version 3 (M5 plan). Points 4 and 5 still need the repo owner's approval before release."; không ghi là đã duyệt. Ý 1–3 giữ nguyên. **Ý 4 thay bằng đúng câu này** (chép từ chỉ mục M3, mục "Còn chờ chủ repo", O8; bản 2 không còn đúng khi có câu hỏi chuyển cho giảng viên): "Câu hỏi và câu trả lời được lưu trong hệ thống (nhóm phát triển xem được để kiểm tra chất lượng) cho tới khi bạn xoá cuộc hội thoại; riêng câu hỏi bạn chuyển cho giảng viên, kèm câu trả lời của bot, vẫn được giữ lại sau khi xoá và có thể trở thành mục FAQ của cả lớp, không kèm tên bạn; hiện chưa có nút xoá toàn bộ dữ liệu." Người điều phối kiểm M3 đã có trong `main` trước khi phát hành bản 3; chưa có thì báo lại, vì câu này nói về chức năng của M3. **Thêm ý thứ năm**, đúng câu này: "Khi bạn nộp bài ở chế độ đánh giá, mã nguồn trong các tệp phải nộp cũng được gửi tới các nhà cung cấp trên để viết nhận xét nháp. Trước khi gửi, hệ thống ẩn những dòng khớp với họ tên, email hoặc mã số trong tài khoản của bạn, nhưng có thể sót: đừng ghi thông tin cá nhân trong bài. Giảng viên duyệt và có thể sửa nhận xét trước khi bạn thấy. Tự kiểm tra trước khi nộp không gửi bài cho nhà cung cấp AI."
  - `PROTECTED_PREFIXES = ["/files", "/chat", "/profile", "/self-check", "/assignment", "/submission"]`, `isProtectedPath(pathname): boolean` (đúng khi `pathname === "/"`, bằng một prefix, hoặc bắt đầu bằng `prefix + "/"`). `middleware.ts` thay mảng `protectedRoutes` và điều kiện đi kèm bằng hàm này; phần khác không đổi.

- [ ] **Step 1: Sửa `LlmConsentCard.test.tsx`** (đổi có chủ đích, D36): 5 ý, `version` 3, `points[3]` bằng đúng câu mới của ý 4 (chứa "chuyển cho giảng viên", "vẫn được giữ lại sau khi xoá"), `points[4]` chứa "chế độ đánh giá", "có thể sót", "Giảng viên duyệt", "Tự kiểm tra". **Viết `routes.test.ts`**: `/submission/x`, `/assignment/x/assessment`, `/self-check`, `/chat`, `/` → `true`; `/login`, `/register`, `/dashboard`, `/submissions-help` → `false`
- [ ] **Step 2: Chạy `cd frontend && npm test -- src/lib/routes src/components/chat/LlmConsentCard`** — Expected: FAIL (chưa có `routes`; 4 ý thay vì 5)
- [ ] **Step 3: Sửa `llmConsent.ts`, viết `routes.ts`, sửa `middleware.ts`**
- [ ] **Step 4: Chạy `npm test`, `npx tsc --noEmit`** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- frontend/src/lib/routes.ts frontend/src/lib/routes.test.ts frontend/src/const/llmConsent.ts frontend/src/components/chat/LlmConsentCard.test.tsx frontend/src/middleware.ts && git commit -m "feat(frontend): ask for consent version 3 and protect the assessment pages" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/lib/routes.ts frontend/src/lib/routes.test.ts frontend/src/const/llmConsent.ts frontend/src/components/chat/LlmConsentCard.test.tsx frontend/src/middleware.ts
```

### Task 2: Trang nộp đánh giá và danh sách bài của mình

**Files:**
- Create: `frontend/src/lib/assessmentSubmit.ts`, `frontend/src/lib/assessmentSubmit.test.ts`, `frontend/src/components/assessment/AssessmentSubmitForm.tsx`, `frontend/src/components/assessment/MyAssessmentList.tsx`, `frontend/src/components/assessment/AssessmentSubmitPanel.tsx`, `frontend/src/components/assessment/AssessmentSubmitPanel.test.tsx`, `frontend/src/app/(user)/assignment/[id]/assessment/page.tsx`
- Modify: `frontend/src/app/(user)/self-check/page.tsx` (khi đã chọn bài: một liên kết "Nộp để đánh giá" tới `/assignment/<id>/assessment`, và một câu "Khi đánh giá, kết quả kiểm bộ nhớ có thể khác: chương trình phải kết thúc bình thường (không dùng _exit, quick_exit) và không can thiệp vào công cụ kiểm bộ nhớ.")

**Interfaces:**
- Consumes: bảng "Cần từ mốc trước"
- Produces:
  - `submitOutcome(result: {reused: boolean} | {error: unknown}): {kind: "created" | "reused" | "need_consent" | "error"; message: string}`
    - `reused: true` → "Bài này giống lần nộp trước nên hệ thống dùng lại kết quả cũ.";
    - `reused: false` → "Đã nhận bài. Báo cáo hiện khi giảng viên công bố.";
    - mã `llm_consent_required` (đọc từ `ApiError.code` hoặc `AxiosError.response.data.code`) → `need_consent`;
    - lỗi khác → `error`, câu của `submitErrorMessage` (M4; 413 là "Mỗi tệp tối đa 256 KB.").
  - `AssessmentSubmitPanel({assignmentId})`: `llmConsentQueryOptions()`; `consentedAt == null` → `LlmConsentCard`, `onAccepted` huỷ cache `consentKeys.llm()`. Đã đồng ý → `AssessmentSubmitForm` và `MyAssessmentList`. Trang chỉ đọc `id` từ URL và dựng panel này.
  - `AssessmentSubmitForm`: một ô chọn nhiều file (nhãn "Chọn tệp bài làm"), `validateSubmitFiles` trước khi gửi, chặn nộp hai lần như `SelfCheckForm`; `ready == false` → câu "Giảng viên chưa mở nộp bài đánh giá cho bài tập lớn này."; dưới nút có câu "Số lần nộp đánh giá có giới hạn và mỗi lúc chỉ xử lý một bài. Hãy tự kiểm tra trước khi nộp." (không ghi con số, vì đó là cấu hình của backend; hết lượt thì hiện câu của `assessment_limit_reached`, D22). Nút **"Nộp để đánh giá"**. `need_consent` → huỷ cache `consentKeys.llm()`; `created`/`reused` → toast, huỷ cache `submissionKeys.list(assignmentId)`.
  - `MyAssessmentList`: `fetchMyAssessments(assignmentId)`, mới nhất trước; mỗi dòng: thời điểm, `Badge` "Bài được tính" khi `isLatest`, trạng thái là `assessmentStatusLabel(assessmentStatus ?? "pending")`: "Đã nhận" hoặc "Đã công bố". Không đọc `status` hay `stage`: backend trả giá trị cố định cho sinh viên trước công bố (D54). Bài `released` có liên kết "Xem báo cáo" tới `/submission/<id>`. Không tự làm mới theo chu kỳ, vì trạng thái chỉ đổi khi giảng viên công bố; làm mới khi quay lại tab (mặc định của TanStack Query) và có nút "Làm mới". Rỗng → "Bạn chưa nộp bài nào ở chế độ đánh giá".

- [ ] **Step 1: Viết `assessmentSubmit.test.ts`**: hai nhánh `reused`; `new ApiError(409, "llm_consent_required")` và `AxiosError` cùng mã → `need_consent`; `assessment_not_ready`, `assessment_in_progress`, `assessment_limit_reached` → `error`, câu không chứa mã tiếng Anh
- [ ] **Step 2: Viết `AssessmentSubmitPanel.test.tsx`** (`QueryClientProvider` mới mỗi test, `vi.mock` service)
  - `consentedAt: null` → thấy "Tôi đồng ý", không thấy "Nộp để đánh giá" (Review Focus 1).
  - `submitForAssessment` ném 409 `llm_consent_required`, lần đọc đồng ý sau trả `null` → thẻ đồng ý hiện lại (Review Focus 2).
  - Trả `reused: true` → câu dùng lại (Review Focus 3). Thiếu file → không gọi service.
  - Danh sách: bài `released` có liên kết `/submission/<id>`; bài `assessmentStatus: "pending"` hiện "Đã nhận", không có liên kết, không có chữ "Đang chấm".
- [ ] **Step 3: Chạy `cd frontend && npm test -- src/lib/assessmentSubmit src/components/assessment`** — Expected: FAIL
- [ ] **Step 4: Viết hàm, ba component, trang; thêm liên kết** (đủ loading, lỗi có nút thử lại, rỗng, có dữ liệu)
- [ ] **Step 5: Chạy `npm test`, `npx tsc --noEmit`** — Expected: PASS
- [ ] **Step 6: Commit**

```bash
git add -- frontend/src/lib/assessmentSubmit.ts frontend/src/lib/assessmentSubmit.test.ts frontend/src/components/assessment/AssessmentSubmitForm.tsx frontend/src/components/assessment/MyAssessmentList.tsx frontend/src/components/assessment/AssessmentSubmitPanel.tsx frontend/src/components/assessment/AssessmentSubmitPanel.test.tsx 'frontend/src/app/(user)/assignment/[id]/assessment/page.tsx' 'frontend/src/app/(user)/self-check/page.tsx' && git commit -m "feat(frontend): let students submit for assessment" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/lib/assessmentSubmit.ts frontend/src/lib/assessmentSubmit.test.ts frontend/src/components/assessment/AssessmentSubmitForm.tsx frontend/src/components/assessment/MyAssessmentList.tsx frontend/src/components/assessment/AssessmentSubmitPanel.tsx frontend/src/components/assessment/AssessmentSubmitPanel.test.tsx 'frontend/src/app/(user)/assignment/[id]/assessment/page.tsx' 'frontend/src/app/(user)/self-check/page.tsx'
```

### Task 3: Trang báo cáo của sinh viên

**Files:**
- Create: `frontend/src/lib/studentReport.ts`, `frontend/src/lib/studentReport.test.ts`, `frontend/src/components/assessment/StudentReportView.tsx`, `frontend/src/components/assessment/EvidenceItem.tsx`, `frontend/src/components/assessment/CodeExcerpt.tsx`, `frontend/src/components/assessment/StudentReportView.test.tsx`, `frontend/src/app/(user)/submission/[id]/page.tsx`

**Interfaces:**
- Consumes: `submissionQueryOptions`, `fetchSubmissionFile`, `submissionKeys.file`, `formatAttainment`, `CodeLines`, `StudentReport`, `StudentEvidence`; F-M5-6
- Produces:
  - `STATIC_RULE_LABELS`: `sanitizer_clean` "Không lỗi bộ nhớ khi chạy test"; `cppcheck_no_errors` "cppcheck không báo lỗi mức error"; `max_cyclomatic` "Độ phức tạp vòng của mọi hàm trong giới hạn".
  - `evidenceText(e): string`: `test_group` → `"<name>: <passed>/<total> test đạt"`; `static_rule` → `"<nhãn>: đạt"`, `"…: không đạt"`, `"…: chưa đủ dữ liệu"` theo `ok`, nối `" — <detail>"` khi có; `code` → `"<file>:<line>"`.
  - `criterionScoreText(score)`: `null` → "Chưa đủ bằng chứng", số → `formatAttainment`.
  - `citationsByFile(evidence: StudentEvidence[]): Record<string, number[]>`: số dòng theo file của **một** tiêu chí, tăng dần, không trùng.
  - `CodeExcerpt({submissionId, fileIndex, fileName, lines})`: chỉ tải file khi bấm "Xem code"; lỗi → `Alert`, không ném ra ngoài.
  - Trang `/submission/[id]`: bài `mode = "self_check"` → liên kết về `/self-check`; `report == null` → `Card` "Đã nhận bài. Báo cáo hiện khi giảng viên công bố." và nút "Làm mới"; trang này không dùng `submissionRefetchInterval`, vì `status` của sinh viên luôn là `queued` trước công bố; có `report` → `StudentReportView`: "Biên dịch", "Quy định vi phạm" (câu chữ dùng `violationText` của `frontend/src/const/self-check-labels.ts`, đủ mọi mã C3 gồm `analysis_timeout`; ẩn khi rỗng), bảng chuẩn đầu ra (cấp đề rồi cấp môn; "Đạt"/"Chưa đạt"/"Chưa đủ bằng chứng"), mỗi tiêu chí một `Card` (tên, điểm, nhận xét khi khác `null`, `EvidenceItem`, `CodeExcerpt` theo file; `fileIndex` là vị trí trong `files[]`), "Gợi ý cải tiến" (ẩn khi rỗng). Nhận xét và gợi ý hiện dạng chữ thuần.

- [ ] **Step 1: Viết `studentReport.test.ts`**: ba loại bằng chứng, `ok: null` → "chưa đủ dữ liệu"; `criterionScoreText(null)`, `(1)` → "100%"; `citationsByFile` với hai trích dẫn trùng dòng → một
- [ ] **Step 2: Viết `StudentReportView.test.tsx`** với F-M5-6
  - Thấy mọi `code` chuẩn đầu ra và `title` tiêu chí của fixture, "Nhóm test ẩn"; không có "Tổng điểm" (D26).
  - Bản sao trong test đặt `score: null`, `comment: null` → "Chưa đủ bằng chứng", không có khối nhận xét (Review Focus 4).
  - `fetchSubmissionFile` ném `new ApiError(413, "file_too_large")` → bấm "Xem code" → câu lỗi hiện, tên các tiêu chí vẫn còn (Review Focus 5).
  - Nhận xét chứa `<b>x</b>` → hiện nguyên văn.
- [ ] **Step 3: Chạy `cd frontend && npm test -- src/lib/studentReport src/components/assessment/StudentReportView`** — Expected: FAIL
- [ ] **Step 4: Viết hàm, component, trang**
- [ ] **Step 5: Chạy verify của Global Constraints** — Expected: PASS
- [ ] **Step 6: Commit**

```bash
git add -- frontend/src/lib/studentReport.ts frontend/src/lib/studentReport.test.ts frontend/src/components/assessment/StudentReportView.tsx frontend/src/components/assessment/EvidenceItem.tsx frontend/src/components/assessment/CodeExcerpt.tsx frontend/src/components/assessment/StudentReportView.test.tsx 'frontend/src/app/(user)/submission/[id]/page.tsx' && git commit -m "feat(frontend): show released assessment reports to students" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/lib/studentReport.ts frontend/src/lib/studentReport.test.ts frontend/src/components/assessment/StudentReportView.tsx frontend/src/components/assessment/EvidenceItem.tsx frontend/src/components/assessment/CodeExcerpt.tsx frontend/src/components/assessment/StudentReportView.test.tsx 'frontend/src/app/(user)/submission/[id]/page.tsx'
```

---

## Self-review

- **Phủ spec:** mục 11.2 (bài mới nhất được tính, dùng lại kết quả): Task 2; 11.3 (chỉ thấy sau công bố; giới hạn số lần nộp): Task 2, 3; 11.5 (báo cáo): Task 3; 12.2 (thông báo và đồng ý): Task 1.
- **Nhãn m5j dùng:** "Tôi đồng ý", "Nộp để đánh giá", "Xem báo cáo"; route `/assignment/<id>/assessment`, `/submission/<id>`.
- **Ngoài M5:** `DELETE /me/data` thuộc M6.
