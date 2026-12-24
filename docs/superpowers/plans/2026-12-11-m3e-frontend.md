# M3e — Frontend: giảng viên trong vòng lặp — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Sinh viên đánh dấu đúng/sai, bấm "Hỏi giảng viên", thấy trích dẫn FAQ, nhận thông báo khi giảng viên trả lời và khi đề cập nhật; giảng viên trả lời câu chuyển, quản lý FAQ, xem thống kê câu hỏi theo mục và khác biệt giữa hai phiên bản đề.

**Architecture:** Trang chat (shadcn/ui) thêm nhóm nút `MessageActions` dưới mỗi tin trợ lý đã lưu: `AssistantMessage` của M1g nhận prop `actions`, `ChatThread` nhận `renderActions`, trang `/chat/[id]` truyền hàm dựng nút (nó có `sessionId`). `citationLabel` có nhánh `faq`; chuông thông báo nằm trong `<header>` của `<main>` ở cả hai trang chat, thấy ở mọi bề ngang. Dashboard (antd) thêm ba trang và một khối so phiên bản trong `SpecPreviewDrawer`. Mọi lời gọi backend qua service + `axiosClient`; key và `queryOptions` trong `<domain>.keys.ts` như `assignment.keys.ts`; trạng thái nạp FAQ và thông báo hỏi lại bằng `refetchInterval` của TanStack Query v5, như `specVersionsRefetchInterval` của M1g.

**Tech Stack:** Next.js 15.5.3 App Router, React 19.1, TypeScript strict, TanStack Query 5.90.7, shadcn/ui (component có sẵn trong `frontend/src/components/ui/`), antd 6.7.4 (dashboard), react-markdown 10.1.0 + rehype-sanitize 6.0.0, react-hook-form 7.66 + zod 4.1, Vitest 5.1.2 + Testing Library (`frontend/package.json`). Không thêm dependency, không thêm component shadcn.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) spec mục 8 bước 4, 9, 10, 21; [chỉ mục M3](2026-12-11-m3-index.md) Q8-Q11, Q13; [phụ lục hợp đồng](2026-12-11-m3-contracts.md) K21, K22, K23, fixture F19; skill `frontend-best-practices` (`.claude/skills/frontend-best-practices/SKILL.md`).

**Lane `frontend`**, plan duy nhất của lane.

## Global Constraints

