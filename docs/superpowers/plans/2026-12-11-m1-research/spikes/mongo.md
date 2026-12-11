# Spike lane `mongo` — tầng dữ liệu MongoDB của M1b/M1c/M1e (và phần M2a dùng lại)

Chạy ngày 2026-12-11. Mọi kết quả dưới đây là quan sát từ lệnh chạy thật, không phải từ tài liệu.

## Phiên bản đã dùng

| Thành phần | Phiên bản | Nguồn |
|---|---|---|
| Python | **3.14.7** (`/opt/homebrew/bin/python3`). Máy không có `python3.12` hay `uv`; `ai/.venv` cũng là 3.14.7. CI ghim 3.12: **chưa chạy trên 3.12** | máy |
| pymongo | **4.20.2** (+ dnspython 2.9.2 kéo theo) | ghim ở `index.md:11`, `m1b:25` |
| anyio / pytest | 4.16.0 / 8.4.2 | trùng `ai/.venv` (plan không ghim) |
| pydantic / pydantic-core | 2.14.4 / 2.50.5 | bản mới nhất lúc chạy (plan không ghim; chỉ dùng để xem JSON của `datetime`) |
| MongoDB | `mongodb/mongodb-atlas-local:8.0.4`, `buildInfo.version = 8.0.4` | service `mongo` của compose project `smartassign-dev` (`deploy/compose.dev.yml:7`) |
| Node / driver | Node v26.4.0; `mongodb` 6.18.0, `mongoose` 8.18.2, `bson` 6.10.4, `@nestjs/mongoose` 11.0.3 | `backend/node_modules` (chỉ đọc, `require` theo đường dẫn tuyệt đối) |

Script và output: `<scratch>/spikes/mongo/` (`spike_search.py`, `spike_queue.py`, `spike_gridfs.py`, `spike_node.js`, `spike_timing.py`, `spike_stale.py`, `spike_stale2.py`, `spike_direct.py`, `spike_dt_json.py`, `pt_func/`, `pt_session/`, `introspect.py`, `out_*.txt`; thư mục scratch có thể bị xoá khi khởi động lại máy). Database dùng: `spike_mongo` (và `spike_mongo_*` tạm), đã drop hết; container `mongo` vẫn chạy (healthy).

Đường dẫn `path:line` của thư viện Python tính trong `site-packages` của venv scratch, của Node tính trong `backend/node_modules`.

## Tổng hợp

| Phần | ĐÚNG | SAI | KHÔNG KIỂM ĐƯỢC |
|---|---|---|---|
| A. Claim của M1 (index, M1b, M1c, M1e, M1i, `maps/tech.md`) | 22 | 3 (A6, A19, A23) | 2 (K1, K2) |
| B. Claim của M2a dùng dữ liệu M1b (phát hiện phụ) | 8 | 3 (B1, B2, B10) | 0 |

M1 không dùng TTL index (grep `TTL|expireAfter` trên mọi file M1: không có), nên không có claim TTL để kiểm.

---

## A. Claim của M1

### A1. Tên và chữ ký API PyMongo async — ĐÚNG

- **Plan:** `maps/tech.md:158`; `m1b:9` (Tech Stack: `AsyncMongoClient`, `AsyncGridFSBucket`); `m1b:25` (không thêm `motor`); `m1b:91` (`Deps.client: AsyncMongoClient`, `db: AsyncDatabase`).
- **Giả định:** `from pymongo import AsyncMongoClient`; `AsyncCollection.create_search_index(model, session=None, comment=None, **kwargs) -> str`; `create_search_indexes(models)`; `SearchIndexModel(definition, name=None, type=None)`.
- **Chạy:** `introspect.py` (`inspect.signature`, `inspect.getsourcelines`).
- **Kết quả:** đúng như plan: `create_search_index` `pymongo/asynchronous/collection.py:2693`, `create_search_indexes` `:2723`, `SearchIndexModel.__init__(definition, name=None, type=None, **kwargs)` `pymongo/operations.py:832`. `motor` không có trong venv (chỉ `pymongo`, `dnspython`). Phân biệt cần nhớ: `find()` là `def` trả `AsyncCursor` (`collection.py:1738`); `find_one`, `aggregate` (`:2943`), `list_search_indexes` (`:2629`), `list_indexes`, `find_one_and_update` (`:3533`), `count_documents`, `insert_one`, `update_one` đều là `async def`.

### A2. URI test phải có `directConnection=true` — ĐÚNG

- **Plan:** `index.md:48`, `m1b:26` (`MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true'`), `maps/tech.md:173`.
- **Chạy (`spike_direct.py`):** `AsyncMongoClient(uri, serverSelectionTimeoutMS=3000)` rồi `insert_one`, với và không có `?directConnection=true`.
- **Kết quả:** không có → `ServerSelectionTimeoutError` sau 3,15 s: `Could not reach any servers in [('mongo', 27017)]` (replica set `mongo` khai host nội bộ `mongo:27017`, máy host không phân giải được). Có → insert OK 0,02 s, `hello.setName = "mongo"`.

### A3. `/health` trả 503 khi Mongo không tới được — ĐÚNG

- **Plan:** `m1b:99` (`test_health_503_when_mongo_unreachable`, URI cổng đóng, `serverSelectionTimeoutMS` nhỏ).
- **Chạy:** `AsyncMongoClient("mongodb://127.0.0.1:27999/?directConnection=true", serverSelectionTimeoutMS=300)`; `await c.admin.command("ping")`.
- **Kết quả:** `pymongo.errors.ServerSelectionTimeoutError` sau 0,50 s. Route health bắt lớp này (hoặc `PyMongoError`) để trả 503.

### A4. Đóng client và drop database — ĐÚNG

- **Plan:** `m1b:91` (`async def close_deps`), `m1b:93` (fixture `db` drop sau test), `m1b:262` (dọn smoke bằng `MongoClient(uri).drop_database(...)`).
- **Kết quả:** `AsyncMongoClient.close` là `async def` (`pymongo/asynchronous/mongo_client.py:1864`) → phải `await client.close()`; `drop_database` cũng `async`. `MongoClient(URI).drop_database("…")` (sync) chạy được, trả `None`, kể cả khi database chưa tồn tại.

