# M6i Backend: giới hạn theo người, báo đề mới khi mở lại, FAQ, bài nộp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Đóng các việc phía NestJS mà review M2, M3, M4 dời sang M6: cả lớp sau một IP không bị khoá, đăng nhập và đăng ký không dò được trên máy công khai, sinh viên được báo đề mới khi bài mở lại, giảng viên rút được tóm tắt sai, FAQ không gửi chữ đã rút và không tạo bản trùng, một bài nộp hỏng không chặn bài của người khác, hai người sửa cấu hình chấm không đè nhau.

**Architecture:** Mười task nhỏ trong các module sẵn có (Task 5 và Task 7 đã xong trong M3, giữ số để tham chiếu cũ còn đúng), mỗi task một hành vi và một commit; Task 2 dùng helper của Task 1. Mọi field mới của DTO, view và schema là tuỳ chọn: client cũ chạy như trước (C11–C17, C19, C20). Mọi bước ghi là một `updateOne` có điều kiện, gọi lại không đổi kết quả.

**Tech Stack:** NestJS 10, Mongoose 8, `@nestjs/throttler` 6.8 (đã cài), jest 29 + supertest. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 6.2, 7.2, 8.1, 9, 10, 12.1, 12.4; [hợp đồng M6](2026-12-11-m6-contracts.md) C11–C17, C19, C20; [chỉ mục M6](2026-12-11-m6-index.md) P41–P46, P49, P52, P54; [Step 0](2026-12-11-m6-step0.md) N6, N7, N18, N21, N27–N29. Nguồn từng việc: [việc dời sang M6](2026-12-11-m6-parked-items.md).

## Global Constraints

- **Lane `backend`.** Chỉ sửa trong `backend/`. Plan **cuối** của lane: M6c → M6d → m6i. Task 11 sửa `question-report.ts` mà M6c T3 đã chạm. **Không được cắt:** Task 1, Task 2.
- **Review theo lane:** gói review bằng `git log --oneline BASE..HEAD -- backend/`, `git diff --stat BASE..HEAD -- backend/`, `git diff -U10 BASE..HEAD -- backend/`; trước khi báo xong chạy `git status --porcelain -- backend/`.
- **Commit** đúng một lệnh ở bước Commit của từng task; đường dẫn có `(` hoặc `[` để trong nháy; không `git add -A`/`.`, không `git stash`/`reset`, không push, không đổi nhánh. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần, không xoá lock.
- **Dữ liệu:** không in giá trị `env.txt`, `.env*`; không tên, mã số, bài làm thật của sinh viên; id giả 24 hex, email `@example.invalid`. Không gọi nhà cung cấp LLM thật. Lane không chạy lệnh docker nào ngoài `docker compose -f deploy/compose.dev.yml ps mongo` (phải báo `healthy`).
- Văn bản tiếng Việt, định danh tiếng Anh. Số dòng dẫn trong plan là số đọc ngày 2026-12-24 để dễ tìm; tìm lại bằng tên hàm.
- **Verify lane:** `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`
- Test HTTP theo cách của spec cùng module (`listenLocal`, `authCookie`, `fakeModel`, `startFakeAiServer`); trạng thái có tranh chấp thì thêm ca `describeMongo` (`backend/test/helpers/mongo-test.ts`). `fakeModel` đã có `updateMany`, `$unset`, `$push`, `$inc` và `$set` có dấu chấm (`backend/test/helpers/fake-model.ts:100-140`); object cha phải có sẵn trong bản ghi mẫu.
- Mã lỗi mới chỉ gồm `user_rate_limited` và `auth_rate_limited` (429). `edit_conflict` đã có từ M5.

## Quyết định

