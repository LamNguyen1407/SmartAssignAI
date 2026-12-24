# M6i Backend: giới hạn theo người, báo đề mới khi mở lại, FAQ, bài nộp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Đóng các việc phía NestJS mà review M2, M3, M4 dời sang M6: cả lớp sau một IP không bị khoá, đăng nhập và đăng ký không dò được trên máy công khai, sinh viên được báo đề mới khi bài mở lại, giảng viên rút được tóm tắt sai, FAQ không gửi chữ đã rút và không tạo bản trùng, bài nộp không kẹt khi job mất, hai người sửa cấu hình chấm không đè nhau.

**Architecture:** Mười hai task nhỏ trong các module sẵn có, mỗi task một hành vi và một commit; Task 2 dùng helper của Task 1. Mọi field mới của DTO, view và schema là tuỳ chọn: client cũ chạy như trước (C11–C17, C19, C20). Mọi bước ghi là một `updateOne` có điều kiện, gọi lại không đổi kết quả.

**Tech Stack:** NestJS 10, Mongoose 8, `@nestjs/throttler` 6.8 (đã cài), jest 29 + supertest. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 6.2, 7.2, 8.1, 9, 10, 12.1, 12.4; [hợp đồng M6](2026-12-11-m6-contracts.md) C11–C17, C19, C20; [chỉ mục M6](2026-12-11-m6-index.md) P41–P46, P49, P52, P54; [Step 0](2026-12-11-m6-step0.md) N6, N7, N18, N21, N27–N29. Nguồn từng việc: [việc dời sang M6](2026-12-11-m6-parked-items.md).

## Global Constraints

- **Lane `backend`.** Chỉ sửa trong `backend/`. Plan **cuối** của lane: M6c → M6d → m6i. Task 11 sửa `question-report.ts` mà M6c T3 đã chạm. **Không được cắt:** Task 1, Task 2.
- **Review theo lane:** gói review bằng `git log --oneline BASE..HEAD -- backend/`, `git diff --stat BASE..HEAD -- backend/`, `git diff -U10 BASE..HEAD -- backend/`; trước khi báo xong chạy `git status --porcelain -- backend/`.
- **Commit** đúng một lệnh ở bước Commit của từng task; đường dẫn có `(` hoặc `[` để trong nháy; không `git add -A`/`.`, không `git stash`/`reset`, không push, không đổi nhánh. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần, không xoá lock.
- **Dữ liệu:** không in giá trị `env.txt`, `.env*`; không tên, mã số, bài làm thật của sinh viên; id giả 24 hex, email `@example.invalid`. Không gọi nhà cung cấp LLM thật. Lane không chạy lệnh docker nào ngoài `docker compose -f deploy/compose.dev.yml ps mongo` (phải báo `healthy`).
- Văn bản tiếng Việt, định danh tiếng Anh. Số dòng dẫn trong plan là số đọc ngày 2026-12-24 để dễ tìm; tìm lại bằng tên hàm.
- **Verify lane:** `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`
- Test HTTP theo cách của spec cùng module (`listenLocal`, `authCookie`, `fakeModel`, `startFakeAiServer`); trạng thái có tranh chấp thì thêm ca `describeMongo` (`backend/test/helpers/mongo-test.ts`). `fakeModel` (bản sau khi merge M3 và M5, N32) không có `updateMany`, `$unset` hay `$set` có dấu chấm: Task 3 thêm vào.
- Mã lỗi mới chỉ gồm `user_rate_limited` và `auth_rate_limited` (429). `edit_conflict` đã có từ M5.

## Quyết định