### A5. Định nghĩa vector index và `create_search_index(model=m)` — ĐÚNG

- **Plan:** `maps/tech.md:160-169` (`SearchIndexModel(name=…, type="vectorSearch", definition={"fields": [{"type": "vector", "path": "embedding", "numDimensions": 768, "similarity": "cosine"}, {"type": "filter", "path": "assignmentId"}]})`, `await coll.create_search_index(model=m)`).
- **Chạy (`spike_search.py` mục 4):** tạo đúng định nghĩa M2a (`m2a:98`, là bản mở rộng của `tech.md`: filter `documentId`, `ingestRunId`, `assignmentId`, `kind`) bằng `await s.create_search_index(vector_model())` và text index bằng `await s.create_search_index(model=text_model())`.
- **Kết quả:** trả tên index (`'kb_chunk_vector'`, `'kb_chunk_text'`), cả hai `READY` sau 0,32–0,65 s. Dạng positional lẫn keyword `model=` đều chạy.

### A6. Poll `list_search_indexes` bằng `async for ix in coll.list_search_indexes(name)` — SAI

- **Plan:** `maps/tech.md:171` ("PyMongo analog `async for ix in coll.list_search_indexes(name)` -> `ix["queryable"]`, (chưa kiểm chứng)"). M2a `m2a:101-103` dựa vào đây.
- **Chạy:** `async for _ in coll.list_search_indexes(): pass`.
- **Kết quả:** `TypeError: 'async for' requires an object with __aiter__ method, got coroutine` (kèm `RuntimeWarning: coroutine ... was never awaited`). `list_search_indexes` là `async def` trả `AsyncCommandCursor` (`collection.py:2629`).
- **Cách đúng:**
  ```python
  cursor = await coll.list_search_indexes("kb_chunk_vector")   # hoặc không tên
  indexes = await cursor.to_list()                              # hoặc: async for ix in cursor
  ```
  Cùng luật cho `aggregate`: `cursor = await coll.aggregate(pipeline)`; `await cursor.to_list()`.

### A7. Field báo index sẵn sàng — ĐÚNG (`queryable`)

- **Plan:** `maps/tech.md:171` ("poll … until `queryable`").
- **Kết quả (`spike_search.py` mục 4):** mỗi phần tử của `list_search_indexes` trên atlas-local 8.0.4 có đúng các khoá `id, name, type, status, queryable, latestVersion, latestDefinition` (không có `statusDetail`). Dãy trạng thái quan sát được: `PENDING` (queryable `False`) → `BUILDING` (`False`) → `READY` (`True`). Sau khi drop rồi tạo lại collection cùng tên, `list_search_indexes` còn trả bản ghi cũ với `status = "DOES_NOT_EXIST"`, `queryable = False` trong ≤ 5 s (xem B2). Collection chưa tồn tại → `list_search_indexes` trả `[]`, không lỗi. Điều kiện sẵn sàng nên dùng: `ix["queryable"] is True` (bool), không so chuỗi `status`.

### A8. `$vectorSearch {index, path, queryVector, numCandidates, limit, filter}` và `$meta: "vectorSearchScore"` — ĐÚNG

- **Plan:** `maps/tech.md:172` (ghi "(chưa kiểm chứng)").
- **Chạy (`spike_search.py` mục 6–8):** 60 chunk 768 chiều chuẩn L2, các biến thể tham số.
- **Kết quả:**
  - Dạng plan chạy đúng; `{"$project": {..., "score": {"$meta": "vectorSearchScore"}}}` trả điểm.
  - Với `similarity: "cosine"`, điểm = `(1 + cos) / 2`: vector trùng → `1.0`; cặp có `cos = -0.027683` → `0.4861583` (khớp `(1-0.027683)/2 = 0.486158`).
  - `limit > numCandidates` → `OperationFailure` code 8: "limit should be less than or equal to numCandidates".
  - `numCandidates = 10001` → code 8: `"numCandidates" must be within bounds [1..10000]`; `10000` chạy được.
  - `limit = 0` → code 7912700 "Expected limit to be positive".
  - `exact: True` **kèm** `numCandidates` → code 8 `"numCandidates" must be omitted when "exact" is set to true`; `exact: True` không có `numCandidates` → chạy (ENN).
  - Thiếu `numCandidates` và không `exact` → atlas-local 8.0.4 **vẫn chạy** và trả cùng kết quả với `exact` (không dựa vào hành vi này; xem K1).
  - `queryVector` 767 chiều → code 8 "vector field is indexed with 768 dimensions but queried with 767".
  - `filter` trên field không khai `type: "filter"` (`ref`) → code 8 "Path 'ref' needs to be indexed as filter".
  - `$vectorSearch` không ở đầu pipeline → code 40602.
  - `{"$meta": "vectorSearchScore"}` trong pipeline **không** có `$vectorSearch` → không lỗi, field bị bỏ (`[{}]`).

### A9. Index `search` riêng và `$search` với `text` — ĐÚNG

- **Plan:** `maps/tech.md:172`.
- **Chạy (`spike_search.py` mục 9):** `$search {index: "kb_chunk_text", compound: {must: [{text: {query: "chiếm chỗ", path: ["text", "contextNote"]}}], filter: [{equals: {path: "documentId", value: <chuỗi>}}, {equals: {path: "ingestRunId", value: "r1"}}]}}` rồi `$limit`, `$project score: {"$meta": "searchScore"}`.
- **Kết quả:** 6 hit, tất cả đúng `documentId` và `ingestRunId = "r1"`, điểm `1.276…`. `equals` trên field `token` với giá trị chuỗi chạy đúng.

### A10. Lọc `$vectorSearch` trên id chuỗi hay ObjectId — ĐÚNG (chuỗi chạy, với điều kiện kiểu khớp)