| # | Quyết định | Lý do |
|---|---|---|
| J1 | Guard theo IP giữ trước xác thực, trần mặc định nâng 60 → 600 mỗi phút; thêm guard theo `userId` **sau** xác thực, mặc định 20 mỗi phút | Phòng lab 40 máy chung một IP vượt 60; chống dò không cần thấp hơn 600; giới hạn công bằng phải theo người (câu hỏi Q4) |
| J2 | Các throttler có tên; mỗi guard chỉ giữ throttler của mình (`onModuleInit` gọi `super` rồi lọc `this.throttlers` theo tên) | `ThrottlerGuard` mặc định áp mọi throttler đã đăng ký, nên thêm tên thứ hai mà không lọc thì guard IP cũng đếm 20 theo IP |
| J3 | Mở lại bài thì gửi thông báo còn nợ; đề hiện hành trùng đề sinh viên thấy lần mở trước thì xoá dấu, không gửi | M3d-R1-N1, N2: vòng A → B → A lúc bài ẩn không phải thay đổi với sinh viên |
| J4 | Rút tóm tắt đưa về `draft`, giữ chữ; thông báo đã gửi được sửa `payload.changeSummary = null` | Giảng viên sửa rồi xác nhận lại được; sinh viên không còn thấy chữ sai |
| J5 | Giữ luật M4/M5: job mất thì bài `failed`, hoàn lượt, sinh viên nộp lại (`failLost`, `backend/src/modules/submission/submission.service.ts`); **không** tự gửi lại. 413 của `ai-api` là từ chối; 5xx có trả lời thì thử thêm một bài rồi mới dừng; không nối được hoặc hết hạn chờ thì dừng ngay | Luật job mất đã qua hai lượt review (commit 8cd04e0, 3fa169e). Một bài làm `ai-api` hỏng không được giữ mọi bài gửi sau nó (M5-FR-B4, M5-RR1) |
| J6 | Không sửa: quyền đọc từ JWT tới khi hết hạn, `feedback` chờ `ai-api`, `documentId` bị xoá đúng lúc xác nhận | Xem lý do từng dòng ở file việc dời |
| J7 | Đăng nhập, đăng ký, quên và đặt lại mật khẩu có giới hạn riêng: theo IP và theo định danh gửi lên (`identifier`, `email`, chữ thường, bỏ khoảng trắng). Hai bộ số có tên: **laptop/lab** (mặc định trong code) 120 lần mỗi phút mỗi IP, 200 đăng ký mỗi giờ mỗi IP; **VM công khai** (hằng trong `compose.prod.yml`, m6f T3) 30 và 30. Theo định danh luôn là 10 lần mỗi phút | P49. Phòng lab chung một IP cần trần IP rộng; dò mật khẩu của một tài khoản bị chặn theo định danh ở cả hai nơi. Chấp nhận: kẻ xấu có thể làm một tài khoản chờ tới một phút |
| J8 | Rút tóm tắt đi nhánh riêng trong `confirm`, trả về trước mọi bước đổi đề | `confirm` luôn đặt `currentSpecId`, `protectedIdentifiers` và có thể đặt `noticeDueSince` (`backend/src/modules/assignment/spec-version.service.ts`): rút ở bản cũ sẽ biến nó thành bản hiện hành |
| J9 | Mẫu số điện thoại giữ như M3 đã sửa (488fcf0): không nhận dấu phẩy giữa các nhóm số | Nhận `,` thì `0,1,2,3,4,5,6,7,8,9` thành số điện thoại; giảng viên đọc chữ trước khi lưu |
| J10 | Cả app chỉ có **một** `ThrottlerModule.forRootAsync`, đăng ký ở `AppModule`, chứa mọi throttler có tên | `ThrottlerModule` là module toàn cục: đăng ký lần hai ở module khác thì guard của module này nhận nhầm bộ số của module kia. Đã chạy thử với `@nestjs/throttler` 6.8 đã cài ngày 2026-12-24: hai module `forRootAsync` limit 2 và 4 → mỗi route bị áp số của route kia, đổi thứ tự import vẫn vậy |

## Review Focus

1. Người dùng thật sau Caddy bị gộp IP vì `TRUST_PROXY_HOPS` sai: guard theo người vẫn tách được hai tài khoản cùng IP. Test `two users behind one address have separate limits` (Task 1).
2. Mở lại bài hai lần liên tiếp, hoặc PATCH chỉ đổi tiêu đề khi bài đang mở → không gửi lại. Test `reopening twice notifies once` (Task 3).
3. Đăng ký throttler thứ hai không đổi giới hạn của route hỏi đáp. Test `chat and auth keep their own limits in the real app module` (Task 2, J10).
4. Client cũ gửi `acknowledgePersonalData: true` không có `acknowledgedKinds` → vẫn 201 như trước. Test `old acknowledgement still works` (Task 8).
5. Một bài mà `ai-api` luôn trả 413 hoặc 500 → bài của người khác vẫn được gửi. Test `one refused submission does not hold back the class` (Task 10).
6. Bài tạo trước M6 không có `checkConfigRevision` → `revision: 0`, lưu lần đầu được. Test `first save on an old assignment` (Task 11).
7. Rút tóm tắt của một phiên bản cũ không được đổi đề hiện hành hay báo cho sinh viên. Test `withdrawing on a version that is not current keeps currentSpecId` (Task 4).
8. Một người thử mật khẩu từ nhiều IP, hoặc nhiều tài khoản từ một IP → cả hai bị chặn. Test `the eleventh login in a minute is refused`, `one address cannot try many accounts` (Task 2).

---

