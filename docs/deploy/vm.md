# Mở trang công khai trên một VM

Việc của **chủ repo**: tốn tiền, dùng secret thật và mở trang cho người ngoài. Một VM Linux chạy `deploy/compose.prod.yml` (project `smartassign`), database trên Atlas, image từ GHCR.

Làm đúng thứ tự. **Bước 8 là cổng cứng.** Trên VM mọi thứ nằm ở `~/smartassign/`:

```text
compose.base.yml  compose.prod.yml  .env.prod
caddy/Caddyfile   scripts/deploy.sh
env/api.env       env/ai.env        env/runner.env
```

Không chạy `docker compose … config` hay `docker inspect` mà không lọc: hai lệnh này in secret.

## 1. Cỡ máy

RAM đo trên laptop ngày 2026-12-25 với model giả; cách đo và từng service: `laptop.md`, mục "RAM". VM chạy x86-64 thì chưa đo.

| Tổng `caddy`, `web`, `api`, `ai-api`, `ai-worker` | MiB | Cộng 30% |
| --- | --- | --- |
| Lúc rảnh | 500 | 650 |
| Đang chấm | 518 | 673 |
| Tải nặng | 999 | 1.299 |
| Tổng `mem_limit` | 3.840 | |

Tiến trình con đọc PDF/DOCX của `ai-worker` được dùng thêm tới 1.024 MiB và lần đo này không bắt được đỉnh của nó, nên máy 2 GiB là quá sát.

