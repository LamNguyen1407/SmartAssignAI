# Chạy toàn hệ thống trên laptop

Môi trường chính của buổi bảo vệ (ADR 006): Caddy, frontend, backend, `ai-*`, `runner` và MongoDB chạy trong project compose `smartassign-dev`, mở ở `http://localhost:8080`. Mọi lệnh chạy từ gốc repo trừ khi ghi khác. Chi tiết từng service: `deploy/README.md`.

Dữ liệu demo nằm ở database riêng `smartassign_demo`, không bao giờ ở database làm việc hằng ngày.

## Máy mới

1. Công cụ (macOS). Không cài Docker Desktop.

   ```bash
   brew install colima docker docker-compose jq node@22 python@3.12
   mkdir -p ~/.docker/cli-plugins
   ln -sfn "$(brew --prefix)/opt/docker-compose/bin/docker-compose" ~/.docker/cli-plugins/docker-compose
   ```

   `node@22` không tự vào `PATH`: làm theo dòng "Caveats" mà `brew` in ra. Tạo VM Colima theo `deploy/README.md`, mục "Yêu cầu: Colima".

   | Lệnh | Mong đợi |
   | --- | --- |
   | `docker context show` | `colima` |
   | `docker compose config --help \| grep -c -- --no-env-resolution` | `1` |
   | `node --version` | `v22.` … |
   | `python3.12 --version` | `Python 3.12.` … |

2. Lấy code: `git clone <url của repo> && cd SmartAssignAI`.

3. Python (cho lệnh seed): `(cd ai && python3.12 -m venv .venv && .venv/bin/pip install -e ".[dev,eval]")` → kết thúc bằng `Successfully installed`.

4. Playwright (chỉ khi chạy kịch bản demo tự động): `(cd e2e && npm ci && npx playwright install chromium)` → mã 0.

5. Tạo `deploy/.env`. Lệnh Python chỉ điền các secret còn trống, không in giá trị, chạy lại không đổi gì:

   ```bash
   [ -f deploy/.env ] || cp deploy/.env.example deploy/.env
   chmod 600 deploy/.env
   python3 - <<'PY'
   import re, secrets
   from pathlib import Path

   path = Path("deploy/.env")
   text = path.read_text("utf-8")
   for name in ("AI_SERVICE_TOKEN", "JWT_SECRET", "USER_REF_SECRET", "STUDENT_REF_SECRET"):
       text = re.sub(rf"(?m)^{name}=$", f"{name}={secrets.token_hex(32)}", text)
   path.write_text(text, "utf-8")
   PY
   ```

   Máy đã có `deploy/.env` từ trước: lệnh sau in **tên** biến còn thiếu; thêm bằng trình soạn thảo rồi chạy lại khối trên. Không in gì là đủ.

   ```bash
   comm -23 <(grep -oE '^[A-Z][A-Z0-9_]*' deploy/.env.example | sort -u) <(grep -oE '^[A-Z][A-Z0-9_]*' deploy/.env | sort -u)
   ```

6. Hai image của sandbox (tải khoảng 2 GB):

   ```bash
   docker pull gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779
   docker build -t smartassign-runner-static:m5 -f ai/runner/static.Dockerfile ai/runner
   docker run --rm --network none smartassign-runner-static:m5 cppcheck --version   # Cppcheck 2.17.1
   ```

7. Kiểm file compose: `bash deploy/scripts/check-compose.sh` → `compose: đạt`.

8. Làm tiếp mục "Mỗi ngày" từ bước 2, rồi mục "Dữ liệu demo".

## Mỗi ngày

1. `docker context show` → `colima`; `colima status` → đang chạy. Đang tắt thì **chủ repo** chạy `colima start`, không kèm `--cpu` hay `--memory`.

2. Dựng stack trên database demo với model giả. Các biến dưới phải có ở **mọi** lệnh `up` của buổi đó, nên đặt một lần cho cả terminal:

   ```bash
   export MONGODB_DB=smartassign_demo LLM_PROVIDER=fake FAKE_LLM_MIN_COVERAGE=0.6
   docker compose -f deploy/compose.dev.yml --profile stack --profile runner up -d --build --wait
   ```

   Mã 0 là mọi service có healthcheck đều khoẻ. Chạy `up` ở terminal khác mà quên chúng thì compose tạo lại container theo `deploy/.env`: trang vẫn mở được nhưng là database khác.