### Task 1: Giới hạn theo người và log trả lượt

**Files:**
- Create: `backend/src/modules/chat/chat-user-throttler.guard.ts`
- Modify: `backend/src/config/chat-limits.ts`, `backend/src/config/chat-limits.spec.ts`, `backend/src/modules/chat/chat-ip-throttler.guard.ts`, `backend/src/modules/chat/chat.module.ts`, `backend/src/modules/chat/chat.controller.ts`, `backend/src/modules/chat/chat-quota.service.ts`, `backend/src/modules/chat/chat-stream.service.ts`, `backend/src/modules/chat/chat.limits.spec.ts`, `backend/src/modules/chat/chat-quota.service.spec.ts`, `backend/src/modules/chat/chat.stream.spec.ts`, `backend/src/common/api-error.ts`, `backend/src/common/api-error.spec.ts`, `backend/src/config/ai-service.ts`, `backend/src/app.module.ts`, `backend/.env.example`
- Create: `backend/src/config/positive-int.ts`, `backend/src/config/positive-int.spec.ts`

**Interfaces:**
- Produces (C13): `ChatLimitsConfig.userLimitPerMinute` (`CHAT_USER_LIMIT_PER_MINUTE`, mặc định 20, số nguyên ≥ 1), `ipLimitPerMinute` mặc định 600; throttler `chat-user` ttl 60.000; `chatThrottlers(config)` (tên mới, `chat-limits.ts`) trả `[chat-ip, chat-user]`; `ThrottlerModule.forRootAsync` chuyển từ `backend/src/modules/chat/chat.module.ts:39` sang `backend/src/app.module.ts` (J10); `ChatUserThrottlerGuard` có `getTracker(req) → String(req.user.userId)`, ném `apiError('user_rate_limited', 'Bạn gửi câu hỏi quá nhanh, hãy đợi khoảng một phút.')` và đặt `Retry-After`; route stream `@UseGuards(ChatIpThrottlerGuard, AuthJwtGuard, ChatUserThrottlerGuard)`
- `positiveInt(env, name, fallback, bad: string[], opts?: {min?, max?}): number` ở `backend/src/config/positive-int.ts`: tách từ `chat-limits.ts`; hàm `int` trong `resolveAiServiceConfig` cùng luật cộng `min`/`max` nên dùng lại nó (M2e-F5). Config M4, M5 có hàm riêng thì `grep -rln "isSafeInteger" backend/src/config` và chỉ thay chỗ luật trùng hẳn
- `ChatQuotaService.refund(ticket, requestId): Promise<boolean>`: log lỗi có `requestId`, trả `false`; dòng log `ask …` ghi `quota=refund_due`, sau khi trả xong ghi `quota_refunded requestId=…` (M2e-F3)
- `backend/.env.example`: đổi dòng `CHAT_IP_LIMIT_PER_MINUTE=60` **thành 600** (đang có sẵn, file chép ra giữ trần cũ nếu không đổi), thêm `CHAT_USER_LIMIT_PER_MINUTE=20`, và chú thích ở `TRUST_PROXY_HOPS`: đứng sau proxy mà để 0 thì mọi người dùng chung một địa chỉ, giới hạn theo IP áp cho cả trang (M2e-F4)

- [ ] **Step 1: Viết test**: `chat-limits.spec.ts` — mặc định 600/20, `CHAT_USER_LIMIT_PER_MINUTE=0` → lỗi nêu tên biến; `chat.limits.spec.ts` — `two users behind one address have separate limits` (giới hạn 2: A lần ba → 429 `user_rate_limited` kèm `Retry-After`, B lần một → 200), `the ip guard ignores the user limit` (3 request không cookie, giới hạn người 2 → 401 cả ba, không 429), giới hạn người bị chặn thì không trừ quota; `errors before the quota step do not consume` thêm ca `assignment_unavailable` (M2e-F6, xanh ngay: xem luật mutation ở Task 10); `chat-quota.service.spec.ts` — `updateOne` ném → `false` và log chứa `requestId`; `chat.stream.spec.ts` — trả lượt hỏng thì log không có `quota_refunded`.
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/chat src/config src/common` → test mới FAIL.
- [ ] **Step 3: Viết code** và sửa `.env.example`. Test cũ dựa vào mặc định 60 thì đặt biến tường minh trong test. `chat.limits.spec.ts:152` và `chat.stream.spec.ts:195` tự gọi `ThrottlerModule.forRoot([...])`: thêm throttler `chat-user` vào đó.
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/modules/chat backend/src/config/chat-limits.ts backend/src/config/chat-limits.spec.ts backend/src/config/positive-int.ts backend/src/config/positive-int.spec.ts backend/src/config/ai-service.ts backend/src/app.module.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example && git commit -m "feat(backend): limit chat requests per user instead of per shared address" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/chat backend/src/config/chat-limits.ts backend/src/config/chat-limits.spec.ts backend/src/config/positive-int.ts backend/src/config/positive-int.spec.ts backend/src/config/ai-service.ts backend/src/app.module.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example`