- **Plan:** `m1b:121` (`documentId`, `assignmentId`, `courseId`, `ingestRunId` lưu dạng chuỗi 24 hex), `maps/tech.md:167` (filter `assignmentId`), M2a `m2a:133` (`chunk_filter` trả `dict[str, str]`).
- **Chạy (`spike_search.py` mục 6):** cùng 60 bản ghi ở hai collection: `kbchunks` (id chuỗi) và `kbchunks_oid` (id `ObjectId`), cùng định nghĩa index.
- **Kết quả:**

  | Field lưu | Giá trị lọc | Số hit (limit 5) |
  |---|---|---|
  | chuỗi | chuỗi, `{"$and": [{"documentId": {"$eq": …}}, {"ingestRunId": {"$eq": "r1"}}]}` | 5, đều `r1` |
  | chuỗi | chuỗi, dạng ngắn `{"documentId": …, "ingestRunId": "r1"}` | 5, đều `r1` |
  | chuỗi | `{"documentId": {"$in": [a, b]}}` (limit 60) | 60 |
  | chuỗi | `ObjectId(…)` | **0, không lỗi** |
  | ObjectId | `ObjectId(…)` | 5 |
  | ObjectId | chuỗi | **0, không lỗi** |

  Cả hai kiểu đều lọc được, miễn giá trị lọc cùng kiểu BSON với dữ liệu đã lưu. Lệch kiểu cho kết quả rỗng âm thầm. Giữ quyết định M1b (lưu chuỗi) thì M2 phải lọc bằng chuỗi; không đổi sang `ObjectId` ở một phía. (Bản cũ lưu `courseId` ObjectId — `deploy/mongo/search-indexes.js:14-15` — không ảnh hưởng `kbchunks`.)

### A11. Index build bất đồng bộ — thời gian tới READY trên atlas-local — ĐÚNG

- **Plan:** `maps/tech.md:171` ("Builds are async and eventually consistent").
- **Chạy:** `spike_search.py` mục 4, 10, 11; `spike_timing.py` (poll 0,1 s; tạo hai index bằng `create_search_indexes([VEC, TXT])` sau khi đã có dữ liệu; "đủ searchable" = `$search` `exists`+`equals` rồi `$count` bằng số bản ghi, và `$vectorSearch` có filter trả đủ `n`).
- **Kết quả (máy dev, Colima):**

  | Tình huống | Tới cả hai `queryable` | Tới khi đủ bản ghi tìm được |
  |---|---|---|
  | 40 chunk, 3 lần | 0,13–0,14 s | text 0,13–0,14 s; vector 0,13–0,15 s |
  | 60 chunk (lần đầu sau khi container vừa lên) | 0,65 s | — |
  | 60 chunk (lần sau) | 0,32 s | — |
  | 2.000 chunk | 0,67 s | text 0,73 s; vector 0,79 s |
  | collection rỗng | 0,29 s | — |
  | chèn 1 bản ghi khi index đã READY | — | thấy trong `$vectorSearch` sau 0,66 s, trong `$search` sau 0,67 s |

  Timeout 60–120 s của M2a (`m2a:106`, `:112`) dư nhiều; nhưng phải chờ, không truy vấn ngay sau khi ghi.

### A12. Index unique cho khoá idempotent; `ensure_indexes` gọi hai lần — ĐÚNG

- **Plan:** `m1b:35` (B4, index unique), `m1b:156` (index unique `idempotencyKey`, index `{type:1, status:1, availableAt:1}`), `m1b:123` (`ensure_indexes` gọi hai lần không lỗi).
- **Chạy (`spike_queue.py` mục 1):** `await jobs.create_index("idempotencyKey", unique=True)` hai lần; `create_index([("type",1),("status",1),("availableAt",1)])`; rồi `create_index("idempotencyKey")` (không unique).
- **Kết quả:** trả `idempotencyKey_1`, `type_1_status_1_availableAt_1`; gọi lại cùng spec → trả tên, không lỗi. Cùng khoá khác tuỳ chọn → `OperationFailure` code 86 `IndexKeySpecsConflict` (đổi định nghĩa index phải đặt tên mới hoặc drop trước).

### A13. Lớp lỗi khi trùng khoá — ĐÚNG

- **Plan:** `m1b:55` ("bắt `DuplicateKeyError`, trả job cũ").
- **Kết quả:** `insert_one` trùng → `pymongo.errors.DuplicateKeyError` (`pymongo/errors.py:284`; MRO `DuplicateKeyError → WriteError → OperationFailure → PyMongoError`), `e.code == 11000`, `e.details["keyValue"] == {"idempotencyKey": "ingestion:665f…0101"}`, `e.details["keyPattern"] == {"idempotencyKey": 1}`. Lưu ý: `insert_many` trùng ném `BulkWriteError` (không phải `DuplicateKeyError`), `details["writeErrors"][0]["code"] == 11000`.

### A14. Enqueue đồng thời cùng `documentId` → một job — ĐÚNG

- **Plan:** `m1b:146` (`test_concurrent_enqueue_creates_one_job`, `asyncio.gather` 5 lời gọi).
- **Chạy:** `insert_one` → bắt `DuplicateKeyError` → `find_one({"idempotencyKey": key})`; `asyncio.gather` 5 và 50 lời gọi.
- **Kết quả:** 5 → `created=1`, 1 `_id` chung, không lời gọi nào nhận `None`, 1 bản ghi; 50 → như vậy. Phương án khác `update_one({"idempotencyKey": key}, {"$setOnInsert": …}, upsert=True)` với 5 client riêng, 50 lời gọi: 1 `upserted`, 49 `matched`, **0** `DuplicateKeyError` (server 8.0.4 tự thử lại upsert trùng khoá), 1 bản ghi. Cả hai cách đều đúng; cách của plan cần bắt lỗi, cách upsert thì không.

### A15. Gọi lại khi job `failed` → chính job đó về `queued` — ĐÚNG

- **Plan:** `m1b:35` (B4), `m1b:147`.
- **Chạy:** `find_one_and_update({"idempotencyKey": key, "status": "failed"}, {"$set": {"status": "queued", "stage": "queued", "attempts": 0, "error": None, …}, "$unset": {"leaseToken": "", "lockedUntil": ""}}, return_document=ReturnDocument.AFTER)`.
- **Kết quả:** `{'status': 'queued', 'attempts': 0, 'error': None}`, cùng `_id`.

### A16. Nhận job nguyên tử bằng `find_one_and_update` lọc `type` **và** `status` — ĐÚNG

