# M1h — Gỡ pipeline cũ khỏi `backend/`

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `backend/` không còn route, service, cấu hình hay dependency nào của pipeline RAG cũ (gọi LLM, embedding qua `test.py`, cache ngữ nghĩa, `Metadata`); mọi câu hỏi đi qua route stream của M1f.

**Architecture:** Chỉ xoá. Xoá theo hướng từ ngoài vào: route → method service không còn ai gọi → schema và đăng ký model → cấu hình và script → dependency npm. Mỗi bước có test chứng minh route cũ trả 404 và route còn lại vẫn chạy. Dữ liệu cũ trong MongoDB (collection `metadatas`, `cacheanswers`) để nguyên; không có migration.

**Tech Stack:** NestJS 10.4.20, Mongoose 8.18.2, jest 29.7, supertest 7.1.4.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 7.2 (dòng 248: `/chat/question` bị thay trong M1), 17 (hàng M1: "gỡ pipeline cũ"), 19 quyết định 14 (không chuyển dữ liệu cũ); [chỉ mục M1](2026-12-11-m1-index.md) K9.

## Global Constraints

- Lane `backend`, chạy sau M1f (xem [chỉ mục M1](2026-12-11-m1-index.md)). Chỉ sửa và xoá file dưới `backend/`. `test.py`, `deploy/embed/`, `deploy/mongo/search-indexes.js`, `CLAUDE.md` thuộc M1i. File plan trong `docs/superpowers/plans/` thuộc người điều phối: lane không sửa, tiến độ ghi ở ledger `.superpowers/sdd/<tên plan>/`. Không push, không đổi nhánh, không sửa `main`.
- **Review theo lane** (chỉ mục "Bước 0", mục 4): gói review tạo bằng pathspec `-- backend/` (`git log --oneline BASE..HEAD -- backend/`, `git diff --stat BASE..HEAD -- backend/`, `git diff -U10 BASE..HEAD -- backend/`); file ngoài `backend/` là ngoài phạm vi. Trước khi báo xong, implementer chạy `git status --porcelain -- backend/` và `git diff -- backend/`.
- Test cần MongoDB dùng `describeMongo` (`backend/test/helpers/mongo-test.ts`, M1e Task 2): thiếu `MONGODB_TEST_URI` → skip, `REQUIRE_MONGO_TESTS=1` → fail. MongoDB do người điều phối dựng; lane chỉ kiểm `docker compose -f deploy/compose.dev.yml ps mongo` báo `healthy`.
- **Commit** (luật chung của M1, [chỉ mục](2026-12-11-m1-index.md)): xoá file bằng `rm`, rồi mỗi bước Commit chạy `git add -- <mọi path sửa, thêm và xoá của task, kể cả package.json, package-lock.json> && git commit -m "<message conventional của bước>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- <cùng danh sách path>` (`git add -- <path đã xoá>` ghi nhận việc xoá). Không `git add -A`, `git add .`, `git rm`, không commit cả index. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá `index.lock`.
- **Docker qua Colima** (context `colima`): không cài Docker Desktop; chỉ dùng compose project `smartassign-dev`; không dừng, xoá, khởi động lại container của project khác; `docker compose … down` không bao giờ kèm `-v`; không `colima stop|start|delete`.
- **Lane:** `ai/`, `backend/`, `frontend/` chạy song song, mỗi lane tuần tự bên trong; file dùng chung thuộc M1i; hợp đồng giữa lane chỉ nằm ở chỉ mục M1 (K1–K10, F1–F8).
- Số dòng trong plan này đo tại commit `399d4c2` (đã gồm bản vá `courseId` `83a37d0`; lịch sử M0 đã viết lại, không dùng `backup/m0-before-scrub`); M1e/M1f có thể làm lệch dòng. Luôn định vị bằng tên decorator, tên method, tên import trước khi xoá.
- Tag `v1-baseline` giữ nguyên bản cũ để chạy lại A0 (chỉ mục I6); plan này không đụng tới tag.
- Không in giá trị `env.txt`, `.env*`; sửa `backend/.env.example` chỉ đụng tên biến.
- Verify: `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && npm test && npm run build`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| H1 | Xoá bốn route: `POST /chat/semantic-chunk` (`backend/src/modules/chat/chat.controller.ts:33`), `POST /chat/create` (`:69`), `POST /chat/question` (`:130`), `POST /chat/test-chunk` (`:252`) | Ba route nạp và hỏi của pipeline cũ; `/chat/create` dùng `generateTitleFromAI` (`backend/src/modules/chat/chat.service.ts:18`) và frontend không gọi (frontend chỉ gọi `get-chat-sessions`, `get-session-by-id`, `get-messages`, `deleteChatSession`: `frontend/src/services/chat.service.ts:16-38`); thay bằng `POST /chat/sessions` (M1f) |
| H2 | Giữ `GET get-chat-sessions`, `GET get-session-by-id/:id`, `GET get-messages/:id`, `DELETE deleteChatSession` và test của chúng | Frontend M1g vẫn dùng (K9) |
| H3 | Xoá `Metadata`, `CacheAnswer` khỏi code (schema, đăng ký model, inject) nhưng **không** drop collection | Spec quyết định 14 (dòng 589): không chuyển dữ liệu cũ; drop là thao tác dữ liệu không đảo ngược, để chủ repo tự làm nếu muốn (M1i ghi lệnh trong `deploy/README.md`) |
| H4 | `deleteFile` của môn học (`backend/src/modules/course/course.service.ts:117-127`) chỉ còn xoá `DocumentFile`; tài liệu có `assignmentId` vẫn bị từ chối như M1e E12 | `metaModel.deleteMany` (`:124`) là của pipeline cũ |
| H5 | Gỡ npm: `@google/genai`, `@google/generative-ai`, `groq-sdk`, `cohere-ai`, `langchain`, `pdf-parse` — mỗi gói chỉ gỡ khi `grep -rn "<tên gói>" backend/src backend/scripts backend/test` không còn kết quả | Tránh gỡ gói mà M1e/M1f lỡ dùng; `axios`, `@nestjs/axios`, `multer` vẫn dùng (`backend/src/modules/user/user.module.ts:5`, M1e) |
| H6 | Xoá `backend/src/config/llm-models.ts`, `llm-probe.ts`, hai file spec, `backend/scripts/probe-models.ts`, `backend/src/utils/generateTitle.ts` + spec, `backend/src/utils/utils.ts` (nếu grep không còn ai import) | Gọi model giờ ở `ai/` (`python -m app.llm_probe`, M1c); bản cũ còn ở tag `v1-baseline` cho runbook A0 |
| H8 | `getCourseWithFiles` (`backend/src/modules/course/course.service.ts:89-114`) đổi `$lookup` thành so `ObjectId` với `ObjectId`: `let: {id: '$_id'}`, `$match: {$expr: {$eq: ['$courseId', '$$id']}, assignmentId: {$exists: false}}` | Bản hiện tại so `$courseId` (ObjectId, `backend/src/model/schemas/document.schema.ts:6-7`) với `{$toString: '$_id'}` nên danh sách tài liệu ở trang môn học luôn rỗng (chưa kiểm chứng trên dữ liệu thật); sửa xong mà không lọc thì bản đề của M1e (có `assignmentId`) hiện ở trang môn học với nút xoá mà E12 từ chối |
| H7 | `backend/.env.example` bỏ `GEMINI_API_KEY`, `GROQ_API_KEY`, `GEMINI_MODEL_ANSWER`, `GEMINI_MODEL_LIGHT`, `GROQ_MODEL_LARGE`, `GROQ_MODEL_SMALL`, `API_EMBEDDINGS`, `API_HANDLE_FILE` (`backend/.env.example:7-14`) | NestJS không gọi LLM nữa (spec luật 1 mục 5.2) |