- **Luật chung:** `.superpowers/sdd/shared-constraints.md` thắng khi lệch với plan này; sau đó là spec, phụ lục hợp đồng, chỉ mục M3, rồi plan này. Cài gói mà task ghi tên: đã duyệt. Plan này không cần cài gì. Bước cần chủ repo hoặc nhà cung cấp thật: không làm, ghi "Pending owner: …" vào báo cáo rồi làm tiếp.
- Lane `frontend`: chỉ tạo và sửa file dưới `frontend/`. Hợp đồng là K21, K22, K23 và F19 chép byte-giống vào `frontend/src/test/fixtures/browser-contract/chat-stream-faq.sse`. File plan thuộc người điều phối; báo cáo ghi ở `.superpowers/sdd/m3/m3e-report.md`. Không push, không đổi nhánh.
- **Review theo lane:** `git log --oneline BASE..HEAD -- frontend/`, `git diff --stat BASE..HEAD -- frontend/`, `git diff -U10 BASE..HEAD -- frontend/`; trước khi báo xong `git status --porcelain -- frontend/` và `git diff -- frontend/`.
- **Mốc:** spec và kế hoạch đánh giá dẫn theo số mục. Code dẫn theo tên hàm, lớp, khoá; tên đã đối chiếu với nhánh M2 tại `b825f1c`. Lệch với HEAD của nhánh M3 thì code thắng, ghi chỗ lệch vào báo cáo.
- Theo skill `frontend-best-practices`: `"use client"` chỉ ở lá; service + `axiosClient` (`frontend/src/config/axios.config.ts`), không `axios` trần; đủ bốn trạng thái loading/error/empty/success; form bằng react-hook-form + zod; không `any`, `catch (err: unknown)`; lỗi hiện bằng `getErrorMessage(err)` (`frontend/src/lib/api-error.ts`), không lộ message thô; trang chat chỉ shadcn, dashboard chỉ antd; chữ do người dùng viết (câu trả lời FAQ, tóm tắt thay đổi) qua `AnswerMarkdown` (react-markdown + rehype-sanitize), không `dangerouslySetInnerHTML`.
- **antd 6.7.4:** code mới không dùng prop hay component đã deprecated: `Alert` `title` (không `message`); `Space` `orientation` (không `direction`); `Drawer` `size` (không `width`); `Modal`/`Drawer` `destroyOnHidden` (không `destroyOnClose`), `styles.body`, `mask.closable`; `Spin` `description` (không `tip`); `Statistic` `styles.content` (không `valueStyle`); `Descriptions` `items` (không `Descriptions.Item`); `Tag` `variant` (không `bordered`); `Table` `pagination.placement` (không `position`); `Empty` `styles.image`; không `List`. Code cũ của trang đang sửa giữ nguyên, trừ dòng mình thêm. Skill `frontend-best-practices` có thể còn ghi antd alpha: `frontend/package.json` là bản đúng.
- TDD; test đặt cạnh file (`*.test.ts(x)`), chỉ mock ở biên service (`src/services/*.service.ts`) hoặc `axiosClient`; fixture đọc bằng `readFixture`/`readJsonFixture` (`frontend/src/test/fixtures.ts`); dữ liệu test tự viết theo kiểu K21, không tên hay MSSV thật.
- **Commit:** `git add -- <paths> && git commit -m "<message>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>` (lệnh đủ ở từng task); không `git add -A`/`.`, `git stash`, `git reset`, `git checkout -- <path>`; `index.lock: File exists` → đợi 2 giây, chạy lại, tối đa 10 lần.
- Lane không chạy Docker. `npm run dev` chỉ để xem UI, dừng đúng tiến trình mình bật.
- Verify: `cd frontend && npx tsc --noEmit && npm test && npm run build`. Thay đổi UI: `npm run dev`, xem thật (loading/error/empty, bề ngang 375 px) và tự review bằng skill `web-design-guidelines`; không xem được thì ghi rõ trong báo cáo.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| E1 | Nút "Hỏi giảng viên" có trên mọi tin trợ lý có `status`; `variant="default"` khi `status` là `not_in_spec` hoặc `low_confidence`, `variant="ghost"` với `status` khác. Bấm mở `AlertDialog` (có sẵn) có đủ bốn câu, hiện **trước** nút xác nhận: "Câu hỏi này và câu trả lời của bot sẽ được gửi cho giảng viên, không kèm tên bạn." · "Giảng viên có thể dùng câu hỏi, có hoặc không chỉnh sửa, làm mục FAQ cho cả lớp, không kèm tên bạn." · "Câu đã gửi vẫn được giữ lại sau khi bạn xoá cuộc hội thoại." · "Nếu câu hỏi có tên, mã số sinh viên, email hay số điện thoại, đừng gửi: hãy đặt lại câu hỏi không có thông tin đó." | spec mục 9, 10 (kể cả "tự thấy sai"), Q8; văn bản đồng ý bản 2 chưa nói điều này (chỉ mục, "Còn chờ chủ repo" O8) |
| E2 | Đúng/sai là hai nút bật tắt (`aria-pressed`); bấm "Sai" mở ngay dưới nút một `Textarea` lý do tuỳ chọn ≤ 500 ký tự và nút "Gửi"; gửi lại ghi đè | spec mục 10, Q11; không cần `popover` (chưa có trong `components/ui`) nên không cần mạng |
| E3 | Chuông thông báo là nút trong `<header>` bên trong `<main>` của `/chat` và `/chat/[id]`, danh sách mở trong `Sheet` (có sẵn). Không đặt trong `ChatSidebar` (nằm trong `<aside className="hidden … lg:flex">`, mất dưới 1024 px) và không đặt ở `Header.tsx` (antd, M4 đang sửa) | Sinh viên dùng điện thoại phải thấy giảng viên đã trả lời (spec mục 10) |
| E4 | Thông báo và danh sách câu chuyển đang mở hỏi lại mỗi 60 s, `refetchIntervalInBackground: false`; FAQ và khác biệt phiên bản hỏi lại mỗi 3 s khi còn mục `queued`/`running`/`pending` hoặc `removalPending`, không thì dừng | Q10; không websocket |
| E5 | Khác biệt hiển thị bằng renderer tự viết từ `ops` (`<del>`/`<ins>` có chữ ẩn "đã bỏ"/"đã thêm") | Server đã trả opcodes (M3b); không thêm thư viện diff |
| E6 | Trang dashboard dưới `dashboard/assignment/[id]/…` như trang chi tiết của M1g; menu "Câu hỏi chuyển tới" hiện khi `role` là `lecture` hoặc `admin` (`useAuthStore`) | Q9: `/escalations` cho giảng viên của bài và admin |
| E7 | Chữ cho mười mã K23 thêm vào `API_ERROR_MESSAGES`: `message_not_found` "Không tìm thấy tin nhắn"; `message_not_rateable`, `message_not_escalatable` "Câu trả lời này không hỗ trợ thao tác đó"; `notification_not_found` "Không tìm thấy thông báo"; `escalation_not_found` "Không tìm thấy câu hỏi được chuyển"; `escalation_not_open` "Câu hỏi này đã được xử lý"; `faq_not_found` "Không tìm thấy mục FAQ"; `faq_retired` "Mục FAQ này đã được rút"; `invalid_applies_from_version` "Phiên bản áp dụng không hợp lệ"; `personal_data_found` "Nội dung có vẻ chứa thông tin cá nhân; hãy kiểm tra lại trước khi lưu". 403 dùng chữ có sẵn của `STATUS_MESSAGES` | Một nguồn chữ lỗi như M1g |
| E8 | Nút chỉ gắn vào tin trợ lý **đã lưu** (có `_id` và `status`); bản đang stream không có nút | `messageId` chỉ có sau `final`; `ChatThread` ẩn bản đang chạy khi `messageId` đã nằm trong `messages` |
| E9 | Key và `queryOptions` của domain mới ở `src/services/<domain>.keys.ts` (`escalation`, `notification`, `faq`, `report`) | Theo `assignment.keys.ts`, `chat.keys.ts` (hai trên ba file của repo) |
| E10 | `AnswerEscalationModal` và `FaqFormModal` đọc `llmConsentQueryOptions()`; `consentedAt === null` → hiện `LlmConsentCard` thay form, như `SpecUpload`; service vẫn trả `llm_consent_required` → làm mới `consentKeys.llm()` | K21: ba route đó có `LlmConsentGuard` |
| E11 | 400 `personal_data_found` ở `AnswerEscalationModal`, `FaqFormModal` không phải lỗi chung: form giữ nguyên chữ, hiện `PersonalDataConfirm` (antd `Alert` + `Checkbox`) liệt kê loại tìm thấy ("địa chỉ email", "số điện thoại", "dãy số giống mã số sinh viên") và ô "Tôi đã kiểm tra, nội dung này được phép công khai cho cả lớp". Chỉ khi ô được đánh dấu mới gửi lại với `acknowledgePersonalData: true`; sửa `question` hoặc `answer` thì ô bị bỏ dấu và lần gửi sau không kèm cờ. Client không tự dò | K21: một bộ dò ở NestJS; không gì bị sửa âm thầm |

## Review Focus

1. Bấm "Hỏi giảng viên" hai lần nhanh hoặc khi mạng chậm → một request, nhãn chuyển "Đã gửi cho giảng viên" → Task 2.
2. Câu trả lời FAQ của giảng viên chứa HTML hoặc `<script>` → hiện như chữ, không chạy → Task 3.
3. Tin trợ lý cũ (không `status`) → không có nút đúng/sai hay "Hỏi giảng viên" → Task 2.
4. 409 `escalation_not_open` (giảng viên khác vừa trả lời) hoặc 409 `faq_retired` → chữ tiếng Việt, danh sách được làm mới → Task 4, 5.
5. Bài chưa có câu hỏi, mục có `wrongRate = null` → trạng thái trống và "—", không `NaN%` → Task 6.
6. Màn hình 375 px → chuông vẫn thấy và bấm được, `<header>` không tràn ngang → Task 3.
7. Câu trả lời có email → thấy loại dữ liệu và ô xác nhận; sửa chữ sau khi đánh dấu → phải xác nhận lại → Task 4, 5.

## Cấu trúc file

