# M2e — Quota câu hỏi theo ngày, giới hạn theo IP, chuyển tiếp hợp đồng M2 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Route `POST /chat/sessions/:id/messages/stream` trả 429 khi một sinh viên đã hỏi đủ quota của ngày (giờ Việt Nam) hoặc khi một IP gửi quá nhiều request mỗi phút; lượt không nhận được câu trả lời vì lỗi phía hệ thống được trả lại; NestJS chuyển tiếp nguyên các field mới của `final` (`retrieval`, `checks.codeBlocksReviewed`) và các `step` mới, lưu `checks.codeBlocksReviewed`.

**Architecture:** Quota ngày là collection nhỏ `chatquotas` với bộ đếm tăng có điều kiện (nguyên tử trên MongoDB), gọi trong `ChatStreamService.ask` sau mọi kiểm tra 4xx của M1 (gồm `session_busy`) và trước khi gọi `ai-api`. Giới hạn IP dùng `@nestjs/throttler` gắn riêng vào route stream bằng một guard con trả thân lỗi theo khuôn `{statusCode, code, message}` của repo. `trust proxy` đã có ở M1 (`TRUST_PROXY_HOPS` trong `configureApp`, `backend/src/app.setup.ts`). Phần hợp đồng chỉ thêm kiểu, mã lỗi và fixture; logic chuyển tiếp của M1f không đổi.

**Tech Stack:** NestJS 10, Mongoose 8, `@nestjs/throttler` **6.8.0** (mới, đã duyệt O2; `npm view @nestjs/throttler version peerDependencies` ngày 2026-12-23: `latest` 6.8.0, peer `@nestjs/common`/`@nestjs/core` `^7 … ^12`, `reflect-metadata ^0.1.13 || ^0.2.0`; `backend/package.json` dùng NestJS `^10.0.0`, `reflect-metadata ^0.2.0`: hợp), jest.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) (số dòng spec và eval plan tính tại HEAD của nhánh M2 ngày 2026-12-23) mục 4 (dòng 103), 9 (dòng 345, 386), 12.1 (dòng 484), 21 (dòng 645). Chỉ mục: [M2](2026-12-11-m2-index.md) (K11–K14, F9–F12, Q4). Giao diện dùng: [M1e](2026-12-11-m1e-backend-assignments.md), [M1f](2026-12-11-m1f-backend-chat-stream.md); code M1 dẫn bằng tên.

## Global Constraints

