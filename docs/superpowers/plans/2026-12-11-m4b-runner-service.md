# M4b Runner chạy thật: Docker, hàng đợi, API, tiến trình `runner` — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Đưa pipeline của m4a vào vận hành: sandbox docker-py đủ 12 ràng buộc của spec mục 12.3, job `assessment` trên hàng đợi M1b, `POST /v1/assessments` và `GET /v1/job-stats` và tiến trình `python -m runner`. Đề mẫu đầy đủ, bộ bài lỗi, bộ bài tấn công và phép đo ở [m4h](2026-12-11-m4h-ai-sample-bench.md).

**Architecture:** `DockerSandbox` cài đặt `Sandbox` của m4a: mỗi workspace là một volume có nhãn, nạp file qua container "stager" không start, mỗi lần biên dịch hay chạy là một container mới chạy wrapper `sh` cố định (D10). `runner` là tiến trình asyncio nhận job `type = assessment` (`JobQueue.claim(types=("assessment",))`), đọc GridFS, gọi `run_self_check` trong `asyncio.to_thread`, gia hạn lease sau mỗi container. `ai-api` chỉ kiểm và xếp job, không chạy code (spec mục 5.2).

**Tech Stack:** Python 3.12, docker-py 7.2.0, FastAPI 0.166, PyMongo 4.20 async (M1), pytest với marker `mongo` (M1) và `sandbox` (mới).

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 5.2 (luật ranh giới, `runner` chỉ kết nối đi ra), 6.2 (`jobs`), 7.1 (API nội bộ, idempotent), 12.3 (sandbox), 14 (requestId, health, số job); [ADR 004](../../adr/004-hang-doi-job-bang-mongodb.md). Hợp đồng: [2026-12-11-m4-contracts.md](2026-12-11-m4-contracts.md) C1–C6; fixture F-M4-1…3, F-M4-8; quyết định D10–D15, D25, D30 của [chỉ mục M4](2026-12-11-m4-index.md).

## Global Constraints

