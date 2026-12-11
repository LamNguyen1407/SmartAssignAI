# Bản đồ frontend cho planner M1

Mọi đường dẫn tính từ `frontend/` của worktree m0-foundation, trừ khi ghi khác. Design = `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md`. Không có claim nào về thư viện ngoài được kiểm chứng bằng URL trong lần chạy này; chỗ nào cần thì ghi "(chưa kiểm chứng)".

## 0. Quy ước repo (skill `.claude/skills/frontend-best-practices/SKILL.md`)
- Data pattern: Client Component + TanStack Query + `axiosClient`, không Server Action/Route Handler proxy (SKILL.md:21). Service ở `src/services/*.service.ts`, query key từ key factory + `queryOptions` (SKILL.md:25-35), `QueryClient` có `staleTime` > 0 và không retry 4xx (SKILL.md:38).
- Một màn một hệ UI: trang người dùng shadcn, dashboard antd (SKILL.md:56). Toast `react-toastify`, confirm xoá SweetAlert2 (SKILL.md:57).
- Form: react-hook-form + zod (SKILL.md:55). Lỗi `unknown`, không `any` (SKILL.md:62). Markdown từ AI: `react-markdown` + `rehype-sanitize` (SKILL.md:69).
- middleware phải có `export const config = { matcher }` và không import lib client (SKILL.md:20).
- Verify: `npx tsc --noEmit`, `npm run build`; chưa có test runner; khi được duyệt thì Vitest + RTL, Playwright (SKILL.md:79-82). `frontend/package.json:5-9` chỉ có `dev`, `build`, `start` (không có `lint`, không có `test`).

## 1. Version (`package.json`)
next `15.5.3` (:30), react/react-dom `19.1.0` (:32,:34), `@tanstack/react-query ^5.90.7` (:21), `zustand ^5.0.8` (:46), `antd ^6.0.0-alpha.3` (:22, bản alpha), `axios ^1.12.2` (:23), `react-markdown ^10.1.0` (:36), `remark-gfm ^4.0.1` (:41), `rehype-highlight ^7.0.2` (:38), `rehype-raw ^7.0.0` (:39), `rehype-sanitize ^6.0.0` (:40), `@tailwindcss/typography ^0.5.19` (:50), `jwt-decode ^4.0.0` (:28).
- Không có `ai`, `@ai-sdk/*`, `@microsoft/fetch-event-source`, vitest/jest/playwright/testing-library (grep package.json trống). Plan M0 không thêm dependency cho frontend (`docs/superpowers/plans/2026-12-11-m0-foundation.md:20`).
- `rehype-sanitize` đã cài nhưng không được import ở đâu trong `src` (grep `rehype` chỉ ra `rehype-highlight`).

## 2. Routes và layout (`src/app`)
| Route | File | Ghi chú |
|---|---|---|
| `/` | `src/app/page.tsx:1-19` | Placeholder dùng `dashboard-layout` (shadcn) |
| `/login`, `/register`, `/forgot-password`, `/reset-password` | `src/app/{login,register,forgot-password,reset-password}/page.tsx` | |
| `/chat` | `src/app/(user)/chat/page.tsx` (670 dòng) | Chọn môn rồi hỏi câu đầu |
| `/chat/[id]` | `src/app/(user)/chat/[id]/page.tsx` (725 dòng) | Phiên chat |
| `/dashboard` | `src/app/(dashboard)/dashboard/page.tsx:1-6` | Hỏng: `return` rỗng, trả `undefined` |
| `/dashboard/course` | `src/app/(dashboard)/dashboard/course/page.tsx` (315 dòng) | Quản lý môn và tài liệu |
| `/dashboard/user` | `src/app/(dashboard)/dashboard/user/page.tsx` | admin |
- Root layout `src/app/layout.tsx:21-36`: `<html lang="en">` (:28), metadata mặc định "Create Next App" (:16-19), bọc `ClientAuthWrapper`.
- `src/app/AuthWrapper.tsx:10-31`: gọi `checkAuth()` ở `useEffect` (:13-15), hiện `<Loading/>` cho tới khi xong (:17), rồi `ReactQueryProvider` + `ToastContainer` (:24-28).
- `(user)/layout.tsx:5-13`: `Header` + `<main>`, `h-screen w-screen overflow-hidden` (:7). `(dashboard)/layout.tsx:5-10`: bọc `components/dashboard/DashboardLayout.tsx` (antd Layout, menu :84-86 gồm "Quản lý môn học"; "Quản lý người dùng" chỉ admin :85).
- Hai file layout dashboard gần trùng tên: `DashboardLayout.tsx` (antd, đang dùng) và `dashboard-layout.tsx` (shadcn, chỉ `app/page.tsx` và `dashboard/page.tsx` import). Nợ kỹ thuật, M1 không đụng.
- `Header.tsx:39-45`: mục Dashboard chỉ hiện khi `role === 'admin' || 'lecture'`.
- Chưa có trang `/403` dù middleware redirect tới đó (`middleware.ts:37`); chưa có `loading.tsx`/`error.tsx`.

