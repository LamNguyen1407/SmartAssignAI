# M2f — Frontend: thông báo quota và giới hạn IP, bước chạy mới của `retrieval`, nâng antd (O8, có điều kiện lùi) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Sinh viên hết lượt hỏi trong ngày thấy câu tiếng Việt nói rõ khi nào hỏi tiếp được; bị chặn theo IP thì thấy câu bảo đợi rồi thử lại; trong lúc chờ câu trả lời ở chế độ `retrieval` thấy các bước "Hiểu câu hỏi", "Tìm trong đề", "Kiểm tra đoạn code"; stream của M2 (có `retrieval`, `codeBlocksReviewed`) hiển thị như cũ. antd lên bản 6.x ổn định trước khi M3–M6 thêm trang dashboard (O8 đã duyệt, kèm điều kiện lùi ở Task 3).

**Architecture:** Mọi thay đổi nằm trong lớp lỗi API (`frontend/src/lib/api-error.ts`), bảng tên bước (`frontend/src/const/chatSteps.ts`), `toApiError` của `frontend/src/services/chat.service.ts` và store stream mà M1g đã dựng; không thêm trang, không thêm thư viện. Thân lỗi 429 đọc từ JSON (F11, F12); giờ mở lại hiển thị theo giờ Việt Nam bằng `Intl.DateTimeFormat`.

**Tech Stack:** Next.js 15.5.3, React 19.1, Zustand 5, Vitest 5.1.2 + Testing Library (đã có, `"test": "vitest run"`); antd `^6.0.0-alpha.3` (đã cài 6.0.0-alpha.3) → **6.7.4** (`npm view antd version peerDependencies` ngày 2026-12-23: `latest` 6.7.4, peer `react >=18.0.0`, `react-dom >=18.0.0`; repo dùng React 19.1.0).

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) (số dòng spec và eval plan tính tại HEAD của nhánh M2 ngày 2026-12-23) mục 9 (dòng 386). Chỉ mục: [M2](2026-12-11-m2-index.md) (K11, K13, F10–F12, Q9). Giao diện dùng: [M1g](2026-12-11-m1g-frontend-chat-dashboard.md); code M1 dẫn bằng tên.

## Global Constraints