| # | Quyết định | Lý do |
|---|---|---|
| J1 | Guard theo IP giữ trước xác thực, trần mặc định nâng 60 → 600 mỗi phút; thêm guard theo `userId` **sau** xác thực, mặc định 20 mỗi phút | Phòng lab 40 máy chung một IP vượt 60; chống dò không cần thấp hơn 600; giới hạn công bằng phải theo người (câu hỏi Q4) |
| J2 | Các throttler có tên; mỗi guard chỉ giữ throttler của mình (`onModuleInit` gọi `super` rồi lọc `this.throttlers` theo tên) | `ThrottlerGuard` mặc định áp mọi throttler đã đăng ký, nên thêm tên thứ hai mà không lọc thì guard IP cũng đếm 20 theo IP |
| J3 | Mở lại bài thì gửi thông báo còn nợ; đề hiện hành trùng đề sinh viên thấy lần mở trước thì xoá dấu, không gửi | M3d-R1-N1, N2: vòng A → B → A lúc bài ẩn không phải thay đổi với sinh viên |
| J4 | Rút tóm tắt đưa về `draft`, giữ chữ; thông báo đã gửi được sửa `payload.changeSummary = null` | Giảng viên sửa rồi xác nhận lại được; sinh viên không còn thấy chữ sai |
| J5 | Job không có trong câu trả lời **thành công** của `ai-api` và bài cũ hơn 10 phút → gửi lại | `POST /v1/assessments` idempotent theo `submissionId`; 10 phút để không gửi trùng khi job vừa tạo |
| J6 | Không sửa: quyền đọc từ JWT tới khi hết hạn, `feedback` chờ `ai-api`, `documentId` bị xoá đúng lúc xác nhận | Xem lý do từng dòng ở file việc dời |
| J7 | Đăng nhập, đăng ký, quên và đặt lại mật khẩu có giới hạn riêng: theo IP và theo định danh gửi lên (`identifier`, `email`, chữ thường, bỏ khoảng trắng). Hai bộ số có tên: **laptop/lab** (mặc định trong code) 120 lần mỗi phút mỗi IP, 200 đăng ký mỗi giờ mỗi IP; **VM công khai** (hằng trong `compose.prod.yml`, m6f T3) 30 và 30. Theo định danh luôn là 10 lần mỗi phút | P49. Phòng lab chung một IP cần trần IP rộng; dò mật khẩu của một tài khoản bị chặn theo định danh ở cả hai nơi. Chấp nhận: kẻ xấu có thể làm một tài khoản chờ tới một phút |
| J8 | Rút tóm tắt đi nhánh riêng trong `confirm`, trả về trước mọi bước đổi đề | `confirm` luôn đặt `currentSpecId`, `protectedIdentifiers` và có thể đặt `noticeDueSince` (`backend/src/modules/assignment/spec-version.service.ts`): rút ở bản cũ sẽ biến nó thành bản hiện hành |
| J9 | Mẫu số điện thoại: sau đầu số (`0`, `84`, `+84`) là các nhóm **ít nhất hai chữ số**, giữa hai nhóm có 0–2 dấu phân cách | Cho phép `,` giữa từng chữ số thì `0,1,2,3,4,5,6,7,8,9` thành số điện thoại |

## Review Focus

1. Người dùng thật sau Caddy bị gộp IP vì `TRUST_PROXY_HOPS` sai: guard theo người vẫn tách được hai tài khoản cùng IP. Test `two users behind one address have separate limits` (Task 1).
2. Mở lại bài hai lần liên tiếp, hoặc PATCH chỉ đổi tiêu đề khi bài đang mở → không gửi lại. Test `reopening twice notifies once` (Task 3).
3. Câu chuyển trả lời bằng FAQ đã sửa hai lần (A → B → C) → người hỏi nhận C. Test `asker gets the latest revision` (Task 5).
4. Client cũ gửi `acknowledgePersonalData: true` không có `acknowledgedKinds` → vẫn 201 như trước. Test `old acknowledgement still works` (Task 8).
5. Danh sách bài nộp khi `ai-api` trả lời chậm mà vẫn **thành công**: mỗi lượt đọc gửi tối đa ba bài. Test `sends at most three per list` (Task 10).
6. Bài tạo trước M6 không có `checkConfigRevision` → `revision: 0`, lưu lần đầu được. Test `first save on an old assignment` (Task 11).
7. Rút tóm tắt của một phiên bản cũ không được đổi đề hiện hành hay báo cho sinh viên. Test `withdrawing on a version that is not current keeps currentSpecId` (Task 4).
8. Một người thử mật khẩu từ nhiều IP, hoặc nhiều tài khoản từ một IP → cả hai bị chặn. Test `the eleventh login in a minute is refused`, `one address cannot try many accounts` (Task 2).

---

### Task 1: Giới hạn theo người và log trả lượt

**Files:**
- Create: `backend/src/modules/chat/chat-user-throttler.guard.ts`
- Modify: `backend/src/config/chat-limits.ts`, `backend/src/config/chat-limits.spec.ts`, `backend/src/modules/chat/chat-ip-throttler.guard.ts`, `backend/src/modules/chat/chat.module.ts`, `backend/src/modules/chat/chat.controller.ts`, `backend/src/modules/chat/chat-quota.service.ts`, `backend/src/modules/chat/chat-stream.service.ts`, `backend/src/modules/chat/chat.limits.spec.ts`, `backend/src/modules/chat/chat-quota.service.spec.ts`, `backend/src/modules/chat/chat.stream.spec.ts`, `backend/src/common/api-error.ts`, `backend/src/common/api-error.spec.ts`, `backend/src/config/ai-service.ts`, `backend/.env.example`
- Create: `backend/src/config/positive-int.ts`, `backend/src/config/positive-int.spec.ts`

