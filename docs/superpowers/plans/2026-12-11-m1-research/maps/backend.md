# Bản đồ backend NestJS cho người lập kế hoạch M1

Phạm vi: đọc từ working tree của `worktree-m0-foundation` (có thay đổi M0 chưa commit ở `chat.service.ts`, `generateTitle.ts`, `src/config/`). Số dòng là của working tree lúc đọc (2026-12-11). Mọi path tính từ `backend/` trừ khi ghi `frontend/`, `docs/`. Không đọc `.env*`; `.env.example` chỉ lấy tên biến.
Phiên bản đã cài (đọc từ `node_modules/<pkg>/package.json`): @nestjs/common 10.4.20, @nestjs/platform-express 10.4.20, @nestjs/mongoose 11.0.3, @nestjs/config 4.0.2, @nestjs/jwt 11.0.1, mongoose 8.18.2, mongodb 6.18.0, multer 2.1.1, @nestjs/axios 4.0.1, jest 29.7.0, supertest 7.1.4.
Quy ước ghi chú: "(chưa kiểm chứng)" = chưa đọc nguồn nào trong lần chạy này; những chỗ đó cần spike khi viết kế hoạch.

## 1. Bố cục module và guard

`src/app.module.ts:13-32`: `ConfigModule.forRoot({isGlobal:true})` (:15), `MongooseModule.forRootAsync` đọc `MONGODB_URI` qua `ConfigService` (:16-22), import `AuthModule, ChatModule, CourseModule, FileModule, UserModule` (:23-27); `EmailService` khai báo ở root (:30) và ở `AuthModule` (`auth.module.ts:42`). `strategies/` và `guards/` không phải module, chỉ là thư mục chứa provider.

| Module | Controller (prefix) | Ghi chú |
|---|---|---|
| auth `src/modules/auth/` | `auth` (`auth.controller.ts:18`): signup, login, refresh, profile, logout, change-password, forgot-password, reset-password (:22-115) | `JwtStrategy` là provider của `AuthModule` (`auth.module.ts:42`); `PassportModule.register({defaultStrategy:'jwt'})` (:22) |
| user `src/modules/user/` | `user` (`user.controller.ts:9`): GET `/allUser`, POST/PATCH/DELETE `/`, tất cả `@Roles(Role.ADMIN)` (:13-40) | |
| course `src/modules/course/` | `course` (`course.controller.ts:21`) | xem dưới |
| file `src/modules/file/` | `file` (`file.controller.ts:19`): 5 route CRUD, tất cả `@Roles(Role.ADMIN)` (:23-56) | `file.service.ts:5-26` toàn bộ là stub trả chuỗi "This action ...": **không phải** đường tải lên |
| chat `src/modules/chat/` | `chat` (`chat.controller.ts:28`) | `chat.module.ts:21-40` import `HttpModule` + 5 model (Metadata, ChatSession, DocumentFile, Message, CacheAnswer) |
| email `src/modules/email/email.service.ts` | không có controller | nodemailer; cấu hình đọc `process.env` ở `email.service.ts:9-16`; lỗi gửi mail chỉ `console.error` (:35) |
| strategies `src/modules/strategies/jwt.strategy.ts` | n/a | xem dưới |
| guards `src/modules/guards/jwt.guard.ts` | n/a | `AuthJwtGuard extends AuthGuard('jwt')`, ném 401 "Access token is invalid or expired" (:5-11) |
| common `src/common/` | n/a | `Roles` decorator (`decorators/roles.decorator.ts:4-5`), `RolesGuard` (`guards/roles.guard.ts:7-22`) |

### Cơ chế guard hiện tại
- JWT lấy từ cookie `accessToken`, không đọc header: `jwt.strategy.ts:12-17`. `ignoreExpiration:false` (:18); `secretOrKey` dùng `getOrThrow('JWT_SECRET')` (:20) nên thiếu biến thì app dừng lúc khởi động. `validate()` trả `req.user = {userId, role, name, email}` (:25-31). Cookie đặt lúc login: `httpOnly`, `secure` khi `NODE_ENV==='production'`, `sameSite:'strict'` (`auth.controller.ts:35-47`).
- Quy ước gắn guard: mỗi route `@UseGuards(AuthJwtGuard, RolesGuard)` + `@Roles(...)` (ví dụ `course.controller.ts:25-27`); route chỉ cần đăng nhập thì `@UseGuards(AuthJwtGuard)` (`chat.controller.ts:68`). `RolesGuard` không có `@Roles` thì cho qua (`roles.guard.ts:16`) và đọc `user.role` mà không kiểm tra `user` tồn tại (:18-20), nên luôn phải đứng sau `AuthJwtGuard`.
- Enum vai trò: `Role.USER='user'`, `ADMIN='admin'`, `LECTURE='lecture'` (`src/model/schemas/user.schema.ts:10-14`). Giảng viên là `lecture` (không có chữ r); dùng `Role.LECTURE`.
- Các commit sửa P0 (`git log 17c935c^..346f506`, 8 commit):
  - `17c935c` auth + ownership cho chat/course: `ChatService.checkChatSessionOwner` (`chat.service.ts:255-265`: `isObjectIdOrHexString` rồi `chatSessionModel.exists({_id, userId})`, sai thì 404, không phân biệt "không tồn tại" và "của người khác"); gọi ở `chat.controller.ts:103,118,134,268`; `CourseService.findBySessionId(sessionId, userId)` (`course.service.ts:52-60`); `findOne` kiểm ObjectId (`course.service.ts:41-49`); `jwt.strategy.ts` đổi sang `getOrThrow`.
  - `7c2772e` CORS origin và port từ env (`main.ts:10,17`).
  - `161fea0` signup chỉ nhận field tự khai, role để schema đặt mặc định (`auth.service.ts:50-61`).
  - `bf4e9d5` bỏ log token, bỏ tài khoản mail dựng sẵn (`email.service.ts:9-16`).
  - `5abaa3e` 503/404 thay cho câu trả lời giả và 500: `LLM_UNAVAILABLE_MESSAGE` (`chat.service.ts:30-31`), `ServiceUnavailableException` ở `callLLM` (:1092-1129), `switchIntent` (:1138-1177), `classifyQuestion` (:787-791); controller giữ `HttpException` (`chat.controller.ts:217-223`); `file.controller.ts` thêm `@Roles(Role.ADMIN)` cho cả 5 route.
  - `9e9ecf2` frontend gửi upload kèm cookie (`frontend/src/services/course.service.ts:17-20`), xoá trang chatbot cũ.
  - `52e5701` sửa `start:prod` (`package.json:13`) thành `node dist/src/main`. `346f506` eslint sạch (chỉ định dạng).
