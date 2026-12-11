# Spike lane `backend` (M1e, M1f, M1h): chạy thật thư viện NestJS

Ngày chạy: 2026-12-11. Người chạy: subagent lane backend. Kế hoạch đọc ở trạng thái lúc 10:37–10:38 (đang được sửa song song; số dòng plan có thể lệch, định vị theo tên task/quyết định).

## Phiên bản đã dùng

- Node **v26.4.0** (darwin arm64), npm 11.18.0. **Node 22 (CI, `.github/workflows/ci.yml:25`) không chạy được** trên máy này (xem B33).
- Thư viện: `npm ci --ignore-scripts` từ bản sao `backend/package.json` + `backend/package-lock.json` vào scratch `<scratch>/spikes/backend`; phiên bản trùng từng gói với `backend/node_modules` (đã so):
  `@nestjs/common|core|platform-express|testing` 10.4.20, `@nestjs/mongoose` 11.0.3 (peer `@nestjs/common ^10 || ^11`, `mongoose ^7 || ^8`), `@nestjs/axios` 4.0.1, `axios` 1.12.2, `mongoose` 8.18.2, `mongodb` 6.18.0, `bson` 6.10.4, `express` 4.21.2, `supertest` 7.1.4 (`superagent` 10.2.3), `jest` 29.7.0, `ts-jest` 29.4.2, `typescript` 5.9.2, `class-validator` 0.14.2, `class-transformer` 0.5.1, `file-type` 20.4.1 (gián tiếp qua `@nestjs/common`).
- **multer thực sự chạy trong `FileInterceptor` là 2.0.2** (bản lồng `backend/node_modules/@nestjs/platform-express/node_modules/multer`, ghim cứng ở `backend/node_modules/@nestjs/platform-express/package.json:24`), busboy 1.6.0. Bản `multer` 2.1.1 ở gốc `node_modules` không được Nest dùng (xem B25).
- MongoDB: `mongodb/mongodb-atlas-local:8.0.4`, service `mongo` của compose project `smartassign-dev` (đã `up -d --wait mongo`, không dừng). Database `spike_backend`, đã drop cuối buổi (kiểm `listDatabases`: không còn).
- Sinh file mẫu: Python 3.14.7 (không có `uv` hay `python3.12`) venv riêng trong scratch với python-docx 1.2.0, reportlab 5.1.3, openpyxl 3.1.5; DOCX thứ hai bằng `textutil` của macOS. Nội dung tổng hợp, không có dữ liệu sinh viên.
- Fixture F5/F6 chép từng byte từ khối code trong `index.md` (mục K6, K9) bằng `gen/extract-contract.js`.
- Mã spike: `<scratch>/spikes/backend/spikes/*.spec.ts`. Lệnh: `npx jest --config jest.config.js` → **7 suite, 71 test pass**.

Tổng: **ĐÚNG 24 · SAI 9 · KHÔNG KIỂM ĐƯỢC 1**.

---

## A. Proxy SSE (M1f)

### B1. Route POST + `@Res()` + `flushHeaders()` + `res.write` không gom chữ
- Vị trí: m1f F3; Task 3 Produces (route `@Res()`), test `forwards the first delta before final`.
- Plan giả định: tự đặt header, `res.flushHeaders()`, mỗi sự kiện `event: X\ndata: JSON\n\n`; `delta` tới trình duyệt trước `final`.
- Đã chạy (`spikes/sse-proxy.spec.ts`): upstream giả gửi `step`, `delta`, chờ 500 ms, `final`; client là `fetch` của Node đọc `getReader()` từng chunk.
  ```ts
  res.status(200); res.setHeader('Content-Type','text/event-stream; charset=utf-8'); /* Cache-Control, Connection, X-Accel-Buffering */ res.flushHeaders();
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  ```
- Kết quả: `delta` tới 0–1 ms sau header, `final` 501–505 ms (3 chunk riêng) với cả upstream axios lẫn fetch.
- Kết luận: **ĐÚNG**.

### B2. `@Sse()` có dùng được cho POST không
- Vị trí: maps/backend.md:143 "(chưa kiểm chứng, spike)"; m1f chọn `@Res()` (Task 3).
- Đã chạy: `@Post('sse-post') @Sse()`, `@Sse('sse-order2') @Post()`, handler async ném `HttpException`, client huỷ giữa chừng.
- Kết quả:
  - `@Sse` đặt cứng `GET` (`backend/node_modules/@nestjs/common/decorators/http/sse.decorator.js:15`); chỉ chạy POST khi `@Post` đứng **trên** `@Sse` (ngược lại POST → 404, GET → 200).
  - Byte phát ra: `"\nevent: delta\nid: 1\ndata: {...}\n\n..."` — dòng trống đầu (`backend/node_modules/@nestjs/core/router/sse-stream.js:54`) và `id:` tự tăng (`:72`), `Cache-Control: private, no-cache, no-store, must-revalidate, max-age=0, no-transform` → không thể khớp F6 từng byte.
  - Client huỷ: Observable **không** bị unsubscribe (20 tick vẫn chạy tới `complete`), vì Nest nghe `request.on('close')` (`backend/node_modules/@nestjs/core/router/router-response-controller.js:79`) mà với POST sự kiện đó đã bắn trước handler (B6).
  - Ném `HttpException` trước khi trả Observable → 409 JSON đúng thân.
- Kết luận: **ĐÚNG** (lựa chọn `@Res()` của plan là đúng; `@Sse` không dùng được cho route này).

### B3. Upstream đọc bằng axios `responseType: 'stream'` qua `HttpService.axiosRef`
- Vị trí: m1f Architecture (dòng 7), Task 1 `streamAnswer`; maps/backend.md:147, maps/tech.md:198.
- Đã chạy: `this.http.axiosRef.post(url, body, { responseType: 'stream', signal: ac.signal, validateStatus: () => true })`, `for await (const chunk of r.data)`.
- Kết quả: chunk tới ngay khi upstream ghi (B1); `HttpModule` + `HttpService` của `@nestjs/axios` 4.0.1 dựng được trong `Test.createTestingModule`.
- Kết luận: **ĐÚNG** (kèm điều kiện giải mã ở B5 và timeout ở B10).