- **Plan:** `m1b:36` (B5), `m1b:53` (Review Focus 1), `m1b:149`.
- **Chạy (`spike_queue.py` mục 5–6):**
  ```python
  await coll.find_one_and_update(
      {"type": {"$in": list(types)},
       "$or": [{"status": "queued", "availableAt": {"$lte": now}},
               {"status": "running", "lockedUntil": {"$lt": now}}]},
      {"$set": {"status": "running", "leaseToken": token, "lockedUntil": now + timedelta(seconds=300), "updatedAt": now},
       "$inc": {"attempts": 1}},
      sort=[("availableAt", ASCENDING)], return_document=ReturnDocument.AFTER)
  ```
- **Kết quả:** một job, `asyncio.gather` 2/5 claimer dùng chung client và 5/20 claimer mỗi cái một `AsyncMongoClient` riêng → luôn đúng **1** người thắng, `attempts == 1`. 30 job, 4 **tiến trình** (`multiprocessing` spawn), mỗi tiến trình lặp claim tới khi hết: nhận `[7, 7, 7, 9]` = 30, 30 id khác nhau, không job nào `attempts > 1`.

### A17. Worker chỉ nhận đúng `type` của mình — ĐÚNG

- **Plan:** `m1b:142` (`types` rỗng → `ValueError`), `m1b:150`.
- **Kết quả:** chỉ có job `assessment` → `claim(types=("ingestion",))` trả `None`, job vẫn `queued`, `attempts == 0`; `claim(types=("assessment",))` → `('running', 1)`. `types` rỗng (`{"$in": []}`) → server **không lỗi**, chỉ trả `None`: `ValueError` phía client như plan là cần thiết để không âm thầm bỏ việc.

### A18. Lease hết hạn bị nhận lại; token cũ thua — ĐÚNG

- **Plan:** `m1b:36` (B5), `m1b:151`.
- **Chạy (clock giả):** claim A lúc `t0`; claim B lúc `t0+299 s` → `None`; lúc `t0+301 s` → token mới, `attempts == 2`; `update_one({"_id": id, "leaseToken": token_A}, …)`.
- **Kết quả:** token cũ: `matched_count=0, modified_count=0`; token mới: `matched=1, modified=1`. `heartbeat` lặp lại cùng giá trị: `matched=1, modified=0` → `heartbeat`/`complete` phải xét `matched_count`, không xét `modified_count`.

### A19. `datetime` của job: so sánh với clock và JSON — SAI (thiếu `tz_aware=True` và độ chính xác ms)

- **Plan:** `m1b:139` (`Job.created_at: datetime`), `m1b:142` (`clock: Callable[[], datetime] = <utc now>`), `m1b:152` (`availableAt = now + 30 s × attempts`), F2/F3 ở `index.md:160-161`, `:180-181` (`"createdAt": "2026-12-11T08:00:00Z"`). Plan không nói gì về `tz_aware`.
- **Chạy (`spike_queue.py` mục 9, `spike_dt_json.py`):** ghi `datetime(2026,12,11,8,0,0,123456, tzinfo=UTC)` rồi đọc lại với client mặc định và `tz_aware=True`; đưa qua `BaseModel` có field `datetime` rồi `model_dump_json()`.
- **Kết quả:**
  - Mặc định (`tz_aware=False`): đọc ra `datetime(2026,12,11,8,0,0,123000)` **không tzinfo**; `t0 <= d["createdAt"]` (clock aware) → `TypeError: can't compare offset-naive and offset-aware datetimes`; JSON `"2026-12-11T08:00:00"` (thiếu `Z`, khác F2).
  - `tz_aware=True`: tzinfo `UTC`; JSON `"2026-12-11T08:00:00Z"` (khớp F2).
  - Mọi trường hợp: BSON chỉ giữ **mili giây**: giá trị đọc lại `!= t0`, `== t0.replace(microsecond=123000)`. Test so `availableAt == now + 30 s` với clock giả có micro giây lẻ sẽ fail; JSON có phần lẻ thì in `.123000Z`.
- **Cách đúng:** `AsyncMongoClient(uri, tz_aware=True)` trong `build_deps` và mọi client của test; clock giả trả thời điểm có `microsecond % 1000 == 0` (hoặc so sau khi cắt về ms).

### A20. GridFS từ Python: `AsyncGridFSBucket(db, bucket_name=…).open_download_stream(ObjectId(id))` — ĐÚNG

- **Plan:** `m1b:9`, `m1b:202` (`gridfs.asynchronous.AsyncGridFSBucket(db, bucket_name=…).open_download_stream(ObjectId(id))`; không có file → `StorageNotFound`).
- **Chạy (`spike_gridfs.py`):** như plan.
- **Kết quả:** `AsyncGridFSBucket.__init__(db, bucket_name='fs', chunk_size_bytes=261120, …)` (`gridfs/asynchronous/grid_file.py:481`); `from gridfs import AsyncGridFSBucket` là cùng lớp. `open_download_stream` là `async def` (`:756`), `AsyncGridOut.read` cũng `async` (`:1718`): `stream = await bucket.open_download_stream(ObjectId(sid)); data = await stream.read()`. Id không có → `gridfs.errors.NoFile` (`gridfs/errors.py:30`) ném ngay tại `await open_download_stream(...)` (`grid_file.py:783-784` gọi `await gout.open()`), không đợi tới `read()`. Truyền chuỗi hex thay vì `ObjectId` → cũng `NoFile` (vì `_id` lưu dạng ObjectId). File rỗng đọc ra `b''`, `length 0`. `delete` id không có → `NoFile`.

### A21. NestJS ghi, `ai-worker` đọc cùng bucket `documents` — ĐÚNG

- **Plan:** `m1b:33` (B2), `m1i:31` (J3), `index.md:84` (`storageId` là id GridFS bucket `documents`).
- **Chạy:** `spike_node.js write` ghi `spec.md` (tiếng Việt, metadata `{assignmentId, version}`) bằng `mongoose.mongo.GridFSBucket`; `spike_gridfs.py <id>` đọc; Python ghi lại một file, `spike_node.js read <id>` đọc.
- **Kết quả:** Python đọc đúng 53 byte `'# Đề mẫu\n\nNội dung tiếng Việt cho GridFS.\n'`, `metadata == {'assignmentId': '665f…0201', 'version': '2'}`, `filename == 'spec.md'`. Node đọc file của Python đúng nội dung và metadata, `chunkSize 261120` (cùng mặc định hai driver). Id do Node trả (`up.id`) là `ObjectId`; `toHexString()` là chuỗi 24 hex dùng làm `storageId`.