| File | Trách nhiệm | Task |
|---|---|---|
| `src/interface/lecturerLoop.interface.ts` (mới), `src/interface/chat.interface.ts` | Kiểu K21; `ChatMessageDto.feedback?` | 1 |
| `src/services/{message,notification,escalation,faq,report}.service.ts`, `src/services/{notification,escalation,faq,report}.keys.ts`, `src/lib/personal-data-error.ts` (mới); `src/lib/api-error.ts` | Gọi API, key, `queryOptions`, E7, đọc `kinds` | 1 |
| `src/components/chat/{MessageActions,FeedbackButtons,EscalateDialog}.tsx` (mới); `AssistantMessage.tsx`, `ChatThread.tsx`, `src/app/(user)/chat/[id]/page.tsx` | Nút trên câu trả lời | 2 |
| `src/lib/citations.ts`; `src/components/chat/{NotificationBell,SpecUpdateBanner}.tsx`, `src/lib/notification-text.ts` (mới); `src/app/(user)/chat/page.tsx`, `[id]/page.tsx` | Trích dẫn FAQ, thông báo, banner | 3 |
| `src/app/(dashboard)/dashboard/escalations/page.tsx`, `src/components/dashboard/escalation/*`, `src/components/dashboard/PersonalDataConfirm.tsx` (mới); `DashboardLayout.tsx` | Trang câu chuyển | 4 |
| `src/app/(dashboard)/dashboard/assignment/[id]/faq/page.tsx`, `src/components/dashboard/faq/*` (mới) | Trang FAQ | 5 |
| `src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx`, `src/components/dashboard/report/*` (mới) | Trang thống kê | 6 |
| `src/components/dashboard/assignment/{SpecVersionDiff.tsx,diff-segments.ts}` (mới); `SpecPreviewDrawer.tsx`, `assignment.service.ts`, `assignment.keys.ts` | So phiên bản, xác nhận tóm tắt | 7 |

(Mọi path ở bảng tính từ `frontend/`.)

---

### Task 1: Kiểu, service, key, chữ lỗi

**Files:**
- Create: `frontend/src/interface/lecturerLoop.interface.ts`, `frontend/src/services/message.service.ts`, `frontend/src/services/notification.service.ts`, `frontend/src/services/notification.keys.ts`, `frontend/src/services/escalation.service.ts`, `frontend/src/services/escalation.keys.ts`, `frontend/src/services/faq.service.ts`, `frontend/src/services/faq.keys.ts`, `frontend/src/services/report.service.ts`, `frontend/src/services/report.keys.ts`, `frontend/src/services/lecturer-loop.service.test.ts`, `frontend/src/lib/personal-data-error.ts`, `frontend/src/lib/personal-data-error.test.ts`
- Modify: `frontend/src/interface/chat.interface.ts`, `frontend/src/lib/api-error.ts`, `frontend/src/lib/api-error.test.ts`

**Interfaces:**
- Consumes: `axiosClient`; `ChatMessageDto`, `Citation` (`chat.interface.ts`); `API_ERROR_MESSAGES`, `getErrorMessage`; `queryOptions` (`@tanstack/react-query`)
- Produces:
  - Kiểu K21 chép nguyên văn (có `export`); `ChatMessageDto.feedback?: MessageFeedback` (field cuối)
  - `message.service.ts`: `sendFeedback(messageId: string, body: { rating: FeedbackRating; reason?: string })`, `escalateMessage(messageId: string): Promise<EscalationStudentView>`, `fetchSessionEscalations(sessionId: string): Promise<EscalationStudentView[]>`
  - `escalation.service.ts`: `fetchEscalations(params: { assignmentId?: string; status?: EscalationStatus })`, `answerEscalation(id, body: { question?: string; answer: string; appliesFromVersion?: number; acknowledgePersonalData?: true })`, `linkEscalation(id, faqEntryId)`, `closeEscalation(id, note)`; `escalation.keys.ts`: `escalationKeys = { all: ["escalations"], list: (params) => [...], session: (sessionId) => [...] }`, `escalationsQueryOptions(params)` (`refetchInterval` 60.000 khi `status === 'open'`, E4), `sessionEscalationsQueryOptions(sessionId)`
  - `notification.service.ts`: `fetchNotifications(unread: boolean)`, `markNotificationRead(id: string)`; `notification.keys.ts`: `notificationKeys.list(unread)`, `notificationsQueryOptions(unread)` (60.000, E4)
  - `faq.service.ts`: `fetchFaq(assignmentId, status?)`, `createFaq(body)`, `reviseFaq(id, body)` (hai thân có `acknowledgePersonalData?: true`), `retireFaq(id)`; `faq.keys.ts`: `faqKeys.list(assignmentId, status)`, `faqPollInterval(items: FaqView[] | undefined): number | false`, `faqQueryOptions(assignmentId, status?)` dùng `refetchInterval: (q) => faqPollInterval(q.state.data)`
  - `report.service.ts`: `fetchQuestionReport(assignmentId)`; `report.keys.ts`: `reportKeys.questions(assignmentId)`, `questionReportQueryOptions(assignmentId)`
  - `personalDataKinds(err: unknown): PersonalDataKind[] | null` (`personal-data-error.ts`) — `isAxiosError(err)`, thân có `code === 'personal_data_found'` và `kinds` là mảng → các phần tử thuộc ba loại đã biết; lỗi khác → `null`
  - `API_ERROR_MESSAGES` thêm mười mã E7

- [ ] **Step 1: Viết test** (`vi.mock` `axiosClient`): mỗi hàm gọi đúng method, path, thân của K21 (`escalateMessage('m1')` → `post('/messages/m1/escalate', {})`; `fetchEscalations({status: 'open'})` → `get('/escalations', {params: {status: 'open'}})`; `fetchNotifications(true)` → `get('/notifications', {params: {unread: true}})`; `markNotificationRead('n1')` → `post('/notifications/n1/read')`); `faqPollInterval` với một mục `queued` → 3000, mọi mục `ready`/`failed` → `false`, mục `retired` có `removalPending: true` → 3000, `undefined` → `false`; `personalDataKinds` với lỗi 400 đúng thân → `['email']`, 400 của DTO → `null`, `Error` thường → `null`; key gọi hai lần `toEqual` nhau. `api-error.test.ts`: thêm mười mã vào `ALL_CODES`, sửa chú thích đầu mảng (thêm "K23 (10)"); chú thích khối `// K23 (M3)` đứng cuối `API_ERROR_MESSAGES`; 409 thân `{code: 'escalation_not_open'}` → "Câu hỏi này đã được xử lý"
- [ ] **Step 2: Chạy `cd frontend && npx vitest run src/services src/lib/api-error.test.ts src/lib/personal-data-error.test.ts` — FAIL**
- [ ] **Step 3: Viết kiểu, service, key; thêm chữ lỗi**
- [ ] **Step 4: Chạy lại — PASS; `npx tsc --noEmit` — PASS**
- [ ] **Step 5: Commit**: `git add -- frontend/src/interface/lecturerLoop.interface.ts frontend/src/services/message.service.ts frontend/src/services/notification.service.ts frontend/src/services/notification.keys.ts frontend/src/services/escalation.service.ts frontend/src/services/escalation.keys.ts frontend/src/services/faq.service.ts frontend/src/services/faq.keys.ts frontend/src/services/report.service.ts frontend/src/services/report.keys.ts frontend/src/services/lecturer-loop.service.test.ts frontend/src/interface/chat.interface.ts frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts frontend/src/lib/personal-data-error.ts frontend/src/lib/personal-data-error.test.ts && git commit -m "feat(frontend): add services for feedback, escalations, FAQ, notifications and reports" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/interface/lecturerLoop.interface.ts frontend/src/services/message.service.ts frontend/src/services/notification.service.ts frontend/src/services/notification.keys.ts frontend/src/services/escalation.service.ts frontend/src/services/escalation.keys.ts frontend/src/services/faq.service.ts frontend/src/services/faq.keys.ts frontend/src/services/report.service.ts frontend/src/services/report.keys.ts frontend/src/services/lecturer-loop.service.test.ts frontend/src/interface/chat.interface.ts frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts frontend/src/lib/personal-data-error.ts frontend/src/lib/personal-data-error.test.ts`