### B4. Phương án `fetch` toàn cục
- Vị trí: maps/tech.md:199 "(chưa kiểm chứng)".
- Đã chạy: `fetch(url, {method:'POST', body, headers, signal})`, `for await (const s of r.body.pipeThrough(new TextDecoderStream()))`.
- Kết quả: cũng không gom chữ; huỷ tới upstream nhanh hơn axios (3–5 ms so với 26–32 ms); lỗi kết nối là `TypeError('fetch failed')` với `cause.code === 'ECONNREFUSED'`; huỷ giữa stream ném `AbortError`.
- Kết luận: **ĐÚNG** (dùng được; plan chọn axios cũng được).

### B5. `SseParser.push(chunk: string)` và ký tự UTF-8 bị cắt giữa hai chunk
- Vị trí: m1f Task 1 Produces (`push(chunk: string)`) và Step 1 ("cắt ở mọi vị trí thành hai `push`" — cắt trên chuỗi, không trên byte).
- Plan giả định ngầm: chunk tới đã là chuỗi đúng.
- Đã chạy: upstream gửi `"Tiếng Việt"` cắt giữa 3 byte của `ệ`; nhánh A `chunk.toString()` từng chunk, nhánh B `r.data.setEncoding('utf8')`.
- Kết quả: A → `"Tiếng Vi���t"`; B → đúng. Với F5 cắt mỗi 7 byte, chỉ nhánh có bộ giải mã stream mới cho đúng F6.
- Kết luận: **SAI (thiếu)** — phải giải mã stream trước parser: axios `r.data.setEncoding('utf8')` (hoặc `StringDecoder`), fetch `TextDecoderStream`/`TextDecoder#decode(v, {stream: true})`; thêm test cắt **byte** F5 (vd. 7 byte) qua HTTP.

### B6. Phát hiện trình duyệt ngắt: `req.on('close')` hay `res.on('close')`
- Vị trí: maps/tech.md:198, maps/backend.md:143 ("`req.on('close')` (hoặc `res.on('close')`)"); m1f `SseSink.onClose`, F6; m1f Task 1 Files (`fake-ai-server` "thấy được sự kiện `close` của request").
- Đã chạy: trong handler POST ghi `req.readableEnded/destroyed`, gắn `req.on('close')`, `res.on('close')`; client `AbortController.abort()` sau `delta` đầu. Thêm `gen/req-close.js` với `http.createServer` trần.
- Kết quả: lúc handler chạy `req.destroyed === true`, `req.readableEnded === true`; `req.on('close')` gắn trong handler **không bao giờ bắn**. Với server trần: `req close` bắn 2 ms sau khi đọc xong body (trước khi client huỷ 300 ms), `res close` bắn 7 ms sau khi client huỷ với `writableFinished=false`. Khi stream kết thúc bình thường `res close` cũng bắn nhưng `writableFinished=true`.
- Kết luận: **SAI** — dùng `res.on('close', () => { if (!res.writableFinished) abort(); })`, cả trong `SseSink` lẫn `fake-ai-server` (server giả phải nghe `res` của nó, không phải `req`).

### B7. Huỷ upstream bằng `AbortController`
- Vị trí: m1f F6, Task 1 (`abort()` → server thấy `close`), Task 3 `client abort before final cancels upstream`.
- Đã chạy: như B6, upstream giả đo `res.on('close')` + `!writableFinished`.
- Kết quả: upstream thấy ngắt sau 26–32 ms (axios) / 3–5 ms (fetch). Vòng `for await` ném `CanceledError` (`code 'ERR_CANCELED'`) với axios, `AbortError` với fetch. Ghi tiếp vào `res` đã đóng: `res.write` trả `false`, callback nhận `ERR_STREAM_DESTROYED`, không có sự kiện `error`, không crash.
- Kết luận: **ĐÚNG**.

### B8. Idle timeout tự làm
- Vị trí: m1f F10, Task 1 (`streamIdleTimeoutMs = 200` → `idle_timeout` < 1 s, server thấy đóng).
- Đã chạy: `setTimeout(() => { idle = true; ac.abort(); }, idleMs)` đặt lại sau mỗi chunk; upstream gửi 1 `delta` rồi im 2 s.
- Kết quả: kết thúc sau 204–208 ms, client nhận `delta` rồi `error {code: 'upstream_timeout'}`, upstream thấy ngắt. Lỗi vòng lặp như B7, phân biệt bằng cờ `idle`.
- Kết luận: **ĐÚNG**.

### B9. Upstream trả khác 2xx với `validateStatus: () => true`
- Vị trí: m1f Task 1 (`đọc tối đa 4 KB thân để lấy code`), F2 (502 `upstream_rejected`).
- Đã chạy: upstream 422 `{"code":"mode_not_supported"}`; đọc `r.data` tới 4 KB, `r.data.destroy()`, ném `HttpException({statusCode:502, code:'upstream_rejected', ...})` trước khi mở SSE.
- Kết quả: trình duyệt nhận 502 `application/json` đúng thân; với fetch đọc `await r.json()`.
- Kết luận: **ĐÚNG**.

### B10. `timeout` của axios với stream
- Vị trí: m1e Task 1 (`requestTimeoutMs`, `AI_REQUEST_TIMEOUT_MS` 10000), Task 3 (`AiClientService` "timeout `requestTimeoutMs`"); m1f Task 1 `streamAnswer` (idle riêng `streamIdleTimeoutMs` 60 s). Plan không nói stream có kế thừa `timeout` hay không.
- Đã chạy (`spikes/sse-proxy.spec.ts`, `spikes/axios-defaults.spec.ts`): `timeout: 200`, upstream gửi header + `delta` rồi im 500 ms; biến thể ping mỗi 100 ms; `HttpModule.register({ timeout: 200 })` rồi gọi stream không và có `timeout: 0`.
- Kết quả: `timeout` của axios là **bộ đếm socket rảnh** (`req.setTimeout`, `backend/node_modules/axios/lib/adapters/http.js:668`), vẫn cắt stream **sau** khi đã có header: vòng lặp ném `Error('aborted')` `code 'ECONNRESET'` (không phải `AxiosError`), không có `final`. Ping 100 ms giữ sống được. `HttpModule.register({timeout})` đặt `axiosRef.defaults.timeout` và stream kế thừa; `timeout: 0` theo từng request gỡ được. Trước header, timeout cho `AxiosError` `code 'ECONNABORTED'` (`timeout of 200ms exceeded`).
- Kết luận: **SAI (giả định ngầm)** — nếu `requestTimeoutMs` (10 s) được đặt chung cho client, mọi câu trả lời im > 10 s (model nghĩ lâu, ping 15 s) bị cắt bằng `ECONNRESET` thay vì `idle_timeout`. `streamAnswer` phải truyền `timeout: 0` và tự đặt hai bộ đếm: tới header (`requestTimeoutMs`) và rảnh giữa chunk (`streamIdleTimeoutMs`).