- **Chưa có** (M1 phải thêm): kiểm tra "giảng viên của bài tập lớn này". `Course` không có liên kết giảng viên; `POST /chat/semantic-chunk` chỉ kiểm vai trò admin/lecture (`chat.controller.ts:32-35`), không kiểm sở hữu môn; `DELETE /course/file` cũng vậy (`course.controller.ts:46-61`); `GET /course/getCourseWithFiles` trả mọi môn (:38-44).
- Thứ tự route trong `course.controller.ts`: `@Get(':id')` (:63-67) khai báo trước `@Get('/sessions/:sessionId')` (:69-73). Hai route khác độ sâu nên không đè nhau; cẩn thận khi thêm route con dưới `course/`.

## 2. Mongoose schema (`src/model/schemas/`) và tên collection

Không schema nào đặt `collection:` tường minh (đã grep `@Schema(`), nên tên collection do Mongoose suy ra từ tên class. Tôi chạy `mongoose/lib/helpers/pluralize.js` của bản cài (8.18.2) trên từng tên; kết quả ở cột cuối. Tên thật trong database Atlas **chưa kiểm chứng** (không đọc DB); thiết kế mục 6 yêu cầu người lập kế hoạch đọc từ database. Bằng chứng gián tiếp: `course.service.ts:94` hard-code `from: 'documentfiles'`, khớp tên suy ra.

| Class (file) | Field | Option | Collection suy ra |
|---|---|---|---|
| `User` (`user.schema.ts:16-53`) | name, username (unique, lowercase, trim), password, gender (`male/female/other`), email (unique, lowercase), phoneNumber?, avatarUrl?, dateOfBirth?, role (default `user`), isActive (true), isEmailVerified (false); index unique `{email,username}` (:53) | timestamps | `users` |
| `RefreshToken` (`refreshToken.schema.ts:4-16`) | userId (ObjectId), token (unique), expiresAt | `versionKey:false`, timestamps | `refreshtokens` |
| `ResetToken` (`resetToken.schema.ts:4-16`) | userId, token (unique), expiresAt | như trên | `resettokens` |
| `Course` (`course.schema.ts:6-15`) | name, id (mã môn, chuỗi) | timestamps | `courses` |
| `DocumentFile` (`document.schema.ts:4-29`) | courseId (`mongoose.Types.ObjectId`, ref Course), filename, url (default ''), mimetype, size, userId (ref User) | timestamps | `documentfiles` |
| `ChatSession` (`chatSession.schema.ts:6-25`) | courseId (ref Course), userId (ref User), title, summaryContext (default ''); khối `documentId` và hook `pre('findOneAndDelete')` bị comment (:20-41) | timestamps | `chatsessions` |
| `Message` (`message.schema.ts:7-29`) | sessionId (ref ChatSession), type (`user/assistant/system`), content, contextContent (''), summary ('') | timestamps | `messages` |
| `Metadata` (`metadata.schema.ts:6-30`) | courseId, fileId (ref DocumentFile), chunks (số thứ tự), embedding number[], text, metadata Map<string,string> | không timestamps | `metadatas` |
| `CacheAnswer` (`cacheAnswer.schema.ts:6-30`) | courseId, question, answer, summary, embedding, hit (0), lastHitAt | timestamps | `cacheanswers` |