## 3. middleware.ts (`src/middleware.ts`)
- Đọc cookie `accessToken`/`refreshToken` (:7-8), `jwtDecode` không verify (:9, kiểu `any`).
- `/login`, `/register` có accessToken thì redirect `/` (:17-22). `forgot-password`/`reset-password` không nằm trong danh sách này (:14).
- Protected: `/files`, `/chat`, `/profile` và `/` — thiếu cả hai cookie thì redirect `/login` (:13, :24-32).
- `/dashboard`: cần `decode.role` là `admin` hoặc `lecture`, nếu không redirect `/403` (:34-40). Chỉ có accessToken mới qua, refreshToken một mình không đủ.
- Lỗi so với SKILL: không có `config.matcher` (chạy cho mọi request kể cả asset); import `react-toastify` không dùng (:4); `decode: any` (:9); `jwtDecode` ném lỗi khi token hỏng và không có try/catch (:9).
- Hệ quả cho M1: route mới dưới `/chat` đã được bảo vệ; route giảng viên mới phải nằm dưới `/dashboard` để dùng nhánh :34. Quyền thật do guard NestJS kiểm (design 7.2, bảng "ai gọi được").

## 4. Chat
### Service `src/services/chat.service.ts`
- `ChatWithAI` (:3-14): POST tới URL **hardcode** `http://localhost:3001/chat/question` (:9), bỏ qua `baseURL`; có `console.log` (:8). Body `{question, courseId, chatSessionID}`. Route này bị thay ở M1 (design 7.2).
- `fetchChatSession` GET `/chat/get-chat-sessions` (:16-20); `fetchChatSessionById` GET `/chat/get-session-by-id/:id` (:22-26); `getMessagesBySession` GET `/chat/get-messages/:id` (:28-32); `deleteChatSession` DELETE `/chat/deleteChatSession` kèm body (:34-38). Backend bọc kết quả trong `{ data }`; component phải bóc `res.data` thêm một lần (`[id]/page.tsx:517`, `ChatSidebar.tsx:208`).
- Không có service nào cho feedback, escalate, assignments, SSE.

### Axios (`src/config/axios.config.ts`)
- `baseURL = NEXT_PUBLIC_API_BASE_URL || "http://localhost:3001"` (:5), `timeout: 100000` (:6), `Content-Type: application/json` mặc định (:7-9), `withCredentials: true` (:10).
- Response interceptor: 401 và chưa `_retry` và không phải `/auth/refresh`, `/auth/profile` thì gọi `RefreshToken()` rồi gửi lại (:16-43); thất bại thì `window.location.href = "/login"` (:36-40). Không có promise refresh dùng chung (SKILL.md:66 yêu cầu).
- **Axios không stream được POST trong trình duyệt** (axios dùng XHR; chưa kiểm chứng bằng URL). SSE của M1 phải dùng `fetch` + `ReadableStream` với `credentials: "include"` (`EventSource` chỉ GET; chưa kiểm chứng). Dùng `fetch` trần sẽ **mất** interceptor refresh: cần tự bắt 401, gọi `RefreshToken()` (`src/services/auth.service.ts:15-17`) rồi gửi lại, và dùng chung baseURL từ một hằng (không hardcode). CORS `credentials` cho route stream ở backend: chưa kiểm chứng.