### B11. Lỗi kết nối và timeout ra mã nào
- Vị trí: m1e Task 3 test (`server không trả trong requestTimeoutMs` → `AiServiceUnavailableError`); m1f Task 1 (`lỗi kết nối → AiServiceUnavailableError`).
- Kết quả: cổng đóng → axios `code 'ECONNREFUSED'`; quá `timeout` trước header → `ECONNABORTED`; fetch → `TypeError`, `cause.code 'ECONNREFUSED'`. Đều map được sang `AiServiceUnavailableError` → 503 JSON.
- Kết luận: **ĐÚNG**.

### B12. `final` giữ field lạ và F5 → F6 khớp từng byte
- Vị trí: m1f F4; Task 1 Step 1 (`futureField`); Task 3 `final keeps fields unknown…`, `browser stream matches the contract fixture`; index K1/L5.
- Đã chạy: upstream gửi F5 cắt mỗi 7 byte; proxy bỏ `: ping` và `memory`, phát `step/delta` bằng `JSON.stringify(JSON.parse(data))`, `final` bằng `{...JSON.parse(data), messageId, userMessageId}`; so với F6 sau khi thay hai id bằng regex.
- Kết quả: **bằng đúng từng byte** với cả axios (có `setEncoding`) lẫn fetch; `futureField: 1` còn nguyên, hai khoá thêm đứng cuối.
- Kết luận: **ĐÚNG** (điều kiện: B5).

### B13. `HttpException` trong handler `@Res()` trước khi mở stream
- Vị trí: m1e Global Constraints (dòng 23, `http.exception.js:91-105`), index I7, m1f F2 và Task 3 ("ném `HttpException` trước khi gọi `sink.open()`").
- Đã chạy: handler `@Res()` ném `new HttpException({statusCode:409, code:'session_read_only', message:'phiên cũ'}, 409)`.
- Kết quả: 409, `application/json; charset=utf-8`, thân `toEqual` object đã truyền.
- Kết luận: **ĐÚNG**.

### B14. `AskQuestionDto` với `@Transform(trim)` khi `ValidationPipe` không bật `transform`
- Vị trí: m1f Task 3 Produces (`@Transform(trim)`, `Length(1, 2000)`), F2 ("1–2.000 ký tự sau `trim`"); m1e Task 1 `configureApp` (`ValidationPipe` không nêu tuỳ chọn; hiện tại `backend/src/main.ts:14` là `new ValidationPipe()`).
- Đã chạy: global `new ValidationPipe()`; route echo trả `dto.question`; cùng route với `@Body(new ValidationPipe({ transform: true }))`.
- Kết quả: không `transform` → handler nhận chuỗi **gốc** `"  hỏi  "`, `dto` không phải instance (`backend/node_modules/@nestjs/common/pipes/validation.pipe.js:81-86` trả `originalValue`); `'a' + 2500 dấu cách` qua được (201) và handler nhận 2501 ký tự → sẽ thành 422 ở `ai-api` (K5 `question` 1–2000) → 502. `"    "` → 400 đúng. Có `transform: true` → `"hỏi"`.
- Kết luận: **SAI** — dùng `@Body(new ValidationPipe({ transform: true })) dto: AskQuestionDto` cho route stream (hoặc `trim()` lại trong service). Bật `transform` toàn cục cũng được nhưng đổi hành vi mọi DTO cũ.

### B15. Lỗi DTO trước handler `@Res()`
- Vị trí: m1f F2, Task 3 (câu hỏi 2.001 ký tự → 400).
- Kết quả: 400 `{"message":["question must be shorter than or equal to 2000 characters"],"error":"Bad Request","statusCode":400}`, handler không chạy.
- Kết luận: **ĐÚNG**.

### B16. Header `X-Request-Id` trên response SSE
- Vị trí: m1e E11; m1f Task 3 `propagates the request id`.
- Đã chạy: middleware `res.setHeader('x-request-id', …)` trước handler, handler `flushHeaders()`.
- Kết quả: `fetch` đọc được `x-request-id: test-req-0001` trên response `text/event-stream`.
- Kết luận: **ĐÚNG**.

### B17. Hạ tầng test `app.listen(0)` + `fetch`
- Vị trí: m1f Global Constraints dòng 16, Task 3 Step 1.
- Đã chạy: `await app.listen(0, '127.0.0.1')`, `app.getHttpServer().address().port`, `fetch` + `getReader()`, `afterAll(() => app.close())`.
- Kết quả: `app.close()` mất 1–2 ms, không treo vì kết nối keep-alive của `fetch`; `--detectOpenHandles` chỉ báo timer do chính test tạo (upstream giả `sleep`). Lưu ý: test nào để module Mongoose không được `close()` (vd. `beforeAll` lỗi) làm jest treo vô hạn.
- Kết luận: **ĐÚNG**.

### B18. supertest với `text/event-stream`
- Vị trí: maps/backend.md:113 ("stream cần `.buffer(true).parse(...)` hoặc server nghe cổng thật (chưa kiểm chứng)").
- Đã chạy (`spikes/supertest-sse.spec.ts`): mặc định; `.buffer(true).parse((r, cb) => …)`; huỷ trong parser bằng `r.destroy()`.
- Kết quả: mặc định supertest **gom cả thân vào `res.text`** (kiểu `text/*`), `res.body` là `{}`; parse được 2 sự kiện, tiếng Việt đúng. `.parse` tuỳ biến thấy chunk theo thời gian thật (1 ms, 503 ms). Huỷ trong parser → server thấy `res close writableFinished=false`.
- Kết luận: **SAI (một phần)** — đọc cả thân không cần `.buffer/.parse`; chỉ đọc từng chunk mới cần `.buffer(true).parse(...)`. M1f chọn `app.listen(0)` + `fetch` vẫn ổn.