Điểm lệch cần người lập kế hoạch tự kiểm:
- `DocumentFile.courseId` và `Metadata.courseId` khai kiểu `mongoose.Types.ObjectId` (không phải `mongoose.Schema.Types.ObjectId` như `Message.sessionId` ở `message.schema.ts:10`), nhưng `getCourseWithFiles` so `$courseId` với `$toString: '$_id'` tức giả định chuỗi (`course.service.ts:94-101`), và `$vectorSearch` lọc `courseId: courseId` bằng chuỗi (`chat.service.ts:395-397`). Kiểu thực lưu trong DB: chưa kiểm chứng. Xác minh trước khi viết `$lookup` hay filter mới theo `assignmentId`.
- `ChatSession.courseId` được populate `{path:'courseId', model:'Course', select:'name'}` (`chat.service.ts:370-374,383`): frontend nhận `courseId` là object `{_id,name}` ở danh sách phiên. Thêm `assignmentId` phải giữ nguyên hình dạng này.
- Index Atlas đang dùng: `vector_index`, `full_text_search` trên `metadatas` (`chat.service.ts:395-400,420`), `vector_cache` trên `cacheanswers` (:99). Không có file định nghĩa index trong `backend/`; M0 Task 5 sẽ thêm `deploy/mongo/search-indexes.js` (`docs/superpowers/plans/2026-12-11-m0-foundation.md:261-282`).

DTO (`src/model/dtos/`): `CreateChatSessionDto {firstMessage, courseId}` (`chat/createChatSession.dto.ts:3-11`), `CreateQuestionDto {question, chatSessionID?, courseId}` (`chat/createQuestion.dto.ts:3-15`), `CreateCourseDto {name,id}`, `UpdateCourseDto {name?,id?,description?}` (`course/updateCourse.dto.ts:3-15`; `description` không có trong schema `Course`), `CreateFileDto` rỗng (`file/create-file.dto.ts:1`). `ValidationPipe` bật toàn cục không `whitelist` (`main.ts:14`); `signUp` và nhiều route user nhận `any` (`auth.controller.ts:23`, `user.controller.ts:24,31,38`).

## 3. Đường tải tài liệu hiện tại (từ đầu đến cuối)

1. Frontend `frontend/src/components/dashboard/course/FormAddFile.tsx`: chỉ nhận `.md` (`accept=".md"` :226, kiểm đuôi :231-233, hướng dẫn :167, giới hạn 10 MB :236). Gọi `uploadFile` (`frontend/src/services/course.service.ts:12-22`) tới `POST /chat/semantic-chunk`, multipart với `file`, `userID` (backend bỏ qua), `courseId`; header `Content-Type: multipart/form-data` ghi đè mặc định JSON (:19).
2. `ChatController.semanticChunk` (`chat.controller.ts:32-66`): `@UseGuards(AuthJwtGuard, RolesGuard)`, `@Roles(ADMIN, LECTURE)`, `@UseInterceptors(FileInterceptor('file'))` không option (:35), nên multer bộ nhớ, không `limits` (multer README: `fileSize` mặc định `Infinity`, `node_modules/multer/README.md:280`, bản 2.1.1). Không kiểm loại file, cỡ file, hay `courseId` có tồn tại.
3. `chatService.create_documentFile` (`chat.service.ts:325-343`) tạo `DocumentFile {courseId, filename, url:'', mimetype, size, userId}` **trước** khi xử lý (`chat.controller.ts:42-49`); bước sau lỗi thì bản ghi bị bỏ lại (đúng điều design mục 8.1 nêu).
4. `axios.post(process.env.API_HANDLE_FILE, form)` với `form-data` (`chat.controller.ts:50-57`): gọi `POST /handle_file` của `test.py:17-22` (giải mã UTF-8 toàn file `test.py:19-20`, tách theo header Markdown + `RecursiveCharacterTextSplitter` 1000/200, embed từng chunk bằng `paraphrase-multilingual-MiniLM-L12-v2`, `test.py:13,29-46`). Không timeout, không retry, không `try/catch` riêng quanh lời gọi. `form-data` được import trực tiếp (`chat.controller.ts:19`) nhưng **không có trong `package.json`** (chỉ có gián tiếp trong `node_modules`). Mất khi bỏ luồng cũ; nếu giữ thì phải khai báo dependency.
5. Ghi kết quả: `response.data.map(item => ({...item, courseId, fileId}))` (:58-62) rồi `chatService.create_many` = `metadataModel.insertMany` (`chat.service.ts:313-323`). Mỗi chunk thành một `Metadata {courseId, fileId, chunks, embedding, text, metadata}`.
6. `API_EMBEDDINGS` (`chat.service.ts:473-480`): `httpService.post(url, {texts})` rồi `response.data.embeddings`; dùng ở `getContext` (:795), `addCacheAnswer` (:72), `checkCache` (:94).
7. Xoá: `DELETE /course/file?id=` gọi `CourseService.deleteFile`, xoá `DocumentFile` và `Metadata` có `fileId` (`course.service.ts:117-127`); `CourseService.remove` chặn xoá môn còn file (:68-72) rồi xoá course, session, message (:79-83), không xoá `CacheAnswer`.
8. Bản ghi tạo ra: 1 `DocumentFile` + N `Metadata`. Không GridFS, không lưu file gốc (`url` luôn rỗng).
9. Giới hạn body: `json`/`urlencoded` 50 MB toàn cục (`main.ts:15-16`); design mục 12.1 yêu cầu hạ xuống.

Test hiện có của đường này: `chat.controller.spec.ts:151-175` (401, 403, lấy `userId` từ token), `mockAxiosPost` (:38-41, :101-103).

## 4. Luồng chat hiện tại