- **Luật chung:** `.superpowers/sdd/shared-constraints.md` thắng khi lệch với plan này; sau đó là spec, chỉ mục M2, rồi plan này. Cài gói mà task ghi tên và phiên bản là **đã duyệt (shared constraints)**, không hỏi lại. Bước cần chủ repo (Atlas cluster, gọi nhà cung cấp thật, push): không làm, ghi "Pending owner: …" vào báo cáo rồi làm tiếp phần còn lại.
- Lane `backend`; chạy song song với lane `ai` và `frontend`. Chỉ sửa file dưới `backend/`. Không chờ lane `ai`: test dùng `startFakeAiServer` (`backend/test/helpers/fake-ai-server.ts`) phát đúng fixture của chỉ mục M2. Không push, không đổi nhánh, không sửa `main`. TDD từng task.
- **Commit** (luật chung chỉ mục M2): mỗi bước Commit chạy đúng lệnh ghi sẵn `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <cùng paths>`; không `git add -A`/`.`, `git stash`, `git reset`, `git checkout`; `index.lock: File exists` → đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần, không xoá lock.
- **Mạng:** `npm install --save-exact @nestjs/throttler@6.8.0` là lần dùng mạng duy nhất, đã duyệt (shared constraints, O2).
- **Colima, MongoDB:** lane chỉ kiểm `docker compose -f deploy/compose.dev.yml ps mongo` báo `healthy`; không `up`, `stop`, `restart`, `down`. Test MongoDB thật dùng `describeMongo`, `randomDbName` (`backend/test/helpers/mongo-test.ts`), database `t_<12 hex>` drop sau test.
- Thay đổi API và schema chỉ là thêm: route cũ, thân lỗi cũ, field cũ của `Message` giữ nguyên; `apiError` gọi hai tham số cho kết quả như cũ. `modeOverride` gửi lên `ai-api` luôn là `null` (M1f): sinh viên không ép được chế độ.
- Log không có câu hỏi, `userId` gốc, IP; chỉ `requestId`, `sessionId`, mã, số đếm, `day`. Không in giá trị `env.txt`, `.env*`.
- Văn bản tiếng Việt, định danh tiếng Anh. Verify: `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| M2e-1 | Đếm ở collection `chatquotas {userId, day, count, createdAt}`, unique `(userId, day)`, TTL `createdAt` 3 ngày; service riêng của module chat, không có `QuotaModule` chung (Q4) | Đếm `Message` theo ngày không nguyên tử và chậm dần; TTL giữ dữ liệu tối thiểu. M4 có bộ đếm riêng cho tự kiểm tra với cùng cách đếm; M6 xoá `chatquotas` theo `userId` |
| M2e-2 | Tiêu thụ 2 bước: `updateOne({userId, day}, {$setOnInsert: {count: 0, createdAt: now}}, {upsert: true})` (lỗi trùng khoá 11000 bỏ qua), rồi `findOneAndUpdate({userId, day, count: {$lt: limit}}, {$inc: {count: 1}}, {new: true})`; `null` → hết lượt | Bước 2 là một lệnh cập nhật có điều kiện nên không vượt `limit` khi chạy song song; lượt bị từ chối không làm tăng đếm. Gộp hai bước thành một upsert có `$lt` sẽ sinh lỗi trùng khoá khi đã hết lượt và khi hai request đầu ngày chạy cùng lúc |
| M2e-3 | "Ngày" theo UTC+7: `quotaDay(now)` ở `backend/src/common/quota-day.ts` (K14), `day = 'YYYY-MM-DD'`, `resetAt` = 00:00 ngày kế tiếp giờ Việt Nam | Sinh viên hiểu "hôm nay" theo giờ Việt Nam; M4 dùng lại đúng đường dẫn này. Việt Nam không đổi giờ theo mùa (chưa kiểm chứng bằng nguồn trong lượt này) |
| M2e-4 | Mọi câu hỏi được nhận đều tính (kể cả `declined_code`, `out_of_scope`); trả lượt khi trình duyệt không nhận `final` vì phía hệ thống (lỗi ném ra trước `sink.open()` sau khi đã tiêu lượt, gồm 503/502 của `openUpstream`; sự kiện `error` từ upstream; `upstream_timeout`; `upstream_incomplete`; `internal_error` khi lưu); **không** trả khi trình duyệt tự đóng kết nối, và **không** trả khi phiên bị xoá trong lúc trả lời | K13. Mỗi câu nhận đều tốn một lời gọi LLM; lỗi hệ thống không phải lỗi của sinh viên; đóng tab giữa chừng vẫn đã tốn token. `finish` của M1 cũng gửi `internal_error` khi phiên đã bị xoá: trả lượt ở đó thì sinh viên đọc hết các `delta`, xoá phiên rồi lấy lại lượt, tức hỏi không giới hạn |
| M2e-5 | Miễn quota theo vai trò, `CHAT_QUOTA_EXEMPT_ROLES` (mặc định `lecture,admin`; giá trị thuộc `Role` của `backend/src/model/schemas/user.schema.ts`) | Giảng viên thử đề không nên bị chặn; đã duyệt (O5). `Role` có đúng ba giá trị `user`, `admin`, `lecture` nên mặc định hợp lệ |
| M2e-6 | Mặc định `CHAT_DAILY_QUOTA=30`, `CHAT_IP_LIMIT_PER_MINUTE=60` | Spec dòng 645: là cấu hình, chỉnh theo số đo; đã duyệt (O5). 60/phút/IP để cả lớp sau một NAT của trường vẫn hỏi được, còn một script vẫn bị chặn |
| M2e-7 | 429 hết lượt: `apiError('daily_quota_exceeded', message, {limit, resetAt})` = F11; 429 theo IP: `apiError('ip_rate_limited', message)` = F12 + header `Retry-After` (giây, nguyên ≥ 1) | K13; cùng khuôn `limit`, `resetAt` với `self_check_quota_exceeded` của M4 |
| M2e-8 | `ThrottlerModule.forRootAsync` trong `ChatModule`, một throttler tên `chat-ip` (`ttl` 60.000), `ChatIpThrottlerGuard extends ThrottlerGuard` gắn bằng `@UseGuards` **chỉ** ở route stream, đứng trước `AuthJwtGuard`; không `APP_GUARD` | README `@nestjs/throttler` (https://raw.githubusercontent.com/nestjs/throttler/master/README.md, đọc 2026-12-11): `ttl` tính mili giây; muốn giới hạn riêng thì bỏ `APP_GUARD` và gắn guard vào handler; mặc định nhận diện theo IP. Request bị chặn theo IP không tiêu quota |
| M2e-9 | Không thêm biến proxy: `TRUST_PROXY_HOPS` và test `trusts X-Forwarded-For only when TRUST_PROXY_HOPS > 0` đã có ở `app.setup.spec.ts`; M2e chỉ kiểm guard đếm theo `req.ip` | Tránh lặp cấu hình M1 |
| M2e-10 | Chuyển tiếp nguyên `final` (gồm `retrieval`), lưu `checks.codeBlocksReviewed` (không default, K12), không lưu `retrieval` | `retrieval` chỉ phục vụ đánh giá; tin cũ không đổi |

## Review Focus

1. 20 request cùng lúc của một sinh viên còn 3 lượt → đúng 3 qua, 17 nhận 429 → Task 2 (MongoDB thật).
2. Câu hỏi lúc 23:59 và 00:01 giờ Việt Nam (16:59Z, 17:01Z) → hai ngày khác nhau, `resetAt` đúng → Task 2.
3. `ai-api` tắt, trả 502, gửi `error` giữa chừng, hoặc lưu tin lỗi → lượt được trả; trình duyệt tự huỷ sau `delta` đầu → không trả → Task 3.
4. Client tự gửi `X-Forwarded-For` giả khi `TRUST_PROXY_HOPS` rỗng → vẫn bị tính cùng một IP → Task 3.
5. Lỗi 404/409 đứng trước quota không tiêu lượt; 429 quota không giữ khoá phiên → Task 3.
6. Upstream phát `step` mới và `final` có `retrieval` → trình duyệt nhận đúng từng byte F10, tin lưu có `checks.codeBlocksReviewed` → Task 1.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `backend/src/common/api-error.ts`, `backend/src/modules/ai/ai-contract.ts`, `backend/src/model/schemas/message.schema.ts`, `backend/test/fixtures/{ai-contract,browser-contract}/*` | Mã lỗi, kiểu, field và fixture của hợp đồng M2 | 1 |
| `backend/src/config/chat-limits.ts`, `backend/src/common/quota-day.ts`, `backend/src/model/schemas/chatQuota.schema.ts`, `backend/src/modules/chat/chat-quota.service.ts`, `backend/test/helpers/fake-model.ts` (+ test ở `backend/src/test-helpers/fake-model.spec.ts`) | Cấu hình, ngày Việt Nam, bộ đếm | 2 |
| `backend/src/modules/chat/{chat-ip-throttler.guard,chat-stream.service,chat.controller,chat.module}.ts`, `backend/.env.example`, `backend/package.json`, `backend/package-lock.json` | Nối quota, giới hạn IP | 3 |

---

### Task 1: Đồng bộ hợp đồng M2

**Files:**
- Create: `backend/test/fixtures/ai-contract/answer-stream-retrieval.sse` (F9), `backend/test/fixtures/browser-contract/chat-stream-retrieval.sse` (F10), `backend/test/fixtures/browser-contract/quota-exceeded.json` (F11), `backend/test/fixtures/browser-contract/ip-rate-limited.json` (F12)
- Modify: `backend/src/common/api-error.ts`, `backend/src/common/api-error.spec.ts`, `backend/src/modules/ai/ai-contract.ts`, `backend/src/model/schemas/message.schema.ts`, `backend/src/model/schemas/schemas.spec.ts`, `backend/src/modules/ai/sse-parser.spec.ts`, `backend/src/modules/chat/chat.stream.spec.ts`

**Interfaces:**
- Consumes: `ERROR_CODES`, `ErrorCode`, `apiError(code, message)` (`backend/src/common/api-error.ts`); `FinalPayload` (có chỉ mục `[extra: string]: unknown`), `AnswerChecks {citationsDropped, codeBlocksReplaced}`, `StepPayload {name: string}` (`backend/src/modules/ai/ai-contract.ts`); `AnswerChecks` subschema của `Message` (`backend/src/model/schemas/message.schema.ts`); `SseParser`; `readContractFixture`, `readContractJson` (`backend/test/helpers/contract-fixtures.ts`); `startFakeAiServer`, `sseFrame` (`backend/test/helpers/fake-ai-server.ts`); khung test của `chat.stream.spec.ts` (`browser stream matches the contract fixture`)
- Produces (Task 3, M2g):
  - `ERROR_CODES` thêm `daily_quota_exceeded: 429`, `ip_rate_limited: 429` (15 mã; sửa cả comment "Mười ba mã" phía trên hằng); `apiError(code: ErrorCode, message: string, extra?: Record<string, unknown>): HttpException` — thân `{statusCode, code, message, ...extra}`
  - `ai-contract.ts`: `interface RetrievalPayload { chunkRefs: string[]; unitRefs: string[]; identifierRefs: string[] }`; `FinalPayload.retrieval?: RetrievalPayload | null`; `AnswerChecks.codeBlocksReviewed?: number`
  - `Message.checks` thêm `@Prop() codeBlocksReviewed?: number` (không `default`, K12)
  - Bốn fixture chép từng byte từ chỉ mục M2; F5, F6 không đổi

- [ ] **Step 1: Viết test**
  - `api-error.spec.ts`: bảng mã mong đợi thêm hai mã 429, độ dài 15 (test hiện có tên `lists exactly the thirteen K8 codes with their HTTP status`; đổi thành `lists exactly the fifteen K8 and K13 codes with their HTTP status`); `apiError('daily_quota_exceeded', 'Bạn đã dùng hết 30 câu hỏi của hôm nay. Lượt hỏi được làm mới lúc 00:00 giờ Việt Nam.', {limit: 30, resetAt: '2026-12-11T17:00:00.000Z'}).getResponse()` `toEqual(readContractJson('browser-contract/quota-exceeded.json'))`; `apiError('ip_rate_limited', <câu F12>)` bằng F12; gọi hai tham số → thân đúng ba khoá như cũ
  - parser: F9 cắt ở mọi vị trí thành hai `push` → cùng chuỗi `step×4, delta×2, step, final` (dòng `: ping` không sinh sự kiện); `JSON.parse(final.data).retrieval.unitRefs` có 4 phần tử
  - stream: `browser stream matches the retrieval fixture` — fake ai server trả F9 → thân trình duyệt, sau khi thay `messageId`/`userMessageId` như test F6 hiện có (giá trị `"665f00000000000000000706"` / `"665f00000000000000000705"`), bằng từng byte F10
  - `schemas.spec.ts` (`describe('Message schema')`, model Mongoose thật `MessageM`): `keeps codeBlocksReviewed only when given` — `new MessageM({...legacyMessage(), checks: {citationsDropped: 0, codeBlocksReplaced: 0, codeBlocksReviewed: 1}}).toObject().checks.codeBlocksReviewed === 1`; `checks` không có khoá đó → `toObject().checks` không có khoá `codeBlocksReviewed`. Đây là test bắt thiếu `@Prop`: `fakeModel.insertMany` lưu nguyên object nên test stream dưới đây xanh cả khi schema chưa đổi
  - stream: `stores codeBlocksReviewed but not retrieval` — upstream F9 với `codeBlocksReviewed` sửa thành 1 → tin trợ lý lưu có `checks.codeBlocksReviewed == 1`, không có khoá `retrieval`; upstream F5 → tin lưu không có khoá `codeBlocksReviewed`
- [ ] **Step 2: Chạy `cd backend && npx jest src/common src/model src/modules/ai src/modules/chat` — Expected: FAIL**
- [ ] **Step 3: Chép fixture, thêm mã, tham số `extra`, kiểu và field schema**
- [ ] **Step 4: Chạy lại — Expected: PASS, test M1f cũ vẫn xanh với F5/F6.** Test hợp đồng ở `ai/tests/contract` có thể đỏ trong lúc hai lane kia chưa chép xong F9–F12: không thuộc lane này, M2g Task 1 kiểm
- [ ] **Step 5: Commit:** `git add -- backend/test/fixtures/ai-contract/answer-stream-retrieval.sse backend/test/fixtures/browser-contract/chat-stream-retrieval.sse backend/test/fixtures/browser-contract/quota-exceeded.json backend/test/fixtures/browser-contract/ip-rate-limited.json backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/src/modules/ai/ai-contract.ts backend/src/model/schemas/message.schema.ts backend/src/model/schemas/schemas.spec.ts backend/src/modules/ai/sse-parser.spec.ts backend/src/modules/chat/chat.stream.spec.ts && git commit -m "feat(backend): add the M2 contract codes, fields and fixtures" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/test/fixtures/ai-contract/answer-stream-retrieval.sse backend/test/fixtures/browser-contract/chat-stream-retrieval.sse backend/test/fixtures/browser-contract/quota-exceeded.json backend/test/fixtures/browser-contract/ip-rate-limited.json backend/src/common/api-error.ts backend/src/common/api-error.spec.ts backend/src/modules/ai/ai-contract.ts backend/src/model/schemas/message.schema.ts backend/src/model/schemas/schemas.spec.ts backend/src/modules/ai/sse-parser.spec.ts backend/src/modules/chat/chat.stream.spec.ts`

### Task 2: Cấu hình giới hạn, ngày Việt Nam, bộ đếm quota

**Files:**
- Create: `backend/src/config/chat-limits.ts`, `backend/src/config/chat-limits.spec.ts`, `backend/src/common/quota-day.ts`, `backend/src/common/quota-day.spec.ts`, `backend/src/model/schemas/chatQuota.schema.ts`, `backend/src/modules/chat/chat-quota.service.ts`, `backend/src/modules/chat/chat-quota.service.spec.ts`, `backend/src/modules/chat/chat-quota.mongo.spec.ts`
- Modify: `backend/test/helpers/fake-model.ts`, `backend/src/test-helpers/fake-model.spec.ts` (test của fake model nằm dưới `src/` vì jest có `rootDir: "src"`, như M1e)

**Interfaces:**
- Consumes: khuôn `resolveAiServiceConfig` (`backend/src/config/ai-service.ts`: gom tên biến hỏng, helper `int(name, fallback, min, max?)`, lỗi chỉ nêu tên biến) và cách cấp `{ provide: AI_SERVICE_CONFIG, useFactory: () => resolveAiServiceConfig() }` (`backend/src/modules/ai/ai.module.ts`); `Role`; `AuthUser {userId, role}` (`backend/src/modules/assignment/assignment-access.ts`); `apiError` (Task 1); `fakeModel` (đã lọc được `$lt`, `$gt`, cập nhật `$set`, `$inc`, `upsert`); `describeMongo`, `randomDbName`
- Produces (Task 3; M4, M6 dẫn tên):
  - `interface ChatLimitsConfig { dailyQuota: number; ipLimitPerMinute: number; exemptRoles: Role[] }`; `resolveChatLimitsConfig(env = process.env): ChatLimitsConfig` — `CHAT_DAILY_QUOTA` (30, nguyên ≥ 1), `CHAT_IP_LIMIT_PER_MINUTE` (60, nguyên ≥ 1), `CHAT_QUOTA_EXEMPT_ROLES` (`lecture,admin`; cách bởi dấu phẩy, bỏ khoảng trắng, phần tử thuộc `Role`; chuỗi rỗng sau `trim` = không ai được miễn; biến không đặt = mặc định); sai → `Error` liệt kê **tên** biến; `CHAT_LIMITS_CONFIG` (injection token)
  - `QUOTA_UTC_OFFSET_MINUTES = 420`; `quotaDay(now: Date): { day: string; resetAt: Date }`
  - `ChatQuota` (`@Schema({ collection: 'chatquotas' })`): `userId: Types.ObjectId` (bắt buộc), `day: string` (bắt buộc), `count: number` (mặc định 0), `createdAt: Date`; index `{userId: 1, day: 1}` unique, `{createdAt: 1}` `expireAfterSeconds: 259200`
  - `QUOTA_CLOCK` (injection token, `type Clock = () => Date`, mặc định `() => new Date()`); `interface QuotaTicket { userId: string; day: string }`
  - `ChatQuotaService.consume(user: AuthUser): Promise<QuotaTicket | null>` — miễn → `null`, không chạm DB; còn lại theo M2e-2; hết → ném `apiError('daily_quota_exceeded', \`Bạn đã dùng hết ${limit} câu hỏi của hôm nay. Lượt hỏi được làm mới lúc 00:00 giờ Việt Nam.\`, { limit, resetAt: resetAt.toISOString() })`
  - `ChatQuotaService.refund(ticket: QuotaTicket | null): Promise<void>` — `null` → không làm gì; `updateOne({userId, day, count: {$gt: 0}}, {$inc: {count: -1}})`; lỗi DB chỉ log `quota_refund_failed day=<day>`, không ném
  - `applyUpdate` của `fakeModel` hiện ném lỗi với toán tử lạ và nhánh upsert chèn `{...filter, ...(update.$set ?? update)}`; sửa để `fakeModel.updateOne` áp `$setOnInsert` khi `upsert` chèn bản ghi mới (bỏ qua khi đã có), giữ hành vi cũ với `$set`

- [ ] **Step 1: Viết test**
  - config: mặc định đúng; `CHAT_DAILY_QUOTA=0` và `CHAT_QUOTA_EXEMPT_ROLES=teacher` → message có cả hai tên biến, không có giá trị; `CHAT_QUOTA_EXEMPT_ROLES=" "` → `[]`; `"lecture, admin"` → `[Role.LECTURE, Role.ADMIN]`
  - `fake-model.spec.ts` thêm `applies $setOnInsert only when upsert inserts` — `updateOne({k: 1}, {$setOnInsert: {count: 0}}, {upsert: true})` trên model rỗng → một bản ghi `count 0`; gọi lại sau khi `count` đã là 5 → vẫn 5; test cũ của `$set`/`$inc` giữ nguyên
  - `quotaDay(new Date('2026-12-11T16:59:00Z'))` → `{day: '2026-12-11', resetAt: 2026-12-11T17:00:00.000Z}`; `17:01Z` → `day '2026-12-12'`, `resetAt 2026-12-12T17:00:00.000Z`; `2026-12-31T17:00:00Z` → `day '2027-01-01'`
  - service (`fakeModel`, clock giả, `dailyQuota: 2`): hai lần `consume` → ticket; lần ba → `HttpException` 429 có thân `{code: 'daily_quota_exceeded', limit: 2, resetAt}`; `refund` ticket đầu → lần kế tiếp qua; clock sang 17:01Z → qua với `day` mới; vai trò `lecture` → `null`, model không được gọi; `refund(null)` không gọi model; `updateOne` ném → `refund` không ném; bộ đếm không xuống dưới 0
  - `chat-quota.mongo.spec.ts` (`describeMongo`; **clock thật** `() => new Date()`, không dùng clock giả 2026-12-11: `createdAt` cũ hơn 3 ngày thì TTL monitor xoá bản ghi giữa test; `mongoose.createConnection(uri, { dbName: randomDbName() })`, drop database sau test): `syncIndexes()` tạo đủ hai index, TTL `expireAfterSeconds == 259200`; `dailyQuota: 3`, 20 `consume` song song (`Promise.allSettled`) → đúng 3 ticket, 17 lỗi 429, `count == 3` trong DB
- [ ] **Step 2: Chạy `npx jest src/config src/common/quota-day src/modules/chat/chat-quota src/test-helpers/fake-model` — Expected: FAIL**
- [ ] **Step 3: Viết config, `quotaDay`, schema, service; thêm `$setOnInsert` vào `fakeModel`**
- [ ] **Step 4: Chạy lại với `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1` — Expected: PASS**
- [ ] **Step 5: Commit:** `git add -- backend/src/config/chat-limits.ts backend/src/config/chat-limits.spec.ts backend/src/common/quota-day.ts backend/src/common/quota-day.spec.ts backend/src/model/schemas/chatQuota.schema.ts backend/src/modules/chat/chat-quota.service.ts backend/src/modules/chat/chat-quota.service.spec.ts backend/src/modules/chat/chat-quota.mongo.spec.ts backend/test/helpers/fake-model.ts backend/src/test-helpers/fake-model.spec.ts && git commit -m "feat(backend): count questions per student per Vietnam day" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/config/chat-limits.ts backend/src/config/chat-limits.spec.ts backend/src/common/quota-day.ts backend/src/common/quota-day.spec.ts backend/src/model/schemas/chatQuota.schema.ts backend/src/modules/chat/chat-quota.service.ts backend/src/modules/chat/chat-quota.service.spec.ts backend/src/modules/chat/chat-quota.mongo.spec.ts backend/test/helpers/fake-model.ts backend/src/test-helpers/fake-model.spec.ts`

### Task 3: Nối quota và giới hạn IP vào route stream

**Files:**
- Create: `backend/src/modules/chat/chat-ip-throttler.guard.ts`, `backend/src/modules/chat/chat.limits.spec.ts`
- Modify: `backend/src/modules/chat/chat-stream.service.ts`, `backend/src/modules/chat/chat.controller.ts`, `backend/src/modules/chat/chat.module.ts`, `backend/src/modules/chat/chat.stream.spec.ts`, `backend/src/modules/chat/chat.controller.spec.ts`, `backend/src/modules/chat/chat.sessions.spec.ts`, `backend/.env.example`, `backend/package.json`, `backend/package-lock.json`

**Interfaces:**
- Consumes: Task 1, 2; `ChatStreamService.ask(user, sessionId, question, requestId, sink)` (thứ tự hiện tại: 404 → `session_read_only` → `assignment_unavailable` → `llm_consent_required` → `session_busy` với `busy`/`lockKey` → `try { loadHistory; body; openUpstream; relay } finally { busy.delete }`), `relay(stream, sink, ctx)` (biến `aborted`, `outcome: Outcome`, dòng log kết thúc `ask requestId=… outcome=…`), `finish` (hiện trả `false` trong **hai** ca: lưu lỗi, và phiên đã bị xoá trong lúc trả lời) — `backend/src/modules/chat/chat-stream.service.ts`; route `@UseGuards(AuthJwtGuard) @Post('sessions/:id/messages/stream')` (`chat.controller.ts`); `configureApp(app, env)` (`backend/src/app.setup.ts`); `authCookie`, `listenLocal` (`backend/test/helpers/auth.ts`); `startFakeAiServer`
- Produces (M2f qua F11, F12; M2g E2E):
  - `ask` — thứ tự K13: sau `busy.add(lockKey)`, trong `try`: `ticket = await this.quota.consume(user)` (429 ném ra, `finally` nhả khoá) → lịch sử → `openUpstream`; mọi lỗi ném ra sau `consume` và trước `relay` → `await this.quota.refund(ticket)` rồi ném lại; `relay` nhận `ticket` trong `ctx`
  - `relay`: trong `finally`, **trước** `sink.end()` (để trình duyệt hỏi lại ngay không gặp 429 sai), khi `outcome === 'error' && !aborted` thì `await this.quota.refund(ctx.ticket)` (`refund` không ném nên `sink.end()` luôn chạy), **trừ** ca phiên bị xoá: `finish` đổi kiểu trả về từ `boolean` sang `'sent' | 'store_failed' | 'session_deleted'` (hai ca lỗi vẫn gửi `internal_error` như cũ), `session_deleted` không trả lượt; dòng log kết thúc thêm `quota=exempt|consumed|refunded`
  - `class ChatIpThrottlerGuard extends ThrottlerGuard` — ghi đè phương thức ném lỗi của bản đã cài (README dùng `throwThrottlingException(context, {limit, ttl, key, tracker, totalHits, timeToExpire, isBlocked, timeToBlockExpire})`; tên, chữ ký và đơn vị thời gian đọc ở `backend/node_modules/@nestjs/throttler/dist/` sau khi cài): đặt `Retry-After` = số giây còn lại làm tròn lên, ≥ 1, rồi ném `apiError('ip_rate_limited', 'Có quá nhiều yêu cầu từ mạng của bạn, hãy thử lại sau ít phút.')`
  - `ChatModule`: import `ThrottlerModule.forRootAsync({ useFactory: () => [{ name: 'chat-ip', ttl: 60_000, limit: resolveChatLimitsConfig().ipLimitPerMinute }] })` (dạng mảng hay `{throttlers}` theo d.ts đã cài), `MongooseModule.forFeature([{ name: ChatQuota.name, schema: ChatQuotaSchema }])`; provider `{ provide: CHAT_LIMITS_CONFIG, useFactory: () => resolveChatLimitsConfig() }`, `{ provide: QUOTA_CLOCK, useValue: () => new Date() }`, `ChatQuotaService`
  - Route: `@UseGuards(ChatIpThrottlerGuard, AuthJwtGuard) @Post('sessions/:id/messages/stream')`; route khác giữ nguyên
  - `.env.example` thêm `CHAT_DAILY_QUOTA=30`, `CHAT_IP_LIMIT_PER_MINUTE=60`, `CHAT_QUOTA_EXEMPT_ROLES=lecture,admin` (comment trong file này viết ASCII không dấu như các dòng có sẵn)

- [ ] **Step 1: `cd backend && npm install --save-exact @nestjs/throttler@6.8.0`; `git diff -- package.json` chỉ có đúng một dòng mới; đọc `dist/throttler.guard.d.ts`, `dist/throttler.guard.js`, `dist/throttler.module.d.ts` của bản đã cài; ghi tên phương thức ném lỗi, kiểu tham số `forRootAsync`, cách lấy tracker (`req.ip`?), header guard tự đặt và đơn vị `timeToExpire` vào comment đầu `chat-ip-throttler.guard.ts`**
- [ ] **Step 2: Cập nhật module test hiện có**: `chat.controller.spec.ts`, `chat.sessions.spec.ts` thêm `.overrideGuard(ChatIpThrottlerGuard).useValue({ canActivate: () => true })`; `chat.stream.spec.ts` import `ThrottlerModule.forRoot([{ name: 'chat-ip', ttl: 60_000, limit: 1000 }])`, cấp `{ provide: ChatQuotaService, useValue: { consume: async () => null, refund: jest.fn() } }`. Chạy `npx jest src/modules/chat` — Expected: FAIL chỉ vì `ChatIpThrottlerGuard`, `ChatQuotaService` chưa nối
- [ ] **Step 3: Viết `chat.limits.spec.ts`** (`listenLocal`, `configureApp(app, env)`, `ChatQuotaService` thật trên `fakeModel`, clock giả `2026-12-11T10:00:00Z`, fake ai server trả F5):
  - `returns the quota fixture when the day is used up` — `CHAT_DAILY_QUOTA` 30, DB sẵn `{day: '2026-12-11', count: 30}` → 429, `content-type` JSON, thân `toEqual(readContractJson('browser-contract/quota-exceeded.json'))`; ai server không nhận request; câu hỏi kế tiếp vào phiên đó không bị `session_busy`
  - `lecturers are exempt` — vai trò `lecture`, `count: 30` → 200 stream
  - `errors before the quota step do not consume` — phiên người khác (404), phiên cũ (409), thiếu đồng ý (409) → `count` không đổi
  - `refunds when ai-api is down` — ai tắt → 503, `count` như trước
  - `refunds on an upstream error event` — ai gửi `delta` rồi `error` → `count` như trước
  - `refunds when storing the answer fails` — `messageModel.insertMany` ném → sự kiện `internal_error`, `count` như trước
  - `keeps the count when the session is deleted while answering` — xoá phiên sau `delta` đầu (dựng như test có sẵn `deleting the session while it answers leaves no message of it behind` của `chat.stream.spec.ts`) → sự kiện `internal_error`, `count` tăng 1, log `quota=consumed`
  - `keeps the count when the student aborts` — huỷ sau `delta` đầu → `count` tăng 1
  - `limits requests per IP before checking auth` — module với `limit: 2` → request thứ 3 (kể cả không cookie) nhận 429, thân `toEqual` F12, header `retry-after` là số nguyên ≥ 1; `count` của sinh viên tăng đúng 2
  - `ignores spoofed X-Forwarded-For by default` — env không có `TRUST_PROXY_HOPS`, ba request với ba `X-Forwarded-For` khác nhau → request thứ 3 bị 429; `TRUST_PROXY_HOPS=1` → cả ba qua
  - `never forwards a browser modeOverride` — body trình duyệt thêm `modeOverride: "full_context"` → 200 (cả hai `ValidationPipe` không có `whitelist`/`forbidNonWhitelisted`), body ai server nhận có `modeOverride === null`
  - `other routes are not throttled` — 5 lần `GET /chat/get-chat-sessions` với `limit: 2` → đều 200
  - log (`Logger` spy): không dòng nào chứa câu hỏi, `userId` hay `127.0.0.1`; có `quota=refunded` ở ca ai gửi `error` giữa stream
- [ ] **Step 4: Chạy `npx jest src/modules/chat` — Expected: FAIL**
- [ ] **Step 5: Viết guard, sửa service, controller, module, `.env.example`**
- [ ] **Step 6: Verify toàn bộ (lệnh ở Global Constraints) — Expected: PASS**
- [ ] **Step 7: Commit:** `git add -- backend/src/modules/chat/chat-ip-throttler.guard.ts backend/src/modules/chat/chat.limits.spec.ts backend/src/modules/chat/chat-stream.service.ts backend/src/modules/chat/chat.controller.ts backend/src/modules/chat/chat.module.ts backend/src/modules/chat/chat.stream.spec.ts backend/src/modules/chat/chat.controller.spec.ts backend/src/modules/chat/chat.sessions.spec.ts backend/.env.example backend/package.json backend/package-lock.json && git commit -m "feat(backend): enforce a daily question quota and a per-IP limit on chat streaming" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- backend/src/modules/chat/chat-ip-throttler.guard.ts backend/src/modules/chat/chat.limits.spec.ts backend/src/modules/chat/chat-stream.service.ts backend/src/modules/chat/chat.controller.ts backend/src/modules/chat/chat.module.ts backend/src/modules/chat/chat.stream.spec.ts backend/src/modules/chat/chat.controller.spec.ts backend/src/modules/chat/chat.sessions.spec.ts backend/.env.example backend/package.json backend/package-lock.json`

---

## Self-review

- Spec dòng 386 (quota theo người dùng mỗi ngày, giới hạn theo IP ở NestJS): Task 2, 3. Dòng 103, 345 (quota ở `api`, trước `ai-api`): Task 3 (thứ tự K13). Dòng 645 (quota là cấu hình): Task 2. Dòng 484 (route mới có guard): không thêm route; route stream giữ `AuthJwtGuard` và kiểm chủ phiên.
- Hợp đồng: K12 (Task 1), K13 (Task 1 mã và thân, Task 3 thứ tự và trả lượt), K14 (Task 2), F9–F12 (Task 1). F5, F6 không đổi.
- Tên đúng code tại `0de465f` (2026-12-23): `ERROR_CODES` (13 mã), `apiError`, `ChatStreamService.ask`, `relay`, `finish`, `Outcome`, `AuthUser`, `Role`, `configureApp`, `resolveAiServiceConfig`, `describeMongo`, `randomDbName`, `fakeModel`. Tên M4, M6 dẫn: `quotaDay`, `chatquotas`, M2e-2, M2e-3.