### B19. `insertMany` hai tin cùng lượt: `createdAt` và `_id`
- Vị trí: m1f F7 ("trùng tới mili-giây: (chưa kiểm chứng)"); m1e Task 2 (`fakeModel.insertMany` một `createdAt` chung).
- Đã chạy (`spikes/gridfs.spec.ts`, Mongo thật, schema `timestamps: true`): 300 lần `insertMany([user, assistant])`.
- Kết quả: cùng `createdAt` 294–295/300 (98%), `_id` tăng theo thứ tự mảng 300/300, `createdAt` không giảm 300/300; `find().sort({createdAt:-1, _id:-1})` cho `assistant, user, …`. Nguyên nhân: mỗi doc gọi `now()` riêng (`backend/node_modules/mongoose/lib/helpers/timestamps/setupTimestamps.js:58`).
- Kết luận: **ĐÚNG** ("thường trùng", không phải luôn); khoá phụ `_id` cần và đủ.

### B20. `Message.content` rỗng bị Mongoose từ chối
- Vị trí: index K6 (dòng 226).
- Kết quả: `Model.create({content: ''})` → `ValidationError`.
- Kết luận: **ĐÚNG**.

## B. Tải đề lên (M1e)

### B21. multer quá cỡ → 413, không cần exception filter
- Vị trí: m1e E5 (`multer.utils.js:11-12`), index I7, K8 ("413 (multer) giữ thân mặc định").
- Đã chạy (`spikes/multer.spec.ts`): `MulterModule.register({limits:{fileSize:2048}})` + `@UseInterceptors(FileInterceptor('file'))`; tải 3 KB; tải 15 MB với giới hạn 10 MB qua supertest, `fetch` + `FormData`, `http.request`.
- Kết quả: 413 `{"message":"File too large","error":"Payload Too Large","statusCode":413}`, handler không chạy (nên không tạo `DocumentFile`). 15 MB: cả ba client đều nhận 413 sạch, không `EPIPE/ECONNRESET`. Nest đã đổi `MulterError` sang `PayloadTooLargeException` theo `error.message` ('File too large') trong `transformException`; filter `@Catch(MulterError)` sẽ không bao giờ thấy lỗi này.
- Kết luận: **ĐÚNG**.

### B22. `MulterModule.registerAsync` / `register` trong module test
- Vị trí: m1e E5 (`file.interceptor.js:17-21`), Task 5 Modify (`registerAsync` dùng `specMaxBytes`), Task 5 Step 1 (`MulterModule.register({limits:{fileSize:2048}})` trong module test).
- Đã chạy: `MulterModule.registerAsync({ imports: [AiModule], inject: [AI_SERVICE_CONFIG], useFactory: (cfg) => ({ limits: { fileSize: cfg.specMaxBytes } }) })` với `AiModule` export token; và `register` trong `Test.createTestingModule({imports, controllers})`.
- Kết quả: giới hạn lấy từ factory; module test với controller khai trực tiếp nhận tuỳ chọn của `MulterModule` import cùng module. Ghi thêm: không có phần `file` → handler nhận `file === undefined` (201, không tự 400); sai tên field → 400 `Unexpected field`; field text `language` trong multipart qua `ValidationPipe` bình thường (`fr` → 400); bộ nhớ mặc định → `file.buffer`, `file.size` có sẵn.
- Kết luận: **ĐÚNG**.

### B23. Biên `fileSize`: file đúng bằng giới hạn
- Vị trí: m1e E5 ("quá `SPEC_MAX_BYTES` → 413"), index K7 ("tối đa `SPEC_MAX_BYTES`"), m1g G13 và Task 7 test (`.PDF` 10.485.760 byte → hợp lệ).
- Đã chạy: giới hạn 1024 → tải 1025, 1024, 1023 byte.
- Kết quả: **413, 413, 201**. busboy 1.6.0 báo `limit` khi `fileSize === fileSizeLimit` (`backend/node_modules/busboy/lib/types/multipart.js:476`), nên file đúng 10.485.760 byte bị 413 trong khi frontend cho qua.
- Kết luận: **SAI** — đặt `limits: { fileSize: cfg.specMaxBytes + 1 }` để "tối đa `SPEC_MAX_BYTES`" đúng nghĩa ≤; test biên: `specMaxBytes` → 201, `specMaxBytes + 1` → 413.

### B24. Tên file tiếng Việt (`file.originalname`)
- Vị trí: m1e Task 5 (`filename` vào `DocumentFile`, `SpecVersionView`, `buildIngestionRequest` cắt ≤ 255) — plan ngầm dùng `file.originalname` như hiện tại (`backend/src/modules/chat/chat.controller.ts:44`).
- Đã chạy: multipart thô có `filename="Đề bài v2.pdf"` byte UTF-8 (như trình duyệt gửi), và `supertest .attach(..., 'Đề bài.md')`; thử `MulterModule.register({ defParamCharset: 'utf8' })`.
- Kết quả: `originalname = "Äá» bÃ i v2.pdf"` (busboy giải mã tham số theo latin1); supertest `.attach` cũng ra mojibake. `defParamCharset: 'utf8'` **bị bỏ qua** vì multer 2.0.2 lồng không có tuỳ chọn này (`grep -c defParamCharset` = 0; bản 2.1.1 ở gốc có, `backend/node_modules/multer/index.js:22`). `Buffer.from(name, 'latin1').toString('utf8')` → `"Đề bài v2.pdf"`.
- Kết luận: **SAI (giả định ngầm)** — giải mã lại tên file trước khi lưu và gửi `ai-api` (công thức ở Chỉ dẫn); test với tên tiếng Việt.