**Interfaces:**
- Produces (C13): `ChatLimitsConfig.userLimitPerMinute` (`CHAT_USER_LIMIT_PER_MINUTE`, mặc định 20, số nguyên ≥ 1), `ipLimitPerMinute` mặc định 600; throttler `chat-user` ttl 60.000; `ChatUserThrottlerGuard` có `getTracker(req) → String(req.user.userId)`, ném `apiError('user_rate_limited', 'Bạn gửi câu hỏi quá nhanh, hãy đợi khoảng một phút.')` và đặt `Retry-After`; route stream `@UseGuards(ChatIpThrottlerGuard, AuthJwtGuard, ChatUserThrottlerGuard)`
- `positiveInt(env, name, fallback, bad: string[]): number` ở `backend/src/config/positive-int.ts`: tách từ `chat-limits.ts`, dùng lại ở `ai-service.ts` khi luật trùng (M2e-F5; Task 2 là chỗ dùng thứ tư)
- `ChatQuotaService.refund(ticket, requestId): Promise<boolean>`: log lỗi có `requestId`, trả `false`; dòng log `ask …` ghi `quota=refund_due`, sau khi trả xong ghi `quota_refunded requestId=…` (M2e-F3)
- `backend/.env.example`: đổi dòng `CHAT_IP_LIMIT_PER_MINUTE=60` **thành 600** (đang có sẵn, file chép ra giữ trần cũ nếu không đổi), thêm `CHAT_USER_LIMIT_PER_MINUTE=20`, và chú thích ở `TRUST_PROXY_HOPS`: đứng sau proxy mà để 0 thì mọi người dùng chung một địa chỉ, giới hạn theo IP áp cho cả trang (M2e-F4)

- [ ] **Step 1: Viết test**: `chat-limits.spec.ts` — mặc định 600/20, `CHAT_USER_LIMIT_PER_MINUTE=0` → lỗi nêu tên biến; `chat.limits.spec.ts` — `two users behind one address have separate limits` (giới hạn 2: A lần ba → 429 `user_rate_limited` kèm `Retry-After`, B lần một → 200), `the ip guard ignores the user limit` (3 request không cookie, giới hạn người 2 → 401 cả ba, không 429), giới hạn người bị chặn thì không trừ quota; `errors before the quota step do not consume` thêm ca `assignment_unavailable` (M2e-F6, xanh ngay: xem luật mutation ở Task 10); `chat-quota.service.spec.ts` — `updateOne` ném → `false` và log chứa `requestId`; `chat.stream.spec.ts` — trả lượt hỏng thì log không có `quota_refunded`.
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/chat src/config src/common` → test mới FAIL.
- [ ] **Step 3: Viết code** và sửa `.env.example`. Test cũ dựa vào mặc định 60 thì đặt biến tường minh trong test.
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/modules/chat backend/src/config/chat-limits.ts backend/src/config/chat-limits.spec.ts backend/src/config/positive-int.ts backend/src/config/positive-int.spec.ts backend/src/config/ai-service.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example && git commit -m "feat(backend): limit chat requests per user instead of per shared address" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/chat backend/src/config/chat-limits.ts backend/src/config/chat-limits.spec.ts backend/src/config/positive-int.ts backend/src/config/positive-int.spec.ts backend/src/config/ai-service.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example`

### Task 2: Giới hạn đăng nhập, đăng ký, đặt lại mật khẩu (không được cắt)

**Files:**
- Create: `backend/src/config/auth-limits.ts`, `backend/src/config/auth-limits.spec.ts`, `backend/src/modules/auth/auth-throttler.guard.ts`, `backend/src/modules/auth/auth.limits.spec.ts`
- Modify: `backend/src/modules/auth/auth.module.ts`, `backend/src/modules/auth/auth.controller.ts`, `backend/src/common/api-error.ts`, `backend/src/common/api-error.spec.ts`, `backend/.env.example`