### Task 2: Giới hạn đăng nhập, đăng ký, đặt lại mật khẩu (không được cắt)

**Files:**
- Create: `backend/src/config/auth-limits.ts`, `backend/src/config/auth-limits.spec.ts`, `backend/src/modules/auth/auth-throttler.guard.ts`, `backend/src/modules/auth/auth.limits.spec.ts`
- Modify: `backend/src/modules/auth/auth.controller.ts`, `backend/src/app.module.ts`, `backend/src/common/api-error.ts`, `backend/src/common/api-error.spec.ts`, `backend/.env.example`

**Interfaces:**
- Consumes: `positiveInt` (Task 1); `ThrottlerGuard` và cách `ChatIpThrottlerGuard` đặt `Retry-After`.
- Produces (C13, J7): `AuthLimitsConfig { ipPerMinute, accountPerMinute, signupIpPerHour }` từ `AUTH_IP_LIMIT_PER_MINUTE` (120), `AUTH_ACCOUNT_LIMIT_PER_MINUTE` (10), `SIGNUP_IP_LIMIT_PER_HOUR` (200); `authThrottlers(config)` nối vào mảng throttler duy nhất ở `AppModule` (J10), **không** gọi `ThrottlerModule` trong `AuthModule`
- Ba throttler có tên: `auth-ip` (60 giây, theo `req.ip`) cho `login`, `forgot-password`, `reset-password`; `auth-account` (60 giây, theo `identifier` hoặc `email` trong body đã chuẩn hoá; thiếu hoặc không phải chuỗi thì dùng `req.ip`) cho `login`, `forgot-password`; `signup-ip` (1 giờ) cho `signup`. Guard chạy trước `AuthService`, nên lần bị chặn không so mật khẩu, không gửi email. Mã `auth_rate_limited` (429) kèm `Retry-After`, câu "Bạn thử quá nhiều lần, hãy đợi rồi thử lại." Không log `identifier` hay `email`
- `refresh`, `logout`, `profile`, `change-password` không đổi

- [ ] **Step 1: Viết test**: `auth-limits.spec.ts` — mặc định 120/10/200; `0` hoặc `abc` → lỗi nêu tên biến. `auth.limits.spec.ts` (app thật qua `listenLocal`, `AuthService` giả): `the eleventh login in a minute is refused` — cùng `identifier`, viết hoa thường khác nhau → lần 11 nhận 429 `auth_rate_limited` có `Retry-After`, `AuthService.login` được gọi 10 lần; `another account is not affected`; `one address cannot try many accounts` (`ipPerMinute 3`, bốn định danh khác nhau → lần bốn 429); `a blocked reset request sends no mail`; `sign-up has its own hourly limit`; `signup and login do not share a counter`; `refresh is not limited`; `chat and auth keep their own limits in the real app module` — dựng app với đúng mảng throttler của `AppModule`, `CHAT_IP_LIMIT_PER_MINUTE=3`, `AUTH_IP_LIMIT_PER_MINUTE=5`: route hỏi đáp chặn ở lần 4, đăng nhập (định danh khác nhau) ở lần 6
- [ ] **Step 2: Chạy** `cd backend && npx jest src/config src/modules/auth src/common` → test mới FAIL.
- [ ] **Step 3: Viết code**; thêm ba tên biến kèm giá trị mặc định vào `.env.example`, chú thích hai bộ số.
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/config/auth-limits.ts backend/src/config/auth-limits.spec.ts backend/src/modules/auth backend/src/app.module.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example && git commit -m "feat(backend): limit sign-up, login and password reset attempts" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/config/auth-limits.ts backend/src/config/auth-limits.spec.ts backend/src/modules/auth backend/src/app.module.ts backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/.env.example`

### Task 3: Báo đề mới khi mở lại bài

**Files:**
- Modify: `backend/src/model/schemas/assignment.schema.ts`, `backend/src/modules/assignment/assignment.controller.ts`, `backend/src/modules/assignment/assignment.service.ts`, `backend/src/modules/assignment/spec-version.service.ts`, `backend/src/modules/assignment/spec-version.controller.spec.ts`, `backend/src/modules/assignment/spec-version.mongo.spec.ts`

**Interfaces:**
- Produces (C12): `Assignment.lastOpenSpecId?: ObjectId | null`; `AssignmentService.update` đặt nó bằng `currentSpecId` khi trạng thái đi từ `open` sang khác; `SpecVersionService.announceOnOpen(assignment, requestId): Promise<void>` — controller PATCH gọi sau `update` khi `dto.status === 'open'`: đề hiện hành không có `noticeDueSince` → xong; `lastOpenSpecId` bằng `currentSpecId` → xoá dấu theo giá trị; khác hoặc vắng → `notifyStudents`; cuối cùng đặt `lastOpenSpecId = null`. Lỗi ở đây chỉ log, PATCH vẫn 200 và dấu còn nguyên. View bài tập lớn không đổi hình. `notifyStudents` đang là hàm riêng tư của `SpecVersionService` và đã tự xoá dấu theo giá trị: `announceOnOpen` gọi lại nó

- [ ] **Step 1: Viết test**: `spec-version.controller.spec.ts`: `reopening sends the notice that was due`; `reopening on the same spec sends nothing and clears the mark` (A mở → ẩn → B → A → mở); `reopening twice notifies once`; `an assignment without lastOpenSpecId sends`; `editing the title of an open assignment sends nothing`. `spec-version.mongo.spec.ts`: hai PATCH mở song song → mỗi người một thông báo
- [ ] **Step 2: Chạy** `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest src/modules/assignment src/modules/notification` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/model/schemas/assignment.schema.ts backend/src/modules/assignment && git commit -m "feat(backend): announce a changed spec when an assignment reopens" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/schemas/assignment.schema.ts backend/src/modules/assignment`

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

