# M6j Frontend: rút tóm tắt, sửa đồng thời, màn hẹp, tự kiểm tra, trang duyệt bài Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here. Code frontend theo skill `frontend-best-practices`.

**Goal:** Đóng các việc giao diện mà review M1–M5 dời sang M6 và dùng các field mới của m6i: giảng viên rút được tóm tắt sai, không đè nhau khi sửa cấu hình chấm, trang quản lý dùng được ở 375 px, tự kiểm tra nêu đúng nguyên nhân, trang duyệt bài không làm mất chữ giảng viên vừa gõ.

**Architecture:** Bốn task trên các component sẵn có, mỗi task gồm vài hành vi độc lập. Hợp đồng với lane `backend` chỉ là C11–C16 và C20 (backend đã xong trước lane này); test giả `axiosClient`.

**Tech Stack:** Next.js 15, React 19, antd 6.7.4 (`frontend/package.json`), TanStack Query v5, Vitest + Testing Library. Không thêm dependency.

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
| L2 | `Drawer` menu di động có ba mục giả trong `Header.tsx` bị bỏ cả khối (không còn nút nào mở nó: `isMobileMenuOpen` chỉ được đặt `false`) | Code chết |
| L3 | Màn hẹp: sidebar quản lý thành ngăn kéo ẩn mặc định dưới 768 px; nội dung có `min-w-0`, bảng cuộn ngang trong khung riêng | Ở 375 px sidebar thu gọn vẫn chiếm 80 px và bảng tràn ngang. Thứ tự chồng lớp đã sửa ở M5 (`DashboardLayout.tsx`: sidebar `z-[101]`, thanh trên `z-[100]`, dưới modal 1000): task này không đổi z-index |
| L4 | Chỉ gộp hàm trùng (`dateFormat`, `expectVisibleBell`) khi task chạm tới file đó | Luật diff nhỏ của repo |
| L6 | Lần thử lại mặc định của mọi query là `retrySubmission` đã có (`frontend/src/services/submission.keys.ts:36`: 4xx trừ 429 thì không thử lại), đặt ở `ReactQueryProvider`; không viết luật thứ hai | Hôm nay 403, 404 chỉ hiện sau khoảng 7 giây và bốn request (M3-FR-C13, M4-FR-C9). Trang M6e dựa vào câu 403 |
| L7 | Chữ bị bỏ khi hai giảng viên sửa cùng tiêu chí được chép nguyên vào thông báo; không tự gộp | Gộp hai nhận xét là việc của người. Chữ đã gõ không được mất (M5-FR-C3, M5-RR6) |
| L5 | Nhóm mục chỉ đổi số dùng cờ `truncated` của từng mục khi có; vắng thì dùng cờ chung của cả diff như hiện nay | C20: job so sánh cũ không có cờ, vẫn hiện như trước |

## Review Focus

1. Rút tóm tắt bấm nhầm → có xác nhận và nêu rõ sinh viên sẽ không còn thấy. Test `withdraw asks first` (Task 1).
2. Lưu cấu hình chấm khi người khác vừa sửa → chữ đang nhập còn nguyên, hiện khung chọn "Nạp lại" / "Giữ bản của tôi" đang có. Test `edit conflict keeps the form` (Task 3).
3. Gửi FAQ lỗi mạng rồi bấm lại → cùng `clientKey`; mở form mới → khoá mới. Test `retry reuses the key` (Task 1).
4. Drawer mở ở 375 px vẫn đóng được. Test `sidebar is hidden below md` (Task 2), nhìn thật ở M6g Task 3.
5. Cảnh báo có trích dòng `"error: …"` trong code sinh viên không thành nguyên nhân. Test `quoted source is not the cause` (Task 3).
6. Một mục bị cắt diff không được làm mất cách gom của các mục khác, và chính nó không được gom. Test `one cut section does not stop the grouping` (Task 1).
7. Câu "sẽ được báo khi mở lại" chỉ hiện khi đúng là sẽ báo. Test `no reopening hint when only the summary changes` (Task 1).
8. Hai giảng viên cùng sửa một nhận xét → chữ của người lưu sau còn trong thông báo để chép lại. Test `a dropped comment can be copied from the notice` (Task 4).