### Trang `/chat` (`src/app/(user)/chat/page.tsx`)
- Dòng 1-459 là code cũ bị comment; code thật từ :461. Dòng 461-478 import (antd, `react-markdown`, `remark-gfm`, `rehype-highlight`).
- State: `messages` local (:483), `selectedCourseId` (:491), `inputValue` (:492). Query `["courses"]` → `fetchCourses` (:496-499). Mutation `ChatWithAI` (:501-510); `onSuccess` push `/chat/${data.data.chatSessionID}` (:505-507) — câu đầu được gửi xong rồi mới chuyển trang.
- Select khoá học antd, options từ `courseData` (`_id`/`name`). Đây là chỗ thay bằng chọn **bài tập lớn** (design 7.2: câu hỏi mới phải thuộc một bài tập lớn).
- Render markdown: `<Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>` (:589-594), bọc `prose prose-sm ... whitespace-pre-wrap`. Không sanitize, không xử lý citation, không khối code tuỳ biến.
- Style bằng `<style jsx global>` cuối file.

### Trang `/chat/[id]` (`src/app/(user)/chat/[id]/page.tsx`)
- Code thật từ :489 (1-487 là bản cũ comment). `useParams` (:507), `messages` local (:510).
- Queries: `["chatMessages", sessionId]` (:514-521), `["chatSessionData", sessionId]` (:523-530) — key viết tay, không có factory.
- Mutation `ChatWithAI(question, courseId, sessionId)` (:532-553): `onSuccess` thêm một message assistant với `data.data.answer` (:535-545) — không stream, không citation. `courseId` lấy từ `chatSessionData.courseId._id` (:577).
- `useEffect` copy `chatMessages` vào `messages` state (:555-564) — vi phạm SKILL.md:41 (không sync server state vào state).
- Gửi tin: `handleSendMessage` (:571-588).
- Render markdown giống `/chat` (:646-648). Header hiện tên môn `chatSessionData.courseId.name`. Ô nhập chỉ bị tắt khi `isChatting` — **chưa có chế độ chỉ đọc**.
- `src/interface/chat.interface.ts:7-12`: `Message` chỉ có `id,type,content,timestamp`; `ChatSession` (:14-26) chỉ có `courseId` (object), không `assignmentId`; không có `status`, `citations`, `feedback`, `traceId`.
- `src/components/formatAnswer.tsx:13-80`: renderer markdown tự viết (chỉ `**`, list); không còn dùng thật (chỉ nằm trong code comment).

### Sidebar `src/components/chat/ChatSidebar.tsx`
- Code thật từ :180. Query `["chatSession"]` → `fetchChatSession` (:205-211); mutation xoá + `invalidateQueries(['chatSession'])` (:213-228); không phân biệt phiên cũ/mới.

### Zustand/TanStack
- Chỉ một store: `src/stores/useAuthStore.ts:12-28` (`user: any`, `role`, `name`, `checkAuth`, `logout` chỉ set `user:null`). Không có store chat.
- `src/providers/ReactQueryProvider.tsx:7`: `new QueryClient()` không `defaultOptions`.
- Query key là chuỗi tay: `"courses"`, `"chatMessages"`, `"chatSessionData"`, `"chatSession"`, `"dashboard-get-course-file"`.