`POST /chat/question` (`chat.controller.ts:129-224`), JWT bắt buộc, body `CreateQuestionDto`:
1. Có `chatSessionID` thì `checkChatSessionOwner` (:133-138); không thì `createChatSession(question, courseId, userId)` (:139-147) gọi `generateTitleFromAI` (`chat.service.ts:362`, `src/utils/generateTitle.ts:7-27`; lỗi trả 'New Chat', log `console.error`) rồi `create` (`chat.service.ts:349-355`). Không kiểm `courseId` tồn tại.
2. `getShortTermMess` (`chat.service.ts:222-235`): 10 tin gần nhất, user dùng `contextContent`, bot dùng `summary`. Nếu có thì `rewriteQuestion` (:565): Groq `groqLarge`, dự phòng Gemini light, retry 503.
3. `classifyQuestion` (:672) trả `{intent: GENERAL|INFORMATION|PROBLEM_SOLVING, level: EASY|MEDIUM|HARD}`; hỏng thì 503 (:787-791).
4. Intent không phải `PROBLEM_SOLVING` thì `checkCache` (:91-142): `$vectorSearch` `vector_cache` ngưỡng 0.8, xoá nếu `DocumentFile` của môn mới hơn `lastHitAt`, rồi `checkSimilarQuestion` (:144-220) bằng Gemini light. Trúng thì `updateCacheHit` (:82-89).
5. Không trúng: `summaryLongTermMess` (:237-253, tin 11-20, tóm tắt nếu > 1000 ký tự, tính lại mỗi câu) rồi `switchIntent` (:1138-1177): `general` (:809), `information` (:836, `getContext` k=12), `problem_solving` EASY k=8 / MEDIUM k=16, `reasoning` HARD (:868, Gemini function-calling, tham số `courseId` do model điền). Mọi nhánh trả `{answer, summary}`; `callLLM` (:1092) dùng Gemini `geminiAnswer` + JSON schema.
6. `getContext` (:795-802): embed + `queryKeyword` (`$search` `full_text_search`, :416) + `queryVector` (:391-414) + `combineChunks` RRF k=60 (:446-471).
7. Ghi cache nếu không phải PROBLEM_SOLVING (`chat.controller.ts:190-197`; `addCacheAnswer` tối đa 30/môn, `chat.service.ts:61-80`), ghi 2 `Message` (user: `content`+`contextContent`; assistant: `content`+`summary`) (:199-211). Trả `{message:'success', answer, chatSessionID}` (:212-216). Lỗi không phải `HttpException` thì 500 (:217-223).

Route khác trong `chat.controller.ts`: `POST /create` (:68-84), `GET /get-chat-sessions` (:86-95), `GET /get-session-by-id/:chatSessionID` (:97-113), `GET /get-messages/:chatSessionID` (:115-127), `POST /test-chunk` ADMIN (:251-263, gọi `getVector`), `DELETE /deleteChatSession` body `{chatSessionID}` (:265-283; xoá session + message, `chat.service.ts:267-277`).
Cạm bẫy: `getMessagesBySession(sessionId, start, end)` dùng `skip(start).limit(end)` nên `end` thật ra là limit (`chat.service.ts:295-311`).

Logging ở luồng này là `console.log/warn/error` rải rác (ví dụ `chat.controller.ts:160-161,187-188`, `chat.service.ts:123,137`); chỉ lời gọi LLM có log có cấu trúc qua `Logger('LLM')` + `logLlmCall` (`chat.service.ts:48`, `src/config/llm-models.ts:60-69`).

### Route mà frontend gọi (grep `frontend/src/services`)
| Route | Nơi gọi |
|---|---|
| `POST /auth/signup`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`; `GET /auth/profile` | `frontend/src/services/auth.service.ts:8,12,16,20,24,28,32` |
| `GET /course` | `course.service.ts:4` |
| `GET /course/getCourseWithFiles` | `course.service.ts:8` |
| `POST /chat/semantic-chunk` | `course.service.ts:18` |
| `DELETE /course/file?id=` | `course.service.ts:25` |
| `POST /course`, `PATCH /course/:id`, `DELETE /course/:id` | `course.service.ts:30,35,39` |
| `POST http://localhost:3001/chat/question` (URL tuyệt đối cứng, không qua baseURL) | `frontend/src/services/chat.service.ts:9` |
| `GET /chat/get-chat-sessions`, `GET /chat/get-session-by-id/:id`, `GET /chat/get-messages/:id`, `DELETE /chat/deleteChatSession` (body) | `chat.service.ts:18,24,30,36` |
| `GET /user/allUser`, `POST/PATCH/DELETE /user` | `frontend/src/services/user.service.ts:4,17,31,35` |

Không có nơi gọi trong `frontend/src/services`: `POST /chat/create`, `GET /course/:id`, `GET /course/sessions/:sessionId`, `POST /chat/test-chunk`, mọi route `/file`. Client axios: `frontend/src/config/axios.config.ts:5` (baseURL `NEXT_PUBLIC_API_BASE_URL` hoặc `http://localhost:3001`). `ChatWithAI` được import ở `frontend/src/app/(user)/chat/page.tsx:474` và `chat/[id]/page.tsx:501` (cả hai file còn khối lớn code bị comment).

## 5. Mẫu test