---

### Task 1: Đề và FAQ

**Files:**
- Modify: `frontend/src/components/dashboard/assignment/SpecPreviewDrawer.tsx`, `frontend/src/components/dashboard/assignment/spec-diff.test.tsx`, `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx`, `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx`, `frontend/src/components/dashboard/assignment/SpecVersionDiff.tsx`, `frontend/src/components/dashboard/FaqContentModal.tsx`, `frontend/src/components/dashboard/faq/faq.test.tsx`, `frontend/src/interface/lecturerLoop.interface.ts`, `frontend/src/services/assignment.service.ts`, `frontend/src/services/assignment.service.test.ts`, `frontend/src/components/dashboard/assignment/SpecUpload.tsx`, `frontend/src/components/dashboard/assignment/spec-version.test.tsx`

**Interfaces:**
- Produces:
  - Nút "Rút tóm tắt" chỉ hiện khi tóm tắt đang `confirmed`; `Modal.confirm` "Rút tóm tắt đã gửi?" / "Sinh viên sẽ không còn thấy tóm tắt này, kể cả trong thông báo đã nhận."; gửi route xác nhận chỉ với `withdrawChangeSummary: true` (C11); xong thì chữ trở lại ô nháp
  - Câu gợi ý khi bài chưa mở đổi thành "Bài tập đang không mở. Sinh viên sẽ được báo về bản đề này khi bạn mở lại bài." (C12), **chỉ khi** phiên bản đang xác nhận khác đề hiện hành; xác nhận lại tóm tắt của chính đề hiện hành → "Bài tập đang không mở. Thông báo đã gửi trước đây không đổi theo tóm tắt mới." (A25, A32)
  - `VersionDiffSection.truncated?: boolean | null` trong `lecturerLoop.interface.ts`; `isRenumberedOnly` (`SpecVersionDiff.tsx:74`) xét `section.truncated ?? truncated` thay cho cờ chung (L5, C20)
  - `FaqContent` gửi `acknowledgedKinds: found` cùng `acknowledgePersonalData: true` (C14); form **tạo** mới gửi `clientKey` = `crypto.randomUUID()` sinh một lần khi mở (C16); `onSuccess` so cả `appliesFromVersion` (M3e-R1-N3)
  - `SpecUpload`: bắt đầu một lần chọn file thì xoá thông báo thành công cũ; tải xong thì xoá lỗi cũ