### Task 2: Đúng/sai và "Hỏi giảng viên" trên câu trả lời

**Files:**
- Create: `frontend/src/components/chat/MessageActions.tsx`, `frontend/src/components/chat/FeedbackButtons.tsx`, `frontend/src/components/chat/EscalateDialog.tsx`, `frontend/src/components/chat/MessageActions.test.tsx`
- Modify: `frontend/src/components/chat/AssistantMessage.tsx`, `frontend/src/components/chat/AssistantMessage.test.tsx`, `frontend/src/components/chat/ChatThread.tsx`, `frontend/src/components/chat/ChatThread.test.tsx`, `frontend/src/app/(user)/chat/[id]/page.tsx`, `frontend/src/app/(user)/chat/[id]/page.test.tsx`

**Interfaces:**
- Consumes: Task 1; `AssistantMessage({text, status, citations, steps, streaming})`, `ChatThread({messages, stream, retryDisabled, onRetry})`; `chatKeys.messages(id)` (`chat.keys.ts`); `Button`, `Textarea`, `AlertDialog` (`components/ui`)
- Produces:
  - `AssistantMessage` thêm prop cuối `actions?: ReactNode`, hiện dưới danh sách trích dẫn khi `streaming === false`; không truyền → DOM như cũ
  - `ChatThread` thêm prop cuối `renderActions?: (m: ChatMessageDto) => ReactNode`, gọi cho tin trợ lý trong `messages` (không cho bản đang stream, E8)
  - Trang `/chat/[id]`: `renderActions={(m) => <MessageActions message={m} sessionId={id} />}`
  - `<MessageActions message sessionId />` — `null` khi `type !== 'assistant'` hoặc thiếu `status`; đọc `sessionEscalationsQueryOptions(sessionId)` để biết câu chuyển của tin
  - `<FeedbackButtons messageId sessionId current?: MessageFeedback />` — E2; zod `reason: z.string().trim().max(500).optional()`; thành công → `setQueryData(chatKeys.messages(sessionId), …)` thay `feedback` của tin có `_id === messageId`
  - `<EscalateDialog messageId sessionId status escalation?: EscalationStudentView />` — E1; nút vô hiệu khi `isPending` hoặc đã có câu chuyển; nhãn: chưa gửi "Hỏi giảng viên", `open` "Đã gửi cho giảng viên", `answered` "Giảng viên đã trả lời", `closed` "Giảng viên đã xem"; thành công → `invalidateQueries({queryKey: escalationKeys.session(sessionId)})`

- [ ] **Step 1: Viết test**: tin `not_in_spec` → nút "Hỏi giảng viên" `variant` default; tin `answered` → `ghost`; hộp thoại có đủ bốn câu của E1 trước khi xác nhận, bấm "Huỷ" → không gọi service; bấm, xác nhận, bấm xác nhận lần nữa ngay → `escalateMessage` gọi đúng một lần; sau thành công hiện "Đã gửi cho giảng viên"; tin không `status` → không nút nào; bấm "Sai", gõ 501 ký tự, gửi → lỗi form, không gọi `sendFeedback`; lý do hợp lệ → `sendFeedback('m1', {rating: 'wrong', reason})`; `current.rating = 'correct'` → nút "Đúng" `aria-pressed="true"`; lỗi mạng → chữ của `getErrorMessage`; `ChatThread` với một tin trợ lý đã lưu và một bản đang stream + `renderActions` → đúng một nhóm nút; test M1g của `AssistantMessage`, `ChatThread`, trang `/chat/[id]` còn xanh
- [ ] **Step 2: Chạy `cd frontend && npx vitest run src/components/chat "src/app/(user)/chat"` — FAIL**
- [ ] **Step 3: Viết component, sửa ba file M1g**
- [ ] **Step 4: Chạy lại — PASS**
- [ ] **Step 5: Commit**: `git add -- frontend/src/components/chat/MessageActions.tsx frontend/src/components/chat/FeedbackButtons.tsx frontend/src/components/chat/EscalateDialog.tsx frontend/src/components/chat/MessageActions.test.tsx frontend/src/components/chat/AssistantMessage.tsx frontend/src/components/chat/AssistantMessage.test.tsx frontend/src/components/chat/ChatThread.tsx frontend/src/components/chat/ChatThread.test.tsx "frontend/src/app/(user)/chat/[id]/page.tsx" "frontend/src/app/(user)/chat/[id]/page.test.tsx" && git commit -m "feat(frontend): add feedback and ask-the-lecturer actions to answers" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/chat/MessageActions.tsx frontend/src/components/chat/FeedbackButtons.tsx frontend/src/components/chat/EscalateDialog.tsx frontend/src/components/chat/MessageActions.test.tsx frontend/src/components/chat/AssistantMessage.tsx frontend/src/components/chat/AssistantMessage.test.tsx frontend/src/components/chat/ChatThread.tsx frontend/src/components/chat/ChatThread.test.tsx "frontend/src/app/(user)/chat/[id]/page.tsx" "frontend/src/app/(user)/chat/[id]/page.test.tsx"`

### Task 3: Trích dẫn FAQ, chuông thông báo, banner đề cập nhật