### B25. Phiên bản multer mà plan trích
- Vị trí: m1e Tech Stack (dòng 9, "multer 2.1.1"); maps/backend.md:153 (`node_modules/multer/README.md:280`); m1h H5 ("`multer` vẫn dùng (`backend/src/modules/user/user.module.ts:5`, M1e)").
- Kết quả: `FileInterceptor` require `multer` từ `@nestjs/platform-express/node_modules/multer` 2.0.2; `backend/src` không import `multer` ở đâu (grep rỗng); `user.module.ts:5` là `HttpModule` của `@nestjs/axios`. Ngữ nghĩa `limits.fileSize` giống nhau (cùng busboy 1.6.0).
- Kết luận: **SAI (trích dẫn)** — sửa thành "multer 2.0.2 (bản do `@nestjs/platform-express` 10.4.20 ghim)"; gói `multer` ở gốc chỉ có ý nghĩa nếu code import trực tiếp hoặc thêm `overrides`.

### B26. `detectSpecFormat` thủ công trên file thật
- Vị trí: m1e E5, Task 3 Step 1 (`spec-format.spec.ts`).
- Đã chạy (`spikes/magic.spec.ts`, cài đúng chữ của E5) trên: PDF reportlab (thường, mã hoá), PDF có 2 byte `\n` trước header, PNG đổi tên `.pdf`, DOCX của python-docx, của `textutil`, zip tự dựng có `word/document.xml` nén deflate, XLSX openpyxl, zip thường, MD UTF-8 (có/không BOM), UTF-16LE BOM, TXT cp1258, TXT có `0x00`, `A.PDF`, `.exe`.
- Kết quả: tất cả đúng kỳ vọng của plan. Tên entry zip nằm không nén ở local header và central directory nên `buf.includes('word/document.xml')` thấy được (python-docx: offset 1718 và 35834). `TextDecoder('utf-8', {fatal:true})` nhận BOM UTF-8 và bỏ BOM khỏi chuỗi, từ chối UTF-16 và cp1258. PDF có rác trước `%PDF-` bị từ chối (trình đọc PDF thường chấp nhận trong 1024 byte đầu) — chấp nhận được, ghi để biết.
- Kết luận: **ĐÚNG**.

### B27. `file-type` hay tự kiểm (câu hỏi của lane)
- Vị trí: m1e E5 chọn tự kiểm; `file-type` 20.4.1 chỉ có mặt gián tiếp qua `@nestjs/common`.
- Đã chạy: `require('file-type')` trong jest; `new FileTypeValidator({fileType:'application/pdf'}).isValid({mimetype, buffer: PDF thật})` trong jest; `fileTypeFromBuffer` ngoài jest (Node ESM) trên các fixture.
- Kết quả: trong jest `require` → `MODULE_NOT_FOUND` (package chỉ export điều kiện `import`/`module-sync`, `backend/node_modules/file-type/package.json:18-19`); `FileTypeValidator` trả **`false` im lặng** với PDF thật (`eval('import ("file-type")')` lỗi trong VM của jest bị `catch { return false }`, `backend/node_modules/@nestjs/common/pipes/file/file-type.validator.js:33-38`). Ngoài jest: nhận đúng PDF/DOCX/XLSX nhưng MD/TXT → `undefined`, `utf16le-bom.md` → `audio/mpeg`.
- Kết luận: **ĐÚNG** (lựa chọn tự kiểm của plan là đúng; không dùng `file-type` hay `FileTypeValidator`).

### B28. GridFS qua `@InjectConnection()` và driver của Mongoose
- Vị trí: m1e Task 3 Produces (`GridFsStorage`, `new mongoose.mongo.GridFSBucket(connection.db, { bucketName: 'documents' })`, `@InjectConnection()` "(chưa kiểm chứng)" ở maps/backend.md:154), Step 1 `gridfs-storage.spec.ts`.
- Đã chạy: `MongooseModule.forRoot('mongodb://127.0.0.1:27017/?directConnection=true', { dbName: 'spike_backend' })`; provider dựng bucket trong constructor; lưu 600.009 byte bằng `pipeline(Readable.from([data]), bucket.openUploadStream(name, { metadata }))`, đọc lại bằng `openDownloadStream(new ObjectId(id))`.
- Kết quả: kiểu TS biên dịch qua ts-jest với `tsconfig` của repo; `mongoose.mongo.GridFSBucket === require('mongodb').GridFSBucket`; đọc lại bằng byte; `documents.files` có `filename` tiếng Việt, `length`, `metadata` đúng, 3 chunk (chunkSize 261120). `openDownloadStream('<hex string>')` → `MongoRuntimeError` `FileNotFound` (`code ENOENT`): phải đổi sang `ObjectId`.
- Kết luận: **ĐÚNG**.

### B29. `FileStorage.delete` không lỗi khi file đã mất
- Vị trí: m1e Task 3 Produces ("`delete` không lỗi khi không còn file"), Step 1 ("xoá hai lần không lỗi").
- Kết quả: `bucket.delete(id)` lần hai ném `MongoRuntimeError('File not found for id …')` (`backend/node_modules/mongodb/lib/gridfs/index.js:88-91`); bọc `try/catch` theo lớp + message thì lần hai trả `undefined`, không còn bản ghi.
- Kết luận: **ĐÚNG** (làm được, bắt buộc phải bắt lỗi như Chỉ dẫn).

### B30. Giới hạn body JSON 100 KB
- Vị trí: m1e E10, Task 1 Step 1 (JSON 200 KB → 413).
- Đã chạy (`spikes/app-setup.spec.ts`): app không `app.use(json)`; app có `json({limit:'100kb'})` + `urlencoded` với `NODE_ENV` trống và `production`.
- Kết quả: cả ba → 413 `{"statusCode":413,"message":"request entity too large"}` JSON, không lộ stack; JSON nhỏ → 201. Parser mặc định của Nest đã là 100 KB nên `json({limit:'100kb'})` chỉ để tường minh. Nest log lỗi này mức `ERROR` kèm stack (nhiễu log).
- Kết luận: **ĐÚNG**.

### B31. `trust proxy`
- Vị trí: m1e E10, Task 1 Step 1.
- Kết quả: `app.set('trust proxy', 1)` trên `NestExpressApplication` → `req.ip === '203.0.113.7'` từ `X-Forwarded-For`; không đặt → `::ffff:127.0.0.1`.
- Kết luận: **ĐÚNG**.