### Task 5: Người hỏi nhận chữ FAQ mới nhất — đã xong ở M3, bỏ

`FaqService.refreshNotices` (`backend/src/modules/faq/faq.service.ts`, commit fc88724) đi hết chuỗi sửa, sửa cả thông báo đã gửi, và `EscalationService.notifyAsker` gọi nó trước lẫn sau khi chèn. Test đã có: `revised twice: the notice ends on the last text`, `link then retire: every asker is told the answer was withdrawn` (`backend/src/modules/escalation/escalation.mongo.spec.ts:184`, `:197`). Không làm gì.

### Task 6: FAQ đồng bộ một lần chờ, trạng thái đúng

**Files:**
- Modify: `backend/src/modules/faq/faq.service.ts`, `backend/src/modules/escalation/escalation.service.ts`, `backend/src/modules/faq/faq.controller.spec.ts`, `backend/src/modules/faq/faq.mongo.spec.ts`, `backend/src/modules/escalation/escalation.controller.spec.ts`

**Interfaces:**
- Produces:
  - `sync` dừng sau pha đầu tiên gặp `AiServiceUnavailableError` (ba pha nối tiếp hôm nay: `settle`, gửi mục chờ, `pullJobs`); `GET /escalations` còn một pha trước đó (`EscalationService.resume` gọi `finish` → `sendIngestion`), pha đó hỏng thì không gọi `faq.sync`. `sendIngestion` và `settle` vì vậy trả cho người gọi biết `ai-api` có dùng được không. Hai route tốn nhiều nhất một `AI_REQUEST_TIMEOUT_MS` khi `ai-api` im lặng (M3c-F2)
  - `sync` kéo trạng thái job cả cho mục `retired` còn `queued`/`running` (F4)
  - `hasPendingRemoval(entry)` chỉ xét tổ tiên theo `revisionOf` của mục sắp gửi (F6), không phải mọi mục đã rút của bài như nay; test `A to B to C: C waits for the removal of A` phải giữ xanh