**Interfaces:**
- Consumes: `positiveInt` (Task 1); `ThrottlerGuard` và cách `ChatIpThrottlerGuard` đặt `Retry-After`.
- Produces (C13, J7): `AuthLimitsConfig { ipPerMinute, accountPerMinute, signupIpPerHour }` từ `AUTH_IP_LIMIT_PER_MINUTE` (120), `AUTH_ACCOUNT_LIMIT_PER_MINUTE` (10), `SIGNUP_IP_LIMIT_PER_HOUR` (200)
- Ba throttler có tên: `auth-ip` (60 giây, theo `req.ip`) cho `login`, `forgot-password`, `reset-password`; `auth-account` (60 giây, theo `identifier` hoặc `email` trong body đã chuẩn hoá; thiếu hoặc không phải chuỗi thì dùng `req.ip`) cho `login`, `forgot-password`; `signup-ip` (1 giờ) cho `signup`. Guard chạy trước `AuthService`, nên lần bị chặn không so mật khẩu, không gửi email. Mã `auth_rate_limited` (429) kèm `Retry-After`, câu "Bạn thử quá nhiều lần, hãy đợi rồi thử lại." Không log `identifier` hay `email`
- `refresh`, `logout`, `profile`, `change-password` không đổi

- [ ] **Step 1: Viết test**: `auth-limits.spec.ts` — mặc định 120/10/200; `0` hoặc `abc` → lỗi nêu tên biến. `auth.limits.spec.ts` (app thật qua `listenLocal`, `AuthService` giả): `the eleventh login in a minute is refused` — cùng `identifier`, viết hoa thường khác nhau → lần 11 nhận 429 `auth_rate_limited` có `Retry-After`, `AuthService.login` được gọi 10 lần; `another account is not affected`; `one address cannot try many accounts` (`ipPerMinute 3`, bốn định danh khác nhau → lần bốn 429); `a blocked reset request sends no mail`; `sign-up has its own hourly limit`; `signup and login do not share a counter`; `refresh is not limited`
- [ ] **Step 2: Chạy** `cd backend && npx jest src/config src/modules/auth src/common` → test mới FAIL.
- [ ] **Step 3: Viết code**; thêm ba tên biến kèm giá trị mặc định vào `.env.example`, chú thích hai bộ số.
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/config/auth-limits.ts backend/src/config/auth-limits.spec.ts backend/src/modules/auth backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example && git commit -m "feat(backend): limit sign-up, login and password reset attempts" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/config/auth-limits.ts backend/src/config/auth-limits.spec.ts backend/src/modules/auth backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example`

### Task 3: Báo đề mới khi mở lại bài

**Files:**
- Modify: `backend/src/model/schemas/assignment.schema.ts`, `backend/src/modules/assignment/assignment.controller.ts`, `backend/src/modules/assignment/assignment.service.ts`, `backend/src/modules/assignment/spec-version.service.ts`, `backend/src/modules/assignment/spec-version.controller.spec.ts`, `backend/src/modules/assignment/spec-version.mongo.spec.ts`, `backend/test/helpers/fake-model.ts`

**Interfaces:**
- Produces (C12): `Assignment.lastOpenSpecId?: ObjectId | null`; `AssignmentService.update` đặt nó bằng `currentSpecId` khi trạng thái đi từ `open` sang khác; `SpecVersionService.announceOnOpen(assignment, requestId): Promise<void>` — controller PATCH gọi sau `update` khi `dto.status === 'open'`: đề hiện hành không có `noticeDueSince` → xong; `lastOpenSpecId` bằng `currentSpecId` → xoá dấu theo giá trị; khác hoặc vắng → `notifyStudents`; cuối cùng đặt `lastOpenSpecId = null`. Lỗi ở đây chỉ log, PATCH vẫn 200 và dấu còn nguyên. View bài tập lớn không đổi hình
- `fakeModel` thêm `updateMany`, `$unset`, `$set` với khoá có dấu chấm (đặt vào object lồng), giữ mọi hành vi cũ

- [ ] **Step 1: Viết test**: `spec-version.controller.spec.ts`: `reopening sends the notice that was due`; `reopening on the same spec sends nothing and clears the mark` (A mở → ẩn → B → A → mở); `reopening twice notifies once`; `an assignment without lastOpenSpecId sends`; `editing the title of an open assignment sends nothing`. `spec-version.mongo.spec.ts`: hai PATCH mở song song → mỗi người một thông báo
- [ ] **Step 2: Chạy** `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest src/modules/assignment src/modules/notification` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/model/schemas/assignment.schema.ts backend/src/modules/assignment backend/test/helpers/fake-model.ts && git commit -m "feat(backend): announce a changed spec when an assignment reopens" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/assignment.schema.ts backend/src/modules/assignment backend/test/helpers/fake-model.ts`

### Task 4: Rút tóm tắt đã xác nhận

