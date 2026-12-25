# Môi trường dev bằng Docker Compose

`deploy/compose.dev.yml` (project `smartassign-dev`) chạy MongoDB và service AI khi dev. Backend và frontend vẫn chạy trên máy, trừ khi bật profile `stack`.

## Runbook triển khai

| Việc | Tài liệu |
| --- | --- |
| Cả hệ thống sau một Caddy trên laptop (`--profile stack`, `http://localhost:8080`), dữ liệu demo | [laptop.md](../docs/deploy/laptop.md) |
| Trang công khai trên một VM (`compose.prod.yml`, `scripts/deploy.sh`), quay lại bản trước | [vm.md](../docs/deploy/vm.md) |
| Chuyển index trên Atlas, user ít quyền của `runner` | [atlas-migration.md](../docs/deploy/atlas-migration.md) |
| Xuất và khôi phục dữ liệu (`scripts/export-db.sh`) | [backup.md](../docs/deploy/backup.md) |

Sửa file compose thì chạy `bash deploy/scripts/check-compose.sh` (cần `jq`): kiểm cổng, profile, tên biến và lớp khoá của bản prod mà không chạm container, không đọc `.env`.

## Compose dev

| Service | Cổng | Vai trò | Giới hạn RAM | RAM đo được (2026-12-11) |
| --- | --- | --- | --- | --- |
| `mongo` | `127.0.0.1:27017` | MongoDB Atlas local (`mongodb/mongodb-atlas-local:8.0.4`) | `3g` (cache của MongoDB 0,75 GiB) | ≈ 585 MiB (volume đã có dữ liệu test); tới ≈ 2,5 GiB khi nhiều bộ test chạy cùng lúc (2026-12-25) |
| `ai-api` | `127.0.0.1:8100` | FastAPI của `ai/`: nhận job nạp đề, stream câu trả lời | `768m` | ≈ 101 MiB |
| `ai-worker` | không mở cổng | Cùng image với `ai-api`, chạy `python -m jobs.worker`: đọc file từ GridFS, chia đơn vị, embedding; S5, S6 của bài đánh giá (mục "Đánh giá theo chuẩn đầu ra (M5)") | `1536m` | ≈ 101 MiB (lúc nghỉ và khi nạp đề mẫu DOCX, PDF) |
| `runner` | không mở cổng | Cùng image, chạy `python -m runner`: tự kiểm tra và S1–S4 của bài đánh giá, trong container sandbox. Chỉ bật bằng `--profile runner` (mục "Chạy `runner`") | `768m` | ≈ 55 MiB lúc nghỉ (2026-12-23) |

Số đo bằng `docker stats --no-stream` với `LLM_PROVIDER=fake`. Bộ đọc chạy trong tiến trình con tự giới hạn 1.024 MiB (`READER_MAX_MEMORY_MB`), nên `ai-worker` được 1.536 MiB; đề mẫu đọc xong dưới một giây nên lần đo không bắt được đỉnh của tiến trình con. Một file đề lớn hay một PDF nén bất thường không ăn được quá giới hạn này.

Profile `stack` thêm `api`, `web` và `caddy`; chỉ `caddy` mở cổng, `127.0.0.1:8080` (đổi bằng `STACK_HTTP_PORT`). Cách dựng: [laptop.md](../docs/deploy/laptop.md).

Mọi cổng chỉ mở trên `127.0.0.1` của máy: `mongo` không bật xác thực, máy khác trong cùng mạng không được kết nối.

## Yêu cầu: Colima