## 5. Dashboard: môn học và tài liệu (antd)
- `dashboard/course/page.tsx`: Table môn học (`columns` :130-), expandable row liệt kê file (`expandedRowRender`, cột `filename`, `updatedAt`, `createdAt`, thao tác xoá; `:188-205`), query `['dashboard-get-course-file']` → `getCourseWithFiles` (:27-30), create/delete mutations invalidate cùng key (:32-62). Xoá bằng SweetAlert2 (:94-125). Nút `FileAddOutlined` mở `AddDocumentModal` (import :11).
- `components/dashboard/course/FormAddFile.tsx` (275 dòng, antd `Modal`, `Dragger`, `Form`):
  - `accept=".md"` (:226), kiểm đuôi `.md` (:230-235), giới hạn 10 MB (:236-240), nhãn "Kéo thả file .md".
  - Cột trái là hướng dẫn chuyển tay sang Markdown (:160-189) — design 8.1 yêu cầu bỏ.
  - `uploadMutation` gọi `uploadFile` (:26-35); `onError: toast.error(error.message)` (:34); chỉ `role === 'admin'` mới upload (:46) — `lecture` không upload được; gửi `userID` từ store (:41).
  - Chỉ theo dõi `uploading`; không có trạng thái ingest.
- `src/services/course.service.ts:12-22`: `uploadFile` POST **`/chat/semantic-chunk`** (:18) với FormData `file,userID,courseId`; chưa có service `assignments`. Interface `Course` (`src/interface/course.interface.ts:1-5`) chỉ `_id,name,description` — thiếu `outcomes` (design 6.1).
- Split UI: shadcn trong `src/components/ui/` có avatar, button, calendar, card, input, label, scroll-area, select, separator, sheet, sidebar, skeleton, tabs, textarea, tooltip (không có dialog, badge, alert, table, collapsible, progress). Thực tế antd dùng cả ở chat (`chat/page.tsx:467`, `[id]/page.tsx:493`), trái SKILL.md:56. Planner cần chốt chat mới dùng shadcn (theo SKILL) hay giữ antd (theo code hiện có); `components.json` có sẵn để `npx shadcn add`.

## 6. Test hiện có
Không có: không test runner, `package.json:5-9` không script test, không file test trong `src`. Muốn kiểm logic stream/parse thì phải thêm Vitest (cần chủ repo duyệt, SKILL.md:79) hoặc tách hàm thuần; verify tối thiểu là `tsc --noEmit` + `npm run build` + chạy UI thật.

## 7. Phải đổi gì cho M1 (design 7.2, 8, 9, 10)
Hợp đồng backend (route, DTO, tên sự kiện SSE) do planner backend/ai chốt; FE chỉ nhận. Design 9 nhắc sự kiện `final` và `memory`.

### 7.2 Route stream thay route cũ (cùng mốc M1)
- `src/services/chat.service.ts`: xoá `ChatWithAI` (:3-14), thêm `streamMessage(sessionId, question, handlers, signal)` bằng `fetch` + `ReadableStream`, `credentials: "include"`; `createSession({assignmentId})` (backend hiện có `@Post('create')` ở `backend/src/modules/chat/chat.controller.ts:69`, DTO chưa rõ cho assignment), `sendFeedback(messageId, rating, reason)`, `escalate(messageId)`.
- Mới `src/hooks/useChatStream.ts`: máy trạng thái `idle → streaming → final | error`, nối delta vào tin đang stream, `AbortController`, refresh 401 một lần, chặn gửi khi đang stream.
- `src/interface/chat.interface.ts`: mở rộng `Message` (`status`, `citations[]`, `traceId`, `feedback`), `ChatSession` (`assignmentId`), thêm `Citation {ref, source(spec|faq), version, quote}` (design 9; UI đổi `ref` thành "trang 12" hoặc tên mục, design 8.1) và kiểu sự kiện SSE.