- Jest: cấu hình trong `package.json:79-97`: `rootDir:"src"`, `testRegex:".*\\.spec\\.ts$"`, `moduleNameMapper {"^src/(.*)$":"<rootDir>/$1"}`, `ts-jest`, `testEnvironment:"node"`. Spec nằm cạnh file (`*.spec.ts`); `test/` nằm ngoài `rootDir` nên spec import helper bằng đường tương đối `'../../../test/helpers/...'`. e2e: `test/jest-e2e.json` + `test/app.e2e-spec.ts` (boot `AppModule` thật, cần Mongo; không nằm trong `npm test`). `tsconfig.json`: `strictNullChecks:false`, `noImplicitAny:false`, `paths {"*":["./*"]}` (cho phép import `src/...`).
- `test/helpers/fake-model.ts`: `fakeModel(docs)` (:56-122) giả Model Mongoose trong bộ nhớ: `find/findOne/findById/exists/findByIdAndUpdate/updateOne(upsert)/findByIdAndDelete/deleteMany/create/aggregate(trả [])/insertMany`, và constructor `new Model(data).save()`. Toán tử lọc hỗ trợ `$gt,$gte,$ne,$in` (:41-49); toán tử khác ném `fakeModel: unsupported operator` (:48). ObjectId sai định dạng trả `CastError` giống Mongoose (:19-30). `query()` (:6-16) chuỗi được `sort/skip/limit/populate/select` nhưng **không áp dụng** sort/skip/limit (:12): test thứ tự/phân trang không kiểm được bằng helper này. Không có `findOneAndUpdate`, `countDocuments`, `lean`, `$set/$push` ở `findByIdAndUpdate` (chỉ `Object.assign`). M1 phải mở rộng helper khi viết service `Assignment`.
- `test/helpers/auth.ts`: `TEST_JWT_SECRET` (:4), `authCookie({userId, role})` ký JWT bằng `jsonwebtoken` với `sub, role, name, email` (:7-17), trả `accessToken=<jwt>`.
- Controller spec boot app thật: `Test.createTestingModule({imports:[ConfigModule.forRoot({ignoreEnvFile:true})], controllers:[X], providers:[Service, JwtStrategy, {provide:getModelToken(Model.name), useValue: fakeModel(...)}]})`, `app.createNestApplication()`, `app.use(cookieParser())`, `app.useGlobalPipes(new ValidationPipe())`, `process.env.JWT_SECRET = TEST_JWT_SECRET` trong `beforeEach`; gọi bằng `supertest` `.set('Cookie', authCookie(user))`. Ví dụ: `chat.controller.spec.ts:64-145`, `course.controller.spec.ts:22-50`, `file.controller.spec.ts:13-37` (dùng `describe.each` cho 401/403/200). Boundary ngoài mock bằng `jest.mock` ở đầu file: `groq-sdk` (:23), `@google/generative-ai` (:32), `axios` (:38-41); `HttpService` thay bằng `{post: () => of({...})}` (:112-117). Mock `console.*` (:87-89), `mockRestore` ở `afterEach` (:146 trở đi).
- M0 đã thêm spec cho cấu hình: `src/config/llm-models.spec.ts`, `src/config/llm-probe.spec.ts`, `src/utils/generateTitle.spec.ts` (mock `@google/genai` bằng `jest.mock`, :4-12).
- Chưa có mẫu test SSE. Với supertest 7.1.4 stream cần `.buffer(true).parse(...)` hoặc server nghe cổng thật (chưa kiểm chứng; spike khi viết test M1).
- Verify (CLAUDE.md): `npx eslint "{src,apps,libs,test}/**/*.ts"` (`.eslintrc.js` bật prettier, `no-explicit-any` tắt), `npm test`, `npm run build`.

## 6. Đọc cấu hình và logging

- Hai kiểu đọc cấu hình cùng tồn tại: (a) `ConfigService` chỉ ở `app.module.ts:16-22`, `jwt.strategy.ts:20`, `auth.module.ts:30-37` (`JWT_SECRET`, `JWT_EXPIRES_IN`); (b) `process.env` trực tiếp ở mọi chỗ còn lại: `main.ts:10,17`, `auth.controller.ts:37-70` (`NODE_ENV`), `auth.service.ts:167` (`FRONTEND_URL`), `email.service.ts:9-16` (`SMTP_HOST, SMTP_PORT, MAIL_USER, MAIL_PASS, NODE_ENV`), `chat.service.ts:49-50` (`GEMINI_API_KEY`, `GROQ_API_KEY`, khởi tạo field), `:474` (`API_EMBEDDINGS`), `chat.controller.ts:55` (`API_HANDLE_FILE`), `generateTitle.ts:8` (`GEMINI_API_KEY`).
- Mẫu M0 cho cấu hình có mặc định: hàm thuần nhận `env = process.env` làm tham số để test được (`src/config/llm-models.ts:31-40`, tên env ở :24-29). Cấu hình AI service mới nên theo mẫu này (`resolveX(env)` + spec), không thêm cách đọc thứ ba.
- Tên biến trong `backend/.env.example` (chỉ tên): NODE_ENV, PORT, FRONTEND_URL, MONGODB_URI, JWT_SECRET, JWT_EXPIRES_IN, GEMINI_API_KEY, GROQ_API_KEY, GEMINI_MODEL_ANSWER, GEMINI_MODEL_LIGHT, GROQ_MODEL_LARGE, GROQ_MODEL_SMALL, API_EMBEDDINGS, API_HANDLE_FILE, SMTP_HOST, SMTP_PORT, MAIL_USER, MAIL_PASS.
- Logging: chủ yếu `console.*`; chỉ `Logger('LLM')` của NestJS ở `chat.service.ts:48` và `generateTitle.ts:5`. Không có JSON log, không `requestId`, không interceptor/middleware log. Mẫu wrap lỗi kèm context: `ServiceUnavailableException(msg, {cause})` (`chat.service.ts:550-552`).