- **Luật chung:** `.superpowers/sdd/shared-constraints.md` thắng khi lệch với plan này; sau đó là spec, chỉ mục M2, rồi plan này. Cài gói mà task ghi tên và phiên bản là **đã duyệt (shared constraints)**, không hỏi lại. Bước cần chủ repo (Atlas cluster, gọi nhà cung cấp thật, push): không làm, ghi "Pending owner: …" vào báo cáo rồi làm tiếp phần còn lại.
- Lane `frontend`, sub-plan duy nhất của lane; chạy song song với lane `ai` và `backend`. Chỉ sửa file dưới `frontend/`. Không chờ backend: test dựng response giả từ F10, F11, F12. Không push, không đổi nhánh, không sửa `main`. TDD từng task.
- **Commit** (luật chung chỉ mục M2): mỗi bước Commit chạy đúng lệnh ghi sẵn `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <cùng paths>`; không `git add -A`/`.`, `git stash`, `git reset`, `git checkout`; `index.lock: File exists` → đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần, không xoá lock.
- Code theo skill `frontend-best-practices` của repo; không `any`; không bao giờ hiện `message` thô của server (luật của `getErrorMessage`); không hiện `retrieval`, `usage`, `checks` cho sinh viên.
- Task 1–2 không thêm dependency, không cần mạng. Task 3 cần mạng cho một lần `npm install`, đã duyệt (shared constraints, O8).
- Văn bản tiếng Việt, định danh tiếng Anh. Verify: `cd frontend && npx tsc --noEmit && npm test && npm run build`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| M2f-1 | `ApiError` thêm field tuỳ chọn `details?: { limit?: number; resetAt?: string }`, nhận qua khoá mới `opts.details` (chữ ký `(status, code?, opts?: { message? })` giữ nguyên ba tham số); `toApiError` điền khi thân có `limit` là số hoặc `resetAt` là chuỗi | M1g đã chừa `opts` cho đúng việc này (comment trong `ApiError`); thay đổi chỉ thêm |
| M2f-2 | Câu hết quota: `` `Bạn đã dùng hết ${limit} câu hỏi của hôm nay. Bạn có thể hỏi tiếp từ ${HH}:${mm} ngày ${dd}/${MM} (giờ Việt Nam).` ``; giờ lấy bằng `Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit'}).formatToParts`, ghép theo `type` của từng phần; thiếu `limit` thì bỏ số; `resetAt` không hợp lệ → `API_ERROR_MESSAGES.daily_quota_exceeded` = "Bạn đã dùng hết lượt hỏi của hôm nay. Hãy quay lại vào ngày mai." | Quota tính theo ngày giờ Việt Nam (M2e-3); máy sinh viên hay runner CI có thể ở múi giờ khác. Không hiện `message` của server (luật M1g) |
| M2f-3 | `ip_rate_limited` → "Có quá nhiều câu hỏi được gửi từ mạng của bạn trong một phút. Vui lòng đợi khoảng một phút rồi thử lại."; 429 không có mã → cùng câu; không đọc header `Retry-After` | Frontend gọi backend khác origin; `Retry-After` không thuộc danh sách header phản hồi CORS-safelisted nên script không đọc được khi server không gửi `Access-Control-Expose-Headers` (https://developer.mozilla.org/en-US/docs/Glossary/CORS-safelisted_response_header, đọc 2026-12-11); cửa sổ giới hạn là 60 s (M2e-8) |
| M2f-4 | `retryable` của lỗi trước stream: `status === 0 \|\| status >= 500 \|\| (status === 429 && code !== 'daily_quota_exceeded')` (gồm 429 không có mã); `daily_quota_exceeded` không có nút "Thử lại" | Thử lại ngay khi hết quota chắc chắn lại 429; giới hạn IP hết sau một phút |
| M2f-5 | `STEP_LABELS` thêm `rewrite_query` "Hiểu câu hỏi", `retrieve` "Tìm trong đề", `review_code` "Kiểm tra đoạn code"; tên lạ vẫn bỏ qua | K11; sinh viên thấy vì sao `retrieval` chậm hơn trước chữ đầu tiên. `reduceStream` đã bỏ bước lặp (`state.steps.includes`) |
| M2f-6 | `API_ERROR_MESSAGES` thêm `retrieval_unavailable` (câu của K11), `daily_quota_exceeded` (câu dự phòng M2f-2), `ip_rate_limited` (câu M2f-3) | Mọi mã có câu tiếng Việt, như luật bảng mã của M1g (test `has a message for code %s`) |
| M2f-7 | Nâng antd lên `6.7.4` là một task riêng, làm cuối cùng; không giữ được `tsc`, test, build xanh trong phạm vi task thì **lùi** (Step 4) và báo "Pending owner: O8"; kiểm bằng `tsc`, `npm test`, `npm run build` và xem tay các trang dashboard | M1g G18: làm một lần ở đầu M2; đụng 16 file import `antd` hoặc `@ant-design/icons` (đếm lại 2026-12-23) |

## Review Focus

1. Thân 429 không phải JSON, hoặc `resetAt` không parse được → vẫn có câu tiếng Việt, không lộ "Invalid Date" hay `message` của server → Task 2.
2. Trình duyệt ở múi giờ UTC hay châu Âu → vẫn ghi "00:00 ngày 12/12 (giờ Việt Nam)" cho `resetAt` `2026-12-11T17:00:00.000Z` → Task 2.
3. Sau 429 hết quota, sinh viên bấm gửi tiếp → mỗi lần một request, không gửi lặp, không treo ở `streaming` → Task 2.
4. Stream có `review_code` nhiều lần (giữa các `delta`) → nhãn hiện một lần → Task 1.
5. `final` có thêm `retrieval`, `checks.codeBlocksReviewed` → câu trả lời, trích dẫn hiện như cũ, không hiện các field này → Task 1.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `frontend/src/test/fixtures/browser-contract/chat-stream-retrieval.sse` (F10), `frontend/src/const/chatSteps.ts`, `frontend/src/lib/api-error.ts` | Stream M2 và bước mới | 1 |
| `frontend/src/lib/quota-message.ts`, `frontend/src/lib/api-error.ts`, `frontend/src/services/chat.service.ts`, `frontend/src/stores/useChatStreamStore.ts`, `frontend/src/test/fixtures/browser-contract/{quota-exceeded,ip-rate-limited}.json` (F11, F12) | Lỗi 429 | 2 |
| `frontend/package.json`, `frontend/package-lock.json`, file dashboard cần sửa theo bản mới | Nâng antd | 3 |

---

### Task 1: Stream của M2 và tên bước mới

**Files:**
- Create: `frontend/src/test/fixtures/browser-contract/chat-stream-retrieval.sse`
- Modify: `frontend/src/const/chatSteps.ts`, `frontend/src/lib/api-error.ts`, `frontend/src/lib/api-error.test.ts`, `frontend/src/lib/sse.test.ts`, `frontend/src/services/chat.service.test.ts`, `frontend/src/components/chat/AssistantMessage.test.tsx`

**Interfaces:**
- Consumes: `createSseParser` (`frontend/src/lib/sse.ts`), `streamMessage`, `toApiError` (`frontend/src/services/chat.service.ts`), `API_ERROR_MESSAGES`, `ApiError`, `getErrorMessage` (`frontend/src/lib/api-error.ts`), `reduceStream` (`frontend/src/stores/useChatStreamStore.ts`), `AssistantMessage` (lọc `steps` theo `STEP_LABELS`), `readFixture`, `readJsonFixture` (`frontend/src/test/fixtures.ts`); F10 của chỉ mục M2 (chép từng byte)
- Produces: `STEP_LABELS` thêm ba khoá M2f-5; `API_ERROR_MESSAGES.retrieval_unavailable` = "Chưa tìm được đoạn đề liên quan lúc này; vui lòng thử lại sau ít phút." (K11). Kiểu `final` của frontend không đổi (field thừa bị bỏ qua như M1g)

- [ ] **Step 1: Viết test**
  - `sse.test.ts`: `parses the retrieval fixture` — `push(readFixture('chat-stream-retrieval.sse'))` → 8 khung `step, step, step, step, delta, delta, step, final`; `JSON.parse(frames[7].data).mode === 'retrieval'`; mọi điểm cắt `i` cho cùng danh sách; test F6 cũ vẫn xanh
  - `chat.service.test.ts`: `streams the retrieval fixture` — thân dựng từ F10 cắt chunk 7 byte → `onEvent` nhận 8 sự kiện đúng thứ tự
  - `AssistantMessage.test.tsx`: `streaming` với `steps ['load_scope', 'rewrite_query', 'retrieve']` → thấy "Đọc đề · Hiểu câu hỏi · Tìm trong đề"; `steps` có `'rerank'` → không thấy chữ `rerank`; `reduceStream` qua `step review_code` hai lần xen giữa hai `delta` → `steps` có `review_code` một lần, thấy "Kiểm tra đoạn code" một lần; `final` của F10 (đã xong) → thấy trích dẫn "3.2. Nhiệm vụ 2: Tính tiền một phiên sạc", không thấy chữ `chunkRefs`, `unitRefs`, `codeBlocksReviewed`
  - `api-error.test.ts`: `getErrorMessage(new ApiError(0, 'retrieval_unavailable'))` → câu K11; `ALL_CODES` thêm `retrieval_unavailable`
- [ ] **Step 2: Chạy `cd frontend && npm test` — Expected: FAIL**
- [ ] **Step 3: Chép F10 từ chỉ mục; thêm ba nhãn và một mã** (xoá phần comment "M2b/M2f add steps…" đã hết đúng ở đầu `chatSteps.ts`)
- [ ] **Step 4: Chạy `npm test` và `npx tsc --noEmit` — Expected: PASS, sạch**
- [ ] **Step 5: Commit:** `git add -- frontend/src/test/fixtures/browser-contract/chat-stream-retrieval.sse frontend/src/const/chatSteps.ts frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts frontend/src/lib/sse.test.ts frontend/src/services/chat.service.test.ts frontend/src/components/chat/AssistantMessage.test.tsx && git commit -m "feat(frontend): label retrieval steps and accept the M2 answer stream" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/test/fixtures/browser-contract/chat-stream-retrieval.sse frontend/src/const/chatSteps.ts frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts frontend/src/lib/sse.test.ts frontend/src/services/chat.service.test.ts frontend/src/components/chat/AssistantMessage.test.tsx`

### Task 2: Thông báo hết quota và giới hạn IP

**Files:**
- Create: `frontend/src/lib/quota-message.ts`, `frontend/src/lib/quota-message.test.ts`, `frontend/src/test/fixtures/browser-contract/quota-exceeded.json` (F11), `frontend/src/test/fixtures/browser-contract/ip-rate-limited.json` (F12)
- Modify: `frontend/src/lib/api-error.ts`, `frontend/src/lib/api-error.test.ts`, `frontend/src/services/chat.service.ts`, `frontend/src/services/chat.service.test.ts`, `frontend/src/stores/useChatStreamStore.ts`, `frontend/src/stores/useChatStreamStore.test.ts`, `frontend/src/components/chat/ChatThread.test.tsx`

**Interfaces:**
- Consumes: Task 1; `ApiError(status, code?, opts?: { message?: string })`, `describe(status, code)`, `getErrorMessage` (`api-error.ts`); `toApiError(res)` (`chat.service.ts`, hiện chỉ đọc `code`); `useChatStreamStore.ask` (nhánh `catch` đặt `retryable: status === 0 || status >= 500`); `ChatThread` (nút "Thử lại" theo `live.error.retryable`); F11, F12
- Produces:
  - `quota-message.ts` khai `ApiErrorDetails` và hằng `DAILY_QUOTA_FALLBACK` (câu dự phòng M2f-2); `api-error.ts` import từ đó (`API_ERROR_MESSAGES.daily_quota_exceeded = DAILY_QUOTA_FALLBACK`), chiều ngược lại không có, để không import vòng
  - `interface ApiErrorDetails { limit?: number; resetAt?: string }`; `ApiError.details?: ApiErrorDetails`; `opts?: { message?: string; details?: ApiErrorDetails }`
  - `formatQuotaReset(resetAt: string): string | null` — `"HH:mm ngày dd/MM"` theo M2f-2; chuỗi không parse được → `null`
  - `quotaExceededMessage(details?: ApiErrorDetails): string` — M2f-2
  - `getErrorMessage`: `ApiError` có `code === 'daily_quota_exceeded'` → `quotaExceededMessage(err.details)`; HTTP 429 không có mã → câu M2f-3; còn lại như cũ
  - `toApiError`: thêm `details` khi thân có `limit` (số) hoặc `resetAt` (chuỗi)
  - `ask`: `retryable` theo M2f-4

- [ ] **Step 1: Viết test**
  - `quota-message.test.ts`: với `process.env.TZ` lần lượt `'UTC'`, `'Asia/Ho_Chi_Minh'`, `'Europe/Berlin'` (đặt trước khi tạo `Intl.DateTimeFormat`): `formatQuotaReset('2026-12-11T17:00:00.000Z') === '00:00 ngày 12/12'`; `formatQuotaReset('x') === null`; `quotaExceededMessage({limit: 30, resetAt: '2026-12-11T17:00:00.000Z'}) === 'Bạn đã dùng hết 30 câu hỏi của hôm nay. Bạn có thể hỏi tiếp từ 00:00 ngày 12/12 (giờ Việt Nam).'`; `quotaExceededMessage({})` → câu dự phòng
  - `chat.service.test.ts`: `fetch` trả 429 với thân `readFixture('quota-exceeded.json')` → `ApiError` `status 429`, `code 'daily_quota_exceeded'`, `details` `{limit: 30, resetAt: '2026-12-11T17:00:00.000Z'}`, `onEvent` không được gọi; thân F12 → `code 'ip_rate_limited'`, `details` không có; thân `"Too Many Requests"` → `ApiError` 429 không `code`
  - `api-error.test.ts`: `getErrorMessage` cho ba ca trên ra câu M2f-2, M2f-3, M2f-3 và không chứa `message` của F11/F12; `new ApiError(429, 'daily_quota_exceeded', { details: { resetAt: 'x' } })` → câu dự phòng
  - `useChatStreamStore.test.ts`: lỗi F11 → `phase 'error'`, `retryable false`, `message` là câu M2f-2; lỗi F12 → `retryable true`; 429 không `code` → `retryable true`; gọi `ask` lần hai sau lỗi → `streamMessage` được gọi lần hai
  - `ChatThread.test.tsx` (mọi `render` phải truyền prop bắt buộc `retryDisabled={false}` như test hiện có): lỗi từ F11 → thấy "00:00 ngày 12/12", không có nút "Thử lại"; từ F12 → có nút "Thử lại"
- [ ] **Step 2: Chạy `npm test` — Expected: FAIL**
- [ ] **Step 3: Viết `quota-message.ts`; sửa `api-error.ts`, `chat.service.ts`, store; chép F11, F12**
- [ ] **Step 4: Verify: `npx tsc --noEmit && npm test && npm run build` — Expected: PASS**
- [ ] **Step 5: Commit:** `git add -- frontend/src/lib/quota-message.ts frontend/src/lib/quota-message.test.ts frontend/src/test/fixtures/browser-contract/quota-exceeded.json frontend/src/test/fixtures/browser-contract/ip-rate-limited.json frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts frontend/src/services/chat.service.ts frontend/src/services/chat.service.test.ts frontend/src/stores/useChatStreamStore.ts frontend/src/stores/useChatStreamStore.test.ts frontend/src/components/chat/ChatThread.test.tsx && git commit -m "feat(frontend): explain daily quota and per-IP limits when asking" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/src/lib/quota-message.ts frontend/src/lib/quota-message.test.ts frontend/src/test/fixtures/browser-contract/quota-exceeded.json frontend/src/test/fixtures/browser-contract/ip-rate-limited.json frontend/src/lib/api-error.ts frontend/src/lib/api-error.test.ts frontend/src/services/chat.service.ts frontend/src/services/chat.service.test.ts frontend/src/stores/useChatStreamStore.ts frontend/src/stores/useChatStreamStore.test.ts frontend/src/components/chat/ChatThread.test.tsx`

### Task 3: Nâng antd lên bản 6.x ổn định (lùi được)

**Files:**
- Modify: `frontend/package.json`, `frontend/package-lock.json`; file dưới `frontend/src/` mà `tsc`, test hay build báo lỗi sau khi nâng (liệt kê vào lệnh commit)

**Interfaces:**
- Consumes: 16 file (`grep -rlE "['\"](antd|@ant-design)[/'\"]" frontend/src`; cả nháy đơn lẫn nháy kép, gồm `antd/es/table` cho kiểu `ColumnsType`). `@ant-design/icons` **không** có trong `package.json`, đang đi theo `antd`; `antd@6.7.4` vẫn kéo `@ant-design/icons ^6.3.4`, nên không thêm dependency mới; test dashboard hiện có (`frontend/src/components/dashboard/**/*.test.tsx`)
- Produces: `"antd": "6.7.4"` (ghim đúng bản này); không đổi hành vi trang

- [ ] **Step 1: Ghi mốc:** `cd frontend && npx tsc --noEmit && npm test && npm run build` — Expected: PASS (nếu FAIL thì dừng, báo người điều phối)
- [ ] **Step 2: `npm install --save-exact antd@6.7.4`**; đọc changelog từ `6.0.0-alpha.3` tới bản cài (https://github.com/ant-design/ant-design/blob/master/CHANGELOG.en-US.md) cho các component dùng trong 16 file, ghi API bị bỏ vào báo cáo
- [ ] **Step 3: Chạy `npx tsc --noEmit && npm test && npm run build`** — sửa đúng chỗ lỗi, không đổi hành vi; test cũ không được nới
- [ ] **Step 4: Điều kiện lùi.** Còn lỗi `tsc`, test hay build mà chỉ sửa được bằng cách đổi hành vi trang, nới test, hoặc thêm dependency → lùi: sửa ngược bằng tay từng file đã đổi dưới `frontend/src/` (đối chiếu `git diff -- frontend/src` cho tới khi rỗng; không dùng `git checkout`, `git reset`, `git stash`), ghi lại đúng nội dung của HEAD cho hai file (từ gốc repo: `git show HEAD:frontend/package.json > frontend/package.json`, tương tự `frontend/package-lock.json`) rồi `cd frontend && npm ci`; không `npm install antd@^6.0.0-alpha.3` vì khoảng đó khớp cả 6.7.4. `git diff --quiet -- frontend/package.json frontend/package-lock.json` thoát 0. Chạy lại ba lệnh verify → PASS; ghi "Pending owner: O8" kèm lỗi gặp phải, **không commit**, trả DONE_WITH_CONCERNS
- [ ] **Step 5: Xem tay** (chỉ khi có sẵn backend chạy ở máy dev và tài khoản giảng viên thử; không có thì ghi "chưa xem tay" vào báo cáo, M2g Task 2 chạy E2E `lecturer-spec` phủ các trang này): danh sách bài tập lớn, tạo bài, tải phiên bản đề, Drawer chi tiết phiên bản; không lỗi console. Dừng `npm run dev` theo pid của chính nó
- [ ] **Step 6: Commit** (lane `frontend` là lane duy nhất sửa `frontend/`, nên `git diff --name-only -- frontend/src` chỉ liệt kê file của task này; đọc danh sách trước khi chạy, có file lạ thì dừng; chạy ở gốc repo bằng zsh: `${(f)FILES}` tách theo dòng, `$FILES` trần thì zsh coi là một path): `FILES=$(git diff --name-only -- frontend/src) && git add -- frontend/package.json frontend/package-lock.json ${(f)FILES} && git commit -m "chore(frontend): upgrade antd to 6.7.4" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- frontend/package.json frontend/package-lock.json ${(f)FILES}`

---

## Self-review

- Spec dòng 386 (quota, giới hạn IP): phía trình duyệt ở Task 2; phía server ở M2e. K11 (bước mới, `retrieval_unavailable`, field thừa): Task 1. K13 (thân 429, `retryable`): Task 2. F10–F12 chép ở Task 1, 2; F6 không đổi. M2g kiểm bản sao trùng bản backend (`test_cross_lane_fixtures.py` lặp qua mọi file).
- Tên đúng code tại `0de465f` (2026-12-23): `STEP_LABELS`, `ApiError(status, code?, opts?)`, `API_ERROR_MESSAGES`, `getErrorMessage`, `toApiError`, `streamMessage`, `reduceStream`, `readFixture`, `readJsonFixture`.
- Không làm: khoá ô nhập tới giờ mở lại (gửi lại vẫn nhận câu thông báo); hiện chế độ trả lời cho sinh viên (spec không đòi).