### 7.2/9 UI chat: citation panel, feedback, escalation
- `src/app/(user)/chat/[id]/page.tsx`: viết lại phần thật, dọn code comment 1-487, tách component: `components/chat/MessageList.tsx`, `AssistantMessage.tsx`, `CitationPanel.tsx` (chip trích dẫn, bấm mở panel hiện câu trích), `MessageActions.tsx` (đúng/sai → `POST /messages/:id/feedback`; "Hỏi giảng viên" khi `status` là `not_in_spec` hoặc `low_confidence`, design 9-10), `ChatInput.tsx`. Bỏ `useEffect` sync (:555-564).
- `components/chat/MarkdownAnswer.tsx`: `react-markdown` + `remark-gfm` + `rehype-highlight` + `rehype-sanitize` (đã cài; SKILL.md:69). Cú pháp dấu trích dẫn trong text chưa cố định (design 9 chỉ nói "dấu trang hoặc mục") — **phụ thuộc planner AI**. Design 9: khối code bị giữ tới khi đóng nên FE chỉ nhận khối code hoàn chỉnh; markdown dở dang khi stream vẫn phải render an toàn.
- Hiển thị `status`: `answered`/`general` bình thường; `not_in_spec` → mời "Hỏi giảng viên"; `declined_code`, `out_of_scope`, `low_confidence` → nhãn riêng (`low_confidence` do server gán, design 9).
- `src/app/(user)/chat/page.tsx`: đổi bước chọn môn thành **chọn bài tập lớn** (môn → học kỳ → bài); thay vì gửi `courseId` (:501-510) thì tạo phiên với `assignmentId` rồi điều hướng `/chat/[id]` và stream câu đầu ở trang đó. Dọn code comment 1-459.
- Banner "đề đã cập nhật" (design 8 bước 4) khi phiên cũ hơn `currentSpecId`: field backend chưa có.

### Phiên cũ chỉ đọc (design 7.2)
- `[id]/page.tsx`: nếu `chatSessionData.assignmentId` rỗng thì render lịch sử, vô hiệu ô nhập, hiện "Phiên cũ chỉ xem lại" kèm nút "Cuộc hội thoại mới" (`/chat`). Hiện `handleSendMessage` luôn lấy `courseId` (:577).
- `ChatSidebar.tsx` (:180-): dấu "cũ" cho phiên không có `assignmentId`.
- Backend phải trả `assignmentId` ở `get-chat-sessions` và `get-session-by-id` (`backend/src/modules/chat/chat.controller.ts:87`, `:98`); chưa có.

### 8 Bài tập lớn, tải đề 4 định dạng, trạng thái nạp
- Mới `src/interface/assignment.interface.ts` (Assignment, DocumentFile với `format`, `ingestStatus`, `ingestError` mã `no_text_layer|encrypted|empty_document|parse_failed`, `ingestWarnings`, version), `src/services/assignment.service.ts` (list theo môn, tạo, tải spec `POST /assignments/:id/spec-versions`, trạng thái/preview nạp), key factory (SKILL.md:25).
- `FormAddFile.tsx`: `accept` thành `.pdf,.docx,.md,.txt` (:226); sửa kiểm đuôi (:230) và nhãn; hiển thị 415/413 bằng helper chung thay `error.message` (:34); bỏ cột hướng dẫn Markdown (:160-189, design 8.1); cho `lecture` tải (hiện chỉ `admin`, :46; quyền do backend quyết, design 7.2); bỏ `userID` gửi từ client; đổi `uploadFile` (`course.service.ts:12-22`) sang route assignment thay `/chat/semantic-chunk` (:18).
- `dashboard/course/page.tsx`: thêm cấp **bài tập lớn** dưới môn (expandable lồng hoặc trang con); cột trạng thái nạp (`queued`, v.v.) dạng `Tag` antd, lời giải thích tiếng Việt cho 4 mã `ingestError` và `ingestWarnings` (`no_headings`, hình/bảng bị bỏ qua); polling `refetchInterval` có điều kiện dừng khi `ready|failed` (API v5: chưa kiểm chứng bằng URL, đọc docs v5 trước khi dùng).
- Màn **xem trước kết quả nạp** (design 8 bước 3: dàn ý đơn vị, số token, cảnh báo, gợi ý chuẩn đầu ra/lệnh biên dịch/file phải nộp/`protectedIdentifiers`, giảng viên sửa và xác nhận) và **so phiên bản** (bước 4): màn antd mới, ví dụ `src/app/(dashboard)/dashboard/assignment/[id]/page.tsx`, `components/dashboard/assignment/IngestPreview.tsx`, `SpecVersionDiff.tsx`. Ranh giới M1 vs sau do planner chốt theo design mục 17 (bản đồ này chưa đối chiếu).
- `course.interface.ts:1-5`: thêm `outcomes?` (design 6.1). `DashboardLayout.tsx:84-86`: thêm menu "Bài tập lớn" nếu tách trang.

