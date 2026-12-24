# M6j Frontend: rút tóm tắt, sửa đồng thời, màn hẹp, tự kiểm tra Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here. Code frontend theo skill `frontend-best-practices`.

**Goal:** Đóng các việc giao diện mà review M1–M4 dời sang M6 và dùng các field mới của m6i: giảng viên rút được tóm tắt sai, không đè nhau khi sửa cấu hình chấm, trang quản lý dùng được ở 375 px, tự kiểm tra nêu đúng nguyên nhân.

**Architecture:** Ba task trên các component sẵn có, mỗi task gồm vài hành vi độc lập. Hợp đồng với lane `backend` chỉ là C11–C16 và C20; test giả `axiosClient`, không cần backend đã có field mới.

**Tech Stack:** Next.js 15, React 19, antd 6.7.4 (bản đã khoá trong `package-lock.json` của M4), TanStack Query v5, Vitest + Testing Library. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 7.2, 8.1, 9, 10; [hợp đồng M6](2026-12-11-m6-contracts.md) C11–C16, C20; [chỉ mục M6](2026-12-11-m6-index.md) P41–P46, P54; [Step 0](2026-12-11-m6-step0.md) N3, N23, N28, N30. Nguồn từng việc: [việc dời sang M6](2026-12-11-m6-parked-items.md).

## Global Constraints

- **Lane `frontend`.** Chỉ sửa trong `frontend/`. Plan **cuối** của lane: M6e → m6j.
- **Review theo lane:** gói review bằng `git log --oneline BASE..HEAD -- frontend/`, `git diff --stat BASE..HEAD -- frontend/`, `git diff -U10 BASE..HEAD -- frontend/`; trước khi báo xong chạy `git status --porcelain -- frontend/`.
- **Commit** mỗi dòng việc dời một lần: mỗi gạch đầu dòng ở Produces là một vòng test đỏ → code → xanh → commit, thông điệp mở đầu như bước Commit và nêu đúng hành vi, đường dẫn chỉ gồm file của dòng đó. Trước mỗi commit `git status --porcelain -- frontend/`, thừa file thì dừng. Lệnh ở bước Commit là phạm vi lớn nhất của task; đường dẫn có `(` hoặc `[` để trong nháy; không `git add -A`/`.`, không `git stash`/`reset`, không push, không đổi nhánh. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần, không xoá lock.
- **Dữ liệu:** không in giá trị `env.txt`, `.env*`; không tên, mã số, bài làm thật của sinh viên; id giả 24 hex, email `@example.invalid`. Không gọi nhà cung cấp LLM thật. Lane không chạy lệnh docker nào ngoài `docker compose -f deploy/compose.dev.yml ps mongo` (phải báo `healthy`).
- Văn bản tiếng Việt, định danh tiếng Anh. Số dòng dẫn trong plan là số đọc ngày 2026-12-24 để dễ tìm; tìm lại bằng tên hàm.
- **Verify lane:** `cd frontend && npx tsc --noEmit && npm test && npm run build`
- antd ở trang quản lý, shadcn/ui ở trang người dùng. Không `dangerouslySetInnerHTML`.
- jsdom không đo được bố cục: ca 375 px kiểm class trong test và nhìn thật bằng trình duyệt ở M6g Task 3 (kèm ảnh chụp trong báo cáo).

## Quyết định

| # | Quyết định | Lý do |
|---|---|---|
| L1 | "Hồ sơ" ở menu tài khoản bị bỏ, không làm trang `/profile` | Không có yêu cầu nào cho trang này; link hiện dẫn tới 404 |
| L2 | `Drawer` menu di động có ba mục giả (`Header.tsx`) bị bỏ cùng nút mở nó | Mục không làm gì |
| L3 | Màn hẹp: sidebar quản lý thành ngăn kéo ẩn mặc định dưới 768 px; nội dung có `min-w-0`, bảng cuộn ngang trong khung riêng | Ở 375 px sidebar chiếm phần lớn bề ngang. Thứ tự chồng lớp đã sửa ở M4 (`7809eb4`, `z-[1000]`): khi merge giữ giá trị đó, task này không đổi z-index |
| L4 | Chỉ gộp hàm trùng (`dateFormat`, `expectVisibleBell`) khi task chạm tới file đó | Luật diff nhỏ của repo |
| L5 | Nhóm mục chỉ đổi số dùng cờ `truncated` của từng mục khi có; vắng thì dùng cờ chung của cả diff như hiện nay | C20: job so sánh cũ không có cờ, vẫn hiện như trước |

## Review Focus

1. Rút tóm tắt bấm nhầm → có xác nhận và nêu rõ sinh viên sẽ không còn thấy. Test `withdraw asks first` (Task 1).
2. Lưu cấu hình chấm khi người khác vừa sửa → chữ đang nhập còn nguyên, có nút tải bản mới. Test `edit conflict keeps the form` (Task 3).
3. Gửi FAQ lỗi mạng rồi bấm lại → cùng `clientKey`; mở form mới → khoá mới. Test `retry reuses the key` (Task 1).
4. Drawer mở ở 375 px vẫn đóng được. Test `sidebar is hidden below md` (Task 2), nhìn thật ở M6g Task 3.
5. Cảnh báo có trích dòng `"error: …"` trong code sinh viên không thành nguyên nhân. Test `quoted source is not the cause` (Task 3).
6. Một mục bị cắt diff không được làm mất cách gom của các mục khác, và chính nó không được gom. Test `one cut section does not stop the grouping` (Task 1).
7. Câu "sẽ được báo khi mở lại" chỉ hiện khi đúng là sẽ báo. Test `no reopening hint when only the summary changes` (Task 1).