## 7. Việc phải đổi cho M1 (design mục 6, 7.2, 8, 8.1, 9; `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md`)

Nguyên tắc: mọi thay đổi trên model cũ là **thêm field tuỳ chọn** (design dòng 166); route cũ `POST /chat/question` bị thay trong cùng mốc M1 cùng lúc frontend chuyển; phiên cũ chỉ có `courseId` vẫn xem được, không hỏi tiếp (design dòng 248). Phạm vi M1 (design dòng 546): `ai/` nạp tài liệu 4 định dạng + `full_context` có trích dẫn + stream chặn khối code; `Assignment` + phiên bản đề; NestJS proxy stream; chat frontend streaming + bảng trích dẫn; gỡ pipeline cũ và `test.py`. Ngoài M1 (đừng làm): `Escalation`, `FaqEntry`, `Criterion`, `TestGroup`, `Submission`, `Assessment`, `/escalations`, `/reports`, `DELETE /me/data`, chế độ `retrieval`.

### 7.1 Schema (mục 6.1)
| File | Thay đổi tối thiểu |
|---|---|
| mới `src/model/schemas/assignment.schema.ts` | `Assignment` theo mục 6.1. M1 chỉ ghi/đọc `courseId, semester, index, title, lecturerIds, protectedIdentifiers, currentSpecId, status`; các field còn lại (`compileCommand, submitFiles, rules, outcomes, outcomeThreshold`) khai tuỳ chọn để khỏi migrate sau. Collection suy ra: `assignments`. |
| `document.schema.ts:4-29` | Thêm tuỳ chọn: `assignmentId, kind(spec/starter/other), format(pdf/docx/md/txt), version, language, storageId, ingestStatus, ingestError, ingestWarnings[], changeSummary`. Giữ `courseId, url, mimetype, size, userId` (bản ghi cũ vẫn hợp lệ). `mimetype`/`size` đang `required` (:15-19), bản mới vẫn điền được từ multer. |
| `chatSession.schema.ts:6-25` | Thêm `assignmentId` (tuỳ chọn, ref Assignment) và `summarizedUntil` (tuỳ chọn). Giữ `courseId` **required** (:8) để phiên cũ hợp lệ; phiên mới điền `courseId` lấy từ `Assignment.courseId` (giữ `populate courseId` ở `chat.service.ts:370-383` chạy được). `summaryContext` đã có (:17-18). |
| `message.schema.ts:7-29` | Thêm tuỳ chọn: `status, citations[], mode, traceId, usage, feedback{rating,reason}`. `citations[]` phần tử `{documentId, version, ref, page, section, quote, kind}` (design dòng 187). Field hiện là `type` (không phải `role`); AI service dùng `role` trong `history` (design dòng 225) nên controller phải ánh xạ `type` sang `role`. |
| `course.schema.ts` | `outcomes` (design dòng 169) không có tính năng M1 nào dùng; không đổi trong M1 trừ khi người lập kế hoạch kéo về. |
| `metadata.schema.ts`, `cacheAnswer.schema.ts` | Không đổi schema; ngừng đọc/ghi (design dòng 199) và gỡ đăng ký khỏi module khi xoá luồng cũ (7.4). Không drop collection trong code; xoá 3 index cũ chỉ sau khi đo baseline (design dòng 201). |
| `app.module.ts:23-27` | Thêm `AssignmentModule` vào `imports`. |