**Files:**
- Create: `frontend/src/components/chat/NotificationBell.tsx`, `frontend/src/components/chat/NotificationBell.test.tsx`, `frontend/src/components/chat/SpecUpdateBanner.tsx`, `frontend/src/components/chat/SpecUpdateBanner.test.tsx`, `frontend/src/lib/notification-text.ts`, `frontend/src/test/fixtures/browser-contract/chat-stream-faq.sse` (F19)
- Modify: `frontend/src/lib/citations.ts`, `frontend/src/lib/citations.test.ts`, `frontend/src/lib/sse.test.ts`, `frontend/src/components/chat/AssistantMessage.test.tsx`, `frontend/src/app/(user)/chat/page.tsx`, `frontend/src/app/(user)/chat/page.test.tsx`, `frontend/src/app/(user)/chat/[id]/page.tsx`, `frontend/src/app/(user)/chat/[id]/page.test.tsx`

**Interfaces:**
- Consumes: Task 1; `citationLabel`, `splitCitationMarkers`, `CITATION_MARKER` (đã có `f`; nhóm `[s8, f1]` và `[ref: f1]` cũng tách được), `CitationSheet`, `AnswerMarkdown({text, citations, onCite})`, `createSseParser` (`src/lib/sse.ts`); `ChatSession.assignmentId?: {_id, title, status}`; `Sheet`, `Badge`
- Produces:
  - `citationLabel(c)` — nhánh đầu `c.kind === 'faq'` → `` `FAQ của giảng viên (${c.section || c.ref})` `` (K22; `AssistantMessage`, `CitationSheet` tự nối "· phiên bản {version}"); `spec` giữ K10
  - `notificationText(n: NotificationView): string` — `escalation_resolved` + `answered` → "Giảng viên đã trả lời câu hỏi bạn chuyển"; + `closed` → "Giảng viên đã xem câu hỏi bạn chuyển"; `spec_updated` → `` `Đề đã cập nhật lên phiên bản ${version}` ``
  - `<NotificationBell />` — số chưa đọc (ẩn khi 0, `aria-label="<n> thông báo chưa đọc"`), danh sách trong `Sheet` (E3); bấm mục `escalation_resolved` → `markNotificationRead` rồi `router.push('/chat/<sessionId>')`; mục có `faq` hiện câu trả lời qua `AnswerMarkdown` (`citations=[]`, `onCite` rỗng)
  - `<SpecUpdateBanner assignmentId />` — thông báo `spec_updated` chưa đọc của bài đó: tiêu đề `notificationText`, tóm tắt (nếu có) qua `AnswerMarkdown`, nút "Đã xem" gọi `markNotificationRead`
  - `NotificationBell` là phần tử cuối trong `<header>` của `<main>` ở cả hai trang (E3), không kèm lớp `hidden`/`lg:`; `<header>` của `/chat` giữ `justify-between` và bọc `Select` với chuông trong một `div` `flex min-w-0 items-center gap-2`, `SelectTrigger` đổi `w-72` thành `w-full max-w-72 min-w-0`; `<header>` của `/chat/[id]` thêm `justify-between`, tiêu đề phiên `truncate`. `ChatSidebar` không đổi
  - Trang `/chat/[id]` đặt `SpecUpdateBanner` trên `ChatThread` khi `session.data.assignmentId` có

- [ ] **Step 1: Viết test**: `citationLabel` với trích dẫn `faq` `section: 'FAQ 1'` → "FAQ của giảng viên (FAQ 1)", `section: ''` → "FAQ của giảng viên (f1)", ca K10 cũ giữ nguyên; `splitCitationMarkers` trên `final.answer` của `chat-stream-faq.sse` → một phần `cite` `ref: 'f1'`; `sse.test.ts`: `createSseParser` đọc `readFixture('chat-stream-faq.sse')` → `final.citations[0].kind === 'faq'`, `page === null`, có `messageId`; `AssistantMessage` với trích dẫn FAQ hiện "FAQ của giảng viên (FAQ 1) · phiên bản 1"; bell hai thông báo chưa đọc → `aria-label` "2 thông báo chưa đọc"; bấm mục → `markNotificationRead` rồi `push('/chat/s1')`; trên cả hai trang: `within(screen.getByRole('main'))` tìm được nút chuông, và không tổ tiên nào của nó tới `main` có lớp `hidden`; câu FAQ `"<script>alert(1)</script>**Có**"` → không phần tử `script`, có `strong` "Có"; banner chỉ hiện với `assignmentId` trùng; `changeSummary: null` → chỉ tiêu đề
- [ ] **Step 2: Chạy `cd frontend && npx vitest run src/components/chat src/lib "src/app/(user)/chat"` — FAIL**
- [ ] **Step 3: Viết code; chép nguyên văn F19 từ phụ lục**
- [ ] **Step 4: Chạy lại — PASS; `npm run dev` xem hai trang chat (có/không thông báo) ở 375, 768 và 1280 px: chuông thấy và mở được `Sheet`, `<header>` không tràn ngang**
- [ ] **Step 5: Commit**: `git add -- frontend/src/components/chat/NotificationBell.tsx frontend/src/components/chat/NotificationBell.test.tsx frontend/src/components/chat/SpecUpdateBanner.tsx frontend/src/components/chat/SpecUpdateBanner.test.tsx frontend/src/lib/notification-text.ts frontend/src/test/fixtures/browser-contract/chat-stream-faq.sse frontend/src/lib/citations.ts frontend/src/lib/citations.test.ts frontend/src/lib/sse.test.ts frontend/src/components/chat/AssistantMessage.test.tsx "frontend/src/app/(user)/chat/[id]/page.tsx" "frontend/src/app/(user)/chat/page.tsx" "frontend/src/app/(user)/chat/page.test.tsx" "frontend/src/app/(user)/chat/[id]/page.test.tsx" && git commit -m "feat(frontend): show FAQ citations, notifications and the spec update banner" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/chat/NotificationBell.tsx frontend/src/components/chat/NotificationBell.test.tsx frontend/src/components/chat/SpecUpdateBanner.tsx frontend/src/components/chat/SpecUpdateBanner.test.tsx frontend/src/lib/notification-text.ts frontend/src/test/fixtures/browser-contract/chat-stream-faq.sse frontend/src/lib/citations.ts frontend/src/lib/citations.test.ts frontend/src/lib/sse.test.ts frontend/src/components/chat/AssistantMessage.test.tsx "frontend/src/app/(user)/chat/[id]/page.tsx" "frontend/src/app/(user)/chat/page.tsx" "frontend/src/app/(user)/chat/page.test.tsx" "frontend/src/app/(user)/chat/[id]/page.test.tsx"`

### Task 4: Trang câu hỏi chuyển tới (giảng viên)