## Review Focus

1. Frontend cũ (bản trước M1g) hoặc script còn gọi `/chat/question` → 404 rõ ràng, không 500 → test ở Task 1.
2. Xoá method service mà route mới của M1f vẫn gọi → build vỡ hoặc 500 ở runtime → test ở Task 1 (toàn bộ `chat.stream.spec.ts` của M1f phải xanh sau khi xoá).
3. Xoá file môn học sau khi bỏ `Metadata` → vẫn xoá được, không lỗi inject; trang môn học liệt kê đúng tài liệu cũ và không liệt kê bản đề → test ở Task 2.
4. App khởi động không còn đòi biến môi trường LLM cũ, kể cả khi máy dev có `backend/.env` cũ → test ở Task 3 (dựng `AppModule` trong thư mục tạm rỗng, env không có `GEMINI_*`, `GROQ_*`, `API_*`).
5. Gỡ gói npm làm vỡ import ẩn (ví dụ script, test) → `npm run build` và `npx tsc --noEmit -p tsconfig.json` sạch, grep không còn tên gói → Task 3.

## Cấu trúc file

| Path | Thay đổi | Task |
|---|---|---|
| `backend/src/modules/chat/chat.controller.ts`, `chat.service.ts`, `chat.module.ts`, `chat.controller.spec.ts`, `chat.service.spec.ts`, `backend/src/model/dtos/chat/createChatSession.dto.ts`, `createQuestion.dto.ts` | Xoá route, method, DTO, test cũ | 1 |
| `backend/src/model/schemas/metadata.schema.ts`, `cacheAnswer.schema.ts`, `backend/src/model/dtos/metadata/metada.dto.ts`, `backend/src/modules/course/course.module.ts`, `course.service.ts`, test của course, `backend/src/modules/course/course-files.mongo.spec.ts` (mới) | Bỏ `Metadata`, `CacheAnswer`; sửa `getCourseWithFiles` (H8) | 2 |
| `backend/src/config/llm-*.ts`, `backend/scripts/probe-models.ts`, `backend/src/utils/*`, `backend/package.json`, `package-lock.json`, `backend/.env.example`, `backend/src/app.module.spec.ts` (mới) | Cấu hình, script, dependency | 3 |