### 7.2 API công khai (mục 7.2), nhóm route M1
Chỉ nhóm liên quan M1: `POST /chat/sessions/:id/messages/stream` (SSE; chủ phiên), `/assignments` đọc và ghi, `/assignments/:id/spec-versions` (giảng viên của bài, admin). `POST /messages/:id/feedback` và `/escalate` đề xuất để M2/M3.
| File | Thay đổi tối thiểu |
|---|---|
| mới `src/modules/assignment/assignment.{module,controller,service}.ts` (+spec) | `GET /assignments` (lọc `courseId`), `GET /assignments/:id`: `AuthJwtGuard`. `POST /assignments`, `PATCH /assignments/:id`: `@Roles(LECTURE, ADMIN)`; `POST /assignments/:id/spec-versions`: thêm kiểm tra "`req.user.userId ∈ assignment.lecturerIds` hoặc admin". Cần helper quan hệ mới (hiện chưa có), ví dụ `assertLecturerOf(assignmentId, user)` trong `AssignmentService` theo mẫu `checkChatSessionOwner` (`chat.service.ts:255-265`: ObjectId hợp lệ, 404 không phân biệt "không có" và "không phải của bạn"). `POST /assignments` cần quyết định ai thành `lecturerIds` ban đầu (người tạo). |
| `chat.controller.ts`, `chat.service.ts` | Thêm `POST /chat/sessions/:id/messages/stream`: `AuthJwtGuard`; `checkChatSessionOwner` (đã có, `chat.service.ts:255`); từ session lấy `assignmentId` (phiên không có `assignmentId` trả 409 "phiên cũ chỉ xem"); đọc `Assignment` lấy `currentSpecId`, `protectedIdentifiers`; dựng request `answers/stream` (design dòng 217-229) với `history` từ các tin sau `summarizedUntil`; mở SSE tới `ai-api`, chuyển tiếp `step|delta|final|error` về trình duyệt; sau `final` lưu 2 `Message` (user + assistant kèm `status, citations, mode, traceId, usage`); sau `memory` lưu `summaryContext` + `summarizedUntil`. `suggestedTitle` trong `final` thay `generateTitleFromAI`. Cách phát SSE: Nest 10.4.20 có `@Sse` (`node_modules/@nestjs/common/decorators/http/sse.decorator.d.ts`) nhưng route này là POST; `@Sse` có chạy với POST hay không và hành vi `@Res()` + `res.write`: chưa kiểm chứng, spike. Client ngắt kết nối (`req.on('close')`) phải huỷ request ra `ai-api`. |
| `chat.controller.ts:129-224` (`POST /question`) | **Gỡ** trong M1 cùng lúc frontend chuyển. Cùng với `semanticChunk` (:32-66), `testChunk` (:251-263), `create_many`, `create_documentFile`. |
| `chat.service.ts` | Giữ: `checkChatSessionOwner`, `createMessage` (mở rộng nhận `status, citations, mode, traceId, usage`), `getMessagesBySession`, `getChatSession`, `getChatSessionByID`, `deleteChatSession`. Gỡ: toàn bộ lời gọi LLM/embedding/cache (`:47-50,52-220,237-253,391-1177`), `generateTitle.ts`, và dependency `@google/generative-ai, @google/genai, groq-sdk, cohere-ai, langchain, pdf-parse` (design dòng 129). `src/utils/utils.ts` (`readPDF`, `splitText`) chỉ còn dùng cho luồng chết; `grep` trước khi xoá. M0 đang sửa `chat.service.ts` (working tree M), nên M1 bắt đầu từ commit đã gộp M0. |
| DTO mới | `src/model/dtos/chat/streamMessage.dto.ts` (`{question}` có giới hạn độ dài), `src/model/dtos/assignment/*.dto.ts` (create/update). `createChatSession.dto.ts` đổi `courseId` thành `assignmentId`. |
| mới `src/modules/ai/ai-client.service.ts` | Boundary HTTP duy nhất tới `ai-api`: `Authorization: Bearer <token dịch vụ>` + `X-Request-Id` + timeout (design dòng 207-209). Dùng `HttpService` của `@nestjs/axios` 4.0.1 (đã là dependency; `chat.module.ts:23`) cho `POST /v1/ingestions`, `DELETE /v1/documents/{id}`, `GET /v1/jobs/{id}`; SSE dùng `responseType:'stream'` của axios (chưa kiểm chứng, spike). Env mới (tên chưa tồn tại, người lập kế hoạch chốt): URL và token dịch vụ của `ai-api`, đọc theo mẫu `resolveX(env)` của `src/config/llm-models.ts:31-40`. Test mock tại `AiClientService`, không mock axios từng route. |
| `main.ts:15-16` | Hạ giới hạn `json`/`urlencoded` 50 MB về mặc định (design dòng 464); file lớn đi qua multer có `limits` riêng. |

### 7.3 Nạp tài liệu (mục 8 và 8.1)
| File | Thay đổi tối thiểu |
|---|---|
| route tải lên trong `assignment.controller.ts` | `POST /assignments/:id/spec-versions`: `FileInterceptor('file', {limits:{fileSize}})` (multer 2.1.1 `limits.fileSize`, `node_modules/multer/README.md:280`; kiểu `limits` ở `node_modules/@nestjs/platform-express/multer/interfaces/multer-options.interface.d.ts:14`); quá cỡ thì 413 (map `MulterError` `LIMIT_FILE_SIZE` sang `PayloadTooLargeException`: chưa kiểm chứng, spike), sai định dạng thì 415 (`UnsupportedMediaTypeException`), **không tạo `DocumentFile`** khi từ chối. Kiểm định dạng: đuôi thuộc {pdf, docx, md, txt} **và** nội dung khớp: `%PDF-` với PDF, chữ ký zip `PK\x03\x04` với DOCX, giải mã UTF-8 chặt với MD/TXT (design dòng 305). Làm thành hàm thuần có spec riêng (ví dụ `src/utils/detect-format.ts`). Cỡ mặc định 10 MB theo bản cũ (`FormAddFile.tsx:236`), cấu hình qua env. |
| lưu file (GridFS) | Design dòng 149, 265. `mongodb` 6.18.0 export `GridFSBucket` (`node_modules/mongodb/lib/index.js:31`) và `mongoose.mongo.GridFSBucket` truy cập được (đã chạy thử). Lấy kết nối bằng `@InjectConnection()` của `@nestjs/mongoose` 11.0.3 (chưa kiểm chứng). Đặt sau lớp mỏng `FileStorageService` (boundary DB): `put(buffer,name) → storageId`, `get(storageId)`; `DocumentFile.storageId` giữ id. |
| tạo `DocumentFile` và gọi ingest | Sau khi kiểm hợp lệ và lưu GridFS: tạo `DocumentFile {assignmentId, courseId (từ Assignment), kind:'spec', format, version (tăng theo assignment), language, storageId, ingestStatus:'queued', filename, mimetype, size, userId}` rồi `POST /v1/ingestions` kèm `documentId`, `format`, `storageId`, `assignmentId`, `courseId`, `version` (design dòng 266, 311). Gọi lỗi thì `ingestStatus='failed'` + `ingestError` (không để `queued` treo); AI idempotent theo `documentId` nên gọi lại an toàn. |
| lấy trạng thái ingest | `GET /assignments/:id/spec-versions`: với bản `queued|running`, hỏi `GET /v1/jobs/{jobId}` rồi lưu `ingestStatus/ingestError/ingestWarnings`, số token (pull, không cron: design dòng 244). Cần lưu `jobId` trên `DocumentFile`: field `ingestJobId` là **đề xuất ngoài bảng 6.1**, người lập kế hoạch xác nhận với chủ đồ án. |
| xác nhận bản đề | `POST .../confirm`: giảng viên xác nhận gợi ý (`protectedIdentifiers`, v.v.) ghi vào `Assignment` và đặt `currentSpecId`; chỉ khi ingest xong. So khác biệt phiên bản (mục 8 bước 4) là mục cắt được (design dòng 555); M1 cần bản đầu và bản mới thay thế. |
| xoá | `CourseService.deleteFile` (`course.service.ts:117-127`) hiện xoá `Metadata`; thêm gọi `DELETE /v1/documents/{id}` và xoá GridFS. Route `DELETE /course/file` (`course.controller.ts:46-61`) thêm kiểm giảng viên của bài, hoặc chuyển dưới `/assignments/...`. |
| `chat.controller.ts:32-66` và `test.py` | Gỡ (design dòng 546). Frontend: `FormAddFile.tsx:162-189,226-248` nhận 4 đuôi, bỏ hướng dẫn Markdown; `course.service.ts:12-22` đổi route. |
| `course.service.ts:89-115` (`getCourseWithFiles`) | Trả file theo `assignmentId`; xác nhận kiểu `courseId` thực lưu (mục 2) trước khi sửa `$lookup`. |