### B32. `Test.createTestingModule({ imports: [AppModule] }).compile()` với Mongo
- Vị trí: m1h Task 3 Step 1 (`app.module.spec.ts`, `compile()` không ném, skip khi thiếu `MONGODB_TEST_URI`).
- Đã chạy: module có `MongooseModule.forRoot(URI, {dbName})`, chỉ `compile()`.
- Kết quả: ngay sau `compile()` kết nối đã mở (`readyState 1`); sau `moduleRef.close()` → `0`. Không gọi `close()` thì jest treo (đã gặp). Khi Mongo không tới được, `@nestjs/mongoose` mặc định thử lại 9 lần cách 3 s (`backend/node_modules/@nestjs/mongoose/dist/common/mongoose.utils.js:20`) — thời gian thực chưa đo.
- Kết luận: **ĐÚNG** (giữ skip khi thiếu biến; `close()` trong `afterAll`/`finally`).

### B33. Hành vi trên Node 22 (CI)
- Vị trí: m1f Global Constraints dòng 16 ("Node 22 trong CI, 26.4.0 trên máy dev").
- Đã thử: cài gói nhị phân Node 22 từ npm registry vào scratch — bị chặn bởi chính sách quyền của phiên; máy chỉ có Node 26.4.0.
- Kết quả: B1–B19 chỉ chạy trên Node 26.4.0. Ngữ nghĩa `req 'close'` sau khi đọc xong body (B6) có từ Node 16 theo hiểu biết chung (chưa kiểm chứng trên 22).
- Kết luận: **KHÔNG KIỂM ĐƯỢC** — chạy lại `spikes/sse-proxy.spec.ts` trên job CI Node 22 khi viết M1f.

### B34. `Accept-Encoding: identity` để tránh gom chữ khi giải nén
- Vị trí: maps/tech.md:198 "(chưa kiểm chứng)".
- Đã chạy: upstream gửi SSE `Content-Encoding: gzip`, `gz.flush()` sau mỗi sự kiện; axios mặc định (`decompress: true`, gửi `Accept-Encoding: gzip, compress, deflate, br`).
- Kết quả: `delta` tới sau 2 ms, `final` 503 ms — giải nén không gom.
- Kết luận: **SAI (không cần)** — không phải đặt `identity`; chỉ cần upstream flush (uvicorn/FastAPI không nén nếu không thêm middleware).

---

## Chỉ dẫn cho implementer

1. **SseSink** (M1f Task 3) — phát hiện ngắt bằng `res`, không bằng `req`:
   ```ts
   export function expressSseSink(res: Response): SseSink {
     const onGone: Array<() => void> = [];
     res.on('close', () => { if (!res.writableFinished) onGone.forEach((cb) => cb()); });
     return {
       open() {
         res.status(200);
         res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
         res.setHeader('Cache-Control', 'no-cache, no-transform');
         res.setHeader('Connection', 'keep-alive');
         res.setHeader('X-Accel-Buffering', 'no');
         res.flushHeaders();
       },
       send(event, data) { if (!res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
       end() { if (!res.writableEnded) res.end(); },
       onClose(cb) { onGone.push(cb); },
       get closed() { return res.destroyed; },
     };
   }
   ```
   Route: `@Post('sessions/:id/messages/stream')` + `@Res() res: Response`; **không** dùng `@Sse()`.
2. **`streamAnswer`** (M1f Task 1) — tắt `timeout` của axios, tự đếm:
   ```ts
   const ac = new AbortController();
   const headerTimer = setTimeout(() => ac.abort(), cfg.requestTimeoutMs);
   const r = await this.http.axiosRef.post(`${cfg.baseUrl}/v1/answers/stream`, body, {
     responseType: 'stream', signal: ac.signal, timeout: 0, validateStatus: () => true,
     headers: { Authorization: `Bearer ${cfg.token}`, 'X-Request-Id': requestId, Accept: 'text/event-stream' },
   }).finally(() => clearTimeout(headerTimer));
   if (r.status < 200 || r.status >= 300) { /* đọc r.data tới 4 KB, r.data.destroy(), JSON.parse lấy code, ném Rejected (4xx) / Unavailable (5xx) */ }
   r.data.setEncoding('utf8'); // bắt buộc trước SseParser.push
   // idle: setTimeout(() => { idle = true; ac.abort(); }, cfg.streamIdleTimeoutMs) đặt lại mỗi chunk
   ```
   Mã lỗi: `axios.isCancel(e)` / `e.code === 'ERR_CANCELED'` sau `abort()` (dùng cờ `idle` để ra `idle_timeout`); `ECONNREFUSED` khi `ai-api` tắt; `ECONNRESET` khi đứt giữa stream. Nếu `HttpModule.register({ timeout })` được dùng cho JSON call, stream vẫn phải ghi đè `timeout: 0`.
3. **Server giả `ai-api`** (M1e Task 3, M1f Task 1): `res.on('close', () => { if (!res.writableFinished) sawClientClose(); })`; đọc body bằng `req.on('data'/'end')`.
4. **Đọc stream trong test**: `fetch` + `res.body!.getReader()` + `new TextDecoder().decode(v, { stream: true })`; thêm ca cắt **byte** F5 (vd. 7 byte, có `await` giữa các lần `res.write`). supertest: cả thân → `res.text`; từng chunk → `.buffer(true).parse((r, cb) => { r.setEncoding('utf8'); r.on('data', …); r.on('end', () => cb(null, chunks)); })`.
5. **DTO câu hỏi**: `@Body(new ValidationPipe({ transform: true })) dto: AskQuestionDto` với `@Transform(({ value }) => typeof value === 'string' ? value.trim() : value)`; test `'a' + ' '.repeat(2500)` → body tới `ai-api` có `question === 'a'`.
6. **`final`**: `send('final', { ...JSON.parse(ev.data), messageId, userMessageId })` — không qua DTO hay `plainToInstance`.
7. **multer** (M1e Task 5):
   ```ts
   MulterModule.registerAsync({
     imports: [AiModule], inject: [AI_SERVICE_CONFIG],
     useFactory: (cfg: AiServiceConfig) => ({ limits: { fileSize: cfg.specMaxBytes + 1, files: 1 } }),
   })
   ```
   413 do Nest tự trả, không viết filter. Test module: `MulterModule.register({ limits: { fileSize: 2049 } })` → 2048 byte 201, 2049 byte 413. Handler phải tự 400 khi `file` là `undefined`.