### A22. `new mongoose.mongo.GridFSBucket(connection.db, { bucketName: 'documents' })` với `@InjectConnection()` — ĐÚNG

- **Plan:** `m1e:118`.
- **Kết quả:** `mongoose.mongo.GridFSBucket === mongodb.GridFSBucket` → `true`. `connection.db` là `undefined` trước `asPromise()` và là `Db` sau đó; `@nestjs/mongoose` 11.0.3 tạo kết nối bằng `mongoose.createConnection(uri, …)` rồi `return connection.asPromise()` (`@nestjs/mongoose/dist/mongoose-core.module.js:114-119`), nên lúc inject `db` đã có. Kiểu là `readonly db: mongodb.Db | undefined` (`mongoose/types/connection.d.ts:109`); backend tắt `strictNullChecks` (`backend/tsconfig.json:28`) nên biên dịch được. `InjectConnection` có ở `@nestjs/mongoose/dist/common/mongoose.decorators.d.ts:2`.

### A23. `GridFsStorage.delete` "không lỗi khi không còn file" bằng `bucket.delete(id)` — SAI (driver ném lỗi)

- **Plan:** `m1e:118` (`abstract delete(storageId): Promise<void>` — "`delete` không lỗi khi không còn file"), `m1e:130` ("xoá hai lần không lỗi").
- **Chạy (`spike_node.js write`):** `await bucket.delete(id)` hai lần.
- **Kết quả:** lần 1 ok; lần 2 → `MongoRuntimeError: File not found for id 6b1b70d6…` (`mongodb/lib/gridfs/index.js:88-91`; driver vẫn xoá chunk mồ côi trước khi ném, `:86-87`). Gọi thẳng `bucket.delete` sẽ làm test "xoá hai lần" đỏ và làm `DELETE …/spec-versions/:id` lỗi khi file đã mất.
- **Cách đúng:**
  ```ts
  async delete(storageId: string): Promise<void> {
    try {
      await this.bucket.delete(new mongoose.Types.ObjectId(storageId));
    } catch (err) {
      if (err instanceof mongoose.mongo.MongoRuntimeError && err.message.startsWith('File not found for id')) return;
      throw err;
    }
  }
  ```

### A24. Đọc lại bằng `openDownloadStream` (test GridFS của backend) — ĐÚNG

- **Plan:** `m1e:130`.
- **Kết quả:** đọc lại khớp byte. Id không có: `openDownloadStream` trả stream, lỗi đến qua sự kiện `error`: `MongoRuntimeError`, `code = 'ENOENT'`, `FileNotFound: file … was not found` — test phải nghe `error` của stream (hoặc bọc trong `Promise`).

### A25. Cấp số phiên bản bằng `findOneAndUpdate({_id}, {$inc: {specVersionSeq: 1}}, {new: true})` — ĐÚNG

- **Plan:** `m1e:33` (E3), `m1e` Review Focus 3.
- **Chạy:** model Mongoose `{specVersionSeq: Number default 0}`, 10 lời gọi `Promise.all`.
- **Kết quả:** giá trị trả về sắp xếp `[1,2,…,10]`, không trùng. `{returnDocument: 'after'}` cũng chạy (11). `_id` không có → `null`.

### K1. Hành vi trên Atlas thật (cluster Free) — KHÔNG KIỂM ĐƯỢC

Spike chỉ chạy atlas-local 8.0.4, không dùng tài khoản Atlas. Không kiểm được: giới hạn 3 search index và 3 KB định nghĩa của Free (M2a-2, `m2a:29`, `:113`; atlas-local không áp giới hạn này — đo kích thước JSON: vector 264 byte, text 236 byte), và việc Atlas thật có chấp nhận `$vectorSearch` thiếu `numCandidates` như atlas-local không (A8). Code luôn truyền `numCandidates` thì không phụ thuộc.

### K2. Python 3.12 (CI) — KHÔNG KIỂM ĐƯỢC

Máy không có `python3.12` hay `uv`; mọi lệnh chạy trên 3.14.7. Các API trên là của pymongo 4.20.2, không phụ thuộc phiên bản Python theo những gì quan sát, nhưng chưa chạy trên 3.12.

---

## B. Phát hiện phụ cho M2a (dùng `kbchunks` do M1b ghi)

### B1. `create_search_index` trên collection chưa có — SAI với `ensure_search_indexes` của M2a

- **Plan:** `m2a:102` (`ensure_search_indexes`: `create_search_index` cho index chưa có), `m2a:111` (`test_ensure_creates_both_and_is_idempotent` — "database mới"), `m2a:36` (gọi khi khởi động `ai-api`, có thể trước khi có chunk nào).
- **Chạy:** `await db["no_such_coll"].create_search_index(vector_model("v_missing"))`.
- **Kết quả:** `OperationFailure` code 26 `NamespaceNotFound`: "Collection 'spike_mongo.no_such_coll' does not exist."; collection không được tự tạo. Trên database mới, M2a sẽ log `search_index_ensure_failed` và không có index. (Script cũ đã biết điều này: `deploy/mongo/search-indexes.js:42-43`.)
- **Cách đúng:** trước khi tạo, `if name not in await db.list_collection_names(): await db.create_collection(name)` (bắt `CollectionInvalid` nếu hai tiến trình cùng tạo).

### B2. Bản ghi `DOES_NOT_EXIST` sau khi drop collection — SAI nếu coi "có tên trong list" là "đã có index"

- **Plan:** `m2a:100-102` (`IndexState.exists`, `ensure` chỉ tạo index chưa có).
- **Chạy (`spike_stale.py`, `spike_stale2.py`):** tạo index → drop collection → tạo lại collection cùng tên → `list_search_indexes`.
- **Kết quả:** ngay sau đó list trả `('kb_chunk_vector', 'DOES_NOT_EXIST', False)` với `id` của index cũ; bản ghi tự mất trong ≤ 5 s (lần đo: còn ở t=0 s, mất ở t=5 s). `create_search_index` cùng tên khi đang ở trạng thái này chạy được và index mới `READY` sau 0,02–2 s.
- **Cách đúng:** `exists = ix is not None and ix.get("status") != "DOES_NOT_EXIST"`; index `DOES_NOT_EXIST` thì tạo lại.