3. Kiểm:

   | Lệnh | Mong đợi |
   | --- | --- |
   | `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/health` | `200` (frontend) |
   | `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/api/health` | `200` (backend, MongoDB) |
   | `docker compose -f deploy/compose.dev.yml --profile runner exec -T runner python -m runner health` | mã 0, `staticImage` là `ok` |

4. Mở `http://localhost:8080`.

5. Dừng, giữ nguyên dữ liệu:

   ```bash
   docker compose -f deploy/compose.dev.yml --profile stack --profile runner stop
   ```

   Lệnh này dừng cả `mongo` mà test của backend và `ai` dùng. Dựng lại riêng nó: `docker compose -f deploy/compose.dev.yml up -d --wait mongo`.

Cổng 8080 đã có chương trình khác dùng (`lsof -nP -iTCP:8080 -sTCP:LISTEN` in ra một dòng): đặt trong `deploy/.env`, ví dụ `STACK_HTTP_PORT=8088` và `FRONTEND_URL=http://localhost:8088`, rồi dùng cổng đó thay cho 8080 trong mọi lệnh của tài liệu này; kịch bản demo tự động nhận `DEMO_BASE_URL=http://127.0.0.1:8088`. Không dừng container của project khác.

Sửa `runner` thì chạy nó trên máy thay cho service trong compose: `ai/README.md`, mục "Chạy `runner` trên máy với Colima". Hai `runner` cùng lúc phải khác `RUNNER_ID`.

## Dữ liệu demo

`DEMO_PASSWORD` dài 8–20 ký tự, đủ chữ thường, chữ hoa, số và ký tự đặc biệt.

```bash
read -rs DEMO_PASSWORD && export DEMO_PASSWORD
MONGODB_URI='mongodb://127.0.0.1:27017/?directConnection=true' MONGODB_DB=smartassign_demo \
  ai/.venv/bin/python ai/scripts/seed_demo.py --base http://127.0.0.1:8080/api
```

- In ba dòng `Bài tập lớn: <id>`, `Tạo mới: …`, `Dùng lại: …`. Chạy lại thì `Tạo mới: (không có)`.
- Script từ chối (mã 2) mọi database không kết thúc bằng `_demo` hoặc `_e2e` và mọi máy chủ không phải loopback, của cả `MONGODB_URI` lẫn `--base`.
- Đăng nhập thử bằng `demo-student@example.invalid` với mật khẩu vừa nhập.

Chạy kịch bản demo tự động: `(cd e2e && npx playwright test --config playwright.demo.config.ts)`, vẫn cần `DEMO_PASSWORD` trong terminal.

Kiểm chữ của câu trả lời chạy dần qua Caddy (cần mẩu chữ đủ chậm, nên dựng stack với `FAKE_LLM_CHUNK_DELAY_MS=200`):

```bash
read -rs SMOKE_PASSWORD && export SMOKE_PASSWORD   # cùng mật khẩu demo
(cd ai && SMOKE_IDENTIFIER=demo-student@example.invalid \
  .venv/bin/python scripts/sse_check.py --base http://127.0.0.1:8080/api --assignment <id>)   # dòng cuối `streamed`, mã 0
```

Database dev cũ có đề dài nạp trước M6 (chế độ `retrieval`) thì bot từ chối trả lời đề đó cho tới khi nhúng lại; database demo mới dựng không cần:

```bash
docker compose -f deploy/compose.dev.yml exec -T ai-api python -m app.reembed --dry-run   # stale=0: không có đề cũ
docker compose -f deploy/compose.dev.yml exec -T ai-api python -m app.reembed
```

Với `LLM_PROVIDER=real` lệnh thứ hai gọi API nhúng thật và tính vào hạn mức.

## RAM

Đo ngày 2026-12-25 bằng `docker stats --no-stream` lặp liên tục, Colima arm64, model giả, đơn vị MiB. "Đang chấm" là đỉnh trong lúc `seed_demo.py` chạy (bảy bài nối tiếp). "Tải nặng" là đỉnh khi 40 luồng mở 6.000 trang, 8 zip 20 MB được tải lên cùng lúc, 15 câu trả lời chạy cùng lúc.