Chạy container bằng [Colima](https://github.com/abiosoft/colima) (theo hướng dẫn cài trong tài liệu chính thức của Colima), cùng `docker` CLI và Compose plugin. Không cài Docker Desktop. Homebrew cài Compose nhưng không đăng ký nó làm plugin của `docker` (mục "Caveats" của `brew info docker-compose`), nên phải tạo liên kết vào `~/.docker/cli-plugins`:

```bash
brew install colima docker docker-compose
mkdir -p ~/.docker/cli-plugins
ln -sfn "$(brew --prefix)/opt/docker-compose/bin/docker-compose" ~/.docker/cli-plugins/docker-compose
docker compose version   # phải in ra phiên bản, không báo "'compose' is not a docker command"
docker context show      # phải in ra: colima
```

VM Colima cần ít nhất 4 CPU và 8 GiB RAM: `mongo` và hai service AI cần khoảng 0,8 GiB lúc mới khởi động, khoảng 2,7 GiB khi nhiều bộ test chạy cùng lúc, và tới khoảng 5,3 GiB khi cả ba chạm giới hạn, VM còn dùng chung với project khác. Tạo VM và đổi CPU/RAM của VM là việc của chủ repo: đổi VM dừng mọi project đang chạy trong đó.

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

RAM đo ngày 2026-12-23 bằng `docker stats --no-stream smartassign-dev-mongo-1`, sau khi có hai index và sau vài lượt test, E2E: `mongo` ≈ 2,0 GiB, `ai-api` ≈ 104 MiB, `ai-worker` ≈ 104 MiB. Lần đo đó `mongo` chưa có giới hạn; từ 2026-12-25 nó có `mem_limit: 3g`, đóng sớm các bảng không dùng (`deploy/mongo/mongod`) và tự chạy lại khi chết, số đo mới ở `docs/deploy/laptop.md`, mục "RAM".

## Chạy `runner` (M4)

`runner` nhận job tự kiểm tra, biên dịch và chạy code của sinh viên trong container Docker bị khoá. Nó không bật mặc định: `up` không có profile thì bài nộp nằm ở trạng thái "đang chờ". `runner` không tự kéo image của sandbox, kéo một lần:

```bash
docker pull gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779
```

Hai cách chạy, chọn một:

- Trong compose (cần `ai-api` cùng project, vì `ai-api` tạo index của hàng đợi):

  ```bash
  docker compose -f deploy/compose.dev.yml --profile runner up -d --build --wait
  docker compose -f deploy/compose.dev.yml --profile runner logs --no-color runner
  docker compose -f deploy/compose.dev.yml --profile runner stop runner
  ```

- Trên máy, tiện khi sửa code: `ai/README.md`, mục "Chạy `runner` trên máy với Colima" (`DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"`).

Thiếu image thì container `unhealthy`, không nhận job, log `sandbox_unavailable` nêu lệnh `docker pull` cần chạy. Docker mất giữa chừng cũng vậy, và `runner` tự chạy tiếp khi Docker trở lại. Không gọi được Docker ngay lúc khởi động (thường do sai `DOCKER_SOCKET`) thì `runner` log `runner_start_failed`, thoát mã 1 và container khởi động lại liên tục.

- **Socket Docker gần như quyền root với daemon.** Container sandbox là anh em của `runner`, nên `runner` phải được nối `/var/run/docker.sock`. Đổi lại nó không mở cổng, không giữ `AI_SERVICE_TOKEN` hay key LLM, bỏ mọi capability, hệ file chỉ đọc. Không thêm biến bí mật nào vào service này.
- **Phần còn hở.** Chương trình của sinh viên chỉ chạy trong container sandbox, nhưng bước kiểm quy định (S1) đọc mã nguồn của sinh viên bằng tree-sitter (mã C) trong một tiến trình con ngay tại container `runner`. Lỗi trong bộ phân tích đó có thể chạm tới socket Docker.
- **Máy amd64:** ASan có thể không khởi động được khi `vm.mmap_rnd_bits` là 32 (chưa kiểm chứng với GCC 14.4). Một lượt sanitizer không tìm ra lỗi chỉ được coi là sạch khi mã thoát của nó bằng mã thoát của lượt chạy thường (`ai/runner/pipeline.py:202`). ASan hỏng lúc khởi động và thoát bằng mã khác thì phần bộ nhớ báo "Có test không kiểm được bộ nhớ vì quá giới hạn hoặc dừng giữa chừng" (`run_incomplete`), không báo là sạch; nếu mã thoát trùng với lượt thường thì quy tắc này không phân biệt được. Bài đánh giá (M5) không dính chỗ hở đó: nó đòi thêm dòng thống kê ASan ghi lúc thoát bình thường, thiếu thì báo `evidence_untrusted`. ASan của GCC 14.4 thật sự khởi động ra sao trên amd64 thì chưa đo, cho tới lần chạy CI đầu tiên của job `sandbox`. Job CI `sandbox` đặt trước `sudo sysctl vm.mmap_rnd_bits=28`; gặp triệu chứng này thì đặt như vậy trên máy chạy Docker.
- `DOCKER_SOCKET` là đường dẫn phía daemon, tức là trong VM Colima (mặc định `/var/run/docker.sock`), không phải `~/.colima/default/docker.sock` của Mac.
- `RUNNER_ID` cố định `compose`. Lúc khởi động, `runner` xoá container và volume mang nhãn của chính nó; hai `runner` chạy cùng lúc mà trùng `RUNNER_ID` sẽ xoá đồ của nhau.
- `stop_grace_period: 120s` phải dài hơn 100 giây `runner` tự cho mình để làm xong job (`SHUTDOWN_S` trong `ai/runner/worker.py`).
- `mem_limit: 768m`: file khung 20 MiB với 50 nhóm `driver` có đỉnh 88 MiB, thêm 98 MB dữ liệu test thì 181 MiB (`memory.peak` của container, Colima arm64, 2026-12-23). Tiến trình con phân tích S1 được dùng thêm tới 256 MiB, tiến trình con lizard của S4 (chạy sau S1–S3) tới 512 MiB. Với bài đó volume tạm trên đĩa VM tới khoảng 2 GiB, xoá khi xong lượt.
- `healthy` chỉ nói MongoDB, Docker và image dùng được. Vòng lặp chính bị kẹt thì healthcheck không thấy, chỉ có dòng log `runner_stuck`: khởi động lại `runner`.

Mọi container, volume của sandbox mang nhãn `io.smartassign.sandbox=1`. Volume tên `sbx-<ngẫu nhiên>` (`ai/runner/docker_sandbox.py:186`), không chứa `RUNNER_ID`: tìm theo nhãn, không theo tên. Kiểm không còn gì sót khi không có lượt nào đang chạy (cả hai lệnh không in gì):

```bash
docker ps -aq --filter label=io.smartassign.sandbox=1
docker volume ls -q --filter label=io.smartassign.sandbox=1
```

## Đánh giá theo chuẩn đầu ra (M5)

Một bài nộp để đánh giá đi qua hai tiến trình: `runner` làm S1–S4 (quy định, biên dịch, test, phân tích tĩnh) rồi trả job về hàng đợi; `ai-worker` làm S5 (LLM đọc code) và S6 (tổng hợp). Thiếu một trong hai thì bài nằm ở "đang chờ". Bước S4 dùng cppcheck trong một image build tại máy, từ gốc repo:

```bash
docker build -t smartassign-runner-static:m5 -f ai/runner/static.Dockerfile ai/runner
docker run --rm --network none smartassign-runner-static:m5 cppcheck --version   # Cppcheck 2.17.1
```

- Build lại khi `ai/runner/static.Dockerfile` đổi. `docker compose … up --build` không build image này.
- Thiếu image thì `runner` vẫn `healthy` và tự kiểm tra vẫn chạy; bài đánh giá mất phần cppcheck (`static.cppcheck.reason = "image_missing"`), nên luật `cppcheck_no_errors` không đạt cho tới khi giảng viên sửa điểm. Xem ở field `staticImage`: `ok`, hoặc `missing: ` kèm lệnh build:

  ```bash
  docker compose -f deploy/compose.dev.yml --profile runner exec runner python -m runner health
  ```

- Tắt S5: `ASSESSMENT_LLM_ENABLED=false`. Tiêu chí loại `review` khi đó không có điểm và bị loại khỏi phép tổng hợp cho tới khi giảng viên chọn mức.
- `stop_grace_period: 180s` của `ai-worker` phải dài hơn `REVIEW_DEADLINE_S`: worker nhận `SIGTERM` thì làm xong job đang chạy rồi mới thoát.

Biến trong `deploy/.env`, bỏ trống thì dùng mặc định:

| Service | Biến | Mặc định |
| --- | --- | --- |
| `runner` | `STATIC_IMAGE` | `smartassign-runner-static:m5` |
| `runner` | `CPPCHECK_TIMEOUT_S`, `CPPCHECK_MEMORY_MB` | 60 giây, 512 MiB |
| `runner` | `STATIC_MAX_FINDINGS`, `STATIC_MAX_FUNCTIONS` | 50 phát hiện, 200 hàm |
| `runner` | `LIZARD_TIMEOUT_S` | 20 giây |
| `ai-worker` | `ASSESSMENT_LLM_ENABLED` | `true` |
| `runner`, `ai-worker` | `SUBMIT_FILE_MAX_BYTES` | 262144 byte |
| `ai-worker` | `REVIEW_MODEL_PRIMARY`, `REVIEW_MODEL_FALLBACK` | `gemini:gemini-3.5-flash-lite`, `groq:openai/gpt-oss-120b` |
| `ai-worker` | `REVIEW_MAX_CODE_LINES` | 800 dòng; tối đa 10.000 |
| `ai-worker` | `REVIEW_MAX_PROMPT_TOKENS`, `REVIEW_MAX_OUTPUT_TOKENS` | 5000, 2048 |
| `ai-worker` | `REVIEW_DEADLINE_S` | 120 giây; cộng 60 không quá `INGEST_LEASE_S` (300) |

Tên model và hạn token của hai nhà cung cấp chưa kiểm bằng lời gọi thật (chưa kiểm chứng); cách kiểm: `docs/eval/runbook-m5.md`, mục 3.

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
- `STUDENT_REF_SECRET=<chuỗi ngẫu nhiên khác>` (>= 32 ký tự, sinh như trên): mã thay cho sinh viên trong bài nộp tự kiểm tra; đổi giá trị thì mã của cùng một sinh viên đổi theo
- `SELF_CHECK_DAILY_QUOTA=<1–1000>` (mặc định 10): số lần tự kiểm tra mỗi sinh viên mỗi ngày
- `SUBMIT_FILE_MAX_BYTES`, `TEST_ZIP_MAX_BYTES`, `TEST_ZIP_MAX_ENTRIES`, `TEST_ZIP_MAX_UNCOMPRESSED_BYTES`: giới hạn file nộp và zip của giảng viên; phải bằng giá trị trong `deploy/.env` (trống = cùng mặc định ở hai phía)
- `SUBMISSION_VIEW_MAX_BYTES=<số byte>` (mặc định 1048576): file nộp lớn hơn thì không xem được trên web
- `ASSESSMENT_MAX_SUBMISSIONS=<1–100>` (mặc định 5): số bài đánh giá mỗi sinh viên mỗi bài tập lớn, bài hỏng không tính
- `BULK_MAX_BYTES` (20971520), `BULK_MAX_ENTRIES` (2000), `BULK_MAX_UNCOMPRESSED_BYTES` (52428800), `BULK_MAX_STUDENTS` (200), `BULK_MAX_FILE_BYTES` (262144): giới hạn của zip bài nộp cả lớp; `BULK_MAX_FILE_BYTES` không lớn hơn `SUBMIT_FILE_MAX_BYTES` của `runner`
- `AI_REQUEST_TIMEOUT_MS=<số ms>`, `AI_STREAM_IDLE_TIMEOUT_MS=<số ms>` (mặc định 100000; phải luôn lớn hơn `ANSWER_DEADLINE_S` x 1000 của ai, mặc định 90 s)
- `SPEC_MAX_BYTES=<số byte>` (phải bằng `SPEC_MAX_BYTES` trong `deploy/.env`)
- `CHAT_MAX_CODE_LINES=<1–200>`, `CHAT_HISTORY_MAX_MESSAGES=<1–40>`
- `CHAT_DAILY_QUOTA=<số nguyên ≥ 1>` (mặc định 30): số câu hỏi mỗi người mỗi ngày, ngày tính theo giờ Việt Nam
- `CHAT_IP_LIMIT_PER_MINUTE=<số nguyên ≥ 1>` (mặc định 600): số request hỏi đáp mỗi phút từ một IP, chỉ áp cho route stream
- `CHAT_USER_LIMIT_PER_MINUTE=<số nguyên ≥ 1>` (mặc định 20): số request hỏi đáp mỗi phút của một tài khoản, mọi vai trò
- `AUTH_IP_LIMIT_PER_MINUTE` (120), `AUTH_ACCOUNT_LIMIT_PER_MINUTE` (10), `SIGNUP_IP_LIMIT_PER_HOUR` (200): giới hạn đăng nhập, quên và đặt lại mật khẩu, đăng ký; xem mục dưới
- `AI_DRAFT_TIMEOUT_MS=<số ms>` (mặc định 75000; phải lớn hơn `IMPROVEMENT_DRAFT_DEADLINE_S` x 1000 của ai, mặc định 60 s)
- `COOKIE_SECURE=<true|false>` (trống = `true` khi `NODE_ENV=production`): chạy bản production qua HTTP thì đặt `false`, không thì trình duyệt bỏ cookie đăng nhập
- `CHAT_QUOTA_EXEMPT_ROLES=<vai trò cách nhau bởi dấu phẩy: user, lecture, admin>` (không đặt = `lecture,admin`). Khác các biến còn lại, đặt chuỗi rỗng (`CHAT_QUOTA_EXEMPT_ROLES=`) nghĩa là **không ai được miễn**, không phải dùng mặc định
- `TRUST_PROXY_HOPS=<số nguyên không âm>` (0 khi chạy trên máy)

Backend dừng lúc khởi động nếu `AI_SERVICE_TOKEN`, `USER_REF_SECRET` hoặc `STUDENT_REF_SECRET` thiếu hay ngắn hơn 32 ký tự; thông báo chỉ nêu tên biến.

### Giới hạn theo IP khi triển khai

- IP vượt `CHAT_IP_LIMIT_PER_MINUTE` bị chặn đủ 60 giây (429 `ip_rate_limited`, header `Retry-After`). Cả lớp sau một NAT dùng chung một IP nên dùng chung giới hạn này.
- Đăng nhập, quên và đặt lại mật khẩu dùng `AUTH_IP_LIMIT_PER_MINUTE` (mỗi route đếm riêng), đăng ký dùng `SIGNUP_IP_LIMIT_PER_HOUR` (429 `auth_rate_limited`). Hai giới hạn này là cửa sổ trượt: lượt cũ nhất hết hạn là có chỗ, không bị chặn thêm. Cả lớp đăng ký trong một buổi từ một NAT thì `SIGNUP_IP_LIMIT_PER_HOUR` phải lớn hơn sĩ số; máy công khai đặt 200.
- Quên mật khẩu gửi tối đa 5 email mỗi giờ cho một địa chỉ (hằng trong `backend/src/config/auth-limits.ts`).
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
docker compose -f deploy/compose.dev.yml --profile runner down   # dừng và xoá container, giữ dữ liệu (volume)
```

Chỉ dừng các service AI, giữ `mongo` cho test:

```bash
docker compose -f deploy/compose.dev.yml --profile runner stop runner ai-api ai-worker
```

Volume `mongo-data` giữ cả dữ liệu của lần đo A0; tài liệu này không hướng dẫn xoá volume.