### 7.4 Hỏi đáp (mục 9) và dọn luồng cũ
- AI service lo prompt, chế độ, trích dẫn, chặn code (design mục 9); NestJS chỉ kiểm quyền, ghép request, chuyển stream, lưu. `policy.maxCodeLines` chưa có field trong `Assignment` (mục 6.1): hằng số cấu hình ở M1, đưa vào `Assignment` sau (người lập kế hoạch chốt).
- `userRef` (mã giả danh, design dòng 225, 12.2): `User` không có field này. Tối thiểu: băm có muối của `userId` (muối từ env) tại `AiClientService`; không gửi `req.user.name/email`.
- Quota/giới hạn IP ở NestJS (design dòng 365): `package.json` chưa có `@nestjs/throttler`. Nếu làm ở M1 cần dependency mới (kiểm phiên bản); nhiều khả năng để M2.
- Gỡ: `Metadata` + `CacheAnswer` khỏi `chat.module.ts:24-36` và `course.module.ts:23-25` (`metaModel` ở `course.service.ts:25-26`); test liên quan (`chat.controller.spec.ts:20-45,94-110`, các `describe` :151-400, `chat.service.spec.ts`) viết lại thành test cho route stream với `AiClientService` giả. Không xoá collection/index Atlas cũ trong code.
- Frontend đổi cùng lúc (người lập kế hoạch frontend lập, ghi ở đây để biết hợp đồng): `chat.service.ts:9` (URL cứng `http://localhost:3001`), `chat/page.tsx:474`, `chat/[id]/page.tsx:501`, bộ chọn môn đổi sang bộ chọn bài tập lớn (`GET /assignments`), hiển thị `status`, `citations`, `mode`. Phát stream POST ở trình duyệt: `fetch` với `credentials:'include'` (chưa kiểm chứng).

### 7.5 Thứ tự đề xuất và rủi ro
1. Schema (thêm field tuỳ chọn) + `AssignmentModule` + helper quan hệ giảng viên: không phụ thuộc `ai/`, test bằng `fakeModel` (mở rộng helper).
2. Hàm kiểm tra định dạng/cỡ (thuần) + route tải lên + GridFS + `AiClientService`: hợp đồng `POST /v1/ingestions` cố định ở design mục 7.1.
3. Route stream + lưu tin + `memory`: cần hợp đồng SSE từ `ai/` (design dòng 231); test bằng AI service giả (server http cục bộ) để không phụ thuộc Python.
4. Gỡ luồng cũ cùng commit chuyển frontend; verify: `backend/` `npx eslint "{src,apps,libs,test}/**/*.ts"`, `npm test`, `npm run build`; `frontend/` `npx tsc --noEmit`, `npm run build`.

Rủi ro đã thấy: (a) kiểu thực của `courseId` ở `documentfiles`/`metadatas` chưa rõ (mục 2); (b) `getMessagesBySession` đặt tên tham số gây hiểu nhầm (mục 4), dùng sai cho `history` sau `summarizedUntil` sẽ cắt nhầm; (c) `fakeModel` không áp dụng `sort/limit` nên test lịch sử có thể xanh giả; (d) vai trò viết `lecture`; (e) `form-data` import mà không khai báo trong `package.json`; (f) tên collection là suy ra, chưa đọc từ DB; (g) `ValidationPipe` không `whitelist` (`main.ts:14`) nên DTO mới không tự loại field thừa.