- [ ] **Step 1: Viết test**: `a silent ai-api costs one timeout per read` — server giả treo, timeout 200 ms → `GET /faq` và `GET /escalations` < 500 ms; `a retired entry stops showing queued`; `an unrelated failed removal does not block a revision`; `a revision waits for its own ancestor`. Test đặc tả (mongo, F8a): `applyJob does not overwrite a newer state` xanh ngay; chứng minh nó có giá trị bằng luật mutation ở Task 10
- [ ] **Step 2: Chạy** `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest src/modules/faq src/modules/escalation` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/modules/faq backend/src/modules/escalation && git commit -m "fix(backend): stop waiting on a silent ai-api when reading FAQ" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/faq backend/src/modules/escalation`

### Task 7: Nhận đủ dạng số điện thoại — đã xong ở M3, bỏ

Commit 488fcf0 đã nhận khoảng trắng không ngắt, hai dấu cách, ngoặc, `84…` không dấu cộng, gạch dài, `MSSV (123456)`, `Mã SV` (`backend/src/common/personal-data.ts`, bảng ca ở `personal-data.spec.ts`). Phần còn lại về mã sinh viên có nhãn chuyển vào Task 8; dấu phẩy giữa các nhóm số không làm (J9).

### Task 8: Xác nhận dữ liệu cá nhân theo loại

**Files:**
- Modify: `backend/src/modules/faq/faq.service.ts`, `backend/src/model/dtos/faq/createFaq.dto.ts` (`ReviseFaqDto`, `AnswerEscalationDto` kế thừa qua `OmitType`), `backend/src/modules/faq/faq.controller.spec.ts`, `backend/src/common/personal-data.ts`, `backend/src/common/personal-data.spec.ts`

**Interfaces:**
- Produces (C14, M3c-F5): `acknowledgedKinds?: PersonalDataKind[]` (`@IsOptional() @IsIn(…, {each: true})`); có field thì loại tìm thấy mà không nằm trong đó → 400 `personal_data_found` với `kinds` đầy đủ; vắng → hành vi cũ
- Produces (phần còn lại của M3c-F3): mẫu `student_id` có nhãn nhận thêm nhãn `studentId` và cụm `của em`, `của mình`, `của tôi` giữa nhãn và `là`; sửa chú thích "Bỏ sót" ở đầu file cho đúng

- [ ] **Step 1: Viết test**: `acknowledging email does not cover a phone number`, `old acknowledgement still works`, `an unknown kind is rejected`; `personal-data.spec.ts`: `MSSV của em là 12345`, `studentId=12345` → `student_id`; `MSSV của em ghi ở trang 12345` → không báo; mọi ca cũ giữ kết quả. Test đặc tả (luật mutation ở Task 10): `84 123 456 789` → không báo `phone`, `09-12-3456-78` → `phone`
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/faq src/modules/escalation src/common` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/model/dtos backend/src/modules/faq/faq.service.ts backend/src/modules/faq/faq.controller.spec.ts backend/src/common/personal-data.ts backend/src/common/personal-data.spec.ts && git commit -m "fix(backend): tie the personal data acknowledgement to what was found" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/dtos backend/src/modules/faq/faq.service.ts backend/src/modules/faq/faq.controller.spec.ts backend/src/common/personal-data.ts backend/src/common/personal-data.spec.ts`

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

### Task 10: Một bài nộp hỏng không chặn bài khác

Luật job mất (M4d-F3) và giới hạn gửi lại mỗi lượt đọc (M4d-F5) đã xong ở M4/M5: job vắng, sai bài, xong mà thiếu kết quả → `failLost`; mỗi lượt đọc gửi lại tối đa 5 bài tự kiểm tra, 50 bài đánh giá. Task này lấp chỗ còn hở sau lần merge đó.

**Files:**
- Modify: `backend/src/modules/ai/ai-client.service.ts`, `backend/src/modules/ai/ai-client.service.spec.ts`, `backend/src/modules/submission/submission.service.ts`, `backend/src/modules/submission/submission-list.spec.ts`, `backend/src/modules/submission/submission-read.spec.ts`, `backend/src/modules/submission/submission.mongo.spec.ts`, `backend/src/modules/assessment/assessment-sync.mongo.spec.ts`

**Interfaces:**
- Produces (J5):
  - `AiClientService.classify`: 413 → `AiServiceRejectedError` như 400, 422 (M5-RR1: hôm nay 413 là "không dùng được" nên bài đó được gửi lại mãi). Hàm dùng chung nên đề và câu hỏi quá lớn cũng thành "bị từ chối"
  - `sync` gửi từng bài: bài nhận 5xx (`AiServiceUnavailableError` có `status`) ở lại `queued` và lượt này thử bài kế; **hai bài liên tiếp** nhận 5xx thì dừng. Không có `status` (không nối được, hết hạn chờ) hoặc `misconfigured` → dừng ngay như nay, nên người đọc chờ nhiều nhất một `AI_REQUEST_TIMEOUT_MS`. Test cũ `stops sending waiting submissions at the first sign that ai-api is down` dùng 503: đổi số lần gửi mong đợi 1 → 2, thêm ca cổng đóng → 1
  - `failLost` của bài `assessment` đã có bản đánh giá (`AssessmentService.findBySubmission`) → đặt `done`, `stage: 'done'`, không `failed`, không nhả `dedupeKey` (M5-FR-B7)
  - Danh sách không đọc `snapshot`, `redactedLines` (M5-FR-B8): thêm hai field vào phần loại của `LIST_FIELDS`; `findSynced` đọc lại **đủ field** đúng các bài chưa có `jobId` trong lô trước khi đưa cho `sync`
  - `pullJobs` bỏ qua phần tử `null` trong `jobs` (M4-FF-B3) thay vì 500

**Luật mutation cho test đặc tả** (dùng ở Task 1, 6, 10, 11): test chỉ lấp chỗ trống nên xanh ngay. Với mỗi test đó: sửa hỏng đúng một dòng code mà nó canh, chạy, thấy nó đỏ, trả lại (`git diff --quiet` trên file code), ghi dòng đã sửa và lỗi đã thấy vào báo cáo. Không đỏ thì test không có giá trị, viết lại.

- [ ] **Step 1: Viết test hành vi mới**: `ai-client.service.spec.ts`: 413 → `AiServiceRejectedError`; `submission-list.spec.ts`: `one refused submission does not hold back the class` — ba bài, bài cũ nhất nhận 413 → bài đó `failed`, hai bài sau có job; bài cũ nhất nhận 500 → nó còn `queued`, hai bài sau có job; `two 5xx answers in a row stop the read`; `a closed port stops at the first submission`; `a null job does not break the list`; `assessment-sync.mongo.spec.ts`: `a job lost after its assessment exists keeps the submission done`; `submission.mongo.spec.ts`: `the list does not load snapshots` (hai bài `done`, một bài chưa gửi: kết quả `find` của bài `done` không có `snapshot`; yêu cầu gửi của bài chưa gửi vẫn đủ `compileCommand` và `testGroups`)
- [ ] **Step 2: Chạy** `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest src/modules/submission src/modules/assessment src/modules/ai` → test mới FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** → PASS.
- [ ] **Step 5: Viết test đặc tả** và làm bước mutation: `a 4xx from the job query keeps the stored state` (M4d-R1-N2); `a lost job leaves one warning line` (`expect(warn)` có `self_check_lost reason=job_missing`, M4-FF-B1); `a late job id does not touch a failed submission` (M4-FR-B8; mutation: bỏ `status`, `jobId` khỏi filter ghi `jobId`). Chạy kèm Mongo → PASS; verify lane → sạch.
- [ ] **Step 6: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/modules/submission backend/src/modules/assessment/assessment-sync.mongo.spec.ts backend/src/modules/ai && git commit -m "fix(backend): keep one bad submission from holding back the others" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/submission backend/src/modules/assessment/assessment-sync.mongo.spec.ts backend/src/modules/ai`