**Files:**
- Create: `frontend/src/app/(dashboard)/dashboard/escalations/page.tsx`, `frontend/src/components/dashboard/escalation/EscalationTable.tsx`, `frontend/src/components/dashboard/escalation/AnswerEscalationModal.tsx`, `frontend/src/components/dashboard/escalation/LinkFaqModal.tsx`, `frontend/src/components/dashboard/escalation/CloseEscalationModal.tsx`, `frontend/src/components/dashboard/escalation/escalation.test.tsx`, `frontend/src/components/dashboard/PersonalDataConfirm.tsx`
- Modify: `frontend/src/components/dashboard/DashboardLayout.tsx` (mảng `items` của `Menu`)

**Interfaces:**
- Consumes: Task 1 (`personalDataKinds`); `assignmentQueryOptions(id)` (`assignment.keys.ts`) để lấy `currentSpec.version`; `useAuthStore` (`src/stores/useAuthStore.ts`)
- Produces:
  - Trang đọc `status` từ `searchParams` (mặc định `open`), bọc `Suspense`; `EscalationTable` cột: bài tập lớn (`assignmentTitle`), câu hỏi, trạng thái bot, lý do, trạng thái, thời gian; hành động "Trả lời", "Gắn FAQ có sẵn", "Đóng" chỉ khi `open`
  - `AnswerEscalationModal` — form zod: `question` (1–2.000, điền sẵn, kèm `Alert` (`title`) "Xoá tên, mã số sinh viên hay thông tin cá nhân trước khi lưu: câu này sẽ hiện cho mọi sinh viên của bài"), `answer` (1–8.000), `appliesFromVersion` (mặc định phiên bản hiện hành); lỗi → `getErrorMessage`, `invalidateQueries({queryKey: escalationKeys.all})`; đồng ý LLM theo E10; `personal_data_found` theo E11
  - `<PersonalDataConfirm kinds={PersonalDataKind[]} checked onChange />` (E11)
  - `LinkFaqModal` (chọn FAQ `published` của bài), `CloseEscalationModal` (`note` 1–1.000)
  - Mảng `items` của `Menu` trong `DashboardLayout.tsx` thêm mục cuối `...(role === 'lecture' || role === 'admin' ? [{ key: '/dashboard/escalations', icon: <QuestionCircleOutlined />, label: 'Câu hỏi chuyển tới' }] : [])` (E6)

- [ ] **Step 1: Viết test**: bảng hiện dòng từ dữ liệu giả; dòng `answered` không có nút "Trả lời"; modal gửi `{question, answer, appliesFromVersion}` đã `trim`; `answer` rỗng → lỗi form, không gọi service; chưa đồng ý LLM → thấy `LlmConsentCard`, không thấy ô trả lời; service ném 409 `escalation_not_open` → "Câu hỏi này đã được xử lý" và `invalidateQueries` được gọi; service ném 400 `{code: 'personal_data_found', kinds: ['email', 'phone']}` → thấy "địa chỉ email" và "số điện thoại", chữ trong form còn nguyên, nút gửi vô hiệu tới khi đánh dấu; đánh dấu rồi gửi → thân có `acknowledgePersonalData: true`; sửa câu trả lời sau khi đánh dấu → ô bỏ dấu, lần gửi sau không có cờ; `DashboardLayout` với `role` `lecture`, `admin` có mục "Câu hỏi chuyển tới", `user` không
- [ ] **Step 2: Chạy `cd frontend && npx vitest run src/components/dashboard/escalation` — FAIL**
- [ ] **Step 3: Viết trang, component, sửa menu**
- [ ] **Step 4: Chạy lại — PASS; `npm run dev` xem trang (dữ liệu từ backend dev hoặc mock service)**
- [ ] **Step 5: Commit**: `git add -- "frontend/src/app/(dashboard)/dashboard/escalations/page.tsx" frontend/src/components/dashboard/escalation/EscalationTable.tsx frontend/src/components/dashboard/escalation/AnswerEscalationModal.tsx frontend/src/components/dashboard/escalation/LinkFaqModal.tsx frontend/src/components/dashboard/escalation/CloseEscalationModal.tsx frontend/src/components/dashboard/escalation/escalation.test.tsx frontend/src/components/dashboard/DashboardLayout.tsx frontend/src/components/dashboard/PersonalDataConfirm.tsx && git commit -m "feat(frontend): add the lecturer escalation queue" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- "frontend/src/app/(dashboard)/dashboard/escalations/page.tsx" frontend/src/components/dashboard/escalation/EscalationTable.tsx frontend/src/components/dashboard/escalation/AnswerEscalationModal.tsx frontend/src/components/dashboard/escalation/LinkFaqModal.tsx frontend/src/components/dashboard/escalation/CloseEscalationModal.tsx frontend/src/components/dashboard/escalation/escalation.test.tsx frontend/src/components/dashboard/DashboardLayout.tsx frontend/src/components/dashboard/PersonalDataConfirm.tsx`

### Task 5: Trang FAQ của bài tập lớn

**Files:**
- Create: `frontend/src/app/(dashboard)/dashboard/assignment/[id]/faq/page.tsx`, `frontend/src/components/dashboard/faq/FaqTable.tsx`, `frontend/src/components/dashboard/faq/FaqFormModal.tsx`, `frontend/src/components/dashboard/faq/ingest-status-text.ts`, `frontend/src/components/dashboard/faq/faq.test.tsx`
- Modify: `frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx` (thêm `Link` "FAQ" và "Thống kê câu hỏi")

**Interfaces:**
- Consumes: Task 1 (`faqQueryOptions` có polling E4, `personalDataKinds`), Task 4 (`PersonalDataConfirm`)
- Produces:
  - `FaqTable` cột: `ref`, câu hỏi, câu trả lời (rút gọn, xem đủ qua `AnswerMarkdown`), áp dụng từ phiên bản, trạng thái nạp (`Tag` + `ingestStatusText`), trạng thái; "Sửa" (`FaqFormModal` điền sẵn → `reviseFaq`), "Rút" (`Modal.confirm` → `retireFaq`), "Thêm FAQ" (→ `createFaq`); đồng ý LLM theo E10, `personal_data_found` theo E11; `Alert` nhắc xoá thông tin cá nhân như `AnswerEscalationModal`
  - Chữ giúp đỡ đầu trang: "Bot chỉ đọc được khoảng 18.000 ký tự FAQ mỗi bài. Vượt mức đó, các mục cũ nhất không còn được dùng dù vẫn ghi “Bot đã dùng được”: hãy gộp hoặc rút bớt mục cũ." (Q5: 6.000 token × 3 ký tự)
  - `ingestStatusText(faq: FaqView): string` — `retired` có `removalPending` → "Đang gỡ khỏi kho tri thức: bot có thể còn dùng mục này"; `retired` → "Đã gỡ"; `queued`/`running` "Đang nạp: bot chưa dùng được"; `ready` "Bot đã dùng được"; `failed` `"Bot chưa có câu trả lời này. Nạp lỗi: " + describeIngestCode("error", code)` (`src/const/ingest-codes.ts`), kèm gợi ý "Bấm Sửa rồi lưu để nạp lại" (`POST /faq` không có route thử lại; `revise` tạo mục mới). Mục `failed` có `revisionOf` thêm câu "Mục cũ đã được rút, nên hiện không có câu trả lời nào cho câu hỏi này."