| Service | Lúc rảnh | Đang chấm | Tải nặng | Giới hạn (`mem_limit`) |
| --- | --- | --- | --- | --- |
| `caddy` | 51 | 54 | 64 | 256 |
| `web` | 119 | 119 | 298 | 512 |
| `api` | 95 | 101 | 399 | 768 |
| `ai-api` | 139 | 139 | 133 | 768 |
| `ai-worker` | 96 | 105 | 105 | 1.536 |
| `runner` | 69 | 138 | 143 | 768 |
| container sandbox | không chạy | 86 | không đo | 1.024 mỗi container biên dịch |
| `mongo` | 569 | không đo | 2.036 | 3.072 |

Dòng `mongo` đo riêng, trên một container thử của cùng image: 569 MiB lúc rảnh, 2.036 MiB sau khi ghi và đọc lại 2 GB dữ liệu. Thứ làm nó phình không phải cache mà là số bảng đang mở: mỗi bảng hay index giữ khoảng 45 KB, và MongoDB mặc định giữ 10 phút kể cả khi database đã xoá. Sáu luồng tạo rồi xoá database liên tục, như nhiều bộ test chạy cùng lúc:

| Cấu hình, cùng `mem_limit: 3g` | Kết quả |
| --- | --- |
| mặc định | bị giết sau khoảng 85 giây, lúc đã tạo 276 database; cache khi đó chỉ 210 MiB |
| đóng bảng rảnh sau 30 giây | dừng ở 2.082 MiB, đã tạo hơn 433 database |
| đóng bảng rảnh sau 10 giây, cache 0,75 GiB (**đang dùng**: `deploy/mongo/mongod`), thêm ghi 1 GB dữ liệu và tạo search index | cả container cao nhất 2.557 MiB, không bị giết |

Tải nặng hơn mức đó vẫn có thể chạm trần, nên `mongo` có `restart: unless-stopped`. Đã giết `mongod` trong lúc đang chấm bài: `mongo` khoẻ lại sau khoảng 7 giây, `api`, `ai-api`, `ai-worker`, `runner` tự nối lại mà không phải khởi động lại, cả tám bài đều chấm xong.

**Sau khi lấy bản code có thay đổi này** chạy `docker compose -f deploy/compose.dev.yml up -d --wait mongo` một lần, lúc không có test hay demo nào đang chạy: compose tạo lại container, dữ liệu trong volume còn nguyên. Kiểm: `docker inspect smartassign-dev-mongo-1 --format '{{.HostConfig.RestartPolicy.Name}} {{.HostConfig.Memory}}'` → `unless-stopped 3221225472`.

### Trước buổi demo

1. Không chạy test nào của `backend`, `ai` hay `e2e` trên máy này cho tới khi demo xong.
2. RAM còn trống của VM, chạy **trước** khi dựng stack: `docker run --rm --network none caddy:2.11.9 grep MemAvailable /proc/meminfo` → từ 4.500.000 kB. Thiếu thì `docker stats --no-stream` cho biết container nào đang chiếm; container của project khác thì hỏi chủ của nó rồi mới dừng.
3. Dựng lại `mongo` cho nhẹ: `docker compose -f deploy/compose.dev.yml restart mongo`, rồi dựng stack như mục "Mỗi ngày".

### `mongo` chết giữa buổi

Đợi 30 giây rồi tải lại trang: container tự chạy lại, không cần khởi động lại service nào. Bài đang chấm được chấm tiếp, chậm nhất vài phút sau. Vẫn lỗi thì:

1. `docker compose -f deploy/compose.dev.yml ps -a mongo` → `healthy`. Không phải thì `docker compose -f deploy/compose.dev.yml up -d --wait --no-recreate mongo`.
2. `docker inspect smartassign-dev-mongo-1 --format '{{.RestartCount}}'` tăng liên tục là RAM vẫn thiếu: làm lại bước 2 của mục trên.

Các service còn lại: chạy lại phần tải nặng với giới hạn ở cột cuối: không service nào bị giết hay khởi động lại. Mẫu cách nhau khoảng hai giây nên có thể sót một đỉnh rất ngắn.

VM Colima phải đủ cho tổng cột "Tải nặng" (3.184 MiB), thêm tối đa 1.024 MiB cho container sandbox, cộng các project khác đang chạy trong đó (`docker stats --no-stream` cho thấy cả hai). Các giới hạn cộng lại là 8.704 MiB, lớn hơn RAM của VM 8 GiB: giới hạn chặn một service ăn hết RAM, không chặn được mọi service cùng chạm trần. Đổi CPU hay RAM của VM là việc của **chủ repo**, vì nó dừng mọi container của mọi project.