---

### Task 1: Đề và FAQ

**Files:**
- Modify: `frontend/src/components/dashboard/assignment/SpecPreviewDrawer.tsx`, `frontend/src/components/dashboard/assignment/spec-diff.test.tsx`, `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx`, `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx`, `frontend/src/components/dashboard/assignment/SpecVersionDiff.tsx`, `frontend/src/components/dashboard/FaqContentModal.tsx`, `frontend/src/components/dashboard/faq/faq.test.tsx`, `frontend/src/interface/lecturerLoop.interface.ts`, `frontend/src/services/assignment.service.ts`, `frontend/src/services/assignment.service.test.ts`, `frontend/src/components/dashboard/assignment/SpecUpload.tsx`, `frontend/src/components/dashboard/assignment/spec-version.test.tsx`

**Interfaces:**
- Produces:
  - Nút "Rút tóm tắt" chỉ hiện khi tóm tắt đang `confirmed`; `Modal.confirm` "Rút tóm tắt đã gửi?" / "Sinh viên sẽ không còn thấy tóm tắt này, kể cả trong thông báo đã nhận."; gửi route xác nhận chỉ với `withdrawChangeSummary: true` (C11); xong thì chữ trở lại ô nháp
  - Câu gợi ý khi bài chưa mở đổi thành "Bài tập đang không mở. Sinh viên sẽ được báo về bản đề này khi bạn mở lại bài." (C12), **chỉ khi** phiên bản đang xác nhận khác đề hiện hành; xác nhận lại tóm tắt của chính đề hiện hành → "Bài tập đang không mở. Thông báo đã gửi trước đây không đổi theo tóm tắt mới." (A25, A32)
  - `VersionDiffSection.truncated?: boolean | null` trong `lecturerLoop.interface.ts`; `isRenumberedOnly` của `SpecVersionDiff.tsx` xét `section.truncated ?? truncated` thay cho cờ chung (L5, C20)
  - `FaqContent` gửi `acknowledgedKinds: found` cùng `acknowledgePersonalData: true` (C14); form **tạo** mới gửi `clientKey` = `crypto.randomUUID()` sinh một lần khi mở (C16); `onSuccess` so cả `appliesFromVersion` (M3e-R1-N3)
  - `SpecUpload`: bắt đầu một lần chọn file thì xoá thông báo thành công cũ; tải xong thì xoá lỗi cũ

- [ ] **Step 1: Viết test**: `withdraw asks first`, `withdraw sends the flag and refills the box`, `no withdraw button for a draft`; `hint says students are told on reopening`, `no reopening hint when only the summary changes`; ba test câu cũ trong `page.test.tsx` đổi theo câu mới; `one cut section does not stop the grouping`, `a cut section is not grouped`, `a diff without per-section flags behaves as before`; `acknowledges the kinds that were found`, `retry reuses the key`, `warns when only the version differs`; `a wrong file clears the old success message`; bốn mutant của M3e-R1-N4 có ở đây: đếm độ dài bằng code point cho ô trả lời và dòng dưới ô tóm tắt (chuỗi có emoji), đổi mỗi câu hỏi cũng cảnh báo, `aria-invalid` ở ô câu hỏi.
- [ ] **Step 2: Chạy** `cd frontend && npx vitest run src/components/dashboard src/services "src/app/(dashboard)"` → test mới FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- frontend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- frontend/src/components/dashboard/assignment frontend/src/components/dashboard/faq frontend/src/components/dashboard/FaqContentModal.tsx frontend/src/interface/lecturerLoop.interface.ts frontend/src/services "frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx" "frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx" && git commit -m "feat(frontend): withdraw a confirmed summary and retry FAQ safely" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/dashboard/assignment frontend/src/components/dashboard/faq frontend/src/components/dashboard/FaqContentModal.tsx frontend/src/interface/lecturerLoop.interface.ts frontend/src/services "frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx" "frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx"`

### Task 2: Khung trang và câu lỗi

**Files:**
- Create: `frontend/src/components/dashboard/dashboard-shell.test.tsx`
- Modify: `frontend/src/components/Header.tsx`, `frontend/src/components/dashboard/DashboardLayout.tsx`, `frontend/src/components/dashboard/dashboard-layout.tsx`, `frontend/src/components/chat/ChatSidebar.tsx`, bảng câu chuyển và bảng FAQ (`grep -rln "EscalationTable\|FaqTable" frontend/src/components/dashboard`), `frontend/src/lib/api-error.ts`, `frontend/src/lib/api-error.test.ts`, `frontend/src/components/chat/AnswerMarkdown.test.tsx`, `frontend/src/components/dashboard/escalation/escalation.test.tsx`

**Interfaces:**
- Produces: L1, L2, L3; ở 1280 px bảng câu chuyển và bảng FAQ giữ nút thao tác trong tầm nhìn: cột thao tác `fixed: 'right'`, bảng có `scroll.x`; mục menu đang mở có `aria-current="page"` theo tiền tố đường dẫn; cột STT không xuống dòng (`whitespace-nowrap`); bỏ luật `.dark-modal .ant-modal-content` không còn dùng trong `ChatSidebar.tsx`; `API_ERROR_MESSAGES.user_rate_limited = "Bạn gửi câu hỏi quá nhanh. Hãy đợi khoảng một phút rồi thử lại."` (C13)
- Trước khi sửa: `grep -rn "DashboardLayout\|dashboard-layout" frontend/src --include='*.tsx'` để biết file nào thật sự được dùng; file không ai nhập thì xoá và ghi vào báo cáo.

- [ ] **Step 1: Viết test**: `account menu has no profile link`; `header has no placeholder menu`; `sidebar is hidden below md` (class); `current page is marked`; `action column stays pinned` (bảng câu chuyển, bảng FAQ; bề rộng thật nhìn ở M6g Task 3); `api-error.test.ts` mã mới có câu riêng; hai mutant còn lại của M3e-R1-N4: ghi chú đóng câu chuyển đếm theo code point, ảnh trong câu trả lời của bot không hiện chữ thay thế.
- [ ] **Step 2: Chạy** `cd frontend && npx vitest run src/components src/lib` → FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- frontend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- frontend/src/components frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts && git commit -m "fix(frontend): make the dashboard usable on narrow screens" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts`