---

### Task 1: Xoá route và method của pipeline cũ trong module chat

**Files:**
- Modify: `backend/src/modules/chat/chat.controller.ts`, `backend/src/modules/chat/chat.service.ts`, `backend/src/modules/chat/chat.module.ts` (bỏ `HttpModule` nếu không còn ai inject `HttpService` trong module chat), `backend/src/modules/chat/chat.controller.spec.ts`, `backend/src/modules/chat/chat.service.spec.ts`
- Delete: `backend/src/model/dtos/chat/createChatSession.dto.ts`, `backend/src/model/dtos/chat/createQuestion.dto.ts` (sau khi grep không còn import)

**Interfaces:**
- Consumes: route và service của M1f (`ChatStreamService`, `POST /chat/sessions`, `POST /chat/sessions/:id/messages/stream`) — không được đổi
- Produces: `ChatController` chỉ còn các route của H2 và M1f; `ChatService` chỉ còn method mà các route đó gọi

**Method của `ChatService` cần xem xét** (tên tại `backend/src/modules/chat/chat.service.ts`, commit `399d4c2`): `findVictim` (:57), `addCacheAnswer` (:66), `updateCacheHit` (:87), `checkCache` (:96), `checkSimilarQuestion` (:149), `getShortTermMess` (:227), `summaryLongTermMess` (:242), `create_many` (:318), `create_documentFile` (:330), `findOne` (:350), `create` (:354), `createChatSession` (:362), `queryVector` (:396), `queryKeyword` (:421), `combineChunks` (:453), `embeddings` (:480), `summaryContext` (:489), các method LLM từ `rewriteQuestion` (:572) tới `switchIntent` (:1145), hằng `courseFilter` (:35-36, chỉ ba truy vấn Atlas cũ dùng), cùng field `models`, `llmLogger`, `genAI`, `groq` (:52-55) và các import ở :8-9, :11-12, :17-18, :22-28. Xoá một method khi `grep -rn "\.<tên>(" backend/src backend/test` chỉ còn chính định nghĩa. Giữ `checkChatSessionOwner`, `deleteChatSession`, `getMessagesBySession`, `getChatSession`, `getChatSessionByID`, `saveChatSession`, `createMessage` nếu còn được gọi.