**Files:**
- Modify: `backend/src/model/dtos/assignment/confirmSpec.dto.ts`, `backend/src/modules/assignment/spec-version.service.ts`, `backend/src/modules/assignment/assignment.controller.ts` (chỉ khi `confirm` cần kiểm hai field cùng lúc ở đó), `backend/src/modules/assignment/spec-version.controller.spec.ts`, `backend/src/modules/notification/notification.service.ts`

**Interfaces:**
- Produces (C11, J8): `ConfirmSpecDto.withdrawChangeSummary?: boolean` (`@IsOptional() @IsBoolean()`); khi nó là `true` thì `protectedIdentifiers` không bắt buộc (`@ValidateIf`); đi cùng `changeSummary` → 400
- `confirm` với `true`: tìm phiên bản → tóm tắt đang `confirmed` thì `$set changeSummary.status = 'draft'`, `$unset changeSummary.confirmedBy, changeSummary.confirmedAt` → `NotificationService.clearSummary(documentId): Promise<number>` (`updateMany {kind: 'spec_updated', subjectId: documentId}` đặt `payload.changeSummary = null`) → trả view hiện tại. **Không** đổi `currentSpecId`, `protectedIdentifiers`, `noticeDueSince`, không gửi thông báo. Không có tóm tắt xác nhận → chỉ chạy `clearSummary` (lần trước có thể hỏng giữa chừng), vẫn 200

- [ ] **Step 1: Viết test**: `withdraw returns the summary to draft and clears sent notices`; `withdrawing on a version that is not current keeps currentSpecId` — `currentSpecId`, `protectedIdentifiers`, `noticeDueSince` không đổi, số thông báo không đổi; `withdraw does not need protectedIdentifiers`, còn xác nhận thường thiếu nó vẫn 400; `withdraw together with a new summary is rejected` → 400; `withdraw twice is harmless`; sinh viên không thấy tóm tắt đã rút ở `GET` phiên bản đề
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/assignment src/modules/notification` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/model/dtos/assignment/confirmSpec.dto.ts backend/src/modules/assignment backend/src/modules/notification/notification.service.ts && git commit -m "feat(backend): let a lecturer withdraw a confirmed change summary" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/dtos/assignment/confirmSpec.dto.ts backend/src/modules/assignment backend/src/modules/notification/notification.service.ts`

### Task 5: Người hỏi nhận chữ FAQ mới nhất

**Files:**
- Modify: `backend/src/modules/faq/faq.service.ts`, `backend/src/modules/escalation/escalation.service.ts`, `backend/src/modules/faq/faq.revise.spec.ts`, `backend/src/modules/escalation/escalation.controller.spec.ts`

**Interfaces:**
- Produces: `FaqService.latestOf(entry): Promise<FaqEntryDocument | null>`: đi theo mục thay thế (field nối `replacedBy`/`revisionOf` đọc ở `faq-views.ts` và schema), tối đa 50 bước; chuỗi kết thúc bằng mục đã rút không có bản thay → `null`. `EscalationService.finish` dùng nó trước `notifyAsker`; `null` → thông báo chỉ nói câu hỏi đã được giảng viên xử lý, không kèm chữ FAQ (M3c-F1)

- [ ] **Step 1: Viết test**: `asker gets the latest revision` (A → B → C → người hỏi nhận C); `asker is not sent withdrawn text`; `a revision loop stops` (hai mục trỏ vòng → `null`, không treo)
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/faq src/modules/escalation` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/modules/faq/faq.service.ts backend/src/modules/faq/faq.revise.spec.ts backend/src/modules/escalation/escalation.service.ts backend/src/modules/escalation/escalation.controller.spec.ts && git commit -m "fix(backend): never send withdrawn FAQ text to the asker" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/faq/faq.service.ts backend/src/modules/faq/faq.revise.spec.ts backend/src/modules/escalation/escalation.service.ts backend/src/modules/escalation/escalation.controller.spec.ts`

### Task 6: FAQ đồng bộ một lần chờ, trạng thái đúng

**Files:**
- Modify: `backend/src/modules/faq/faq.service.ts`, `backend/src/modules/escalation/escalation.service.ts`, `backend/src/modules/faq/faq.controller.spec.ts`, `backend/src/modules/faq/faq.mongo.spec.ts`, `backend/src/modules/escalation/escalation.controller.spec.ts`

