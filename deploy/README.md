# Môi trường dev bằng Docker Compose

`deploy/compose.dev.yml` (project `smartassign-dev`) chạy MongoDB và service AI khi dev. Backend và frontend vẫn chạy trên máy.

| Service | Cổng | Vai trò | Giới hạn RAM | RAM đo được (2026-12-11) |
| --- | --- | --- | --- | --- |
| `mongo` | `127.0.0.1:27017` | MongoDB Atlas local (`mongodb/mongodb-atlas-local:8.0.4`) | không đặt | ≈ 585 MiB (volume đã có dữ liệu test) |
| `ai-api` | `127.0.0.1:8100` | FastAPI của `ai/`: nhận job nạp đề, stream câu trả lời | `768m` | ≈ 101 MiB |
| `ai-worker` | không mở cổng | Cùng image với `ai-api`, chạy `python -m jobs.worker`: đọc file từ GridFS, chia đơn vị, embedding | `1536m` | ≈ 101 MiB (lúc nghỉ và khi nạp đề mẫu DOCX, PDF) |

Số đo bằng `docker stats --no-stream` với `LLM_PROVIDER=fake`. Bộ đọc chạy trong tiến trình con tự giới hạn 1.024 MiB (`READER_MAX_MEMORY_MB`), nên `ai-worker` được 1.536 MiB; đề mẫu đọc xong dưới một giây nên lần đo không bắt được đỉnh của tiến trình con. Một file đề lớn hay một PDF nén bất thường không ăn được quá giới hạn này.

Hai cổng chỉ mở trên `127.0.0.1` của máy: `mongo` không bật xác thực, máy khác trong cùng mạng không được kết nối.

## Yêu cầu: Colima