### B3. Tạo lại index đã có — ĐÚNG (`test_existing_index_is_not_modified`, `m2a:114`)

Cùng tên cùng định nghĩa → trả tên, không lỗi (cả `create_search_indexes` cho hai index). Cùng tên khác định nghĩa → `OperationFailure` code 68 `IndexAlreadyExists` "already exists with a different definition. Drop it first if needed."; `latestDefinition` giữ nguyên định nghĩa cũ. `ensure` nên bắt code 68 khi có tiến trình khác vừa tạo.

### B4. So `latestDefinition` với định nghĩa mong đợi "chỉ các khoá mình khai báo" — ĐÚNG (`m2a:101`)

Vector index: `latestDefinition` trả nguyên văn. Text index: server thêm mặc định vào field `string`: `{"type": "string", "indexOptions": "offsets", "store": true, "norms": "include"}`; field `token` giữ nguyên; thứ tự khoá trong `fields` bị đổi. So bằng `==` cả dict sẽ luôn `matches=False`; so tập con theo khoá như plan thì đúng.

### B5. `$project` bỏ `embedding` và thêm `score: {"$meta": "vectorSearchScore"}` cùng một stage — ĐÚNG (`m2a:135`)

`{"$project": {"embedding": 0, "score": {"$meta": "vectorSearchScore"}}}` chạy: trả mọi field trừ `embedding`, có `score`. Cách khác `{"$set": {"score": {"$meta": …}}}, {"$unset": "embedding"}` cho cùng khoá.

### B6. `numCandidates: max(num_candidates, k)`, `limit: k` — ĐÚNG (`m2a:35`, `:135`)

Thoả `limit ≤ numCandidates`; còn phải giữ `1 ≤ k` và `numCandidates ≤ 10000` (A8).

### B7. `$search` `compound.must` + `filter` `equals` trên field `token`, `$meta: "searchScore"` — ĐÚNG (`m2a:135`)

Xem A9. Thêm: `equals` với giá trị `ObjectId` trên field `token` chuỗi → `[]` không lỗi; `text` trên path ngoài mapping (`ref`) → `[]` không lỗi.

### B8. Index chưa có / chưa sẵn sàng → không được trả rỗng âm thầm — ĐÚNG (cần `ready()` như `m2a:43`, `:135`)

`$vectorSearch` và `$search` với tên index không tồn tại → `[]`, **không lỗi**. Truy vấn khi index đang build → `OperationFailure` code 8 "cannot query vector index … while in state INITIAL_SYNC". Vì nhánh "không có index" im lặng, kiểm `queryable` trước như plan là bắt buộc; lỗi code 8 lúc build ánh xạ được vào `index_not_ready`.

### B9. `wait_searchable` bằng `$search` `exists` + filter — ĐÚNG (`m2a:106`)

`[{"$search": {"index": "kb_chunk_text", "compound": {"filter": [{"exists": {"path": "text"}}, {"equals": {"path": "documentId", "value": d}}, {"equals": {"path": "ingestRunId", "value": r}}]}}}, {"$count": "n"}]` → `[{'n': 30}]` đúng số chunk của lượt (30/60 bản ghi trong collection).

### B10. Fixture `search_db` phạm vi module với `anyio_backend` của M1b — SAI nếu `anyio_backend` để phạm vi mặc định

- **Plan:** `m1b:93` (fixture `anyio_backend` → `"asyncio"`, không ghi scope), `m2a:139` (fixture `search_db` scope module, mở `AsyncMongoClient`).
- **Chạy:** `pt_func/` (`@pytest.fixture def anyio_backend()` + `@pytest.fixture(scope="module") async def module_db()`), `pt_session/` (`@pytest.fixture(scope="session") def anyio_backend()`), anyio 4.16.0, pytest 8.4.2. Thêm `spike_queue.py` mục 12: một `AsyncMongoClient` dùng qua hai `asyncio.run`.
- **Kết quả:** `pt_func`: hai test dùng fixture `db` phạm vi function (mỗi test một client) pass; test dùng `module_db` → `ScopeMismatch: You tried to access the function scoped fixture anyio_backend with a module scoped request object` (`anyio/pytest_plugin.py:133`). `pt_session`: 2 test dùng chung một client phạm vi module pass. Dùng client qua event loop khác → `RuntimeError: Cannot use AsyncMongoClient in different event loop`.
- **Cách đúng:** trong `ai/tests/conftest.py` của M1b: `@pytest.fixture(scope="session") def anyio_backend(): return "asyncio"`.

### B11. Kích thước định nghĩa < 3 KB — ĐÚNG (`m2a:113`)

`len(json.dumps(definition))`: vector 264, text 236.

---

## Chỉ dẫn cho implementer

1. Client (M1b `build_deps`, mọi fixture test):
   ```python
   from pymongo import AsyncMongoClient
   client = AsyncMongoClient(settings.mongodb_uri, tz_aware=True)   # dev/test URI phải có ?directConnection=true
   db = client[settings.mongodb_db]
   ...
   await client.close()                                             # close là coroutine
   ```
   Một client gắn với event loop tạo ra nó; tạo trong lifespan / trong `asyncio.run` của worker / trong fixture. `ai/tests/conftest.py`: `@pytest.fixture(scope="session") def anyio_backend(): return "asyncio"`.
2. Health: `await client.admin.command("ping")`; bắt `pymongo.errors.PyMongoError` (thực tế là `ServerSelectionTimeoutError`) → 503.
3. Cursor: `find(...)` không `await`; `aggregate`, `list_search_indexes`, `list_indexes` phải `await` rồi mới `to_list()`/`async for`:
   ```python
   cur = await coll.aggregate(pipeline); rows = await cur.to_list()
   cur = await coll.list_search_indexes(); idx = {i["name"]: i for i in await cur.to_list()}
   ```