- (sửa 2026-12-24 sau review cuối, M3-FR-C6: mục `failed` của bảng FAQ dùng bộ lý do riêng trong `frontend/src/components/dashboard/faq/ingest-status-text.ts` cho `provider_unavailable`, `attempts_exhausted`, `canceled` và một câu chung cho mã khác, không dùng `INGEST_ERROR_TEXT` của đề vì các câu đó bảo bấm nút "Thử lại" mà trang FAQ không có; mỗi câu kết bằng "Để nạp lại, bấm Sửa rồi lưu, không cần đổi nội dung.")
- [ ] **Step 1: Viết test**: bảng hiện `f1`, `f2`; mục `failed` mã `provider_unavailable` hiện chữ của `INGEST_ERROR_TEXT.provider_unavailable`, không hiện mã; "Rút" → xác nhận → `retireFaq('id')`; `reviseFaq` ném 409 `{code: 'faq_retired'}` → "Mục FAQ này đã được rút" và danh sách được làm mới; mục `retired` `removalPending: true` → "Đang gỡ khỏi kho tri thức"; mục `failed` có `revisionOf` → có câu báo khoảng trống; 400 `personal_data_found` → `PersonalDataConfirm`, đánh dấu rồi gửi → có cờ; trang có chữ giúp đỡ về giới hạn 18.000 ký tự; danh sách rỗng → trạng thái trống có nút "Thêm FAQ"
- [ ] **Step 2: Chạy `cd frontend && npx vitest run src/components/dashboard/faq` — FAIL**
- [ ] **Step 3: Viết code**
- [ ] **Step 4: Chạy lại — PASS**
- [ ] **Step 5: Commit**: `git add -- "frontend/src/app/(dashboard)/dashboard/assignment/[id]/faq/page.tsx" frontend/src/components/dashboard/faq/FaqTable.tsx frontend/src/components/dashboard/faq/FaqFormModal.tsx frontend/src/components/dashboard/faq/ingest-status-text.ts frontend/src/components/dashboard/faq/faq.test.tsx "frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx" && git commit -m "feat(frontend): manage FAQ entries from the dashboard" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- "frontend/src/app/(dashboard)/dashboard/assignment/[id]/faq/page.tsx" frontend/src/components/dashboard/faq/FaqTable.tsx frontend/src/components/dashboard/faq/FaqFormModal.tsx frontend/src/components/dashboard/faq/ingest-status-text.ts frontend/src/components/dashboard/faq/faq.test.tsx "frontend/src/app/(dashboard)/dashboard/assignment/[id]/page.tsx"`

### Task 6: Trang thống kê câu hỏi theo mục

**Files:**
- Create: `frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx`, `frontend/src/components/dashboard/report/QuestionReportView.tsx`, `frontend/src/components/dashboard/report/format-rate.ts`, `frontend/src/components/dashboard/report/report.test.tsx`

**Interfaces:**
- Consumes: Task 1 (`questionReportQueryOptions`)
- Produces:
  - `formatRate(rate: number | null): string` — `null` → "—"; `0.25` → "25%"; `1/3` → "33%"
  - `QuestionReportView` — hàng `Statistic` cho `totals` (câu hỏi, câu chuyển, tỉ lệ bị đánh dấu sai, trả lời bằng FAQ, yêu cầu xin code); `Table` theo `sections` giữ thứ tự server, dòng cuối "Không gắn mục" từ `unsectioned`; `totals.questions = 0` → `Empty` "Chưa có câu hỏi nào cho bài này"; lỗi 403 → `Result` với `getErrorMessage(err)`

- [ ] **Step 1: Viết test**: `formatRate` ba trường hợp; bảng giữ thứ tự `3.9`, `3.10`; dòng "Không gắn mục" có số `escalations`; `wrongRate: null` hiện "—"; báo cáo rỗng → chữ trạng thái trống; service ném 403 → chữ "Bạn không có quyền thực hiện thao tác này"
- [ ] **Step 2: Chạy `cd frontend && npx vitest run src/components/dashboard/report` — FAIL**
- [ ] **Step 3: Viết code**
- [ ] **Step 4: Chạy lại — PASS**
- [ ] **Step 5: Commit**: `git add -- "frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx" frontend/src/components/dashboard/report/QuestionReportView.tsx frontend/src/components/dashboard/report/format-rate.ts frontend/src/components/dashboard/report/report.test.tsx && git commit -m "feat(frontend): show question statistics per spec section" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- "frontend/src/app/(dashboard)/dashboard/assignment/[id]/reports/page.tsx" frontend/src/components/dashboard/report/QuestionReportView.tsx frontend/src/components/dashboard/report/format-rate.ts frontend/src/components/dashboard/report/report.test.tsx`

### Task 7: So phiên bản đề và xác nhận tóm tắt

**Files:**
- Create: `frontend/src/components/dashboard/assignment/SpecVersionDiff.tsx`, `frontend/src/components/dashboard/assignment/diff-segments.ts`, `frontend/src/components/dashboard/assignment/spec-diff.test.tsx`
- Modify: `frontend/src/services/assignment.service.ts`, `frontend/src/services/assignment.keys.ts`, `frontend/src/services/assignment.service.test.ts`, `frontend/src/components/dashboard/assignment/SpecPreviewDrawer.tsx`, `frontend/src/components/dashboard/assignment/spec-version.test.tsx`, `frontend/src/const/ingest-codes.ts`, `frontend/src/const/ingest-codes.test.ts`, `frontend/src/interface/assignment.interface.ts`