- Đề xuất: `B2als_v2`, 2 vCPU, 4 GiB ([trang của Azure](https://learn.microsoft.com/en-us/azure/virtual-machines/sizes/general-purpose/basv2-series)). Máy phải là x86-64: CD chỉ build image cho kiến trúc đó.
- Cỡ này **không** nằm trong 750 giờ miễn phí, nó trừ vào 100 USD của [Azure for Students](https://azure.microsoft.com/en-us/free/students) (giá theo giờ: chưa kiểm chứng, xem lúc tạo). Không dùng thì chọn "Stop (deallocate)"; tắt từ bên trong máy vẫn bị tính tiền.

## 2. Tường lửa (Network Security Group)

| Cổng | Mở cho |
| --- | --- |
| 22/tcp | IP của nhóm; chỉ đăng nhập bằng khoá SSH |
| 80/tcp | mọi người (Let's Encrypt kiểm tên miền qua đây) |
| 443/tcp, 443/udp | **chỉ IP của nhóm, cho tới khi xong bước 8** |

Kiểm: `ssh <user>@<IP>` từ mạng của nhóm vào được, từ mạng khác thì không.

## 3. Docker

Cài Docker Engine và Compose plugin theo [tài liệu chính thức cho Ubuntu](https://docs.docker.com/engine/install/ubuntu/). Log của container không có trần dung lượng nếu không đặt; ghi `/etc/docker/daemon.json` rồi `sudo systemctl restart docker`:

```json
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
```

Cho user deploy chạy `docker` không cần `sudo`: `sudo usermod -aG docker <user>`, rồi đăng nhập lại. Nhóm `docker` tương đương root, nên khoá SSH của user này cũng vậy.

Kiểm: `docker compose version` in phiên bản đủ mới để hiểu `env_file` với `format: raw` (đã thử với 5.2.0; tối thiểu 2.30: chưa kiểm chứng), `docker run --rm hello-world` chạy được không cần `sudo`.

## 4. Image trên GHCR

Workflow CD không đẩy gì cho tới khi có biến của repo `PUBLISH_IMAGES=true` (Settings > Secrets and variables > Actions > Variables). Đặt xong thì mỗi lần CI xanh trên `main` nó đẩy bốn image lên GHCR: `smartassign-api`, `smartassign-web`, `smartassign-ai`, `smartassign-runner-static`; commit đã xanh từ trước thì mở lượt CI của nó và chọn "Re-run all jobs". Package mới tạo là **private**. Chọn một:

- đổi package sang public ở trang cài đặt của từng package; hoặc
- trên VM: `docker login ghcr.io -u <tên GitHub>` với token chỉ có quyền `read:packages`.

Kiểm: `docker pull ghcr.io/<chủ repo, viết thường>/smartassign-api:<SHA đủ 40 ký tự>` → `Status: Downloaded newer image`.

## 5. Chép file và điền biến

Làm `atlas-migration.md` trước (index và hai user MongoDB): bước này cần URI của chúng. Thêm IP của VM vào IP access list của Atlas.

Từ laptop, ở gốc repo:

```bash
ssh <user>@<IP> 'mkdir -p ~/smartassign/caddy ~/smartassign/scripts ~/smartassign/env'
scp deploy/compose.base.yml deploy/compose.prod.yml <user>@<IP>:smartassign/
scp deploy/caddy/Caddyfile <user>@<IP>:smartassign/caddy/
ssh <user>@<IP> 'chmod 755 ~/smartassign/caddy && chmod 644 ~/smartassign/caddy/Caddyfile'
scp -p deploy/scripts/deploy.sh <user>@<IP>:smartassign/scripts/
scp deploy/.env.prod.example <user>@<IP>:smartassign/.env.prod
for s in api ai runner; do scp "deploy/env/$s.env.example" "<user>@<IP>:smartassign/env/$s.env"; done
```

Hai dòng cuối chỉ chạy **lần đầu**: chạy lại là ghi đè file đã điền. Dòng `chmod` chạy lại mỗi lần chép `Caddyfile`: container `caddy` không đọc được thư mục khoá với người khác (máy có umask 027 hay 077), và `deploy.sh` sẽ báo nhầm là `Caddyfile` hỏng. Trên VM:

```bash
cd ~/smartassign
chmod 600 .env.prod env/*.env
python3 - <<'PY'
import re, secrets
from pathlib import Path


def fill(path, values):
    text = Path(path).read_text("utf-8")
    for name, value in values.items():
        text = re.sub(rf"(?m)^{name}=$", f"{name}={value}", text)
    Path(path).write_text(text, "utf-8")


token = secrets.token_hex(32)
fill("env/ai.env", {"AI_SERVICE_TOKEN": token})
names = ("JWT_SECRET", "USER_REF_SECRET", "STUDENT_REF_SECRET")
fill("env/api.env", {"AI_SERVICE_TOKEN": token} | {n: secrets.token_hex(32) for n in names})
PY
```

Khối Python sinh secret tại chỗ, không in, chỉ điền chỗ trống. Chạy một lần: chạy lại khi mới có một trong hai file thì `AI_SERVICE_TOKEN` hai bên lệch nhau. Phần còn lại điền bằng trình soạn thảo theo chú thích trong từng file.

- **Đổi ba secret đã lộ** (spec mục 12.1) trước khi điền: không dùng lại giá trị cũ ở đây.
- Mỗi service chỉ nhận file của nó. Không gộp ba file, không thêm key LLM hay `JWT_SECRET` vào `runner.env`.
- Trong ba file `env/`, compose lấy nguyên văn mọi thứ sau dấu `=`: không bọc nháy, không ghi chú thích cùng dòng.
- Bốn biến mail của `api.env` (`SMTP_HOST`, `SMTP_PORT`, `MAIL_USER`, `MAIL_PASS`) phải điền cả bốn. Trống `SMTP_HOST` thì backend gửi tài khoản mail tới `smtp.ethereal.email`, một dịch vụ thử nghiệm của bên khác. Backend dùng STARTTLS, thường là cổng 587; cổng 465 không chạy được. `MAIL_FROM` là địa chỉ người gửi: điền khi `MAIL_USER` không phải địa chỉ mail, hoặc nhà cung cấp bắt gửi từ địa chỉ khác.
- Tên database trong `MONGODB_URI` của `api.env` phải trùng `MONGODB_DB` của `ai.env`.
- `.env.prod`: lần đầu đặt `ACME_CA=https://acme-staging-v02.api.letsencrypt.org/directory` (bước 6).

Kiểm: `ls -l .env.prod env/` → bốn file `-rw-------`.

## 6. Tên miền và chứng chỉ

`SITE_ADDRESS=<IP>.sslip.io` (tên này tự trỏ về IP, không phải đăng ký), `FRONTEND_URL=https://<IP>.sslip.io` trong `api.env`. VM phải có IP tĩnh.

Let's Encrypt thật có hạn mức; cấu hình sai vài lần là bị khoá nhiều ngày. Vì vậy deploy lần đầu (bước 7) với CA thử nghiệm:

1. Trình duyệt báo chứng chỉ không tin được, người phát hành có chữ `STAGING` → đường đi đã đúng.
2. Xoá giá trị của `ACME_CA` trong `.env.prod`, chạy lại `deploy.sh` với cùng `IMAGE_TAG`.
3. `curl -sI https://<IP>.sslip.io/health | head -1` → `HTTP/2 200`, không có lỗi chứng chỉ.

## 7. Deploy lần đầu

Trên VM:

```bash
cd ~/smartassign
IMAGE_TAG=<SHA đủ 40 ký tự của commit CI đã xanh> ./scripts/deploy.sh
```

Mong đợi: mã 0 và dòng `Đang chạy <SHA>, mọi service khoẻ`. Mã 1 nêu tên service chưa khoẻ; mã 2 là thiếu cấu hình, chưa đổi gì.

Các lệnh sau cần `IMAGE_TAG` để đọc được file compose, nên đặt một hàm tắt. Chưa deploy được lần nào thì hàm dùng một tag giả, đủ để xem `logs` và `ps`; đừng dùng nó để `up`:

```bash
dc() { IMAGE_TAG=$(cat ~/smartassign/.last-good-tag 2>/dev/null || printf '%040d' 0) docker compose --env-file .env.prod -f compose.prod.yml "$@"; }
dc logs --no-color --tail 100 ai-worker
```

Từ laptop (IP của nhóm):

- `curl -s https://<IP>.sslip.io/api/health` → `{"status":"ok"}`.
- Tạo tài khoản kiểm bằng form đăng ký của trang, dùng ở bước 8.
- Mail: ở trang quên mật khẩu, nhập email của tài khoản kiểm → thư tới, link trong thư mở đúng `https://<IP>.sslip.io` và đổi được mật khẩu. Trang quên mật khẩu luôn báo như nhau, kể cả khi gửi thư hỏng. Thư không tới thì đợi hai phút (máy chủ mail không trả lời thì tới lúc đó mới có log), rồi tìm `reset_mail_failed code=…` trong `dc logs --no-color --tail 100 api`: `EAUTH` là sai `MAIL_USER`/`MAIL_PASS`, `EDNS` là sai tên máy `SMTP_HOST`, `ESOCKET` hoặc `ETIMEDOUT` là không nối được `SMTP_HOST`/`SMTP_PORT`, `EENVELOPE` là máy chủ từ chối người gửi (`MAIL_FROM`) hoặc người nhận, `MAIL_FROM_INVALID` là `MAIL_FROM` (trống thì `MAIL_USER`) không phải một địa chỉ mail. Không có dòng đó thì email chưa đăng ký, hoặc thư nằm trong mục spam.

## 8. CỔNG CỨNG

Mở 443 cho mọi người chỉ khi **cả ba** phần dưới đều đạt. Không có ngoại lệ.

**a. Không còn lỗ hổng nghiêm trọng ở `web`.** Next.js 15.5.3 cho người lạ chạy lệnh từ xa ([CVE-2025-66478](https://nextjs.org/blog/CVE-2025-66478)). Trên laptop, ở đúng commit đang chạy trên VM:

```bash
cd frontend
npm audit --omit=dev --audit-level=critical; echo "mã $?"                                      # mã 0
node -p "require('./package-lock.json').packages['node_modules/next'].version"                 # từ 15.5.31
```

**b. Script kiểm.** Từ laptop:

```bash
cd ai
export SMOKE_IDENTIFIER=<email của tài khoản kiểm>
read -rs SMOKE_PASSWORD && export SMOKE_PASSWORD
.venv/bin/python scripts/public_gate.py --base https://<IP>.sslip.io/api; echo "mã $?"
```

| Kết quả | Làm gì |
| --- | --- |
| `mã 0` | làm ngay phần c, trong vòng 30 giây |
| khác 0 | **dừng, không mở.** Sửa, deploy lại, chạy lại |

Script kiểm HTTPS, cookie `Secure`, giới hạn đăng nhập và việc giả `X-Forwarded-For`. Nó dùng hết lượt đăng nhập của IP này: chạy lại hay đăng nhập từ cùng mạng thì đợi một phút. Đổi `AUTH_ACCOUNT_LIMIT_PER_MINUTE` (10) hay `AUTH_IP_LIMIT_PER_MINUTE` (120) trong `compose.prod.yml` thì đổi cả hai hằng ở đầu script.

**c. Mỗi khách có một IP riêng.** Script chạy từ một địa chỉ nên không thấy lỗi này; mắc lỗi thì một người gõ sai mật khẩu làm cả lớp bị khoá đăng nhập.

1. Trên VM: `dc exec -T api printenv TRUST_PROXY_HOPS` → `1`.
2. Chuẩn bị trước khi chạy script: một điện thoại dùng 4G, thêm tạm IP của nó vào luật 443. Script vừa xong, IP của laptop đang bị khoá: đăng nhập tài khoản kiểm trên điện thoại → vào được. Báo "thử lại sau" là hỏng, không mở. Phải đăng nhập trong 30 giây sau khi script xong; quá thì chạy lại script: khoá tự mở sau một phút tính từ lần đăng nhập đầu của script, nên đăng nhập muộn thì lúc nào cũng vào được.

Đạt cả ba thì mở 443/tcp và 443/udp cho mọi người.

Làm lại cả bước này sau **mỗi** lần đổi `compose.base.yml`, `compose.prod.yml` hoặc `Caddyfile`; trong lúc chờ kết quả thì đóng 443 lại như bước 2.

### Bật CD tự deploy (không bắt buộc)

Chỉ sau khi cổng đạt. Mặc định job `deploy` tắt và mỗi lần deploy làm tay như bước 7.

1. Settings > Environments > `production`: bật duyệt tay (Required reviewers), và chỉ cho nhánh `main` (Deployment branches).
2. Bốn secret, tạo **trong environment `production`**, không tạo ở cấp repo (ở đó workflow của nhánh nào cũng đọc được mà không cần duyệt): `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` (khoá riêng chỉ dùng cho việc này), `DEPLOY_KNOWN_HOSTS` (`ssh-keyscan <IP>`, so dấu vân tay với `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` trên VM trước khi lưu).
3. Biến của repo: `DEPLOY_ENABLED=true` (`PUBLISH_IMAGES` vẫn phải là `true`).
4. **Cổng 22:** máy của GitHub có IP thay đổi, nên luật "chỉ IP của nhóm" ở bước 2 chặn luôn CD. Muốn CD tự deploy thì phải mở cổng 22 cho mọi IP (vẫn chỉ nhận khoá SSH). Không chấp nhận điều đó thì để `DEPLOY_ENABLED` trống và deploy tay.

Commit làm CI đỏ không bao giờ có image, nên không deploy được. Job `deploy` cố ý dừng, chưa đụng tới VM, khi:

- `compose.base.yml`, `compose.prod.yml` hoặc `Caddyfile` khác bản trên VM: đóng 443, chép file như bước 5, deploy tay như bước 7, rồi làm lại bước 8;
- `main` đã có commit mới hơn commit đang deploy: chờ lượt CI của commit mới.

**Biến bắt buộc mới** (có thêm tên trong `deploy/env/*.env.example` hay `deploy/.env.prod.example`): điền trên VM **trước** khi deploy, tay hay tự động. CD không kiểm việc này; thiếu biến thì service không khởi động được và bản hỏng không tự lùi (bước 10).

## 9. `runner`: mặc định không chạy ở đây

**Ai chiếm được `runner` là chiếm cả VM, vì socket Docker tương đương quyền root; họ đọc được mọi file env.** `runner` là service duy nhất xử lý code của người lạ.

Mặc định chạy nó trên laptop của nhóm, nối ra Atlas, theo `ai/README.md`, mục "Chạy `runner` trên máy với Colima". `ai/runner/.env` dùng `MONGODB_URI` của user ít quyền (`atlas-migration.md`), không phải user của ứng dụng. Trong file đó URI phải bọc trong nháy đơn, khác với `env/` trên VM: shell đọc nó, ký tự `&` không bọc làm biến thành trống. Mỗi lần deploy hay lùi bản, đưa checkout của laptop về đúng commit đang chạy trên VM rồi khởi động lại `runner`. Laptop tắt thì bài nộp nằm ở "đang chờ" và được chấm khi laptop bật lại.

Chỉ khi chấp nhận rủi ro trên mới bật trong `.env.prod`:

1. `RUNNER_ON_VM=1`; `SANDBOX_IMAGE` chép từ chú thích trong file; `STATIC_IMAGE=<IMAGE_REGISTRY>/smartassign-runner-static:<SHA>`.
2. Điền `env/runner.env` với user ít quyền, rồi deploy lại. Script tự kéo hai image (khoảng 2 GB).
3. Cỡ máy ở bước 1 chưa tính `runner` và container sandbox: đo lại.

Tắt đi: xoá giá trị `RUNNER_ON_VM`, rồi `dc --profile runner stop runner`. Chỉ xoá biến thôi thì `deploy.sh` bỏ qua service này và container cũ **vẫn chạy**.

## 10. Quay lại bản trước

| Tình huống | Lệnh |
| --- | --- |
| `deploy.sh` vừa thoát mã 1 | chạy đúng dòng `IMAGE_TAG=… ./scripts/deploy.sh` mà nó in ra |
| `deploy.sh` báo Caddy không nạp được `Caddyfile` | lùi image không giúp: chép lại file của commit chạy tốt gần nhất như bước 5, rồi deploy lại |
| Bản đang chạy đã báo khoẻ nhưng có lỗi | `./scripts/deploy.sh rollback` |

- Đừng dùng `rollback` cho trường hợp đầu: bản hỏng chưa bao giờ được ghi là tốt, nên `rollback` sẽ lùi **hai** bản.
- `cat .last-good-tag .previous-good-tag` → bản tốt đang chạy và bản tốt trước đó. Sau `rollback` hai file đổi chỗ, nên chạy `rollback` lần nữa là quay về bản vừa bỏ.
- An toàn vì M6 chỉ thêm field: image cũ đọc được dữ liệu mới. Không có bước hạ schema.
- Ngoại lệ: hai bản khác `EMBEDDING_RECIPE` (`ai/`). Image cũ từ chối chunk nhúng theo công thức mới, đề dài không trả lời được. Lùi xong thì nhúng lại bằng image cũ: `atlas-migration.md`, bước 5.
- Giới hạn: chỉ image lùi lại. `compose.*.yml`, `Caddyfile` trên VM vẫn là bản mới nhất. Lỗi nằm ở đó thì chép lại file của commit cũ.

## 11. Tài khoản quản trị

**Không bao giờ chạy `seed_demo.py` ở đây.** Script tự từ chối, đừng sửa để nó chạy.

Đăng ký bằng form, rồi nâng vai trò bằng `mongosh` ([cài đặt](https://www.mongodb.com/docs/mongodb-shell/install/)) từ máy có trong IP access list. URI không kèm mật khẩu, lệnh sẽ hỏi:

```bash
mongosh "mongodb+srv://<user>@<host>/<database>"
```

```javascript
db.users.updateOne({ email: "<email>" }, { $set: { role: "admin" } })   // modifiedCount: 1
```

Đăng xuất rồi đăng nhập lại để nhận vai trò mới. Giảng viên: cùng cách, `role: "lecture"`.

## 12. Dung lượng

Atlas Free có [512 MB](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) và hệ thống **không tự xoá gì theo thời gian**. Mỗi tuần trong kỳ, bằng `mongosh`:

```javascript
s = db.stats(1048576); s.dataSize + s.indexSize   // MB
```

Quá 350 MB thì báo chủ repo chọn: xoá dữ liệu lớp cũ (xuất trước, `backup.md`) hoặc nâng gói. Đầy hẳn thì mọi thao tác ghi đều hỏng, kể cả nộp bài.

Đĩa của VM: mỗi lần deploy để lại image cũ. Xem bằng `docker system df`; xoá image cũ bằng `docker image rm <tên>:<SHA>`, giữ lại hai SHA trong `.last-good-tag` và `.previous-good-tag`.