### 10 Giảng viên trong vòng lặp
- Nút "Hỏi giảng viên" và feedback nằm ở UI chat (trên). Màn giảng viên trả lời `Escalation`, tạo `FaqEntry`, báo cáo câu hỏi theo mục: màn dashboard mới (ví dụ `/dashboard/escalations`); mốc triển khai do planner gán.

### Nền tảng đi kèm (tuỳ chọn, ghi vào plan)
- `src/middleware.ts`: thêm `config.matcher`, bỏ import `react-toastify` (:4), try/catch `jwtDecode` (:9), tạo trang `/403` (:37).
- `src/providers/ReactQueryProvider.tsx:7`: `defaultOptions` (SKILL.md:38).
- `src/app/layout.tsx:16-19,28`: metadata, `lang="vi"` (SKILL.md:18).
- `src/config/axios.config.ts`: promise refresh dùng chung (SKILL.md:66); export `API_BASE_URL` cho `fetch`.
- Mới `src/lib/getErrorMessage.ts` (SKILL.md:61) cho 413/415/429 (quota, design 9 "Giới hạn").
- Test đề xuất (cần duyệt Vitest): parser SSE, reducer trạng thái stream, ánh xạ `ref` → nhãn; Playwright cho chat/stream/upload.

## 8. Danh sách file FE bị đụng
Sửa: `src/services/chat.service.ts`, `src/services/course.service.ts`, `src/interface/chat.interface.ts`, `src/interface/course.interface.ts`, `src/app/(user)/chat/page.tsx`, `src/app/(user)/chat/[id]/page.tsx`, `src/components/chat/ChatSidebar.tsx`, `src/components/dashboard/course/FormAddFile.tsx`, `src/app/(dashboard)/dashboard/course/page.tsx`, `src/components/dashboard/DashboardLayout.tsx` (nếu thêm menu); tuỳ chọn `src/middleware.ts`, `src/providers/ReactQueryProvider.tsx`, `src/app/layout.tsx`, `src/config/axios.config.ts`.
Mới: `src/services/assignment.service.ts`, `src/interface/assignment.interface.ts`, `src/hooks/useChatStream.ts`, `src/components/chat/{MarkdownAnswer,AssistantMessage,CitationPanel,MessageActions,ChatInput,MessageList}.tsx`, `src/components/dashboard/assignment/*` cùng route dashboard bài tập lớn, `src/lib/getErrorMessage.ts`.
Có thể xoá: `src/components/formatAnswer.tsx`, code comment đầu hai trang chat.
Không thêm dependency: react-markdown, remark-gfm, rehype-highlight, rehype-sanitize đã có; SSE bằng `fetch`. Thư viện parser SSE cần chủ repo duyệt (chưa kiểm chứng).

## 9. Điểm planner cần chốt với backend/ai
1. Hợp đồng SSE (tên sự kiện, JSON từng sự kiện, cú pháp dấu trích dẫn) — design 7.2/9 mới mô tả khái niệm; DTO để người lập kế hoạch viết.
2. Route tạo phiên theo `assignmentId`; route phiên/tin nhắn trả `status`, `citations`, `assignmentId`.
3. Quyền tải đề của `lecture` (FE đang chặn ở `FormAddFile.tsx:46`).
4. Chat UI dùng shadcn hay antd.
5. Ranh giới M1 cho màn xem trước nạp, diff phiên bản, escalation.