8. **Tên file**: `const filename = /[^\u0000-ÿ]/.test(f.originalname) ? f.originalname : Buffer.from(f.originalname, 'latin1').toString('utf8');` rồi mới `detectSpecFormat`, lưu, cắt ≤ 255 code point.
9. **`detectSpecFormat`**: `data.subarray(0, 5).toString('latin1') === '%PDF-'`; DOCX `data.subarray(0, 4).equals(Buffer.from([0x50,0x4b,0x03,0x04])) && data.includes('word/document.xml', 0, 'latin1')`; MD/TXT `!data.includes(0x00)` và `new TextDecoder('utf-8', { fatal: true }).decode(data)` không ném. Không dùng `file-type`/`FileTypeValidator`.
10. **GridFS**:
    ```ts
    constructor(@InjectConnection() connection: Connection) {
      super();
      this.bucket = new mongoose.mongo.GridFSBucket(connection.db, { bucketName: 'documents' });
    }
    async save(filename: string, data: Buffer, metadata: Record<string, string>) {
      const up = this.bucket.openUploadStream(filename, { metadata });
      await pipeline(Readable.from([data]), up);
      return up.id.toHexString();
    }
    async delete(storageId: string) {
      try { await this.bucket.delete(new mongoose.Types.ObjectId(storageId)); }
      catch (e) { if (e instanceof mongoose.mongo.MongoRuntimeError && e.message.startsWith('File not found')) return; throw e; }
    }
    ```
    Đọc lại trong test: `openDownloadStream(new mongoose.Types.ObjectId(id))`. Spec: `MongooseModule.forRoot(process.env.MONGODB_TEST_URI, { dbName: 't_' + randomHex })`; `afterAll(async () => { try { await conn.dropDatabase(); } finally { await moduleRef.close(); } })`.
11. **Lịch sử chat**: giữ `sort({ createdAt: -1, _id: -1 })`; Mongo thật cho hai tin một lượt cùng `createdAt` ~98% số lần, `_id` luôn tăng theo thứ tự mảng.

---

## Kiểm tra lại

Ngày 2026-12-11, subagent kiểm tra (skeptic) lane backend, chạy độc lập với spike ở trên.

- Thư mục: `<scratch>/spikes/check-backend`, cài mới bằng `npm ci --ignore-scripts` từ bản sao `backend/package.json` + `backend/package-lock.json` (không dùng lại `node_modules` của spike gốc).
- Phiên bản: Node **v26.4.0**; `@nestjs/common|core|platform-express|testing` 10.4.20, `@nestjs/axios` 4.0.1, `axios` 1.12.2, `follow-redirects` 1.15.11, `busboy` 1.6.0; multer mà `FileInterceptor` thực sự nạp là **2.0.2** (`require.resolve('multer', { paths: [require.resolve('@nestjs/platform-express')] })` → `…/@nestjs/platform-express/node_modules/multer/index.js`).
- Cách chạy: script TypeScript trong `src/`, `npx tsc -p .` (TS 5.9.2, `experimentalDecorators`, `emitDecoratorMetadata`) rồi `node dist/<file>.js`. Không dùng Mongo hay Docker, không gọi mạng ngoài; mọi server do script mở đều được `close()` trước khi script thoát.
- Node 22 (CI): vẫn không chạy được. Trên npm chỉ có gói nhị phân `node-bin-darwin-arm64` do bên thứ ba đóng gói lại (không phải dự án Node.js phát hành), nên tôi không cài để chạy. B33 vẫn KHÔNG KIỂM ĐƯỢC.

Lý do chọn ba mục này:
1. B6 quyết định việc huỷ lượt gọi LLM khi người dùng đóng tab. Sai ở đây thì tốn tiền thật, và kéo theo cả `SseSink`, server giả lẫn test `client abort before final cancels upstream`.
2. B23 là biên hợp đồng giữa frontend và backend (m1g Task 7 coi 10.485.760 byte là hợp lệ). Nếu cách sửa `+1` sai thì backend lệch theo chiều ngược lại.
3. B10 chỉ lộ ở production (model im quá 10 s), test ngắn không bắt được. Cách sửa `timeout: 0` phải thực sự ghi đè được mặc định của `HttpModule.register`.

### K1. B6: phát hiện trình duyệt ngắt bằng `res.on('close')` + `!res.writableFinished`. **XÁC NHẬN**, thêm một lưu ý

- Vị trí trong plan: m1f Task 3 (`SseSink.onClose`, dòng 117) và m1f Task 1 (`abort()` giữa chừng → server thấy `close`, dòng 80).
- Đã chạy `src/c2-close.ts`:
  - Nest app có route `@Post('stream')` nhận `@Body()`, `@Req()`, `@Res()`; body JSON đi qua body-parser.
  - Trong handler gắn `req.on('close')`, `req.on('aborted')`, `res.on('close')`, `req.socket.on('close')`, rồi ghi `event: delta` mỗi 100 ms.
  - Client dùng `fetch` + `AbortController.abort()` sau chunk đầu tiên.
  - Thêm một server `http.createServer` trần đọc body bằng `req.on('data'/'end')`, client axios `responseType: 'stream'` huỷ sau 300 ms.
- Kết quả:
  - **Ca client huỷ:** lúc vào handler đã có `req.readableEnded=true`, `req.destroyed=true`. `req close` và `req aborted` **không bao giờ** bắn. `res close @5ms writableFinished=false` bắn, và vòng lặp thấy `res.destroyed` ở tick kế tiếp.
  - **Ca kết thúc bình thường:** `res close @205ms writableFinished=true writableEnded=true` bắn ngay sau `res.end()`. Điều kiện `!writableFinished` phân biệt đúng hai ca.
  - **Server trần:** `req close @0ms` bắn ngay sau khi đọc xong body, tức trước khi client huỷ. Sau khi client huỷ ở 301 ms thì `res close @308ms writableFinished=false` bắn; phía client nhận `CanceledError` với `code 'ERR_CANCELED'`.
  - **`req.socket.on('close')` không dùng thay được:** ở ca bình thường socket đóng ở 429 ms, tức sau khi stream đã xong (do keep-alive).