### Task 11: Khoá cấu hình chấm và báo cáo của đề không có mục

**Files:**
- Modify: `backend/src/model/schemas/assignment.schema.ts`, `backend/src/model/dtos/check-config/updateCheckConfig.dto.ts`, `backend/src/modules/check-config/check-config.service.ts`, `backend/src/modules/check-config/check-config.controller.spec.ts`, `backend/src/modules/report/question-report.ts`, `backend/src/modules/report/question-report.spec.ts`, `backend/src/modules/report/report.mongo.spec.ts`, `backend/src/modules/assessment/assessment-review.service.ts`, `backend/src/modules/assessment/assessment-review.spec.ts`

**Interfaces:**
- Consumes: `revisionFilter(revision)` (`backend/src/common/revision-filter.ts`, M5).
- Produces (C15): `Assignment.checkConfigRevision` (Number, mặc định 0); `CheckConfigView.revision`; `UpdateCheckConfigDto.revision?` (`@IsOptional() @IsInt() @Min(0)`); có `revision` → `findOneAndUpdate({_id, checkConfigRevision: revisionFilter(revision)}, …, $inc)`; không khớp → 409 `edit_conflict`; vắng → ghi như cũ và vẫn tăng số
- Produces (C17): `sectionKeyOf` trả `null` cho nhãn khớp `/^đoạn \d+$/i` không có `sectionNo` → câu hỏi vào `unsectioned` (M3d-F10)
- Produces (M5-FR-B6): rút lại lần hai với cùng `revision` (bấm đúp) trả 200 như duyệt và công bố: bản ghi đang `reviewed`, `revision` lưu bằng số gửi lên + 1 và mục cuối của `releases` có `withdrawnAt` → trả bản ghi; khác thế giữ 409 như nay