### Task 3: Tự kiểm tra và cấu hình chấm

**Files:**
- Modify: `frontend/src/lib/self-check-question.ts`, `frontend/src/lib/self-check-question.test.ts`, `frontend/src/app/(user)/self-check/page.tsx`, test của trang đó, `frontend/src/const/compile-command.ts`, `frontend/src/components/self-check/SelfCheckResult.tsx`, `frontend/src/components/dashboard/self-check/CheckConfigForm.tsx`, test của form đó (`grep -rln "CheckConfigForm" frontend/src --include='*.test.tsx'`), kiểu `CheckConfigView` trong `frontend/src/interface/`

**Interfaces:**
- Produces:
  - `compileCause` bỏ qua dòng trích nguồn khớp `/^\s*\d*\s*\|/` (M4e-R1-N1)
  - Nút "Thử lại" khoá và hiện đang tải khi `submission.isFetching` (R1-N2)
  - `COMPILE_COMMAND_HELP` nói `-I…`, `-D…`, `-l…` phải viết liền (M4f-R2-N1)
  - `SelfCheckResult`: đúng 100 vi phạm → thêm "Chỉ hiện 100 vi phạm đầu tiên."; tách phần nhóm test ra `SelfCheckGroups.tsx` nếu M5 chưa tách và file còn trên 300 dòng (M4e-F9)
  - `CheckConfigForm` gửi `revision` vừa đọc (C15; view không có field thì không gửi); 409 `edit_conflict` → `Alert` "Người khác vừa đổi cấu hình này." với nút "Tải bản mới", giữ nguyên chữ đang nhập tới khi bấm

- [ ] **Step 1: Viết test**: `quoted source is not the cause` — log có dòng `5 |     std::cerr << "error: bad input\n";` và lỗi liên kết thiếu `charge()` → nguyên nhân nêu `charge()`; `retry button shows progress`; `429 is retried by the query` (4 request; M4e-R1-N3); `says that violations were cut at 100`; `edit conflict keeps the form`; `a view without revision saves without it`.
- [ ] **Step 2: Chạy** `cd frontend && npx vitest run src/lib src/components "src/app/(user)/self-check"` → FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- frontend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- frontend/src/lib "frontend/src/app/(user)/self-check" frontend/src/const/compile-command.ts frontend/src/components/self-check frontend/src/components/dashboard/self-check frontend/src/interface && git commit -m "fix(frontend): name the real build error and protect grading settings" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/lib "frontend/src/app/(user)/self-check" frontend/src/const/compile-command.ts frontend/src/components/self-check frontend/src/components/dashboard/self-check frontend/src/interface`

---

## Self-review

1. **Coverage:** C20 → Task 1, bảng ở 1280 px → Task 2; mỗi dòng "frontend" có task m6j ở [việc dời sang M6](2026-12-11-m6-parked-items.md) khớp một test hoặc một bước nhìn thật ở M6g.
2. **Hợp đồng:** field C11, C14–C16 đều tuỳ chọn; frontend mới với backend cũ vẫn chạy, trừ nút "Rút tóm tắt" (backend cũ bỏ qua cờ), nên hai lane lên `main` cùng lúc.
3. **Commit theo thư mục:** `git status --porcelain -- frontend/` trước mỗi commit nằm ở Global Constraints và ở từng bước Commit.
4. **Thứ tự cắt khi thiếu thời gian:** Task 3 trừ `edit_conflict` → Task 2 trừ màn hẹp → phần còn lại.