Chạy container bằng [Colima](https://github.com/abiosoft/colima) (theo hướng dẫn cài trong tài liệu chính thức của Colima), cùng `docker` CLI và Compose plugin. Không cài Docker Desktop. Homebrew cài Compose nhưng không đăng ký nó làm plugin của `docker` (mục "Caveats" của `brew info docker-compose`), nên phải tạo liên kết vào `~/.docker/cli-plugins`:

```bash
brew install colima docker docker-compose
mkdir -p ~/.docker/cli-plugins
ln -sfn "$(brew --prefix)/opt/docker-compose/bin/docker-compose" ~/.docker/cli-plugins/docker-compose
docker compose version   # phải in ra phiên bản, không báo "'compose' is not a docker command"
docker context show      # phải in ra: colima
```

VM Colima cần ít nhất 4 CPU và 8 GiB RAM: ba service trên cần khoảng 0,8 GiB lúc mới khởi động, khoảng 2 GiB sau vài lượt test (mục "Search index (M2)"), và tới khoảng 4,3 GiB khi hai service AI chạm giới hạn, VM còn dùng chung với project khác. Tạo VM và đổi CPU/RAM của VM là việc của chủ repo: đổi VM dừng mọi project đang chạy trong đó.

Xem VM và RAM đang dùng:

```bash
colima list                 # cột CPUS, MEMORY của VM
docker stats --no-stream    # RAM từng container, gồm cả project khác
```

Thiếu RAM (container bị OOM, `ai-worker` thoát với mã 137) thì báo chủ repo; không tự dừng hay khởi động lại VM, không dừng container của project khác.

## Biến cho `ai-api` và `ai-worker`

Compose nội suy biến của hai service từ `deploy/.env` (git bỏ qua). Tạo file từ mẫu rồi điền bằng trình soạn thảo, không `cat` hay `echo` file đó:

```bash
cp deploy/.env.example deploy/.env
```

- `AI_SERVICE_TOKEN` bắt buộc (>= 32 ký tự, sinh bằng `openssl rand -hex 32`), trùng `AI_SERVICE_TOKEN` của `backend/.env`.
- `LLM_PROVIDER` trống thì compose dùng `fake` (không cần key). Chạy model thật phải đặt `LLM_PROVIDER=real` có chủ đích, kèm `GEMINI_API_KEY`; route phụ dự phòng mặc định là `groq`, nên cần thêm `GROQ_API_KEY` hoặc đổi `AUX_MODEL_PRIMARY`/`AUX_MODEL_FALLBACK`. Cả `ai-api` lẫn `ai-worker` dựng client LLM, nên hai service nhận cùng bộ biến.
- E2E cần `FAKE_LLM_MIN_COVERAGE=0.6` và `FULL_CONTEXT_TOKEN_BUDGET=10000`, đặt trong shell theo `../e2e/README.md`; máy dev để trống cả hai.
- Biến còn lại bỏ trống thì `ai` dùng mặc định trong `ai/app/settings.py`.
- Biến đặt trong shell thắng giá trị trong `deploy/.env` (đã thử với Compose 5.2.0: `AI_SERVICE_TOKEN=x docker compose -f deploy/compose.dev.yml config --format json | jq -r '.services["ai-api"].environment.AI_SERVICE_TOKEN | length'` in `1` dù file có giá trị khác).
- Thiếu biến bắt buộc thì `ai-api` dừng lúc khởi động, log nêu **tên** biến, và `up --wait` báo lỗi.

Lệnh chỉ dựng `mongo` cho test (`up -d --wait mongo`) không cần `deploy/.env`.

## Khởi động

```bash
docker compose -f deploy/compose.dev.yml up -d --build --wait
docker compose -f deploy/compose.dev.yml ps   # mongo, ai-api healthy; ai-worker running
```

Lần đầu build image `smartassign-dev-ai:local` (từ `ai/Dockerfile`, `python:3.12-slim`) mất vài phút. `ai-worker` chỉ khởi động sau khi `ai-api` healthy, vì lifespan của `ai-api` tạo index của các collection.

Đổi biến trong `deploy/.env` thì tạo lại hai container để đọc biến mới (lệnh `restart` giữ biến cũ (chưa kiểm chứng)):

```bash
docker compose -f deploy/compose.dev.yml up -d --build --wait ai-api ai-worker
```

Chỉ cần MongoDB cho test của `ai` và `backend`:

```bash
docker compose -f deploy/compose.dev.yml up -d --wait mongo
```

Giữ `--build`: không có nó, compose chạy lại image đã build trước đó dù code trong `ai/` đã đổi.

## Search index (M2)

Chế độ `retrieval` tìm bằng hai search index trên collection `kbchunks`: `kb_chunk_vector` và `kb_chunk_text`. `ai-api` tạo index còn thiếu lúc khởi động, không xoá, không sửa index đã có. Kiểm index đã sẵn sàng (tạo nếu thiếu, chờ tối đa 120 giây):

```bash
docker compose -f deploy/compose.dev.yml exec ai-api python -m app.search_indexes --wait 120
```

Exit 0 khi cả hai index `queryable` và khớp định nghĩa; 1 khi chưa; 2 khi thiếu biến. Lệnh không in URI. `queryable` chỉ nói về index: chunk vừa nạp vào index trễ hơn một chút.

RAM đo ngày 2026-12-23 bằng `docker stats --no-stream smartassign-dev-mongo-1`, sau khi có hai index và sau vài lượt test, E2E: `mongo` ≈ 2,0 GiB, `ai-api` ≈ 104 MiB, `ai-worker` ≈ 104 MiB. `mongo` không đặt giới hạn RAM và giữ cache, nên số này cao hơn lúc mới khởi động.

## Ngoại lệ cổng 8100 (dev)

Bản thiết kế ghi `ai-api` chỉ nghe trong mạng nội bộ của compose. Compose dev publish `127.0.0.1:8100` để backend chạy trên máy gọi được `ai-api`; ngoại lệ này đã được chủ repo duyệt ngày 2026-12-11 với ba điều kiện:

- chỉ mở trên loopback (`127.0.0.1`), máy khác trong mạng không gọi được;
- mọi route `/v1/*` vẫn đòi `Authorization: Bearer <AI_SERVICE_TOKEN>`; chỉ `GET /health` không cần token;
- compose production không publish cổng này.

## Không in cấu hình

`docker compose … config` và `docker inspect` in giá trị đã nội suy, gồm token và key. Không chạy hai lệnh này nếu không lọc qua `jq` lấy tên khoá. Lệnh an toàn, chỉ in tên biến:

```bash
docker compose -f deploy/compose.dev.yml config --format json | jq -r '.services["ai-api"].environment | keys[]'
```

Muốn biết biến nào đã có giá trị mà không in giá trị:

```bash
docker compose -f deploy/compose.dev.yml config --format json \
  | jq -r '.services["ai-api"].environment | to_entries[] | "\(.key)=\(if .value == "" then "<rỗng>" else "<có>" end)"'
```

## Biến môi trường cho backend

Đặt trong `backend/.env` (không commit; mẫu đầy đủ ở `backend/.env.example`). Chỉ ghi tên và dạng giá trị:

- `MONGODB_URI=mongodb://localhost:27017/<db>?directConnection=true`
- `AI_SERVICE_URL=http://localhost:8100`
- `AI_SERVICE_TOKEN=<cùng giá trị với deploy/.env>` (>= 32 ký tự)
- `USER_REF_SECRET=<chuỗi ngẫu nhiên>` (>= 32 ký tự, `openssl rand -hex 32`)
- `AI_REQUEST_TIMEOUT_MS=<số ms>`, `AI_STREAM_IDLE_TIMEOUT_MS=<số ms>` (mặc định 100000; phải luôn lớn hơn `ANSWER_DEADLINE_S` x 1000 của ai, mặc định 90 s)
- `SPEC_MAX_BYTES=<số byte>` (phải bằng `SPEC_MAX_BYTES` trong `deploy/.env`)
- `CHAT_MAX_CODE_LINES=<1–200>`, `CHAT_HISTORY_MAX_MESSAGES=<1–40>`
- `CHAT_DAILY_QUOTA=<số nguyên ≥ 1>` (mặc định 30): số câu hỏi mỗi người mỗi ngày, ngày tính theo giờ Việt Nam
- `CHAT_IP_LIMIT_PER_MINUTE=<số nguyên ≥ 1>` (mặc định 60): số request hỏi đáp mỗi phút từ một IP, chỉ áp cho route stream
- `CHAT_QUOTA_EXEMPT_ROLES=<vai trò cách nhau bởi dấu phẩy: user, lecture, admin>` (không đặt = `lecture,admin`). Khác các biến còn lại, đặt chuỗi rỗng (`CHAT_QUOTA_EXEMPT_ROLES=`) nghĩa là **không ai được miễn**, không phải dùng mặc định
- `TRUST_PROXY_HOPS=<số nguyên không âm>` (0 khi chạy trên máy)

Backend dừng lúc khởi động nếu `AI_SERVICE_TOKEN` hoặc `USER_REF_SECRET` thiếu hay ngắn hơn 32 ký tự; thông báo chỉ nêu tên biến.

### Giới hạn theo IP khi triển khai

- IP vượt `CHAT_IP_LIMIT_PER_MINUTE` bị chặn đủ 60 giây (429 `ip_rate_limited`, header `Retry-After`). Cả lớp sau một NAT dùng chung một IP nên dùng chung giới hạn này.
- Bộ đếm IP nằm trong bộ nhớ của từng tiến trình backend: khởi động lại thì về 0, chạy N tiến trình thì giới hạn thực tế tới N lần. Quota theo ngày nằm trong MongoDB nên không bị ảnh hưởng.
- `TRUST_PROXY_HOPS` phải bằng đúng số reverse proxy đứng trước backend. Đặt thấp hơn thì mọi người dùng mang IP của proxy và chung một giới hạn; đặt cao hơn thì client giả được IP qua `X-Forwarded-For`.

### Tên database và giới hạn file phải trùng nhau

Backend ghi file đề vào GridFS bucket `documents` của database trong `MONGODB_URI`; `ai-worker` đọc cùng bucket trong database `MONGODB_DB` của `deploy/.env` (trống = `smartassign`). Lệch tên thì mọi job nạp `failed` với `storage_not_found`. Kiểm mà không in giá trị, chạy từ gốc repo:

```bash
db=$(sed -n 's/^MONGODB_DB=//p' deploy/.env); grep -cE "^MONGODB_URI=.*/${db:-smartassign}(\?|$)" backend/.env
```

`1` là khớp, `0` là lệch: sửa một trong hai file bằng trình soạn thảo.

Bucket GridFS cố định là `documents` ở cả hai phía (không có biến để đổi). `SPEC_MAX_BYTES` của `backend/.env` và `deploy/.env` phải bằng nhau (trống = mặc định 10485760 ở cả hai phía); lệch thì upload trả 201 rồi nạp `failed` với `limit_exceeded`. Kiểm mà không in giá trị:

```bash
a=$(sed -n 's/^SPEC_MAX_BYTES=//p' deploy/.env); b=$(sed -n 's/^SPEC_MAX_BYTES=//p' backend/.env); [ "${a:-10485760}" = "${b:-10485760}" ] && echo khớp || echo lệch
```

## Dữ liệu cũ

Từ M1, backend không dùng collection `metadatas` và `cacheanswers` của pipeline cũ nữa; dữ liệu cũ vẫn nằm trong database. Chủ repo muốn xoá thì tự chạy (thay `<db>`):

```bash
docker compose -f deploy/compose.dev.yml exec mongo \
  mongosh "mongodb://localhost:27017/<db>?directConnection=true" --quiet \
  --eval 'db.metadatas.drop(); db.cacheanswers.drop()'
```

Chạy lại A0 (pipeline cũ, service `embed`, search index cũ) theo `docs/eval/runbook-a0.md` mục "Chạy lại A0 sau M1": dùng worktree tại tag `v1-baseline`, không dùng compose của nhánh này.

## Dừng

```bash
docker compose -f deploy/compose.dev.yml down   # dừng và xoá container, giữ dữ liệu (volume)
```

Chỉ dừng hai service AI, giữ `mongo` cho test:

```bash
docker compose -f deploy/compose.dev.yml stop ai-api ai-worker
```

Volume `mongo-data` giữ cả dữ liệu của lần đo A0; tài liệu này không hướng dẫn xoá volume.