- [ ] **Step 1: Viết test**: `second lecturer with a stale revision gets edit_conflict`, `a client without revision still saves`, `first save on an old assignment`; `question-report.spec.ts`: nhãn `đoạn 12` → `unsectioned.questions 1`, `sections []`; `report.mongo.spec.ts`: `section numbers survive the projection` — tài liệu có `citations.sectionNo '3.2'` và `section 'Nhiệm vụ 2'` → hàng `3.2`; bỏ `citations.sectionNo` khỏi `select` thì test phải đỏ (M3d-R1-N3; luật mutation ở Task 10); `assessment-review.spec.ts`: `the same withdrawal twice gives the same record`, `a withdrawal with a stale revision is still refused`.
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/check-config src/modules/report src/modules/assessment` → FAIL. **Step 3: Viết code.** **Step 4: Chạy lại** kèm Mongo → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/model backend/src/modules/check-config backend/src/modules/report backend/src/modules/assessment && git commit -m "fix(backend): detect concurrent edits of the grading configuration" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model backend/src/modules/check-config backend/src/modules/report backend/src/modules/assessment`

### Task 12: Nhúng lại đề và cờ cắt theo mục: phía NestJS

**Files:**
- Create: `backend/src/model/dtos/assignment/reembedSpec.dto.ts`, `backend/src/modules/assignment/spec-reembed.spec.ts`
- Modify: `backend/src/modules/ai/ai-client.service.ts`, `backend/src/modules/ai/ai-client.service.spec.ts`, `backend/src/modules/ai/ai-contract.ts`, `backend/src/modules/assignment/spec-version.service.ts`, `backend/src/modules/assignment/assignment.controller.ts`, `backend/src/modules/assignment/spec-version.controller.spec.ts`

**Interfaces:**
- Produces (C19): route `POST …/:documentId/reembed` cạnh route `retry` của phiên bản đề (`assignment.controller.ts`, `retrySpec`: `AuthJwtGuard, RolesGuard, AssignmentManageGuard`, `@HttpCode(200)`), body `{ dryRun?: boolean }`, mặc định `true`; quyền do `AssignmentManageGuard` lo (giảng viên phụ trách, admin); đề không `ready` → `spec_not_ready`; gọi `AiClientService.reembedDocument(documentId, {dryRun, limit: 200}, requestId)` **một** lần rồi trả `{chunks, stale, updated, remaining}`; `remaining > 0` thì người gọi gọi tiếp. Không đổi `currentSpecId`, xác nhận hay thông báo. Hạn chờ dùng tham số `timeoutMs` và `draftTimeoutMs` của M6d D4; M6d Task 2 bị cắt thì task này tự thêm tham số tuỳ chọn `timeoutMs` vào `AiClientService.request` và hằng 100 giây
- Produces (C20): kiểu `VersionDiffSection.truncated?: boolean | null` trong `ai-contract.ts`; `toSpecVersionDiffView` đang chép `sections` nguyên nên chỉ cần test

- [ ] **Step 1: Viết test**: `spec-reembed.spec.ts`: mặc định là chạy thử (server giả nhận `dryRun: true`); `dryRun: false` → số đếm trả nguyên; đề `processing` → 409 `spec_not_ready`, không gọi; sinh viên và giảng viên khác → 403; admin → 200; `ai-api` tắt → 503 `ai_unavailable`; `currentSpecId` và số thông báo không đổi. `spec-version.controller.spec.ts`: `the diff view passes the per-section flag through`; job cũ không có cờ → view không có khoá đó hoặc `null`
- [ ] **Step 2: Chạy** `cd backend && npx jest src/modules/assignment src/modules/ai` → test mới FAIL.
- [ ] **Step 3: Viết code.**
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git status --porcelain -- backend/` chỉ có file của task này (thừa file thì dừng, báo người điều phối); rồi `git add -- backend/src/model/dtos/assignment/reembedSpec.dto.ts backend/src/modules/assignment backend/src/modules/ai && git commit -m "feat(backend): let a lecturer re-embed a ready spec" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/model/dtos/assignment/reembedSpec.dto.ts backend/src/modules/assignment backend/src/modules/ai`

---

## Self-review

1. **Coverage:** mỗi dòng "backend" có task m6i ở [việc dời sang M6](2026-12-11-m6-parked-items.md) khớp một test ở trên; C11 → Task 4, C12 → Task 3, C13 → Task 1, 2, C14 → Task 8, C15, C17 → Task 11, C16 → Task 9, C19, C20 → Task 12. Task 5, 7 đã xong ở M3, không có việc.
2. **Tương thích ngược:** mọi field mới tuỳ chọn; test "client cũ" có ở Task 4, 8, 9, 11.
3. **Test xanh ngay** chỉ được nhận là test đặc tả, có bước mutation (Task 10).
4. **Commit theo thư mục:** `git status --porcelain` nằm trong bước Commit của từng task.
5. **Thứ tự cắt khi thiếu thời gian:** Task 8 → Task 9 → Task 12 (cắt cùng m6h Task 3, 4) → Task 6 → Task 11 → Task 3, 4 → Task 10. Không cắt Task 1, 2.