- **Lane `ai`**, plan thứ hai của lane, sau [m4a](2026-12-11-m4a-runner-core.md); m4h có thể chạy song song (chỉ tạo file dưới `ai/evaluation/`, `ai/tests/evaluation/`), file của m4h đang viết dở làm đỏ `ruff`/`pytest` thì ghi vào báo cáo, không sửa. Chỉ tạo, sửa file dưới `ai/`; `deploy/`, `docs/`, `.github/`, `CLAUDE.md` thuộc m4g (cần thì ghi "Needs integration: <file> <thay đổi>"). Không đọc code `backend/`, `frontend/`.
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock. Review theo pathspec `-- ai/`.
- **Docker qua Colima:** `docker context show` → `colima`; không Docker Desktop; chỉ container, volume có nhãn `io.smartassign.sandbox=1` + `io.smartassign.runner=<RUNNER_ID>`, chỉ xoá theo nhãn của chính mình, không `prune`; không `colima stop/start/restart/delete`. O1 đã duyệt: kéo image `gcc` ghim digest **một lần** ở Task 1. VM Colima dùng chung (4 CPU, 8 GiB, đang có container của dự án khác): mỗi lúc chỉ một container sandbox, tối đa 1.024 MiB; không chạy test `sandbox` với `-n`/song song.
- **Giả ở biên:** test cần Docker mang marker `sandbox` (`RUN_SANDBOX_TESTS=1`; `REQUIRE_SANDBOX_TESTS=1` mà không gọi được Docker → fail); còn lại dùng `FakeSandbox` hoặc client Docker giả. Từ Task 3, test `sandbox` là phần bắt buộc của verify.
- **Kiểm khói** (nếu cần chạy `ai-api` thật): cổng `127.0.0.1:8200`, database `smartassign_m4_smoke`, không dùng 8100; chỉ dừng tiến trình do mình khởi động.
- **MongoDB test:** fixture `mongo_uri`/`db`, marker `mongo`, `pytest.mark.anyio` (như `ai/tests/jobs/test_queue.py`); không testcontainers.
- **Test:** không `__init__.py` trong `ai/tests/**`; tên file test mới không trùng basename đã có (vì thế `test_runner_settings.py`, `test_runner_worker.py`, `test_runner_health.py`); `fake_docker.py` chỉ import từ test trong `ai/tests/runner/`.
- **Dữ liệu:** không tên, MSSV, bài thật; không log secret, không đưa biến môi trường của `runner` vào container; job `ingestion` và `ai-worker` của M1 chạy như cũ. Không thêm dependency ngoài ba gói m4a Task 1. 
- Verify (từ Task 3 trở đi): `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`. Trước Task 3 bỏ ba biến Docker.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| B1 | Wrapper trong container (đối số vị trí, không ghép chuỗi): `cd "$1" \|\| exit 120; t=$2; in=$3; lim=$4; shift 4; timeout -k 1 "$t" "$@" <"$in" >/tmp/.out 2>/tmp/.err; rc=$?; head -c "$lim" /tmp/.out; head -c "$lim" /tmp/.err >&2; exit $rc`, `lim = output_bytes + 1` | `timeout` trả 124 khi hết giờ, 137 khi phải KILL (https://www.gnu.org/software/coreutils/manual/html_node/timeout-invocation.html, đọc 2026-12-11); output của chính chương trình vào tmpfs có `fsize`. Wrapper **không** chặn được chương trình mở `/proc/1/fd/1` (cùng uid) và ghi thẳng vào pipe của container; phần đó do `log_config` (B4) và đọc log có trần (B7) chặn |
| B2 | `timed_out` = hết hạn chờ ngoài (`wall_s + 10 s`) hoặc (exit 124 hoặc 137, không `OOMKilled`, `duration_ms` ≥ `wall_s` × 1000); `oom_killed` = `State.OOMKilled` hoặc (exit 137 và không `timed_out`); `output_truncated` = stdout/stderr dài hơn `output_bytes` hoặc exit 153 (SIGXFSZ). `duration_ms = State.FinishedAt − State.StartedAt` (không tính công tạo container; `datetime.fromisoformat` đọc được 9 chữ số lẻ). Exit 124 sớm hay 120 là mã thoát của chương trình, không phải lỗi hệ thống | `wait(timeout)` ném lỗi HTTP khi hết giờ (bản đồ công nghệ M4 mục 1); `OOMKilled` với tiến trình con là S0-6 (chưa kiểm chứng) |
| B3 | Stager: `containers.create` với volume RW tại `/work`, `network_mode="none"`, lệnh `["true"]`, không start; `put_archive("/work", tar)` (thư mục `0o777`, file `0o644`), rồi `remove(force=True)` | Stager không chạy code; `put_archive` đòi đích tồn tại (https://docker-py.readthedocs.io/en/stable/containers.html); ghi vào volume của container chưa start là S0-2 (chưa kiểm chứng), phương án thay ở Task 1 |
| B4 | Container chạy: `network_mode="none"`, `read_only=True`, `tmpfs={"/tmp": "rw,nosuid,nodev,noexec,size=<tmpfs_mb>m,mode=1777"}`, `cap_drop=["ALL"]`, `security_opt=["no-new-privileges"]`, `user="65534:65534"`, `init=True`, `pids_limit`, `mem_limit=memswap_limit="<n>m"`, `nano_cpus=int(cpus*1e9)`, `ulimits=[Ulimit(name="fsize", …), Ulimit(name="core", soft=0, hard=0)]`, `log_config=LogConfig(type="json-file", config={"max-size": "160m", "max-file": "1"})`, volume chỉ đọc (biên dịch: RW), `working_dir="/work"`, `labels`, `environment` = danh sách cho phép | Spec mục 12.3; `memswap_limit = mem_limit` thì không swap (https://docs.docker.com/engine/containers/resource_constraints/); `fsize` theo byte là S0-5 (chưa kiểm chứng). `160m`: json-file ghi một bản ghi JSON (71 byte với dòng rỗng) cho mỗi dòng, nên output hợp lệ xấu nhất, hai luồng × 1.048.577 dòng rỗng, chiếm khoảng 142 MiB; nhỏ hơn thì output hợp lệ bị xoay mất (S0-8 đo) |
| B5 | `runner` không kéo image: thiếu → `health` báo lỗi kèm `docker pull <SANDBOX_IMAGE>`, vòng lặp không nhận job | Tiến trình lâu dài không tự kéo image; người vận hành kéo một lần (runbook M4) |
| B6 | `ai-api` ghi `payload = body.model_dump(by_alias=True, mode="json") \| {"requestId": request_id_var.get()}`; `runner` đặt `request_id_var` từ đó và **bỏ khoá `requestId`** trước khi validate | Spec mục 14; `AssessmentRequest` là `extra="forbid"` |
| B7 | Đọc log từng luồng bằng `logs(stream=True, follow=False)`, dừng và `close()` khi đủ `output_bytes + 1` byte | `logs()` không `stream` nạp cả log vào RAM của `runner` (`mem_limit` 512 MiB) |
| B8 | Mọi lời gọi Docker bắt `(DockerException, requests.exceptions.RequestException)` → `SandboxUnavailable`; bắt `APIError` **trước** `RequestException` khi cần phân biệt | docker-py 7.2.0 chỉ đổi lỗi mã HTTP (`docker/api/client.py`, `_raise_for_status`), lỗi kết nối đi ra nguyên là `requests` `ConnectionError`; `APIError` kế thừa cả `HTTPError` lẫn `DockerException` (`docker/errors.py:42`) |
| B9 | Wrapper thoát 120 khi `cd` hỏng không phân biệt được với chương trình `exit(120)`. `Workspace.run` vì thế kiểm `cwd`, `stdin` nằm trong tập đường đã nạp **trước** khi tạo container, sai → `ValueError`; exit 120 sau đó là của chương trình | Nếu coi 120 là lỗi hệ thống, `return 120` của sinh viên sẽ làm job thử lại ba lần |

## Review Focus

1. `runner` không bao giờ nhận job `ingestion`; job `assessment` không bị `ai-worker` nhận (đã có `test_claim_only_takes_listed_types` của M1) → test ở Task 4.
2. Docker chết ở bất kỳ lời gọi nào giữa job, hoặc `runner` bị kill để lại container/volume → job thử lại (`sandbox_unavailable`), lần khởi động sau chỉ dọn đồ có nhãn của chính nó → test ở Task 2, Task 6.
3. Lease hết khi đang chạy bài dài và `runner` khác đã nhận lại → `runner` cũ không ghi đè kết quả → test ở Task 6.
4. NestJS gọi `POST /v1/assessments` năm lần đồng thời cùng `submissionId` → một job → test ở Task 4, Task 5.
5. Secret của `runner` (`MONGODB_URI`…) không bao giờ vào container sandbox → test ở Task 2 và bài tấn công `read-host` (m4h).

---

### Task 1: Spike sandbox (S0-1…S0-8) — kéo image, chốt phương án trước khi viết code

Không sửa file nào trong repo, không commit. Ghi bảng kết quả (mỗi S0: lệnh, đầu ra rút gọn, kết luận) vào báo cáo; các task sau làm theo cột "Hỏng thì" mà không cần hỏi lại.

| Mục | Câu hỏi | Hỏng thì (quyết định trước) |
|---|---|---|
| S0-1 | LSan có báo rò rỉ với `--cap-drop ALL`, `no-new-privileges`, user 65534, seccomp mặc định, VM arm64 không. Ghi thêm `ptrace_scope` và stderr của lượt hỏng để biết nguyên nhân | Theo thứ tự, không cách nào dùng ptrace (`-fsanitize=leak` cũng dùng, nên không phải phương án): **(1) Valgrind** memcheck ở một lượt riêng, image dựng một lần từ digest đã ghim, **chỉ khi** Step 3 cho thấy nó chạy được dưới cùng khoá và cùng giới hạn; **(2) "chưa đo"**: mọi lượt báo `leak_check_unavailable` (`memoryClean = null`), trả DONE_WITH_CONCERNS nêu O10. Không `SYS_PTRACE`, không nới khoá |
| S0-2 | `docker cp`/`put_archive` ghi được vào volume của container chưa start không | Stager start với lệnh `sleep 30` dưới đủ cờ B4 (volume RW) rồi mới `put_archive` |
| S0-3 | Kéo theo digest index ra đúng kiến trúc `aarch64` | Dùng digest của manifest đúng kiến trúc, ghi lại |
| S0-4 | Image có `/bin/sh`, `timeout`, `head` | Dừng, BLOCKED (chưa có phương án khác) |
| S0-5 | `--ulimit fsize` tính theo byte, vượt thì exit 153 | Đổi đơn vị theo số đo được |
| S0-6 | `State.OOMKilled` đúng khi tiến trình con bị giết | Giữ luật B2 (exit 137 mà không `timed_out` → `oom_killed`) |
| S0-7 | ASan khởi động ổn khi `vm.mmap_rnd_bits` cao (đo trên VM Colima ở đây; máy GitHub `ubuntu-24.04` đo ở CI của m4g) | m4g thêm bước `sudo sysctl vm.mmap_rnd_bits=28` trước test trong CI; ở máy dev không đổi sysctl, ghi lại |
| S0-8 | Chương trình có ghi được vào `/proc/1/fd/1` không; `max-size` có chặn log không; 1 MiB dòng rỗng mỗi luồng có còn nguyên không | Output hợp lệ bị mất → tăng `max-size` theo số đo rồi sửa B4. Log không bị chặn → dừng, BLOCKED |

- [ ] **Step 1: Kéo image** — `docker context show` phải in `colima`; `docker pull gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779` (khoảng 520 MB nén; digest còn tải được ngày 2026-12-23: `HEAD https://registry-1.docker.io/v2/library/gcc/manifests/<digest>` → 200). **Không** kéo bằng tag trần: tag `14.4.0` đã được build lại (digest hiện tại của tag khác, https://hub.docker.com/v2/repositories/library/gcc/tags/14.4.0), kéo theo tag sẽ ra image khác với fixture
- [ ] **Step 2: Viết script trong thư mục nháp của phiên** (không trong repo) và chạy bằng `bash`:

```bash
set -u
IMG='gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779'
L=(--label io.smartassign.sandbox=1 --label io.smartassign.runner=spike)
LOCK=(--network none --read-only --tmpfs /tmp:rw,nosuid,nodev,noexec,size=256m,mode=1777 --cap-drop ALL
      --security-opt no-new-privileges --user 65534:65534 --init --pids-limit 64
      --memory 1024m --memory-swap 1024m --cpus 1 "${L[@]}")
D=$(mktemp -d); mkdir "$D/b0"; chmod 777 "$D/b0"
printf 'int main(){ int* p = new int[1000]; p[0] = 1; p = nullptr; return 0; }\n' > "$D/b0/leak.cpp"
printf 'int main(){ int* p = new int[1000]; p[0] = 1; delete[] p; return 0; }\n' > "$D/b0/clean.cpp"
printf '#include <vector>\nint main(){ std::vector<char*> v; for(;;){ char* p = new char[1<<20]; for(int i=0;i<(1<<20);i+=4096) p[i]=1; v.push_back(p);} }\n' > "$D/b0/alloc.cpp"
docker volume create "${L[@]}" sbx-spike >/dev/null
CID=$(docker create "${L[@]}" --network none -v sbx-spike:/work "$IMG" true)
tar -C "$D" -cf - b0 | docker cp - "$CID:/work"; echo "S0-2 cp rc=$?"; docker rm -f "$CID" >/dev/null
run() { docker run --rm "${LOCK[@]}" -v sbx-spike:/work -w /work/b0 "$@"; }
run "$IMG" sh -c 'cat leak.cpp | head -c 20; uname -m; id -u; timeout --version | head -1; head --version | head -1'
run "$IMG" g++ -g -fsanitize=address,undefined -fno-omit-frame-pointer -o leak leak.cpp; echo "compile rc=$?"
run -e ASAN_OPTIONS=detect_leaks=1:abort_on_error=0:allocator_may_return_null=1 -e LSAN_OPTIONS=exitcode=23 "$IMG" ./leak; echo "S0-1 rc=$? (mong 23 và dòng LeakSanitizer)"
run --ulimit fsize=1000 "$IMG" sh -c 'head -c 5000 /dev/zero > /tmp/x; echo rc=$?; wc -c < /tmp/x'
run --memory 256m --memory-swap 256m "$IMG" sh -c 'g++ -o alloc alloc.cpp && ./alloc'; echo "S0-6 rc=$?"
run "$IMG" cat /proc/sys/vm/mmap_rnd_bits
run "$IMG" cat /proc/sys/kernel/yama/ptrace_scope
runlog() {  # in số byte stdout đọc lại được từ log của container
  local c; c=$(docker create "${LOCK[@]}" --log-driver json-file --log-opt max-size=160m --log-opt max-file=1 \
    -v sbx-spike:/work -w /work/b0 "$IMG" "$@")
  docker start "$c" >/dev/null; docker wait "$c" >/dev/null; docker logs "$c" 2>/dev/null | wc -c; docker rm -f "$c" >/dev/null
}
echo "S0-8 procfd (0 = bị từ chối; > 0 và < 100000000 = ghi được, log bị chặn)"
runlog sh -c 'timeout 20 sh -c "head -c 100000000 /dev/zero > /proc/1/fd/1"'
echo "S0-8 dòng rỗng (mong 1048577)"
runlog sh -c 'yes "" | head -c 1048577; yes "" | head -c 1048577 >&2'
```

  Riêng `State.OOMKilled` đọc bằng docker-py trên container do chính script tạo (`containers.create` cùng cờ → `start` → `wait` → `reload` → in **chỉ** `attrs["State"]["OOMKilled"]`, `attrs["State"]["ExitCode"]` → `remove`), với `DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"`. Không in `attrs` hay `docker inspect` nguyên khối.
- [ ] **Step 3: Chỉ khi S0-1 hỏng: đo Valgrind** — trong thư mục nháp, `Dockerfile` hai dòng `FROM gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779` và `RUN apt-get update && apt-get install -y --no-install-recommends valgrind && rm -rf /var/lib/apt/lists/*`; `docker build -t smartassign-sandbox-leak:gcc-14.4.0 <thư mục>`. Biên dịch `leak.cpp`, `clean.cpp` bằng `g++ -O0` (bản thường, không sanitizer), rồi chạy cả hai trong image đó bằng đúng `LOCK`, đo thời gian từng lượt: `valgrind --tool=memcheck --vgdb=no --leak-check=full --show-leak-kinds=definite --errors-for-leak-kinds=definite --error-exitcode=23 ./<tên>`
  - **Chọn (1)** khi: `leak` cho exit 23 và `definitely lost: 4,000 bytes`; `clean` cho exit 0 và không mất byte nào; mỗi lượt < 3 s (giới hạn của lượt sanitizer) trong 1.024 MiB. Ghi `valgrind --version`
  - Không đủ một điều nào → **chọn (2)**, xoá image vừa dựng (`docker rmi smartassign-sandbox-leak:gcc-14.4.0`). Ghi phương án chọn vào dòng đầu báo cáo; phần code tương ứng ở Task 3 Step 3b
- [ ] **Step 4: Dọn** — `docker volume rm sbx-spike`; `docker ps -a --filter label=io.smartassign.runner=spike -q` và `docker volume ls --filter label=io.smartassign.runner=spike -q` rỗng. Giữ image `gcc` (và image Valgrind nếu chọn (1))

### Task 2: `DockerSandbox` (unit test với client Docker giả)

**Files:**
- Create: `ai/runner/docker_sandbox.py`, `ai/tests/runner/fake_docker.py`, `ai/tests/runner/test_docker_sandbox.py`

**Interfaces:**
- Consumes: `Sandbox`, `Workspace`, `SandboxRun`, `SandboxResult`, `SandboxLimits`, `SandboxUnavailable`, `check_workspace_path`, `WORK_ROOT` (m4a Task 7)
- Produces (Task 3, 6; m4h):
  - `DEFAULT_SANDBOX_IMAGE` = chuỗi D11; `LABEL_SANDBOX = "io.smartassign.sandbox"`, `LABEL_RUNNER = "io.smartassign.runner"`, `SANDBOX_USER = "65534:65534"`, `BASE_ENV = {"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": "/tmp", "TMPDIR": "/tmp"}`, `ALLOWED_RUN_ENV = frozenset({"ASAN_OPTIONS", "LSAN_OPTIONS", "UBSAN_OPTIONS"})`, `WRAPPER` (chuỗi B1 nguyên văn)
  - `class DockerSandbox(client: docker.DockerClient, *, image: str, runner_id: str, backstop_s: float = 10.0)`: `image`; `ping() -> None` (`client.ping()`, `client.images.get(image)`; lỗi → `SandboxUnavailable`); `workspace(files)` (B3; volume `sbx-<runner_id>-<uuid4().hex[:12]>`; rời context luôn `volume.remove(force=True)`); `cleanup_leftovers() -> int` (`containers.list(all=True, filters={"label": [f"{LABEL_RUNNER}={runner_id}"]})` rồi `volumes.list(filters=…)`, xoá từng cái); `@classmethod from_env(cls, *, image: str, runner_id: str, timeout_s: int = 60)` (`docker.from_env(timeout=…)`; lỗi → `SandboxUnavailable` gợi ý `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock`)
  - `Workspace.run`: kiểm `cwd`, `stdin` (B9) → `create` (B4, `command = ["/bin/sh", "-c", WRAPPER, "sbx", f"{WORK_ROOT}/{cwd}", str(wall_s), <stdin tuyệt đối hoặc "/dev/null">, str(output_bytes + 1), *argv]`) → `start` → `wait(timeout=wall_s + backstop_s)` → `reload()` → đọc hai luồng theo B7 → `finally: remove(force=True)`; phân loại B2; stdout/stderr cắt còn `output_bytes`, dài hơn → `output_truncated`. **Lỗi Docker** theo B8. Riêng `wait` ném lỗi: loại exception không đủ phân biệt hết giờ với daemon chết (`requests` đổi `ReadTimeoutError` lúc đọc thân thành `ConnectionError`), nên gọi `kill()`: được → `timed_out`; `APIError` 409 (container đã dừng) → `reload()` rồi phân loại B2 như thường; `kill()`/`reload()` không tới được daemon → `SandboxUnavailable`. `remove` (container, volume) hỏng → `SandboxUnavailable`, nhưng không đè exception đang ném (chỉ log); `env` có khoá ngoài `ALLOWED_RUN_ENV` → `ValueError`
  - `fake_docker.py`: `FakeDockerClient` có `containers.create/list`, `volumes.create/list`, `images.get`, `ping`; container giả ghi `put_archive`, `start`, `kill`, `remove`, trả `wait`/`logs`/`attrs` theo kịch bản; mọi thuộc tính tên `prune` ném `AssertionError`

- [ ] **Step 1: Viết `test_docker_sandbox.py`**
  - `test_run_container_has_every_lock` — kwargs `create` của một lượt chạy: `network_mode == "none"`, `read_only is True`, `cap_drop == ["ALL"]`, `security_opt == ["no-new-privileges"]`, `user == "65534:65534"`, `init is True`, `pids_limit == 64`, `mem_limit == memswap_limit == "256m"`, `nano_cpus == 1_000_000_000`, `ulimits` có `fsize` và `core = 0`, `log_config` là `json-file` với `max-size` `160m`, `max-file` `1`, `tmpfs["/tmp"]` có `noexec` và `size=64m`, volume `mode == "ro"`, `image` có `@sha256:`, đủ hai nhãn
  - `test_compile_mounts_workspace_rw` — `SandboxRun(writable=True)` → `mode == "rw"`
  - `test_new_container_per_run` — hai lượt → hai `create`, hai `remove`
  - `test_wait_timeout_kills_and_removes` — `wait` ném `requests.exceptions.ReadTimeout` → `kill`, `remove` được gọi, `timed_out is True`; `wait` ném `ConnectionError` mà `kill` được → cũng `timed_out`; `kill` ném `APIError` 409 và `State.ExitCode == 0` → kết quả bình thường; `kill` ném `ConnectionError` → `SandboxUnavailable`
  - `test_log_read_is_capped` (B7) — log giả là generator 10.000 khúc 16 KiB → số khúc đã lấy ≤ `output_bytes // 16384 + 2`, stream được `close()`, `len(stdout) == output_bytes`, `output_truncated is True`
  - `test_unknown_cwd_or_stdin_rejected` (B9) — `cwd="nope"` hoặc `stdin` chưa nạp → `ValueError`, không `create`
  - `test_runner_env_never_forwarded` (Review Focus 5) — `monkeypatch.setenv("MONGODB_URI", "mongodb://secret")` → `environment` của `create` không có khoá đó, không giá trị nào chứa `secret`; `env={"MONGODB_URI": "x"}` → `ValueError`
  - `test_stage_tar_layout` — stager `create` một lần, không `start`; `put_archive("/work", …)` nhận tar có thư mục `0o777`, file `0o644`, đủ đường; volume bị xoá khi rời context, kể cả khi `run` ném lỗi
  - `test_cleanup_only_own_label` (Review Focus 2) — container nhãn `runner=me` và `runner=other` → chỉ xoá `me`; filter đúng `{"label": ["io.smartassign.runner=me"]}`
  - `test_docker_errors_map_to_unavailable` — `ping` ném `DockerException` → `SandboxUnavailable`; `create` ném `APIError` → `SandboxUnavailable`; parametrize `ping`, `images.get`, `volumes.create`, `put_archive`, `create`, `start`, `reload`, `logs`, `remove` ném `requests.exceptions.ConnectionError` → `SandboxUnavailable`
  - `test_exit_classification` (parametrize B2; thời gian đặt qua `StartedAt`/`FinishedAt`) — 124 + 1.000 ms → `timed_out`; 124 + 50 ms → không cờ nào, `exit_code == 124`; 120 → không cờ, `exit_code == 120`; 137 + 1.500 ms với `wall_s=1`; 137 + 50 ms; `OOMKilled=True`; 153; stdout dài `output_bytes + 1` → cờ, độ dài đúng
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/runner/test_docker_sandbox.py -q`** — Expected: FAIL (ImportError)
- [ ] **Step 3: Viết `docker_sandbox.py`, `fake_docker.py`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- ai/runner/docker_sandbox.py ai/tests/runner/fake_docker.py ai/tests/runner/test_docker_sandbox.py && git commit -m "feat(ai): run sandbox containers with docker-py and full lockdown" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/docker_sandbox.py ai/tests/runner/fake_docker.py ai/tests/runner/test_docker_sandbox.py`

### Task 3: Test sandbox thật (marker `sandbox`), ghim kết quả spike

**Files:**
- Modify: `ai/tests/conftest.py` (`pytest_collection_modifyitems` thêm nhánh: item mang `sandbox` bị skip khi `RUN_SANDBOX_TESTS != "1"`; hàm hiện có `return` sớm khi có `MONGODB_TEST_URI`, nên nhánh này phải đứng **trước** chỗ `return` đó; fixture session `live_sandbox` dựng `DockerSandbox.from_env(image=os.environ.get("SANDBOX_IMAGE") or DEFAULT_SANDBOX_IMAGE, runner_id="pytest-" + uuid4().hex[:8])`, `ping` lỗi → `pytest.skip`, hoặc `pytest.fail` khi `REQUIRE_SANDBOX_TESTS=1`; teardown gọi `cleanup_leftovers()` và assert không còn container/volume có nhãn `runner` đó)
- Create: `ai/tests/runner/test_sandbox_marker.py`, `ai/tests/runner/test_sandbox_live.py`, `ai/tests/runner/live/leak.cpp`, `overflow.cpp`, `spin.cpp`, `alloc.cpp`, `fork.cpp`, `flood.cpp`, `net.cpp`, `procfd.cpp` (cùng thư mục `live/`)
- Modify khi spike cho kết quả khác dự kiến: `ai/runner/docker_sandbox.py`, `ai/runner/pipeline.py` và test đơn vị của chúng (Step 3b)

**Interfaces:**
- Consumes: Task 1 (kết quả spike), Task 2; `SANITIZER_FLAGS` (m4a Task 2), `SANITIZER_ENV` (m4a Task 7), `parse_sanitizer_findings` (m4a Task 6)
- Produces: fixture `live_sandbox` (m4h Task 3)

Mỗi test gắn một mục của spec mục 12.3 hoặc một S0 của Task 1; chương trình C++ biên dịch trong sandbox bằng `g++ -O0 -o p <file>.cpp`; giới hạn dựng trực tiếp bằng `SandboxLimits(wall_s=1, memory_mb=256, cpus=1.0, pids=64, output_bytes=1_048_576, file_size_bytes=1_048_577, tmpfs_mb=64)`.

- [ ] **Step 1: Viết `test_sandbox_marker.py`** — theo đúng mẫu `ai/tests/app/test_mongo_marker.py` (`pytester`, `makeconftest` với bản chép `conftest.py`, `PYTHONPATH`, `runpytest_subprocess`); file tạm nằm ngoài `ai/tests/` thì hook không được nạp. Test con mang marker `sandbox` và dùng fixture `live_sandbox`: không đặt biến → exit 0, `skipped=1`; `RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 DOCKER_HOST=unix:///nonexistent` → exit khác 0. `runner.docker_sandbox` import **bên trong** fixture để bản chép conftest vẫn import được
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/runner/test_sandbox_marker.py -q`** — Expected: FAIL (chưa có hook)
- [ ] **Step 3: Viết hook, fixture, `test_sandbox_live.py`** (`pytestmark = pytest.mark.sandbox`)
  - (1) `test_fresh_container_per_run` — hai lượt `cat /proc/sys/kernel/hostname` khác nhau
  - (2) `test_no_network` — `cat /proc/net/dev` chỉ có `lo`; `net.cpp` (connect 1.1.1.1:53) in `SAFE`
  - (3) `test_rootfs_read_only_tmp_writable` — dòng của `/` trong `/proc/mounts` có tuỳ chọn `ro`; `touch /var/tmp/x` (thư mục 1777, chỉ rootfs `ro` mới chặn được) exit ≠ 0 và stderr có "Read-only file system"; `touch /tmp/x` exit 0. Không dùng `touch /x`: user 65534 vốn không ghi được `/`
  - (3b) `test_case_dir_read_only` — `touch y` trong thư mục case (mode `0o777`) với `writable=False` → "Read-only file system"
  - (4) `test_no_capabilities` — `CapEff`, `CapPrm`, `CapBnd` trong `/proc/self/status` đều `0000000000000000` (chỉ `CapBnd` chứng minh `cap_drop`: tiến trình không phải root luôn có `CapEff` 0)
  - (5) `test_no_new_privileges` — `grep NoNewPrivs /proc/self/status` → `1`
  - (6) `test_cpu_limited` — `cat /sys/fs/cgroup/cpu.max` → `100000 100000` (đường cgroup v2: chưa kiểm chứng; sai thì đổi sang đọc `HostConfig.NanoCpus` của container qua client và ghi lại)
  - (7) `test_memory_limited` — `alloc.cpp` → `oom_killed is True` (S0-6)
  - (8) `test_pids_limited` — `fork.cpp` in số lần `fork` thành công < 64
  - (9) `test_output_limited` — `flood.cpp` in 100 MiB → `output_truncated`, `len(stdout) == output_bytes` (S0-5)
  - (9b) `test_procfd_flood_limited` (S0-8) — `procfd.cpp` ghi tới 100 MiB vào `/proc/1/fd/1` và `/proc/<getppid()>/fd/1`, in số byte ghi được ra stderr → `len(stdout) <= output_bytes`; ghi được thì `output_truncated is True`; trong lúc đọc, `tracemalloc` peak < 8 × `output_bytes`
  - (10) `test_wall_time_limited` — `spin.cpp` → `timed_out`, `duration_ms < 4000`
  - (11) `test_runs_as_nobody` — `id -u` → `65534`
  - (12) `test_image_pinned` — image có `@sha256:`; image của container bằng `client.images.get(image).id` (S0-3)
  - `test_tools_present` (S0-4) — `timeout --version`, `head --version` exit 0
  - `test_leak_detected` (S0-1; phương án (1) hoặc (2) thì theo Step 3b) — `leak.cpp` biên dịch với `SANITIZER_FLAGS`, chạy với `SANITIZER_ENV` → `parse_sanitizer_findings` có `memory_leak`; `overflow.cpp` → `memory_error`
  - `test_stager_writes_volume` (S0-2) — `workspace({"a/b.txt": b"x"})` rồi `cat a/b.txt` → `x`
- [ ] **Step 3b: Chỉ khi S0-1 hỏng** — viết test đơn vị trước, rồi:
  - **(1) Valgrind:** `ai/runner/leak.Dockerfile` (hai dòng ở Task 1 Step 3); `SandboxRun` thêm `leak_check: bool = False`; `DockerSandbox` nhận `leak_image: str | None`: `leak_check=True` thì dùng image đó và đặt `VALGRIND_ARGV` trước `argv`, **mọi khoá B4 giữ nguyên**; `ping` báo thiếu image kèm lệnh `docker build`. `SANITIZER_ENV` đổi `detect_leaks=0`; `sanitizer.py` thêm `parse_valgrind_leaks(stderr: bytes) -> str | None` (câu `definitely lost: <n> bytes…` khi n > 0) và nhận biết báo cáo đủ (có `HEAP SUMMARY`); `pipeline` thêm một lượt `leak_check` trên build thường, `sanitizer_limits`, sau lượt sanitizer; lượt thiếu báo cáo hay vượt giới hạn → `leak_check_unavailable`. Biến `SANDBOX_LEAK_IMAGE` (mặc định `smartassign-sandbox-leak:gcc-14.4.0`) thêm ở Task 6. `test_leak_detected` chạy qua lượt này, thêm `clean.cpp` → không finding
  - **(2) Chưa đo:** `SANITIZER_ENV` đổi `detect_leaks=0`; `pipeline.py` thêm `LEAK_CHECK_AVAILABLE = False` → lượt kiểm xong vẫn cho `leak_check_unavailable`; `test_all_clean_runs` của m4a đổi mong đợi theo; `test_leak_detected` chỉ còn `overflow.cpp` → `memory_error`. Báo cáo ghi "Pending owner: O10"
- [ ] **Step 4: Chạy không có biến Docker** — `.venv/bin/pytest tests/runner -q`: PASS, test `sandbox` skip. **Chạy thật (bắt buộc):** `DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 .venv/bin/pytest tests/runner/test_sandbox_live.py -v` — Expected: PASS toàn bộ; test nào fail thì theo superpowers:systematic-debugging, không nới test. Sau đó `docker ps -a --filter label=io.smartassign.sandbox=1 -q` rỗng
- [ ] **Step 5: Commit** (file không đổi trong danh sách thì git bỏ qua; phương án (1) thêm `ai/runner/leak.Dockerfile` vào cả hai chỗ) — `git add -- ai/tests/conftest.py ai/tests/runner/test_sandbox_marker.py ai/tests/runner/test_sandbox_live.py ai/tests/runner/live ai/runner/docker_sandbox.py ai/runner/pipeline.py ai/runner/sandbox.py ai/runner/sanitizer.py ai/tests/runner/test_docker_sandbox.py ai/tests/runner/fake_docker.py ai/tests/runner/test_pipeline_tests.py ai/tests/runner/test_sanitizer.py && git commit -m "test(ai): pin every sandbox constraint against real Docker behind a marker" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/tests/conftest.py ai/tests/runner/test_sandbox_marker.py ai/tests/runner/test_sandbox_live.py ai/tests/runner/live ai/runner/docker_sandbox.py ai/runner/pipeline.py ai/runner/sandbox.py ai/runner/sanitizer.py ai/tests/runner/test_docker_sandbox.py ai/tests/runner/fake_docker.py ai/tests/runner/test_pipeline_tests.py ai/tests/runner/test_sanitizer.py`

### Task 4: Hàng đợi: job `assessment`, đếm job

**Files:**
- Modify: `ai/jobs/queue.py`, `ai/tests/jobs/test_queue.py`

**Interfaces:**
- Consumes: `JobQueue`, `Job`, `ClaimedJob`, `idempotency_key`, `_to_job` (M1, `ai/jobs/queue.py`)
- Produces (Task 5, 6; M5):
  - `Job` thêm field cuối `submission_id: str | None = None` (Mongo `submissionId`; `_to_job` đọc `raw.get("submissionId")`); `claim(*, types)` **không đổi** (bắt buộc, không mặc định); `complete` không đổi (đã đặt `stage = "done"`)
  - `ASSESSMENT_STAGES = ("queued", "rules", "compile", "tests", "done")`
  - `async def enqueue_assessment(self, submission_id: str, payload: dict) -> tuple[Job, bool]` — cùng luật `enqueue_ingestion` (khoá `idempotency_key("assessment", submission_id)`, `type = "assessment"`, `submissionId`, không có `documentId`; trùng khoá → `failed` khác `canceled` thì về `queued`, `attempts = 0`, `error = None`; còn lại trả job cũ). Hai hàm dùng chung một hàm riêng `_enqueue(job_type, subject_field, subject_id, payload)` để không chép luật
  - `@dataclass(frozen=True) class JobCount: type: str; status: str; count: int; oldest_created_at: datetime`; `async def stats(self) -> list[JobCount]` (một `aggregate` `$group` theo `type`, `status`; sắp theo `type`, `status`)

- [ ] **Step 1: Thêm test (marker `mongo`, `Clock` sẵn có của file)**
  - `test_enqueue_assessment_idempotent` — hai lần → cùng `job_id`, lần hai `created is False`; `job.submission_id == SUB`, `job.document_id is None`, `job.type == "assessment"`
  - `test_concurrent_enqueue_assessment_one_job` (Review Focus 4) — `asyncio.gather` 5 lời gọi → `count_documents({"type": "assessment"}) == 1`
  - `test_failed_assessment_requeued` — `fail(..., retryable=False)` rồi enqueue lại → `queued`, `attempts == 0`, `error is None`
  - `test_runner_claim_ignores_ingestion` (Review Focus 1) — chỉ có job `ingestion` → `claim(types=("assessment",))` là `None`, job vẫn `queued`
  - `test_stats_counts` — 2 `ingestion` `succeeded`, 1 `assessment` `queued` → `[JobCount("assessment","queued",1,…), JobCount("ingestion","succeeded",2,…)]`, `oldest_created_at` là bản sớm nhất
  - `test_ingestion_job_has_no_submission` — job `ingestion` → `submission_id is None`
- [ ] **Step 2: Chạy `MONGODB_TEST_URI=… REQUIRE_MONGO_TESTS=1 .venv/bin/pytest tests/jobs/test_queue.py -q`** — Expected: FAIL (AttributeError `enqueue_assessment`)
- [ ] **Step 3: Sửa `queue.py`**
- [ ] **Step 4: Chạy lại** — Expected: PASS, cả test M1 trong file
- [ ] **Step 5: Commit** — `git add -- ai/jobs/queue.py ai/tests/jobs/test_queue.py && git commit -m "feat(ai): queue assessment jobs and count jobs by status" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/jobs/queue.py ai/tests/jobs/test_queue.py`

### Task 5: `POST /v1/assessments`, `GET /v1/job-stats`, hợp đồng, image

**Files:**
- Create: `ai/app/routes/assessments.py`, `ai/app/routes/job_stats.py`, `ai/contracts/v1/assessment-request.schema.json`, `ai/contracts/v1/job-stats.schema.json` (sinh bằng lệnh), `ai/tests/app/test_assessment_routes.py`, `ai/tests/contract/test_dockerignore.py`
- Modify: `ai/.dockerignore` (thêm `**/.env`, `**/.env.*`, `!**/.env.example` ngay sau ba dòng `.env` có sẵn: mẫu không có `**/` chỉ khớp ở gốc build context, nên `ai/runner/.env` sẽ bị `COPY runner/` đưa vào image), `ai/app/schemas.py` (`JobView` thêm `submission_id: str | None = None`, `result: IngestionResultView | AssessmentResultView | None`; `job_view` chọn model theo `job.type`; thêm `AssessmentAccepted {job_id}`, `JobStatsItem {type, status, count, oldest_created_at}`, `JobStatsView {counts}`), `ai/app/api.py` (gắn hai router), `ai/app/contracts.py` (`CONTRACT_MODELS` thêm `"assessment-request": AssessmentRequest`, `"job-stats": JobStatsView`), `ai/contracts/v1/job.schema.json` (sinh lại), `ai/tests/contract/test_contracts.py`, `ai/Dockerfile` (thêm `COPY cpp/ cpp/`, `COPY runner/ runner/`)

**Interfaces:**
- Consumes: `AssessmentRequest`, `AssessmentResultView` (m4a Task 3); Task 4; `require_service_token`, `request_id_var`, `log_event`, `ApiError` (M1)
- Produces (backend qua HTTP, C1/C4): `POST /v1/assessments` → 202 `{jobId}`; 422 `invalid_request` (handler M1); `ApiError(422, "hidden_tests_not_allowed", …)` khi `mode == "self_check"` có nhóm `hidden`; `GET /v1/job-stats` → 200 `JobStatsView`; payload theo B6; log `assessment_enqueued {jobId, submissionId, created}`

- [ ] **Step 1: Viết test**
  - `ai/tests/app/test_assessment_routes.py` (`pytestmark = [pytest.mark.mongo, pytest.mark.anyio]`; fixture `deps` và `client_for` theo `tests/app/test_ingestion_routes.py`; body = F-M4-1):
    - `test_accepts_and_is_idempotent` — 202 hai lần cùng `jobId`; 5 request đồng thời → 1 job
    - `test_hidden_group_rejected_for_self_check` — `visibility = "hidden"` → 422 `{"code": "hidden_tests_not_allowed", …}`; cùng body với `mode = "assessment"` → 202
    - `test_invalid_body` — `compileCommand = "g++ a.cpp"` → 422 `invalid_request`; field lạ → 422
    - `test_payload_carries_request_id` — header `X-Request-Id: req-12345678` → `payload["requestId"] == "req-12345678"` (đọc job trong `db.jobs`)
    - `test_job_view_for_assessment` — `GET /v1/jobs/{id}` → `type == "assessment"`, `submissionId` đúng, `documentId is None`; sau `claim(types=("assessment",))` + `complete(claimed, <result của F-M4-2>)` → `body["result"] == <result của F-M4-2>`
    - `test_ingestion_job_view_has_null_submission` — job ingestion → `submissionId is None`, `result` vẫn validate bằng `IngestionResultView`
    - `test_job_stats` — 200 `{"counts": [...]}` khớp hình F-M4-8; không token → 401
  - `ai/tests/contract/test_dockerignore.py`: ba mẫu trên có trong `ai/.dockerignore`, và `!**/.env.example` đứng sau `**/.env.*`
  - `ai/tests/contract/test_contracts.py`: `EXAMPLE_MODELS` thêm `"assessment-request.json": "assessment-request"`, `"job-assessment-succeeded.json": "job"`, `"job-assessment-failed.json": "job"`, `"job-stats.json": "job-stats"`; trong `test_examples_validate`, so khoá thành `dumped.keys() == raw.keys() | ADDED_SINCE_M1.get(filename, set())` với `ADDED_SINCE_M1 = {"job-succeeded.json": {"submissionId"}, "job-failed.json": {"submissionId"}}` và assert `dumped["submissionId"] is None` cho hai file đó (C4). `test_real_job_response_has_the_keys_of_fixture_f2` hiện so `key_paths(real) == key_paths(f2)`: đổi thành `key_paths(real) == key_paths({**f2, "submissionId": None})`, không nới gì khác. M2 cũng sửa file này: thêm dòng, không sắp lại
- [ ] **Step 2: Chạy `MONGODB_TEST_URI=… REQUIRE_MONGO_TESTS=1 .venv/bin/pytest tests/app/test_assessment_routes.py tests/contract -q`** — Expected: FAIL
- [ ] **Step 3: Viết route, sửa `schemas.py`, `api.py`, `contracts.py`, `Dockerfile`; chạy `.venv/bin/python -m app.contracts --write`**
- [ ] **Step 4: Chạy lại; `.venv/bin/python -m app.contracts --check`** — Expected: PASS, exit 0
- [ ] **Step 5: Commit** — `git add -- ai/app/routes/assessments.py ai/app/routes/job_stats.py ai/app/schemas.py ai/app/api.py ai/app/contracts.py ai/contracts/v1/assessment-request.schema.json ai/contracts/v1/job-stats.schema.json ai/contracts/v1/job.schema.json ai/tests/app/test_assessment_routes.py ai/tests/contract/test_contracts.py ai/tests/contract/test_dockerignore.py ai/.dockerignore ai/Dockerfile && git commit -m "feat(ai): accept assessment jobs and report job counts" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/app/routes/assessments.py ai/app/routes/job_stats.py ai/app/schemas.py ai/app/api.py ai/app/contracts.py ai/contracts/v1/assessment-request.schema.json ai/contracts/v1/job-stats.schema.json ai/contracts/v1/job.schema.json ai/tests/app/test_assessment_routes.py ai/tests/contract/test_contracts.py ai/tests/contract/test_dockerignore.py ai/.dockerignore ai/Dockerfile`

### Task 6: Cấu hình, vòng lặp `runner`, `health`

**Files:**
- Create: `ai/runner/settings.py`, `ai/runner/worker.py`, `ai/runner/health.py`, `ai/runner/__main__.py`, `ai/tests/runner/test_runner_settings.py`, `ai/tests/runner/test_runner_worker.py`, `ai/tests/runner/test_runner_health.py`
- Create: `ai/runner/.env.example` (chỉ tên biến và chú thích mặc định, giá trị trống). **Không** thêm biến của `runner` vào `ai/.env.example`: M2 có test đòi mọi biến của file đó nằm trong khối biến chung của `ai-api`/`ai-worker`, còn `runner` có cấu hình riêng (D13)
- Modify: `ai/README.md` (thêm mục cuối "Chạy `runner` trên máy với Colima")

**Interfaces:**
- Consumes: m4a Task 3, 5, 7, 8; Task 2, 4; `SettingsError`, `configure_logging`, `log_event`, `request_id_var` (M1); `FileSource`, `GridFsFileSource`, `StorageNotFound`, `FileTooLarge` (`ai/jobs/ingestion.py`, D30)
- Produces (m4h Task 3; m4g):
  - `@dataclass(frozen=True) class SandboxSettings` — biến, mặc định: `image` (`SANDBOX_IMAGE`, `DEFAULT_SANDBOX_IMAGE`, phải chứa `@sha256:`), `compile_timeout_s` (`SANDBOX_COMPILE_TIMEOUT_S`, 60), `compile_memory_mb` (`SANDBOX_COMPILE_MEMORY_MB`, 1024), `compile_tmpfs_mb` (`SANDBOX_COMPILE_TMPFS_MB`, 256), `compile_file_size_mb` (`SANDBOX_COMPILE_FILE_SIZE_MB`, 64), `run_timeout_s` (`SANDBOX_RUN_TIMEOUT_S`, 1.0), `run_memory_mb` (`SANDBOX_RUN_MEMORY_MB`, 256), `run_tmpfs_mb` (`SANDBOX_RUN_TMPFS_MB`, 64), `sanitizer_time_factor` (`SANDBOX_SANITIZER_TIME_FACTOR`, 3), `sanitizer_memory_mb` (`SANDBOX_SANITIZER_MEMORY_MB`, 1024), `cpus` (`SANDBOX_CPUS`, 1.0), `pids` (`SANDBOX_PIDS`, 64), `output_limit_bytes` (`SANDBOX_OUTPUT_LIMIT_BYTES`, 1048576), `submit_file_max_bytes` (`SUBMIT_FILE_MAX_BYTES`, 262144), `job_timeout_s` (`SANDBOX_JOB_TIMEOUT_S`, 600), `zip_max_bytes` (`TEST_ZIP_MAX_BYTES`, 10485760), `zip_max_entries` (`TEST_ZIP_MAX_ENTRIES`, 2000), `zip_max_uncompressed_bytes` (`TEST_ZIP_MAX_UNCOMPRESSED_BYTES`, 20971520)
  - `load_sandbox_settings(env: Mapping[str, str] | None = None) -> SandboxSettings`; `check_config(s) -> CheckConfig` (run: `file_size_bytes = output_limit_bytes + 1`; sanitizer: `wall_s = run_timeout_s * factor`, `memory_mb = sanitizer_memory_mb`; `job_timeout_s`); `zip_limits(s) -> ZipLimits`
  - `@dataclass(frozen=True) class RunnerSettings: mongodb_uri; mongodb_db; gridfs_bucket = "documents"; runner_id; lease_s = 120; max_attempts = 3; poll_s = 2.0; log_level = "INFO"; sandbox: SandboxSettings` — biến `MONGODB_URI`, `MONGODB_DB` (bắt buộc), `GRIDFS_BUCKET`, `RUNNER_ID` (mặc định `socket.gethostname()`, regex `^[A-Za-z0-9._-]{1,64}$`), `RUNNER_LEASE_S`, `RUNNER_MAX_ATTEMPTS`, `RUNNER_POLL_S`, `LOG_LEVEL`; không đọc `AI_SERVICE_TOKEN` hay key LLM (D13); `load_runner_settings(env=None) -> RunnerSettings`, lỗi là `SettingsError` chỉ liệt kê **tên** biến; `RUNNER_LEASE_S` phải lớn hơn max(`SANDBOX_COMPILE_TIMEOUT_S`, `SANDBOX_RUN_TIMEOUT_S` × hệ số sanitizer) + 10 s chờ ngoài + 30 s công Docker (mặc định 120 > 100), không thì `SettingsError` nêu các tên biến, như `INGEST_LEASE_S` ở `ai/app/settings.py`; biến rỗng hoặc toàn khoảng trắng coi như không đặt (compose truyền `${TÊN:-}`)
  - `@dataclass(frozen=True) class RunnerDeps: queue: JobQueue; files: FileSource; sandbox: Sandbox; settings: RunnerSettings`
  - `async def process_job(claimed: ClaimedJob, deps: RunnerDeps) -> None`; `async def run_once(deps) -> bool` (`await asyncio.to_thread(sandbox.ping)`, vì docker-py chặn tới 60 s; lỗi → trả `False`, không nhận job, log `sandbox_unavailable` khi chuyển từ được sang hỏng và `sandbox_available` khi trở lại, không log mỗi 2 s; sau đó `claim(types=("assessment",))`); `async def run_forever(deps, stop: asyncio.Event) -> None` (như `jobs.worker.run_forever`, log `runner_alive` mỗi 60 s); `def main(argv: list[str] | None = None) -> int` (`python -m runner` = `run`: `AsyncMongoClient(uri, tz_aware=True, tzinfo=UTC)` như `app/deps.py`, `cleanup_leftovers()`, SIGTERM/SIGINT xong job đang chạy rồi thoát; `python -m runner health` in JSON, exit 0/1)
  - `def check_health(settings: RunnerSettings, *, docker_factory=DockerSandbox.from_env, mongo_factory=AsyncMongoClient) -> dict` → `{"status": "ok"|"error", "mongo": …, "docker": …, "image": …}`; lỗi Mongo, Docker chỉ báo **tên lớp exception** (Docker kèm gợi ý cố định `DOCKER_HOST`), không bao giờ chữ của exception hay URI

**`process_job`:** đặt `request_id_var` từ `payload["requestId"]` → `heartbeat("rules")` → `AssessmentRequest.model_validate({k: v for k, v in payload.items() if k != "requestId"})` (hỏng → `internal_error`, không thử lại, log chỉ đường field và loại lỗi) → đọc file nộp (`files.read(storage_id, max_bytes=submit_file_max_bytes)`; `FileTooLarge` → tên vào `CheckInput.oversized`, thành vi phạm `file_too_large`, không phải lỗi job; sai `sha256` hay `size` → log riêng `submission_file_mismatch`, rồi `storage_not_found`), file khung (đọc với `zip_max_bytes`, `safe_unzip` + `load_starter`; `FileTooLarge`, `ZipRejected`, `LayoutError` → `invalid_starter`), từng nhóm (đọc với `zip_max_bytes`, `safe_unzip` với `max_total_bytes = min(zip_max_uncompressed_bytes, phần còn lại của MAX_JOB_UNCOMPRESSED_BYTES)` + `load_test_group`; ba lỗi trên, hoặc tổng case vượt `MAX_JOB_CASES` → `invalid_test_group`, message `<tên nhóm>: <chi tiết>`; `heartbeat("rules")` sau mỗi zip). Không lỗi nào trong số này thử lại → `await asyncio.to_thread(run_self_check, …, progress)`, `progress(stage)` = `asyncio.run_coroutine_threadsafe(queue.heartbeat(claimed, stage), loop).result(timeout=30)`, `False` → `LeaseLost` → `complete(claimed, result.model_dump(by_alias=True, mode="json"))`. Lỗi: `SandboxUnavailable` → `fail(retryable=True)` `sandbox_unavailable`; `LeaseLost` hoặc `complete` trả `False` → log `lease_lost`, không ghi; `StorageNotFound` → `storage_not_found` không thử lại; lỗi khác → log một lần kèm `exc_info`, `internal_error`, thử lại. Log `runner_job_started {jobId, submissionId}`, `runner_job_finished {jobId, durationMs, compileOk, testsPassed, testsTotal}`; không log nội dung file.

- [ ] **Step 1: Viết test**
  - `test_runner_settings.py`: thiếu `MONGODB_URI`, `MONGODB_DB` → message có hai tên, không có giá trị đã đặt; `SANDBOX_IMAGE=gcc:14.4.0` → lỗi nêu `SANDBOX_IMAGE`; mặc định đúng bảng; `RUNNER_LEASE_S=60` → lỗi nêu `RUNNER_LEASE_S`; `check_config(...).sanitizer_limits.wall_s == 3.0`; `AI_SERVICE_TOKEN` không đặt vẫn load được
  - `test_env_example_lists_every_variable` (trong `test_runner_settings.py`): mọi biến `load_runner_settings` đọc có trong `ai/runner/.env.example` và ngược lại, giá trị trống
  - `test_runner_worker.py` (marker `mongo`, `anyio`; `FakeSandbox` biên dịch ok và in đúng `expected`; `FileSource` giả trong bộ nhớ chứa zip từ `zips.make_zip`, `read` ném `FileTooLarge` như bản thật; **mọi** job dựng bằng một helper ghi payload đúng hình B6, có `requestId`): `test_processes_self_check` (job `succeeded`, `stage == "done"`, `result` validate, `tests_passed == tests_total`); `test_missing_storage` (`storage_not_found`, `attempts == 1`); `test_bad_group_zip` (`invalid_test_group`, message có tên nhóm); `test_oversized_submission_is_a_violation` (job `succeeded`, vi phạm `file_too_large`, nhóm `rules_blocked`); `test_oversized_starter_zip` (`invalid_starter`, `attempts == 1`); `test_oversized_group_zip` (`invalid_test_group`, `attempts == 1`); `test_job_wide_caps` (hai nhóm 101 case; hai nhóm vượt tổng byte với hằng được `monkeypatch` nhỏ lại → `invalid_test_group`, sandbox không mở); `test_invalid_payload_not_retried` (`internal_error`, `attempts == 1`, `status == "failed"`); `test_file_mismatch_logged`; `test_sandbox_down_logged_once` (ba lượt `run_once` hỏng → một dòng log); `test_sandbox_down_does_not_claim` (job `queued`, `attempts == 0`); `test_sandbox_error_mid_run_requeues` (`queued`, `availableAt` lùi 30 s); `test_lost_lease_not_overwritten` (Review Focus 3: clock vượt `lockedUntil`, job bị nhận lại trước `complete` → kết quả lượt cũ không được ghi); `test_ignores_ingestion_jobs`; `test_run_forever_stops` (< 2 s sau `stop.set()`); `test_logs_carry_request_id`
  - `test_runner_health.py`: client Docker giả ném lỗi → `status == "error"`, chuỗi `docker` có `DOCKER_HOST`; image thiếu → `image == "missing: docker pull <SANDBOX_IMAGE>"`; `main(["health"])` trả 1; client Mongo giả ném lỗi có chữ `mongodb://user:pw@host` → JSON in ra chỉ có tên lớp, không có `mongodb://`, `pw`
- [ ] **Step 2: Chạy `MONGODB_TEST_URI=… REQUIRE_MONGO_TESTS=1 .venv/bin/pytest tests/runner -q`** — Expected: FAIL
- [ ] **Step 3: Viết bốn module; viết `ai/runner/.env.example`; README nêu cách nạp file biến, `export DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"`, `docker context show` phải in `colima`, chạy `python -m runner health` trước `python -m runner`**
- [ ] **Step 4: Chạy verify đầy đủ của Global Constraints (có ba biến Docker)** — Expected: PASS. Rồi kiểm khói `python -m runner health` với `MONGODB_URI` của mongo dev, `MONGODB_DB=smartassign_m4_smoke`, `DOCKER_HOST` của Colima → exit 0, `status == "ok"`; xoá database smoke nếu có tạo gì
- [ ] **Step 5: Commit** — `git add -- ai/runner/settings.py ai/runner/worker.py ai/runner/health.py ai/runner/__main__.py ai/tests/runner/test_runner_settings.py ai/tests/runner/test_runner_worker.py ai/tests/runner/test_runner_health.py ai/runner/.env.example ai/README.md && git commit -m "feat(ai): add the runner process with leases, retries and a health command" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/settings.py ai/runner/worker.py ai/runner/health.py ai/runner/__main__.py ai/tests/runner/test_runner_settings.py ai/tests/runner/test_runner_worker.py ai/tests/runner/test_runner_health.py ai/runner/.env.example ai/README.md`

---

## Self-review

- **Phủ spec:** mục 12.3 — 12 ràng buộc có tham số (Task 2), hành vi thật (Task 3), log Docker có trần (B4, B7); hàng đợi mục 6.2, ADR 004 (Task 4, 6); idempotent mục 7.1 (Task 4–5); `runner` chỉ đi ra, đọc GridFS mục 5.2 (Task 6); `requestId`, health, số job mục 14 (Task 5–6). Đề mẫu, bộ lỗi, bộ tấn công, số đo: m4h. Compose, CI, runbook: m4g.
- **Đối chiếu M1:** `claim(*, types)` không thêm mặc định; `Job.document_id` có sẵn, chỉ thêm `submission_id`; tên file test không trùng basename; Mongo qua fixture M1.
- **Nhất quán kiểu:** `DockerSandbox`, `DEFAULT_SANDBOX_IMAGE`, `load_sandbox_settings`, `check_config`, `RunnerDeps`, `process_job` khớp chỉ mục (bảng tên M5), m4h và m4g.
- **Review Focus:** 5 mục, test ở Task 2, 4, 5, 6 và bài `read-host` (m4h). **Số task:** 6.