4. Index của `jobs`: `await jobs.create_index("idempotencyKey", unique=True)`; `await jobs.create_index([("type", 1), ("status", 1), ("availableAt", 1)])` (gọi lại an toàn).
5. Enqueue idempotent:
   ```python
   from pymongo.errors import DuplicateKeyError
   try:
       await jobs.insert_one(doc); created = True
   except DuplicateKeyError:
       doc = await jobs.find_one({"idempotencyKey": key}); created = False
   ```
   `insert_many` ném `BulkWriteError`, không phải `DuplicateKeyError`.
6. Claim (B5) — đúng mẫu đã chạy ở A16, `return_document=ReturnDocument.AFTER` (`from pymongo import ReturnDocument`); `types` rỗng phải chặn ở client. `heartbeat`/`complete`/`fail`: `res = await jobs.update_one({"_id": oid, "leaseToken": token, "status": "running"}, {...}); return res.matched_count == 1`.
7. Thời gian: clock trả `datetime` aware UTC; BSON cắt về mili giây — clock giả dùng `datetime(..., microsecond=0, tzinfo=UTC)` hoặc so sau khi cắt `microsecond // 1000 * 1000`.
8. Id từ HTTP (`GET /v1/jobs/{jobId}`, `POST /v1/jobs/query`): `ObjectId("x")` ném `bson.errors.InvalidId`; lọc bằng `ObjectId.is_valid(s)` để trả 404 / bỏ qua thay vì 500. `kbdocuments._id` và các id trong `kbpages`/`kbchunks` là chuỗi, truy vấn bằng chuỗi.
9. GridFS (Python):
   ```python
   from gridfs import AsyncGridFSBucket
   from gridfs.errors import NoFile
   bucket = AsyncGridFSBucket(db, bucket_name="documents")
   try:
       stream = await bucket.open_download_stream(ObjectId(storage_id))
   except NoFile as e:
       raise StorageNotFound(storage_id) from e
   data = await stream.read()
   ```
10. GridFS (NestJS): `new mongoose.mongo.GridFSBucket(connection.db, { bucketName: 'documents' })`; lưu: `const up = bucket.openUploadStream(filename, { metadata }); up.end(buffer)` rồi chờ `finish`, trả `up.id.toHexString()`; xoá phải bắt `MongoRuntimeError` "File not found for id" (A23).
11. Cấp phiên bản: `Assignment.findOneAndUpdate({ _id }, { $inc: { specVersionSeq: 1 } }, { new: true })` — nguyên tử, đã kiểm 10 lời gọi đồng thời.
12. Search index (M2a): tạo collection trước (`create_collection`), coi `status == "DOES_NOT_EXIST"` là chưa có, sẵn sàng khi `ix["queryable"] is True`, bắt code 68 khi tạo trùng; `$vectorSearch` lọc bằng **chuỗi** (dữ liệu M1b là chuỗi), `1 ≤ limit ≤ numCandidates ≤ 10000`, không kèm `numCandidates` khi `exact: True`; kiểm `queryable` trước khi truy vấn vì index không tồn tại cho kết quả rỗng không lỗi; điểm cosine = `(1 + cos) / 2`; chờ ~1 s sau khi ghi chunk mới tìm thấy (đo 0,13–0,8 s).

---

## Kiểm tra lại

Người kiểm tra thứ hai, chạy độc lập ngày 2026-12-11 trong `<scratch>/spikes/check-mongo/` (script `check_a19.py`, `check_a23.js`, `ts/fix.ts`, `check_a6.py`, `check_a22.js`, `check_b1.py`; output `out_*.txt`). Database `spike_check_mongo`, đã drop; không có tiến trình nền nào còn chạy; container `mongo` không bị đụng.

Phiên bản: Python 3.14.7 (vẫn không có `python3.12` hay `uv` trên máy), venv mới cài từ PyPI: `pymongo` 4.20.2, `fastapi` 0.166.0 (kéo `pydantic` 2.14.4, `pydantic-core` 2.50.5, `starlette` 1.10.0), `httpx` 0.29.0, `anyio` 4.16.0, `pytest` 8.4.2. Node v26.4.0 với `backend/node_modules` (chỉ đọc): `mongodb` 6.18.0, `mongoose` 8.18.2, `@nestjs/mongoose` 11.0.3, `@nestjs/core` 10.4.20, `typescript` 5.9.2. MongoDB atlas-local 8.0.4 ở `127.0.0.1:27017`.

Chọn 3 claim mà sai thì implementer tốn nhiều nhất: A19 (chạm mọi test của `JobQueue` và hợp đồng JSON F2, lỗi nửa im lặng), A23 (test M1e và route xoá phiên bản), A6 (claim "(chưa kiểm chứng)" duy nhất của M1 về cursor async, cùng luật cho `aggregate`). Thêm hai kiểm tra phụ: A22 (phần NestJS của claim này dựa trên đọc source) và B1 (lỗi im lặng trên database mới).

### KL-A19 (tz_aware và độ chính xác ms) — XÁC NHẬN, kèm hai chi tiết mới

- **Chạy (`check_a19.py`):** ghi `datetime(2026,12,11,8,0,0,123999, tzinfo=UTC)` bằng `AsyncMongoClient(uri)` và `AsyncMongoClient(uri, tz_aware=True)`, đọc lại; so với giá trị gốc; đưa qua route FastAPI thật có `response_model=JobView` (alias camelCase) rồi đọc body bằng `TestClient`.
- **Kết quả:**
  - Mặc định: `datetime(2026,12,11,8,0,0,123000)` không tzinfo; `t0 <= got` → `TypeError: can't compare offset-naive and offset-aware datetimes`; body `{"jobId":"j1","createdAt":"2026-12-11T08:00:00"}` (thiếu `Z`, khác F2 `index.md:160`).
  - `tz_aware=True`: body `"2026-12-11T08:00:00Z"`, khớp F2.
  - BSON **cắt** về ms, không làm tròn: `123999` → `123000`. `availableAt == t0 + 30 s` là `False` ở cả hai chế độ.
  - Mới 1: so `==` giữa naive và aware **không** ném lỗi mà trả `False`; chỉ so thứ tự (`<`, `<=`) mới ném `TypeError`. Thiếu `tz_aware` thì test kiểu `assert job.available_at == clock() + timedelta(...)` đỏ như assert thường, dễ bị hiểu nhầm là lỗi logic.
  - Mới 2: với `tz_aware=True`, `tzinfo` là `bson.tz_util.FixedOffset(timedelta(0), 'UTC')`, không phải `datetime.UTC`: `got.tzinfo is UTC` → `False` (so `==` giữa hai datetime vẫn đúng). Thêm `tzinfo=UTC` (`AsyncMongoClient(uri, tz_aware=True, tzinfo=UTC)`) thì `tzinfo` là `datetime.timezone.utc`, `is UTC` → `True` (`check_b1.py`).
  - Truy vấn phía server (`{"availableAt": {"$lte": now_aware}}`) đúng ở cả hai chế độ (đếm 1): lỗi chỉ nằm ở phía Python.