- [ ] **Step 1: Viết test (sửa `chat.controller.spec.ts`, `chat.service.spec.ts`)**: xoá các `describe` của `POST /chat/semantic-chunk` (:155), `POST /chat/test-chunk` (:180), `POST /chat/question` (:253) trong `chat.controller.spec.ts`, và `Atlas search filters by courseId` (:58), `configured LLM models` (:104), `classifyQuestion` (:236) trong `chat.service.spec.ts` (test của method bị xoá; bản vá `courseId` vẫn còn ở tag `v1-baseline` cho A0); thêm `describe('legacy routes are gone')` với `it.each(['/chat/question', '/chat/create', '/chat/semantic-chunk', '/chat/test-chunk'])` → `POST` có cookie hợp lệ trả 404; giữ nguyên test của H2
- [ ] **Step 2: `cd backend && npx jest src/modules/chat` — FAIL (bốn route còn trả khác 404)**
- [ ] **Step 3: Xoá bốn route, DTO, method không còn ai gọi, import thừa; xoá provider `HttpService` giả trong hai file spec nếu module không còn cần**
- [ ] **Step 4: Verify đầy đủ (`cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && npm test && npm run build`) — PASS; `grep -n "generateTitleFromAI\|GoogleGenerativeAI\|groq\|queryVector\|API_EMBEDDINGS" backend/src/modules/chat/*.ts` — không còn**
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/chat/chat.controller.ts backend/src/modules/chat/chat.service.ts backend/src/modules/chat/chat.module.ts backend/src/modules/chat/chat.controller.spec.ts backend/src/modules/chat/chat.service.spec.ts backend/src/model/dtos/chat/createChatSession.dto.ts backend/src/model/dtos/chat/createQuestion.dto.ts && git commit -m "refactor(backend): remove the legacy question and ingestion chat routes" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- backend/src/modules/chat/chat.controller.ts backend/src/modules/chat/chat.service.ts backend/src/modules/chat/chat.module.ts backend/src/modules/chat/chat.controller.spec.ts backend/src/modules/chat/chat.service.spec.ts backend/src/model/dtos/chat/createChatSession.dto.ts backend/src/model/dtos/chat/createQuestion.dto.ts` (DTO nào grep còn import thì giữ lại và bỏ khỏi cả hai danh sách) — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 2: Bỏ `Metadata` và `CacheAnswer`

**Files:**
- Modify: `backend/src/modules/chat/chat.module.ts` (:6, :17-18, :25, :35), `backend/src/modules/course/course.module.ts` (:10, :24), `backend/src/modules/course/course.service.ts` (:11, :25-26, :89-114 `getCourseWithFiles` theo H8, :124), `backend/src/modules/course/course.controller.spec.ts` (:12 import `Metadata`), `backend/src/modules/course/course.service.spec.ts` (:18 danh sách model có `Metadata`)
- Create: `backend/src/modules/course/course-files.mongo.spec.ts` (MongoDB thật qua `describeMongo`, vì `fakeModel` không chạy `aggregate`/`$lookup`)
- Delete: `backend/src/model/schemas/metadata.schema.ts`, `backend/src/model/schemas/cacheAnswer.schema.ts`, `backend/src/model/dtos/metadata/metada.dto.ts` (sau khi grep không còn import)

**Interfaces:**
- Produces: `CourseService.deleteFile(id: string): Promise<boolean>` giữ chữ ký, chỉ xoá `DocumentFile` (H4); `CourseService.getCourseWithFiles()` giữ hình trả về (`fileList`, `totalFiles`), chỉ đổi điều kiện nối (H8)

- [ ] **Step 1: Viết test**: trong `course.controller.spec.ts` (theo khuôn `fakeModel` của repo): `DELETE /course/file?id=<file không có assignmentId>` → 200 và bản ghi mất; module test dựng **không** đăng ký `Metadata`/`CacheAnswer` → app khởi động được. Trong `course-files.mongo.spec.ts` (`describeMongo`, database `randomDbName()`, drop sau test; `Test.createTestingModule` với `MongooseModule.forRoot(uri, {dbName})` và các model thật của `CourseModule`): seed môn A, B; `DocumentFile` của A không `assignmentId` (`courseId` là ObjectId), một `DocumentFile` của A có `assignmentId`, một của B → `getCourseWithFiles()`: môn A có `totalFiles == 1` và `fileList[0]._id` là file thứ nhất; môn B có `totalFiles == 1`
- [ ] **Step 2: Chạy `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest src/modules/course` — FAIL (thiếu provider `MetadataModel`; `totalFiles == 0` do so ObjectId với chuỗi)**
- [ ] **Step 3: Xoá đăng ký, inject, dòng `metaModel.deleteMany`, hai schema, DTO; sửa `$lookup` theo H8**
- [ ] **Step 4: Verify đầy đủ (`cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && npm test && npm run build`, rồi chạy lại lệnh Step 2) — PASS; `grep -rn "Metadata\|CacheAnswer\|metaModel" backend/src backend/test` — không còn**
- [ ] **Step 5: Commit**: `git add -- backend/src/modules/chat/chat.module.ts backend/src/modules/course/course.module.ts backend/src/modules/course/course.service.ts backend/src/modules/course/course.controller.spec.ts backend/src/modules/course/course.service.spec.ts backend/src/modules/course/course-files.mongo.spec.ts backend/src/model/schemas/metadata.schema.ts backend/src/model/schemas/cacheAnswer.schema.ts backend/src/model/dtos/metadata/metada.dto.ts && git commit -m "refactor(backend): drop the metadata and semantic cache models" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- backend/src/modules/chat/chat.module.ts backend/src/modules/course/course.module.ts backend/src/modules/course/course.service.ts backend/src/modules/course/course.controller.spec.ts backend/src/modules/course/course.service.spec.ts backend/src/modules/course/course-files.mongo.spec.ts backend/src/model/schemas/metadata.schema.ts backend/src/model/schemas/cacheAnswer.schema.ts backend/src/model/dtos/metadata/metada.dto.ts` — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

### Task 3: Cấu hình, script và dependency của LLM cũ

**Files:**
- Delete: `backend/src/config/llm-models.ts`, `backend/src/config/llm-models.spec.ts`, `backend/src/config/llm-probe.ts`, `backend/src/config/llm-probe.spec.ts`, `backend/scripts/probe-models.ts`, `backend/src/utils/generateTitle.ts`, `backend/src/utils/generateTitle.spec.ts`, `backend/src/utils/utils.ts` (mỗi file chỉ xoá khi grep import không còn)
- Modify: `backend/package.json`, `backend/package-lock.json`, `backend/.env.example`
- Create: `backend/src/app.module.spec.ts`

**Interfaces:**
- Consumes: `resolveAiServiceConfig` (M1e Task 1) — các biến bắt buộc còn lại là `MONGODB_URI`, `JWT_SECRET`, `AI_SERVICE_TOKEN`, `USER_REF_SECRET` cùng các biến mail hiện có; `describeMongo`, `randomDbName` (M1e Task 2)

- [ ] **Step 1: Viết `app.module.spec.ts`** trong `describeMongo` (thiếu `MONGODB_TEST_URI` → skip; CI đặt `REQUIRE_MONGO_TESTS=1` nên không bao giờ skip lặng lẽ, M1i Task 4):
  - `beforeEach`: lưu `const savedEnv = process.env` và `const savedCwd = process.cwd()`; tạo thư mục tạm rỗng bằng `fs.mkdtempSync(path.join(os.tmpdir(), 'appmod-'))` rồi `process.chdir(tmp)` — `ConfigModule.forRoot({isGlobal: true})` (`backend/src/app.module.ts:15`) đọc `.env` tại `resolve(process.cwd(), '.env')` (`backend/node_modules/@nestjs/config/dist/config.module.js:73-75`), nên không chdir thì `backend/.env` của máy dev bị nạp và test vô nghĩa; `process.env = { NODE_ENV: 'test', <mỗi tên biến của .env.example mới>: <giá trị giả sinh trong test> }` với `MONGODB_URI` = `MONGODB_TEST_URI` + database `randomDbName()`, `AI_SERVICE_TOKEN`, `USER_REF_SECRET` = `randomBytes(32).toString('hex')`
  - test: nạp `AppModule` **sau** khi chdir, bằng `jest.isolateModules(() => { AppModule = require('./app.module').AppModule })` (decorator `@Module` gọi `ConfigModule.forRoot` lúc import); `const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()` không ném; `await moduleRef.close()` (đóng kết nối Mongoose); env không có biến nào của H7 mà vẫn compile
  - test thứ hai: đọc `backend/.env.example` bằng đường dẫn tuyệt đối `path.join(__dirname, '..', '.env.example')` → không có dòng nào bắt đầu bằng tên biến của H7
  - `afterEach`: `process.chdir(savedCwd)`, `process.env = savedEnv`, xoá thư mục tạm, drop database
- [ ] **Step 2: Chạy `cd backend && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npx jest app.module --detectOpenHandles` — FAIL (`.env.example` còn biến cũ)**
- [ ] **Step 3: Xoá file của H6; sửa `.env.example`; hỏi chủ repo (mạng) rồi `npm uninstall` các gói của H5 đã qua grep**
- [ ] **Step 4: Verify đầy đủ — chạy lại lệnh Step 2 → PASS, không có cảnh báo "Jest has detected the following … open handle" và jest tự thoát; `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && npm test && npm run build` — PASS; `grep -rn "@google/genai\|@google/generative-ai\|groq-sdk\|cohere-ai\|langchain\|pdf-parse" backend/src backend/scripts backend/test backend/package.json` — không còn; `npm ls --depth=0` không báo thiếu gói**
- [ ] **Step 5: Commit**: `git add -- backend/src/config/llm-models.ts backend/src/config/llm-models.spec.ts backend/src/config/llm-probe.ts backend/src/config/llm-probe.spec.ts backend/scripts/probe-models.ts backend/src/utils/generateTitle.ts backend/src/utils/generateTitle.spec.ts backend/src/utils/utils.ts backend/package.json backend/package-lock.json backend/.env.example backend/src/app.module.spec.ts && git commit -m "chore(backend): remove legacy LLM config, scripts and dependencies" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- backend/src/config/llm-models.ts backend/src/config/llm-models.spec.ts backend/src/config/llm-probe.ts backend/src/config/llm-probe.spec.ts backend/scripts/probe-models.ts backend/src/utils/generateTitle.ts backend/src/utils/generateTitle.spec.ts backend/src/utils/utils.ts backend/package.json backend/package-lock.json backend/.env.example backend/src/app.module.spec.ts` (file nào grep còn import thì giữ lại và bỏ khỏi cả hai danh sách) — gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần

---

## Self-review

- Spec 7.2 dòng 248: `/chat/question` bị thay trong M1 (Task 1; route mới ở M1f, giao diện mới ở M1g, cùng một lần đưa về `main` theo chỉ mục I8). Spec 17 hàng M1 "gỡ pipeline cũ": route (Task 1), model (Task 2), cấu hình và dependency (Task 3); `test.py` và `deploy/embed/` ở M1i.
- Spec 5.2 luật 1: NestJS không gọi LLM — sau Task 3 không còn SDK LLM nào trong `backend/package.json`.
- Spec quyết định 14: không migration, không drop collection (H3).
- Hợp đồng K9: các route còn lại giữ nguyên hình response; test cũ của chúng vẫn chạy.
- Job CI `integration` và việc gỡ service `embed` thuộc M1i (J1, J8), không thuộc plan này (chỉ mục M6 N4 ghi nhầm là M1h).
- Review vòng 2: `app.module.spec.ts` chạy trong thư mục tạm rỗng, nạp `AppModule` sau khi chdir, đóng module, kiểm không có open handle; test Mongo dùng `describeMongo` nên CI không skip lặng lẽ; `getCourseWithFiles` so ObjectId và loại bản đề (H8); số dòng đo tại `399d4c2`.