**Interfaces:**
- Consumes: Task 1; `confirmSpecVersion(id, documentId, protectedIdentifiers)`, `assignmentKeys`, `SpecPreviewDrawer` (nơi M1g gọi `confirmSpecVersion`); `SpecVersionDiffView`, `VersionDiffSection` (K21)
- Produces:
  - `fetchSpecVersionDiff(id, documentId): Promise<SpecVersionDiffView>`; `assignmentKeys.specDiff(id, documentId)`; `specDiffQueryOptions(id, documentId)` với `refetchInterval` 3000 khi `state === 'pending'`
  - `confirmSpecVersion(id, documentId, protectedIdentifiers, changeSummary?: string)` — tham số cuối tuỳ chọn; có → thân `{protectedIdentifiers, changeSummary}`, không → thân như M1g
  - `IngestWarningCode` và `INGEST_WARNING_TEXT` thêm ba mã K18: `previous_version_not_found` "Không tìm thấy phiên bản trước trong kho nên chưa so được thay đổi."; `version_diff_failed` "Không so được với phiên bản trước; hãy tự viết tóm tắt thay đổi."; `change_summary_failed` "Chưa tạo được bản nháp tóm tắt; hãy tự viết tóm tắt thay đổi."; `currentSpec` của `AssignmentView` thêm `changeSummary?: string`
  - `diffSegments(ops: VersionDiffSection['ops']): { kind: 'same' | 'removed' | 'added'; text: string }[]` — `replace` → `removed` rồi `added`
  - `<SpecVersionDiff assignmentId documentId value onChange />` — `state`: `none` → không render; `pending` → `Spin`; `unavailable` → `Alert` "Không so được với phiên bản trước; hãy tự viết tóm tắt" + ô tóm tắt trống; `ready` → mỗi mục một khối (tiêu đề, `Tag` trạng thái, `<del>`/`<ins>` E5), `truncated` → `Alert`; ô tóm tắt điền sẵn `changeSummary.text`, ghi chú "Sinh viên chỉ thấy tóm tắt sau khi bạn xác nhận"
  - `PreviewBody` (trong `SpecPreviewDrawer.tsx`, giữ mutation xác nhận) đặt `SpecVersionDiff` trên nút xác nhận, giữ `useState<string | null>(null)` (`null` = chưa sửa → dùng `changeSummary.text` của diff). Tóm tắt đã `trim` khác rỗng → tham số thứ tư; rỗng hoặc `state === 'none'` → gọi ba tham số. Diff đang tải hay lỗi không chặn nút xác nhận; quá 4.000 ký tự → chữ lỗi dưới ô, nút vô hiệu

- [ ] **Step 1: Viết test**: `diffSegments` với `[equal, replace, insert]` → `same, removed, added, added`; khối `n:3.2` hiện `90.000.` trong `del`, `91.000.` trong `ins`, có chữ ẩn "đã bỏ"/"đã thêm"; sửa tóm tắt rồi xác nhận → `confirmSpecVersion` nhận chữ đã sửa ở tham số thứ tư; `state: 'none'` → không ô tóm tắt, `confirmSpecVersion` gọi với ba tham số như M1g; tóm tắt 4.001 ký tự → chữ lỗi, không gọi service; xoá hết tóm tắt rồi xác nhận → ba tham số; `fetchSpecVersionDiff` lỗi → vẫn xác nhận được; `ingest-codes.test.ts` thêm ba mã vào `K3_WARNINGS` (chú thích K18); test sẵn có của `SpecPreviewDrawer` spy thêm `fetchSpecVersionDiff` trả `state: 'none'` và còn xanh
- [ ] **Step 2: Chạy `cd frontend && npx vitest run src/components/dashboard/assignment src/services src/const` — FAIL**
- [ ] **Step 3: Viết code**
- [ ] **Step 4: Chạy lại — PASS; chạy Verify; `npm run dev` xem ngăn so phiên bản; review bằng skill `web-design-guidelines` trên mọi file đã sửa của plan**
- [ ] **Step 5: Commit**: `git add -- frontend/src/components/dashboard/assignment/SpecVersionDiff.tsx frontend/src/components/dashboard/assignment/diff-segments.ts frontend/src/components/dashboard/assignment/spec-diff.test.tsx frontend/src/services/assignment.service.ts frontend/src/services/assignment.keys.ts frontend/src/services/assignment.service.test.ts frontend/src/components/dashboard/assignment/SpecPreviewDrawer.tsx frontend/src/components/dashboard/assignment/spec-version.test.tsx frontend/src/const/ingest-codes.ts frontend/src/const/ingest-codes.test.ts frontend/src/interface/assignment.interface.ts && git commit -m "feat(frontend): review spec version diffs and confirm the change summary" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/components/dashboard/assignment/SpecVersionDiff.tsx frontend/src/components/dashboard/assignment/diff-segments.ts frontend/src/components/dashboard/assignment/spec-diff.test.tsx frontend/src/services/assignment.service.ts frontend/src/services/assignment.keys.ts frontend/src/services/assignment.service.test.ts frontend/src/components/dashboard/assignment/SpecPreviewDrawer.tsx frontend/src/components/dashboard/assignment/spec-version.test.tsx frontend/src/const/ingest-codes.ts frontend/src/const/ingest-codes.test.ts frontend/src/interface/assignment.interface.ts`


---

## Self-review

- **Spec coverage:** spec mục 9, 10 (mời bấm, bấm mới chuyển) → Task 2; spec mục 10 (đúng/sai) → Task 2; spec mục 10 (trích dẫn `faq`, sinh viên được báo) → Task 3; spec mục 7.2, 10 (giảng viên trả lời) → Task 4; spec mục 7.2 (`/faq`) → Task 5; spec mục 10 → Task 6; spec mục 8 bước 4 (xác nhận tóm tắt, sinh viên thấy đề cập nhật) → Task 3, 7; spec mục 21 (dạng giao diện do người lập kế hoạch chọn) → E1-E6, E11.
- **Type consistency:** kiểu từ `lecturerLoop.interface.ts` = K21; tên service/key giống nhau ở Task 1-7. Tên đã đối chiếu tại `b825f1c`: `AssistantMessage`, `ChatThread`, `CitationSheet`, `AnswerMarkdown`, `citationLabel`, `CITATION_MARKER`, `splitCitationMarkers`, `createSseParser`, `getErrorMessage`, `API_ERROR_MESSAGES`, `chatKeys`, `assignmentKeys`, `assignmentQueryOptions`, `confirmSpecVersion`, `SpecPreviewDrawer`, `specVersionsRefetchInterval`, `DashboardLayout`, `useAuthStore`, `readFixture`.
- **Review Focus:** bảy dòng, test ở Task 2-6.