**Interfaces:**
- Produces:
  - `sync` dừng sau pha đầu tiên gặp `AiServiceUnavailableError`; `GET /escalations` và `GET /faq` tốn nhiều nhất một `AI_REQUEST_TIMEOUT_MS` khi `ai-api` im lặng (M3c-F2)
  - `sync` kéo trạng thái job cả cho mục `retired` còn `queued`/`running` (F4)
  - `hasPendingRemoval(entry)` chỉ xét tổ tiên theo `revisionOf` của mục sắp gửi (F6)

- [ ] **Step 1: Viết test**: `a silent ai-api costs one timeout per read` — server giả treo, timeout 200 ms → `GET /faq` và `GET /escalations` < 500 ms; `a retired entry stops showing queued`; `an unrelated failed removal does not block a revision`; `a revision waits for its own ancestor`. Test đặc tả (mongo, F8a): `applyJob does not overwrite a newer state` xanh ngay; chứng minh nó có giá trị bằng luật mutation ở Task 10
- [ ] **Step 2: Chạy** `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest src/modules/faq src/modules/escalation` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/modules/faq backend/src/modules/escalation && git commit -m "fix(backend): stop waiting on a silent ai-api when reading FAQ" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/faq backend/src/modules/escalation`

### Task 7: Nhận đủ dạng số điện thoại và mã sinh viên có nhãn

**Files:**
- Modify: `backend/src/common/personal-data.ts`, `backend/src/common/personal-data.spec.ts`

**Interfaces:**
- Produces (M3c-F3, J9):
  - `phone`: đầu số `+84`, `84` hoặc `0` (có thể nằm trong ngoặc cùng nhóm đầu), rồi đúng 9 chữ số chia thành các nhóm ≥ 2 chữ số; giữa hai nhóm có 0–2 ký tự trong tập khoảng trắng Unicode (`\s`), `.`, `-`, `–`, `,`, `(`, `)`; `84` không có `+` chỉ nhận khi trước nó không phải chữ số
  - `student_id` có nhãn: thêm nhãn `Mã SV`, `studentId`; giữa nhãn và số cho phép ngoặc và một cụm chữ ngắn `của em`, `của mình`, `của tôi` trước `là`
  - Sửa chú thích "Bỏ sót" ở đầu file cho đúng

- [ ] **Step 1: Viết test**: bảng dương `0912 345 678` với khoảng trắng không ngắt, hai dấu cách, `(0912) 345 678`, `84912345678`, `0912,345,678`, `0912–345–678`, `MSSV (123456)`, `MSSV của em là 12345`, `Mã SV: 12345`, `studentId=12345`; bảng âm `0,1,2,3,4,5,6,7,8,9`, `0, 10, 20, 30`, `3.14159265358`, `01.02.2026 10.30`, mọi dòng của `ai/evaluation/fixtures/sample-spec/spec.md` không bị báo `phone`; mọi ca cũ giữ kết quả. Số trong bảng là số giả
- [ ] **Step 2: Chạy** `cd backend && npx jest src/common/personal-data.spec.ts` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/common/personal-data.ts backend/src/common/personal-data.spec.ts && git commit -m "fix(backend): recognise more phone and student id formats" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/common/personal-data.ts backend/src/common/personal-data.spec.ts`

### Task 8: Xác nhận dữ liệu cá nhân theo loại

**Files:**
- Modify: `backend/src/modules/faq/faq.service.ts`, DTO tạo/sửa FAQ và trả lời câu chuyển (`grep -rln "acknowledgePersonalData" backend/src/model/dtos`), `backend/src/modules/faq/faq.controller.spec.ts`

**Interfaces:**
- Produces (C14, M3c-F5): `acknowledgedKinds?: PersonalDataKind[]` (`@IsOptional() @IsIn(…, {each: true})`); có field thì loại tìm thấy mà không nằm trong đó → 400 `personal_data_found` với `kinds` đầy đủ; vắng → hành vi cũ

- [ ] **Step 1: Viết test**: `acknowledging email does not cover a phone number`, `old acknowledgement still works`, `an unknown kind is rejected`
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/faq src/modules/escalation` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/model/dtos backend/src/modules/faq/faq.service.ts backend/src/modules/faq/faq.controller.spec.ts && git commit -m "fix(backend): tie the personal data acknowledgement to what was found" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/dtos backend/src/modules/faq/faq.service.ts backend/src/modules/faq/faq.controller.spec.ts`

### Task 9: Tạo FAQ lặp lại không nhân đôi

**Files:**
- Modify: `backend/src/modules/faq/faq.service.ts`, DTO tạo FAQ, `backend/src/model/schemas/faqEntry.schema.ts`, `backend/src/modules/faq/faq.controller.spec.ts`, `backend/src/modules/faq/faq.mongo.spec.ts`