- **Kết luận:** A19 đúng là SAI so với plan; cách sửa của spike đúng. Nên dùng `AsyncMongoClient(uri, tz_aware=True, tzinfo=UTC)`.

### KL-A23 (`GridFSBucket.delete` lần hai) — XÁC NHẬN; cách sửa chạy được và qua `tsc`

- **Chạy (`check_a23.js`):** `mongoose.createConnection(uri).asPromise()`, `new mongoose.mongo.GridFSBucket(conn.db, { bucketName: 'documents' })`, lưu một file, `await bucket.delete(oid)` hai lần; xoá id chưa từng có; tạo chunk mồ côi (xoá tay bản ghi `documents.files`) rồi `delete`; chạy hàm `delete` có `try/catch` mà spike đề xuất hai lần; `openDownloadStream` id đã xoá.
- **Kết quả:**
  - Lần 2: ném `MongoRuntimeError`, `message = "File not found for id 6b1b72ef…"`, `code === undefined` (không bắt theo `code` được), `instanceof mongoose.mongo.MongoError` → `true`, `instanceof MongoServerError` → `false`. Nguồn: `backend/node_modules/mongodb/lib/gridfs/index.js:86-87` (xoá chunk mồ côi), `:91` (`throw new MongoRuntimeError`).
  - Id chưa từng có: cũng ném lỗi trên. Chunk mồ côi: trước 2, sau 0, vẫn ném lỗi.
  - Hàm sửa của spike (A23 "Cách đúng"): gọi hai lần không lỗi. Bản TS (`ts/fix.ts`) qua `tsc -p` với `backend/tsconfig.json` (TS 5.9.2), exit 0; đối chứng âm `mongoose.mongo.NoSuchError` → `TS2339`, nên type-check là thật.
  - A24 kèm theo: `openDownloadStream` id không có → sự kiện `error`, `MongoRuntimeError`, `code = 'ENOENT'`.
- **Kết luận:** A23 đúng là SAI so với plan; dùng nguyên cách sửa của spike.

### KL-A6 (`async for ix in coll.list_search_indexes(name)`) — XÁC NHẬN

- **Chạy (`check_a6.py`):** `inspect.iscoroutinefunction` trên `AsyncCollection`; tạo vector index 4 chiều; chạy nguyên văn dạng của `maps/tech.md:171`; chạy dạng sửa và poll tới `queryable`; thử `aggregate` không `await`; chạy `$vectorSearch` bằng dạng sửa.
- **Kết quả:**
  - `list_search_indexes` (`pymongo/asynchronous/collection.py:2629`), `aggregate` (`:2943`), `list_indexes` (`:2500`) là coroutine function; `find` (`:1738`) thì không.
  - Dạng plan: `TypeError: 'async for' requires an object with __aiter__ method, got coroutine` và `RuntimeWarning: coroutine 'AsyncCollection.list_search_indexes' was never awaited`. `aggregate` không `await`: cùng `TypeError`.
  - Dạng sửa: `await coll.list_search_indexes("kb_chunk_vector")` trả `AsyncCommandCursor`; `await cur.to_list()` chạy; `[i["name"] async for i in await coll.list_search_indexes()]` → `['kb_chunk_vector']`. Khoá: `id, latestDefinition, latestVersion, name, queryable, status, type`; `queryable` kiểu `bool`, `True` sau 0,11 s, `status = "READY"`.
  - `await (await coll.aggregate(pipeline)).to_list()` với `$vectorSearch` → `[{'text': 'x', 'score': 1.0}]`; `async for d in coll.find(...)` không cần `await`.
- **Kết luận:** A6 đúng là SAI so với plan; cách sửa của spike đúng.

### KL-A22 (phụ: `connection.db` có sẵn khi provider được tạo) — XÁC NHẬN bằng chạy Nest thật

- **Chạy (`check_a22.js`):** dựng `NestFactory.createApplicationContext` với `MongooseModule.forRootAsync({ useFactory })` (giống `backend/src/app.module.ts:16-22`) và `StorageModule` có provider gắn `@InjectConnection()`; constructor ghi lại `connection.db` và `readyState` rồi tạo `GridFSBucket` ngay.
- **Kết quả:** tại constructor `connection.db.databaseName === 'spike_check_mongo'`, `readyState === 1`; upload qua bucket tạo trong constructor chạy. Khớp `@nestjs/mongoose/dist/mongoose-core.module.js:113-119` (`return connection.asPromise()`). Tạo bucket trong constructor là an toàn, không cần `onModuleInit`.

### KL-B1 (phụ: `create_search_index` trên collection chưa có) — XÁC NHẬN

- **Chạy (`check_b1.py`):** `await db["no_such_coll"].create_search_index(model)`; rồi `create_collection` và gọi lại.
- **Kết quả:** `OperationFailure` code 26 `NamespaceNotFound`; collection không được tạo ngầm; sau `create_collection` thì trả tên index.

### Tổng kết kiểm tra lại

5/5 claim đã chạy lại đều khớp spike (3 SAI chính A6, A19, A23 xác nhận là SAI; A22 và B1 xác nhận). Bổ sung cho "Chỉ dẫn cho implementer" mục 1 và 7: dùng `AsyncMongoClient(uri, tz_aware=True, tzinfo=UTC)`. Khi so thời gian trong test, nhớ rằng BSON cắt (không làm tròn) về ms, và `==` giữa naive và aware trả `False` chứ không ném lỗi. Chưa kiểm: các claim còn lại của spike, và Python 3.12 (K2 vẫn mở).