- Lưu ý mới (ca D):
  - Kịch bản: client huỷ **trước** khi listener được gắn (handler còn đang `await` 300 ms, mô phỏng đọc Mongo hay lịch sử).
  - Quan sát: `res.on('close')` gắn sau đó không bao giờ bắn; lúc ấy `res.destroyed=true`, `writableFinished=false`.
  - Hệ quả:
    - `expressSseSink(res)` phải được tạo ngay đầu handler, trước mọi `await`.
    - `onClose(cb)` nên gọi `cb()` ngay nếu `res.destroyed && !res.writableFinished`.
    - `ChatStreamService` nên kiểm `sink.closed` trước khi gọi `streamAnswer`, để không tốn một lượt LLM cho người đã rời đi.

### K2. B23: file đúng bằng `limits.fileSize` bị 413; sửa bằng `fileSize: specMaxBytes + 1`. **XÁC NHẬN**

- Vị trí trong plan:
  - m1e E5 (dòng 35): "quá `SPEC_MAX_BYTES` → 413".
  - index dòng 271: "tối đa `SPEC_MAX_BYTES`".
  - m1g G13 (dòng 43) và test `spec-version.test.tsx` (dòng 242): `.PDF` 10.485.760 byte → hợp lệ.
- Đã chạy `src/c1-multer-boundary.ts`:
  - `MulterModule.register({ limits: { fileSize: L } })` + `@UseInterceptors(FileInterceptor('file'))`.
  - Hai client: `fetch` + `FormData`; và `http.request` tự dựng multipart, ghi từng 1.000 byte để busboy nhận qua nhiều chunk.
- Kết quả, giống nhau ở cả hai client:

  | `fileSize` (L) | kích thước file gửi | mã trả về |
  |---|---|---|
  | 1024 | 1023 / 1024 / 1025 | 201 / **413** / 413 |
  | 1025 | 1024 / 1025 / 1026 | 201 / 413 / 413 |
  | 10485760 | 10485759 / 10485760 / 10485761 | 201 / **413** / 413 |
  | 10485761 | 10485760 / 10485761 | **201** / 413 |

  - Thân 413: `{"message":"File too large","error":"Payload Too Large","statusCode":413}`.
  - Các ca 201 trả `file.size` và `file.buffer.length` đúng bằng kích thước đã gửi.
- Nguồn trong bản cài mới: `node_modules/busboy/lib/types/multipart.js:476-480`, nhánh `if (fileSize === fileSizeLimit) { … emit('limit') … }`.
- Kết luận: nếu đặt `fileSize: specMaxBytes` thì backend trả 413 cho đúng file 10.485.760 byte mà frontend cho qua. Đặt `specMaxBytes + 1` thì "≤ `SPEC_MAX_BYTES`" đúng nghĩa. Test biên theo Chỉ dẫn 7 (`fileSize: 2049`: 2048 byte → 201, 2049 byte → 413) đúng với kết quả trên.

### K3. B10: `timeout` của axios cắt cả stream sau khi đã có header. **XÁC NHẬN**, bổ sung cơ chế và một lưu ý

- Vị trí trong plan: m1e Task 3 (`AiClientService` "timeout `requestTimeoutMs`", dòng 123) và m1f Task 1 (`streamAnswer`, dòng 76).
- Đã chạy `src/c3-axios-timeout.ts`:
  - `Test.createTestingModule({ imports: [HttpModule.register({ timeout: 200 })] })`.
  - Gọi `HttpService.axiosRef.post(url, {}, { responseType: 'stream', validateStatus: () => true })`.
  - Upstream là `http.createServer` gửi header + một `delta` rồi im lặng.
- Kết quả:
  - `axiosRef.defaults.timeout=200`: request kế thừa timeout của module.
  - **Im 500 ms sau header:** lỗi ở 217 ms. Đó là `Error` thường, không phải `AxiosError` (`isCancel=false`), `code 'ECONNRESET'`, message `aborted`. Có `delta`, không có `final`; upstream thấy `res close writableFinished=false`. axios trần (không qua Nest) với `timeout: 200` cho kết quả y hệt (202 ms).
  - **Ping mỗi 100 ms:** stream sống tới `final` (509 ms).
  - **`{ timeout: 0 }` đặt trên từng request:** sống tới `final` (506 ms), dù mặc định của module là 200.
  - **Header tới sau 500 ms, timeout 200:** `AxiosError`, `code 'ECONNABORTED'`, message `timeout of 200ms exceeded` (207 ms).
  - **Mẫu của Chỉ dẫn 2** (`timeout: 0` + `setTimeout(() => ac.abort(), 200)` + `.finally(clearTimeout)`):
    - header chậm 500 ms → `CanceledError` `ERR_CANCELED` ở 201 ms;
    - header nhanh rồi im 500 ms → sống tới `final`, vì timer đã được dọn khi promise resolve lúc có header.
- Cơ chế: spike gốc trích `http.js:668`, nhưng callback đó `return` sớm vì `isDone` đã là `true` khi promise resolve ở header.
  - Thủ phạm thật là `follow-redirects` 1.15.11. axios dùng nó mặc định khi `maxRedirects !== 0` (`node_modules/axios/lib/adapters/http.js:458-459`), và nó gắn `socket.destroy` làm listener của sự kiện `timeout` (`node_modules/follow-redirects/index.js:209-212`).
  - Đối chứng bằng `src/c3b-mechanism.ts`: dùng `http.request` trần với `req.setTimeout(200, noop)` thì callback chạy ở 205 ms nhưng stream vẫn nhận đủ tới 506 ms.
  - Kết luận và cách sửa của B10 giữ nguyên.
- Lưu ý mới: với mẫu header-timer, hết hạn chờ header cũng ra `CanceledError`, giống hệt khi trình duyệt ngắt hay khi idle. `streamAnswer` cần một cờ riêng (vd. `headerTimedOut`), như cờ `idle`, để ném `AiServiceUnavailableError` thay vì coi đó là client huỷ.

### Tổng kết kiểm tra lại

- 3/3 mục được xác nhận (B6, B23, B10); không mục nào bị bác.
- Hai lưu ý thêm cho implementer:
  - (a) Tạo `SseSink` trước mọi `await`; `onClose` gọi callback ngay nếu `res` đã bị huỷ.
  - (b) Phân biệt `CanceledError` do header-timer bằng một cờ riêng.
- B33 (Node 22) vẫn KHÔNG KIỂM ĐƯỢC.