**Interfaces:**
- Produces (C16): `CreateFaqDto.clientKey?: string` (`@IsUUID()`), lưu `FaqEntry.clientKey`, index unique `{assignmentId: 1, clientKey: 1}` với `partialFilterExpression {clientKey: {$type: 'string'}}`; gửi lại cùng khoá → 201 với chính mục cũ (cách `origin` của `ensureEntry`)

- [ ] **Step 1: Viết test**: `repeating a create with the same key returns the first entry`, `the same key in another assignment is separate`, vắng khoá → như cũ; mongo: 5 request song song cùng khoá → một mục
- [ ] **Step 2: Chạy** `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest src/modules/faq` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/model/dtos backend/src/model/schemas/faqEntry.schema.ts backend/src/modules/faq && git commit -m "fix(backend): create an FAQ entry once per client key" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/dtos backend/src/model/schemas/faqEntry.schema.ts backend/src/modules/faq`

### Task 10: Bài nộp không kẹt

**Files:**
- Modify: `backend/src/modules/submission/submission.service.ts`, `backend/src/modules/submission/submission-list.spec.ts`, `backend/src/modules/submission/submission-read.spec.ts`, `backend/src/modules/submission/submission.mongo.spec.ts`

**Interfaces:**
- Produces: `MISSING_JOB_GRACE_MS = 600_000`: `pullJobs` thấy job vắng trong câu trả lời thành công và `updatedAt` cũ hơn → `updateOne({_id, jobId, status: {$in: ['queued', 'running']}}, {jobId: null, status: 'queued'})`, bài được gửi lại trong cùng lượt đọc (J5); `LIST_SEND_LIMIT = 3` lần gửi mỗi lượt đọc danh sách, phần còn lại ở lượt sau (M4d-F5: `sync` đã dừng khi một lần gửi báo không dùng được; chỗ còn hở là nhiều lần gửi chậm mà thành công). Áp dụng cho cả `self_check` và `assessment` nếu M5 dùng chung `sync`

**Luật mutation cho test đặc tả** (dùng ở Task 1, 6, 10, 11): test chỉ lấp chỗ trống nên xanh ngay. Với mỗi test đó: sửa hỏng đúng một dòng code mà nó canh, chạy, thấy nó đỏ, trả lại (`git diff --quiet` trên file code), ghi dòng đã sửa và lỗi đã thấy vào báo cáo. Không đỏ thì test không có giá trị, viết lại.

- [ ] **Step 1: Viết test hành vi mới**: `a submission whose job disappeared is sent again` (đồng hồ: `updatedAt` cũ 11 phút → một `POST /v1/assessments` cùng `submissionId`; cũ 1 phút → không gửi); `sends at most three per list` — 5 bài chưa gửi, server giả trả 202 sau 100 ms mỗi lần → lượt một 3 request, lượt hai 2 request.
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/submission` → hai test mới FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS.
- [ ] **Step 5: Viết test đặc tả** và làm bước mutation: `a 4xx from the job query keeps the stored state` (M4d-R1-N2); mongo: `list with an unsent submission` chạy `select(LIST_FIELDS)` thật rồi gửi được, snapshot còn đủ (M4d-R1-N1; mutation: bỏ `snapshot` khỏi `LIST_FIELDS`). Chạy kèm Mongo → PASS; verify lane → sạch.
- [ ] **Step 6: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/modules/submission && git commit -m "fix(backend): resend submissions whose grading job disappeared" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/submission`

### Task 11: Khoá cấu hình chấm và báo cáo của đề không có mục

**Files:**
- Modify: `backend/src/model/schemas/assignment.schema.ts`, `backend/src/model/dtos/check-config/updateCheckConfig.dto.ts`, `backend/src/modules/check-config/check-config.service.ts`, `backend/src/modules/check-config/check-config.controller.spec.ts`, `backend/src/modules/report/question-report.ts`, `backend/src/modules/report/question-report.spec.ts`, `backend/src/modules/report/report.mongo.spec.ts`

**Interfaces:**
- Consumes: `revisionFilter(revision)` (`backend/src/common/revision-filter.ts`, M5).
- Produces (C15): `Assignment.checkConfigRevision` (Number, mặc định 0); `CheckConfigView.revision`; `UpdateCheckConfigDto.revision?` (`@IsOptional() @IsInt() @Min(0)`); có `revision` → `findOneAndUpdate({_id, checkConfigRevision: revisionFilter(revision)}, …, $inc)`; không khớp → 409 `edit_conflict`; vắng → ghi như cũ và vẫn tăng số
- Produces (C17): `sectionKeyOf` trả `null` cho nhãn khớp `/^đoạn \d+$/i` không có `sectionNo` → câu hỏi vào `unsectioned` (M3d-F10)

- [ ] **Step 1: Viết test**: `second lecturer with a stale revision gets edit_conflict`, `a client without revision still saves`, `first save on an old assignment`; `question-report.spec.ts`: nhãn `đoạn 12` → `unsectioned.questions 1`, `sections []`; `report.mongo.spec.ts`: `section numbers survive the projection` — tài liệu có `citations.sectionNo '3.2'` và `section 'Nhiệm vụ 2'` → hàng `3.2`; bỏ `citations.sectionNo` khỏi `select` thì test phải đỏ (M3d-R1-N3; luật mutation ở Task 10).
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/check-config src/modules/report` → FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** kèm Mongo → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/model backend/src/modules/check-config backend/src/modules/report && git commit -m "fix(backend): detect concurrent edits of the grading configuration" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model backend/src/modules/check-config backend/src/modules/report`

### Task 12: Nhúng lại đề và cờ cắt theo mục: phía NestJS

**Files:**
- Create: `backend/src/model/dtos/assignment/reembedSpec.dto.ts`, `backend/src/modules/assignment/spec-reembed.spec.ts`
- Modify: `backend/src/modules/ai/ai-client.service.ts`, `backend/src/modules/ai/ai-client.service.spec.ts`, `backend/src/modules/ai/ai-contract.ts`, `backend/src/modules/assignment/spec-version.service.ts`, `backend/src/modules/assignment/assignment.controller.ts`, `backend/src/modules/assignment/spec-version.controller.spec.ts`

**Interfaces:**
- Produces (C19): route `POST …/:documentId/reembed` cạnh route `retry` của phiên bản đề (cùng tiền tố, cùng guard; đọc tên thật ở `assignment.controller.ts`), body `{ dryRun?: boolean }`, mặc định `true`; quyền `findManageable` (giảng viên phụ trách, admin); đề không `ready` → `spec_not_ready`; gọi `AiClientService.reembedDocument(documentId, {dryRun, limit: 200}, requestId)` **một** lần rồi trả `{chunks, stale, updated, remaining}`; `remaining > 0` thì người gọi gọi tiếp. Không đổi `currentSpecId`, xác nhận hay thông báo. Hạn chờ dùng tham số `timeoutMs` của M6d D4 (`draftTimeoutMs`)
- Produces (C20): kiểu `VersionDiffSection.truncated?: boolean | null` trong `ai-contract.ts`; `toSpecVersionDiffView` đang chép `sections` nguyên nên chỉ cần test

- [ ] **Step 1: Viết test**: `spec-reembed.spec.ts`: mặc định là chạy thử (server giả nhận `dryRun: true`); `dryRun: false` → số đếm trả nguyên; đề `processing` → 409 `spec_not_ready`, không gọi; sinh viên và giảng viên khác → 403; admin → 200; `ai-api` tắt → 503 `ai_unavailable`; `currentSpecId` và số thông báo không đổi. `spec-version.controller.spec.ts`: `the diff view passes the per-section flag through`; job cũ không có cờ → view không có khoá đó hoặc `null`
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/assignment src/modules/ai` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/model/dtos/assignment/reembedSpec.dto.ts backend/src/modules/assignment backend/src/modules/ai && git commit -m "feat(backend): let a lecturer re-embed a ready spec" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/dtos/assignment/reembedSpec.dto.ts backend/src/modules/assignment backend/src/modules/ai`

---

## Self-review

1. **Coverage:** mỗi dòng "backend" có task m6i ở [việc dời sang M6](2026-12-11-m6-parked-items.md) khớp một test ở trên; C11 → Task 4, C12 → Task 3, C13 → Task 1, 2, C14 → Task 8, C15, C17 → Task 11, C16 → Task 9, C19, C20 → Task 12.
2. **Tương thích ngược:** mọi field mới tuỳ chọn; test "client cũ" có ở Task 4, 8, 9, 11.
3. **Test xanh ngay** chỉ được nhận là test đặc tả, có bước mutation (Task 10).
4. **Commit theo thư mục:** `git status --porcelain` nằm trong bước Commit của từng task.
5. **Thứ tự cắt khi thiếu thời gian:** Task 7, 8 → Task 9 → Task 12 (cắt cùng m6h Task 3, 4) → Task 5, 6 → Task 11 → Task 3, 4 → Task 10. Không cắt Task 1, 2.