- [ ] **Step 1: Viết test**: `withdraw asks first`, `withdraw sends the flag and refills the box`, `no withdraw button for a draft`; `hint says students are told on reopening`, `no reopening hint when only the summary changes`; ba test câu cũ trong `page.test.tsx` đổi theo câu mới; `one cut section does not stop the grouping`, `a cut section is not grouped`, `a diff without per-section flags behaves as before`; `acknowledges the kinds that were found`, `retry reuses the key`, `warns when only the version differs`; `a wrong file clears the old success message`; bốn mutant của M3e-R1-N4 có ở đây: đếm độ dài bằng code point cho ô trả lời và dòng dưới ô tóm tắt (chuỗi có emoji), đổi mỗi câu hỏi cũng cảnh báo, `aria-invalid` ở ô câu hỏi.
- [ ] **Step 2: Chạy** `cd frontend && npx vitest run src/components/dashboard src/services "src/app/(dashboard)"` → test mới FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- frontend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- frontend/src/components/dashboard/assignment frontend/src/components/dashboard/faq frontend/src/components/dashboard/FaqContentModal.tsx frontend/src/interface/lecturerLoop.interface.ts frontend/src/services "frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx" "frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx" && git commit -m "feat(frontend): withdraw a confirmed summary and retry FAQ safely" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/dashboard/assignment frontend/src/components/dashboard/faq frontend/src/components/dashboard/FaqContentModal.tsx frontend/src/interface/lecturerLoop.interface.ts frontend/src/services "frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx" "frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.test.tsx"`

### Task 2: Khung trang và câu lỗi

**Files:**
- Create: `frontend/src/components/dashboard/dashboard-shell.test.tsx`
- Modify: `frontend/src/components/Header.tsx`, `frontend/src/components/dashboard/DashboardLayout.tsx`, `frontend/src/components/dashboard/dashboard-layout.tsx`, `frontend/src/components/chat/ChatSidebar.tsx`, `frontend/src/app/(dashboard)/dashboard/user/page.tsx`, `frontend/src/app/(dashboard)/dashboard/course/page.tsx` (cột STT), `frontend/src/providers/ReactQueryProvider.tsx`, `frontend/src/components/chat/AnswerMarkdown.tsx`, `frontend/src/components/chat/AnswerMarkdown.test.tsx`, `frontend/src/components/chat/SpecUpdateBanner.tsx`, `frontend/src/components/chat/SpecUpdateBanner.test.tsx`, `frontend/src/components/dashboard/escalation/escalation.test.tsx`, `frontend/src/lib/notification-text.ts`, `frontend/src/components/chat/NotificationBell.test.tsx`
- Create: `frontend/src/providers/ReactQueryProvider.test.tsx`

**Interfaces:**
- Bảng câu chuyển và bảng FAQ ở 1280 px **đã xong ở M3** (commit a8ccfca, `scroll={{ x: 760 }}`): không làm gì, chỉ nhìn lại ở M6g T3.
- Produces: L1 ở cả ba menu có link chết: `/profile` (`Header.tsx`, `dashboard-layout.tsx`), `/info` (`DashboardLayout.tsx`), `/files` (`dashboard-layout.tsx`; không có trang này); trang chủ `/` (`dashboard-layout.tsx`) hiện tên thật từ `useAuthStore` thay cho "John Doe"; L2, L3, L6; mục menu đang mở được tô theo tiền tố đường dẫn (`selectedKeys` từ `usePathname`, thay `defaultSelectedKeys={['/dashboard']}`) và có `aria-current="page"`; bảng và khối code trong câu trả lời cuộn ngang trong khung riêng, chữ dài không ngắt được thì xuống dòng ở `SpecUpdateBanner` (hôm nay phần thừa bị cắt mất trong bong bóng chat, M3 frontend N1, N2); cột STT không xuống dòng (`whitespace-nowrap`); bỏ luật `.dark-modal .ant-modal-content` không còn dùng trong `ChatSidebar.tsx`. Thông báo `answered` có `faq: null` (FAQ đã rút, `backend/src/modules/escalation/escalation.service.ts:299`) có tiêu đề "Câu trả lời cho câu hỏi bạn chuyển đã được rút": hôm nay tiêu đề "Giảng viên đã trả lời…" trái với nội dung "Giảng viên đã rút câu trả lời này." ngay dưới nó (M3 frontend N4). Câu của `user_rate_limited` (C13) đã có từ M6e Task 1
- Hai file layout đều đang được dùng: `DashboardLayout.tsx` cho `/dashboard/*` (`frontend/src/app/(dashboard)/layout.tsx`), `dashboard-layout.tsx` cho trang chủ (`frontend/src/app/page.tsx`); `logout.test.tsx` và `session-cache.test.tsx` cũng nhập cả hai. Không xoá file nào.

- [ ] **Step 1: Viết test**: `no menu links to a missing page` (ba menu; so với danh sách thư mục trong `frontend/src/app`); `home greets the signed-in user`; `sidebar is hidden below md` (class); `current page is marked`; `a 403 is shown after one request`, `a 503 is tried again` (`ReactQueryProvider.test.tsx`); `a wide table scrolls inside the answer`, `a long word wraps in the update banner` (class); `a withdrawn answer is announced as withdrawn`; hai mutant còn lại của M3e-R1-N4: ghi chú đóng câu chuyển đếm theo code point, ảnh trong câu trả lời của bot không hiện chữ thay thế.
- [ ] **Step 2: Chạy** `cd frontend && npx vitest run src/components src/providers` → FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- frontend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- frontend/src/components frontend/src/providers frontend/src/lib/notification-text.ts "frontend/src/app/(dashboard)/dashboard/user/page.tsx" "frontend/src/app/(dashboard)/dashboard/course/page.tsx" && git commit -m "fix(frontend): make the dashboard usable on narrow screens" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components frontend/src/providers frontend/src/lib/notification-text.ts "frontend/src/app/(dashboard)/dashboard/user/page.tsx" "frontend/src/app/(dashboard)/dashboard/course/page.tsx"`

### Task 3: Tự kiểm tra và cấu hình chấm

**Files:**
- Modify: `frontend/src/lib/self-check-question.ts`, `frontend/src/lib/self-check-question.test.ts`, `frontend/src/app/(user)/self-check/page.tsx`, test của trang đó, `frontend/src/const/compile-command.ts`, `frontend/src/components/self-check/SelfCheckResult.tsx`, `frontend/src/components/LoadError.tsx`, `frontend/src/components/self-check/SelfCheckResult.test.tsx`, `frontend/src/components/dashboard/self-check/CheckConfigForm.tsx`, `frontend/src/components/dashboard/self-check/CheckConfigForm.test.tsx`, `frontend/src/interface/checkConfig.interface.ts`, `frontend/src/services/checkConfig.service.ts`

**Interfaces:**
- Produces:
  - `compileCause` bỏ qua dòng trích nguồn khớp `/^\s*\d*\s*\|/` (M4e-R1-N1)
  - Nút "Thử lại" (`LoadError`) khoá và hiện đang tải khi `submission.isFetching` (R1-N2)
  - `COMPILE_COMMAND_HELP` đã nói `-I` viết liền; thêm cho `-D…`, `-l…` (M4f-R2-N1)
  - `SelfCheckResult`: đúng 100 vi phạm → thêm "Chỉ hiện 100 vi phạm đầu tiên."; tách phần nhóm test ra `SelfCheckGroups.tsx` (file đang 346 dòng, M5 chưa tách; M4e-F9)
  - `CheckConfigForm` gửi `revision` của `config` đang có (C15; view không có field thì không gửi). 409 `edit_conflict` → `invalidateQueries` cấu hình và **không** hiện câu lỗi chung: form đã có khung "Cấu hình đã được thay đổi ở nơi khác…" với "Nạp lại" và "Giữ bản của tôi" (M4), khung đó hiện khi bản mới về, chữ đang nhập còn nguyên; không thêm khung thứ hai, không dùng `EditConflictAlert`

- [ ] **Step 1: Viết test**: `quoted source is not the cause` — log có dòng `5 |     std::cerr << "error: bad input\n";` và lỗi liên kết thiếu `charge()` → nguyên nhân nêu `charge()`; `retry button shows progress`; `429 is retried by the query` (4 request; M4e-R1-N3); `says that violations were cut at 100`; `edit conflict keeps the form` — 409 → đọc lại → khung "Nạp lại" / "Giữ bản của tôi" hiện, chữ còn nguyên; bấm "Giữ bản của tôi" rồi lưu → gửi `revision` mới; `a view without revision saves without it`.
- [ ] **Step 2: Chạy** `cd frontend && npx vitest run src/lib src/components "src/app/(user)/self-check"` → FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- frontend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- frontend/src/lib "frontend/src/app/(user)/self-check" frontend/src/const/compile-command.ts frontend/src/components/LoadError.tsx frontend/src/components/self-check frontend/src/components/dashboard/self-check frontend/src/interface frontend/src/services && git commit -m "fix(frontend): name the real build error and protect grading settings" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/lib "frontend/src/app/(user)/self-check" frontend/src/const/compile-command.ts frontend/src/components/LoadError.tsx frontend/src/components/self-check frontend/src/components/dashboard/self-check frontend/src/interface frontend/src/services`

### Task 4: Trang duyệt bài không làm mất chữ

**Files:**
- Modify: `frontend/src/components/dashboard/assessment/AssessmentReviewPanel.tsx`, `frontend/src/components/dashboard/assessment/AssessmentReviewPanel.test.tsx`, `frontend/src/components/dashboard/assessment/ReviewNotices.tsx`, `frontend/src/components/dashboard/assessment/EvidenceList.tsx`, `frontend/src/components/dashboard/assessment/BulkUploadModal.tsx`, `frontend/src/components/dashboard/assessment/BulkUploadModal.test.tsx`, `frontend/src/lib/assessment.ts`, `frontend/src/lib/assessment.test.ts`

**Interfaces:**
- Produces:
  - Sau 409, mỗi nhận xét hoặc gợi ý bị bỏ có chữ thì thông báo hiện nguyên chữ đó dưới dòng "Phần bạn đang sửa ở …" (`<pre>` xuống dòng, chép được; L7, M5-FR-C3, M5-RR6). Mức và điểm bị bỏ chỉ nêu tên như nay
  - Lưu, duyệt, công bố, rút lại xong → vùng `role="status"` nêu trạng thái mới ("Đã lưu", "Đã duyệt", "Đã công bố", "Đã rút lại") và nhận tiêu điểm (`tabIndex={-1}`), vì nút vừa bấm đã bị khoá (M5-FR-C5)
  - Còn thay đổi chưa lưu mà đóng hoặc tải lại trang → trình duyệt hỏi lại (`beforeunload`, chỉ gắn khi có `patch`; M5h-F9). Chuyển trang trong app không chặn: ghi vào self-review là giới hạn
  - Bài bị ẩn hết dòng, hoặc tệp chỉ có dòng trống (`status: "skipped"`, `reason: null`, `linesSent: 0`; `ai/pipelines/review/run.py:62`) → một câu "AI không đọc code: mọi dòng đều trống hoặc bị che vì có thể chứa danh tính." thay cho "Không rõ lý do", và `ReviewNotices` không hiện thêm câu "AI chỉ đọc trọn 0/N dòng" khi `linesSent` là 0 (M5-FR-A7). Không đổi hợp đồng H2
  - `EvidenceList`: đã có phát hiện bộ nhớ (`evidence.tests.memory.findings` khác rỗng) thì không hiện "Chưa xác nhận được kết quả kiểm bộ nhớ" bên cạnh phát hiện đó (M5d2-F6; cùng điều kiện với cách tính ở `ai/pipelines/assessment/scoring.py`)
  - `BulkUploadModal` thêm một câu hướng dẫn: "Nén các thư mục bài nộp, không nén thư mục bọc ngoài chúng. Tên tệp và thư mục không được có `\`, `:` hay ký tự điều khiển." (M5g-F4: một tên như vậy làm cả tệp zip bị từ chối mà lời lỗi không nêu được mục nào)

- [ ] **Step 1: Viết test**: `a dropped comment can be copied from the notice`; `a dropped level names the criterion only`; `the new state is announced and focused` (bốn thao tác); `leaving with unsaved edits asks`, `leaving without edits does not ask` (bắn `beforeunload`, xem `defaultPrevented`); `a fully hidden submission has one notice`; `a finding is not called unconfirmed`; `the upload form names what a zip may not contain`; ca đặc tả (sửa hỏng một dòng, thấy đỏ, trả lại): nửa gợi ý của `unsavedAfterReload` (`frontend/src/lib/assessmentPatch.ts`, test ở `assessmentPatch.test.ts` cùng thư mục).
- [ ] **Step 2: Chạy** `cd frontend && npx vitest run src/components/dashboard/assessment src/lib` → test mới FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- frontend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- frontend/src/components/dashboard/assessment frontend/src/lib && git commit -m "fix(frontend): keep what the lecturer typed when a review conflicts" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/dashboard/assessment frontend/src/lib`

---

## Self-review

1. **Coverage:** C20 → Task 1; việc của trang duyệt bài M5 → Task 4; mỗi dòng "frontend" có task m6j ở [việc dời sang M6](2026-12-11-m6-parked-items.md) khớp một test hoặc một bước nhìn thật ở M6g.
2. **Hợp đồng:** field C11, C14–C16 đều tuỳ chọn; frontend mới với backend cũ vẫn chạy, trừ nút "Rút tóm tắt" (backend cũ bỏ qua cờ), nên hai lane lên `main` cùng lúc.
3. **Commit theo thư mục:** `git status --porcelain -- frontend/` trước mỗi commit nằm ở Global Constraints và ở từng bước Commit.
4. **Thứ tự cắt khi thiếu thời gian:** Task 3 trừ `edit_conflict` → Task 2 trừ màn hẹp và L6 → Task 4 trừ chữ bị bỏ → phần còn lại.
