# M4g Tích hợp: compose `runner`, CI sandbox, E2E, runbook, tài liệu — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Ba lane của M4 chạy cùng nhau: compose dựng được `runner`, CI chạy test sandbox thật, fixture hai phía được kiểm trùng, luồng "nộp bài → thấy lỗi → hỏi chatbot" chạy E2E, và runbook cùng số đo của M4 có trong repo.

**Architecture:** `runner` là service compose dưới profile `runner` (không bật mặc định), dùng chung image `ai`, nối socket Docker của VM để tạo container sandbox **anh em**. CI thêm một job chỉ chạy marker `sandbox`; job `integration` bật profile `runner`. E2E dựng zip bằng helper TypeScript của m4c từ chính đề mẫu của m4h.

**Tech Stack:** Docker Compose (Colima), GitHub Actions `ubuntu-24.04`, Playwright 1.65.2, pytest.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 11.3, 12.3, 14, 15 (CI, đề mẫu), 17 (hàng M4); [ADR 006](../../adr/006-deploy-mot-may-docker-compose.md); [kế hoạch đánh giá](../../eval/plan.md) mục 5, 6. Quyết định D11–D14, D25, D28, D31 và O5–O10 của [chỉ mục M4](2026-12-11-m4-index.md).

## Global Constraints

- **Chạy sau khi m4a–m4f, m4h đã xong và được review**, trên nhánh đã merge M2. Sở hữu `deploy/`, `.github/`, `docs/` (trừ `docs/superpowers/plans/`), `e2e/`, `CLAUDE.md`; được sửa `ai/`, `backend/`, `frontend/` chỉ khi cần nối các lane, mỗi lần kèm test. Trước khi bắt đầu, đọc mọi dòng "Needs integration" trong báo cáo các lane và xử lý ở task tương ứng.
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Docker qua Colima:** `docker context show` → `colima`; chỉ project `smartassign-dev` (`docker compose -f deploy/compose.dev.yml …`) và container sandbox có nhãn; `down` không `-v`; không `prune`, không `colima stop/start/restart/delete`; không `docker compose … config` hay `docker inspect` (in token) trừ khi lọc `jq` lấy tên khoá.
- **E2E:** database `smartassign_e2e`, cổng 8100/3001/3000. Chỉ chạy khi người điều phối xác nhận trong lời giao việc rằng không nhánh nào khác đang chạy E2E; cổng đang bị tiến trình không phải của mình giữ thì dừng, trả BLOCKED, không tắt tiến trình đó. Secret sinh bằng `openssl rand -hex 32` trong shell, không in, không ghi file.
- Không gọi nhà cung cấp LLM thật (`LLM_PROVIDER=fake`). Không push, không xác nhận CI trên GitHub (O6: Pending owner). Không tên, MSSV, bài thật; không bịa số đo.
- **Dò rò rỉ:** đọc phương án m4b Task 1 đã chọn. LSan → không làm gì thêm. (1) Valgrind → thêm bước `docker build -t smartassign-sandbox-leak:gcc-14.4.0 -f ai/runner/leak.Dockerfile ai/runner` vào CI (`sandbox`, `integration`), `deploy/README.md`, runbook, và dòng `SANDBOX_LEAK_IMAGE` vào compose. (2) Chưa đo → README kết quả và runbook ghi `memory_leak` "chưa đo", Step 7 của Task 4 thêm O10; không viết P/R cho nhãn đó.
- Verify: toàn bộ mục "Verify" của `CLAUDE.md`, phần `ai` thêm `DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| M4g-1 | Container `runner` chạy `user: "0:0"`, `cap_drop: [ALL]`, `no-new-privileges`, `read_only`, `tmpfs /tmp`; không cổng, không token, không key LLM | Socket Docker thuộc `root`, gid khác nhau giữa Colima và GitHub; ai có socket đã gần như root với Docker, nên giới hạn nằm ở chỗ `runner` không có cổng vào và không giữ secret nào ngoài MongoDB (D12, D13) |
| M4g-2 | Nguồn socket cấu hình bằng `DOCKER_SOCKET` (mặc định `/var/run/docker.sock`): đường dẫn **trong VM** Colima, không phải `~/.colima/default/docker.sock` của Mac | Bind mount được daemon phân giải trong VM (chưa kiểm chứng trên máy này; Task 1 Step 4 kiểm) |
| M4g-3 | `RUNNER_ID` cố định `compose` trong service | Hostname container đổi mỗi lần tạo lại thì `cleanup_leftovers` không nhận ra container cũ của chính nó |
| M4g-4 | E2E chỉ dùng nhóm `io` | Đủ luồng; nhóm `driver` đã đo ở m4h; bớt thời gian |

## Review Focus

1. `docker compose up` không có profile → không có `runner`, hành vi cũ giữ nguyên → Task 1.
2. Image `gcc` chưa kéo → `runner` không healthy, log nêu lệnh kéo; không nhận job → Task 1.
3. Job CI `sandbox` xanh vì **skip** chứ không phải vì chạy → `REQUIRE_SANDBOX_TESTS=1` và đếm số test → Task 2.
4. E2E để lại container, volume sandbox → Task 3.
5. Số trong README kết quả khác `summary.md` do lệnh sinh → Task 4.

---

### Task 1: Service `runner` trong compose dev

**Files:**
- Modify: `deploy/compose.dev.yml`, `deploy/.env.example`, `deploy/README.md`
- Create: `ai/tests/contract/test_runner_compose_env.py`

**Interfaces:**
- Consumes: `python -m runner`, `python -m runner health`, `ai/runner/.env.example` (m4b Task 6); `ai/Dockerfile` đã COPY `cpp/`, `runner/` (m4b Task 5)
- Produces (Task 2–3; M5, M6): service `runner`, profile `runner`, biến `DOCKER_SOCKET`

Khối service (đặt cuối `services`; mỗi biến còn lại của `ai/runner/.env.example` thêm một dòng `TÊN: ${TÊN:-}`):

```yaml
  runner:
    profiles: ["runner"]
    image: smartassign-dev-ai:local
    command: ["python", "-m", "runner"]
    # Socket Docker gần như quyền root với daemon: service này không mở cổng, không giữ token hay key LLM.
    user: "0:0"
    read_only: true
    tmpfs: ["/tmp"]
    cap_drop: ["ALL"]
    security_opt: ["no-new-privileges:true"]
    volumes:
      - ${DOCKER_SOCKET:-/var/run/docker.sock}:/var/run/docker.sock
    environment:
      DOCKER_HOST: unix:///var/run/docker.sock
      MONGODB_URI: mongodb://mongo:27017/?directConnection=true
      MONGODB_DB: ${MONGODB_DB:-smartassign}
      RUNNER_ID: ${RUNNER_ID:-compose}
      SANDBOX_IMAGE: ${SANDBOX_IMAGE:-}
    restart: unless-stopped
    stop_grace_period: 120s
    mem_limit: 512m
    depends_on:
      mongo:
        condition: service_healthy
      ai-api:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "python", "-m", "runner", "health"]
      interval: 15s
      timeout: 10s
      retries: 6
      start_period: 20s
```

- [ ] **Step 1: Viết `test_runner_compose_env.py`** (đọc file dạng chữ, tách khối `  runner:` tới khoá cùng cấp kế tiếp; repo không có PyYAML) — mọi tên trong `ai/runner/.env.example` có trong `environment` của service `runner`, trừ `{"GRIDFS_BUCKET"}` (bucket cố định); khối có `profiles: ["runner"]`, `cap_drop: ["ALL"]`, `read_only: true`, không có `ports:`; không chứa `AI_SERVICE_TOKEN`, `API_KEY`, `*ai-environment`; mọi tên đó cũng có trong `deploy/.env.example` trừ `MONGODB_URI`, `GRIDFS_BUCKET`
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/contract/test_runner_compose_env.py -q`** — Expected: FAIL (chưa có khối `runner`)
- [ ] **Step 3: Sửa compose, `.env.example` (khối "runner (M4)", chỉ tên), `deploy/README.md`** (bảng service thêm `runner`; mục "Chạy `runner`": kéo image theo digest, hai cách chạy — `python -m runner` trên máy với `DOCKER_HOST` của Colima, hoặc `--profile runner`; cảnh báo socket). Chạy lại test cùng `tests/contract` — Expected: PASS, gồm test biến compose của M2
- [ ] **Step 4: Kiểm thật** — secret sinh trong shell, `MONGODB_DB=smartassign_e2e LLM_PROVIDER=fake`; `docker compose -f deploy/compose.dev.yml --profile runner up -d --build --wait` → bốn service healthy; `docker compose -f deploy/compose.dev.yml logs --no-color runner | head` không có token hay URI có mật khẩu; đặt `SANDBOX_IMAGE` thành digest không tồn tại rồi tạo lại `runner` → unhealthy, log có `docker pull` (Review Focus 2), trả lại; `docker compose -f deploy/compose.dev.yml up -d --wait` sau khi `rm -sf runner` → `ps` không có `runner` (Review Focus 1). Xong: `docker compose -f deploy/compose.dev.yml --profile runner stop runner ai-api ai-worker` (giữ `mongo`)
- [ ] **Step 5: Commit** — `git add -- deploy/compose.dev.yml deploy/.env.example deploy/README.md ai/tests/contract/test_runner_compose_env.py && git commit -m "feat(deploy): run the grading runner behind a compose profile" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- deploy/compose.dev.yml deploy/.env.example deploy/README.md ai/tests/contract/test_runner_compose_env.py`

### Task 2: Kiểm fixture giữa các lane và job CI `sandbox`

**Files:**
- Modify: `ai/tests/contract/test_cross_lane_fixtures.py`, `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: 18 fixture; marker `sandbox` (m4b), `test_m4_done_live.py` (m4h)

- [ ] **Step 1: Kiểm từng cặp** — `for n in assessment-request job-assessment-succeeded job-assessment-failed job-stats; do cmp ai/contracts/v1/examples/$n.json backend/test/fixtures/ai-contract/$n.json || echo LECH $n; done`; `for n in submission-view-done check-config-view test-groups submission-list job-stats; do cmp backend/test/fixtures/browser-contract/$n.json frontend/src/test/fixtures/browser-contract/$n.json || echo LECH $n; done`; `cmp ai/contracts/v1/examples/job-stats.json backend/test/fixtures/browser-contract/job-stats.json`. Expected: không in gì. Lệch thì chạy lại script của file fixture cho cả ba lane, không sửa tay
- [ ] **Step 2: Thêm test `test_submission_view_carries_the_job_result`** vào cuối `test_cross_lane_fixtures.py`: `checkResult` của `submission-view-done.json` bằng `result` của `job-assessment-succeeded.json`; `id` bằng `submissionId`; `summary` của mục cùng `id` trong `submission-list.json` bằng `result.summary`; `effectiveCompileCommand` của `test-groups.json` bằng `compileCommand` của `check-config-view.json`. Sửa tạm một số trong bản sao ở thư mục nháp để thấy test fail được (không sửa fixture trong repo). Chạy `cd ai && .venv/bin/pytest tests/contract -q` — Expected: PASS
- [ ] **Step 3: Sửa `ci.yml`**
  - Job mới `sandbox` (`runs-on: ubuntu-24.04`, `timeout-minutes: 30`, `working-directory: ai`): checkout, setup-python 3.12, `pip install -e ".[dev]"`, `docker pull gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779`, rồi `pytest -m sandbox -v` với `RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1`. Thêm `sudo sysctl vm.mmap_rnd_bits=28` trước test (S0-7, chưa kiểm chứng trên GitHub), kèm chú thích lý do
  - Job `integration`: vòng sinh secret thêm `STUDENT_REF_SECRET`; bước kéo cùng image trước compose; lệnh compose `up` và `logs` thêm `--profile runner`
- [ ] **Step 4: Kiểm** — `ruby -ryaml -e 'puts YAML.load_file(".github/workflows/ci.yml")["jobs"].keys'` in đủ job; ba nơi ghi digest trùng nhau: `grep -rnoE "sha256:ae5dd864[0-9a-f]{56}" .github/workflows/ci.yml ai/runner/docker_sandbox.py deploy/README.md` ra đủ ba file; chạy đúng lệnh pytest của job trên máy: `cd ai && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 .venv/bin/pytest -m sandbox -v` — Expected: PASS, **0 skipped**, ít nhất 20 test (Review Focus 3). Job xanh trên GitHub: ghi "Pending owner: O6"
- [ ] **Step 5: Commit** — `git add -- ai/tests/contract/test_cross_lane_fixtures.py .github/workflows/ci.yml && git commit -m "ci: run the sandbox tests on real Docker" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/tests/contract/test_cross_lane_fixtures.py .github/workflows/ci.yml`

### Task 3: E2E tự kiểm tra

**Files:**
- Create: `e2e/tests/self-check.spec.ts`
- Modify: `e2e/support/seed.ts`, `e2e/README.md`

**Interfaces:**
- Consumes: `makeZip` (`backend/test/helpers/make-zip.ts`, import tương đối như `student-chat.spec.ts` import `llmConsent`); đề mẫu `ai/evaluation/fixtures/{sample-starter,sample-tests/public-io,sample-solutions}` (m4h); `seedOpenAssignment`, `apiAs`, `expectOk`
- Produces (M5): `seedSelfCheck(apiUrl, lecturerCookies, assignmentId): Promise<void>` — `PUT check-config` (lệnh và quy định của đề mẫu, `submitFiles: ["charging.cpp"]`), `PUT starter`, `POST test-groups` (`kind=io`, `compare=trim`, tên "Ví dụ trong đề"); `zipDirectory(dir): Buffer` (đọc đệ quy, tên sắp xếp, dùng `makeZip`)

- [ ] **Step 1: Viết `self-check.spec.ts`** — `beforeEach` như `student-chat.spec.ts` cộng `seedSelfCheck`
  - `student sees a failing public test and carries it to the chat`: vào `/self-check` qua menu người dùng "Tự kiểm tra bài" → chọn bài → nộp `faults/out-peak-boundary/charging.cpp` → chờ tối đa 120 s: "Biên dịch" đạt, có case "Sai kết quả" kèm dòng khác → bấm "Hỏi chatbot về lỗi này" → `/chat`, chấp nhận thông báo LLM, bài đã được chọn, ô "Câu hỏi" có tên case; chưa có tin nhắn nào được gửi
  - `reference solution passes and a repeat is reused`: nộp `reference/charging.cpp` → mọi test đạt; nộp lại đúng tệp → câu dùng lại kết quả, dòng quota không giảm thêm; lịch sử có một mục
  - `file outside the list is refused`: chọn `main.cpp` → câu lỗi, không có `POST …/submissions` nào (`page.on('request')`)
  - Cuối file: `test.afterAll` không dọn container; việc dọn là của `runner` (kiểm ở Step 3)
- [ ] **Step 2: Dựng stack theo `e2e/README.md`** (thêm `STUDENT_REF_SECRET` vào bước sinh secret và danh sách biến backend; compose thêm `--profile runner`; build lại backend, frontend); chạy `cd e2e && npx playwright test tests/self-check.spec.ts` trước khi viết `seedSelfCheck` — Expected: FAIL (thiếu export); viết xong — Expected: PASS
- [ ] **Step 3: Chạy cả bộ `npx playwright test`, rồi `npx playwright test tests/self-check.spec.ts --repeat-each 3`** — Expected: PASS; `docker ps -a --filter label=io.smartassign.sandbox=1 -q` và `docker volume ls --filter label=io.smartassign.sandbox=1 -q` rỗng (Review Focus 4). Dọn theo mục "Dọn" của README; chỉ dừng tiến trình do mình khởi động
- [ ] **Step 4: Sửa `e2e/README.md`** — danh sách test, biến, `--profile runner`, kéo image, mục "Dọn" dừng thêm `runner` và `unset STUDENT_REF_SECRET`
- [ ] **Step 5: Commit** — `git add -- e2e/tests/self-check.spec.ts e2e/support/seed.ts e2e/README.md && git commit -m "test(e2e): cover the self-check flow" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- e2e/tests/self-check.spec.ts e2e/support/seed.ts e2e/README.md`

### Task 4: Runbook, số đo, tài liệu, verify cuối

**Files:**
- Create: `docs/eval/runbook-m4.md`, `docs/eval/results/<YYYY-MM-DD>-m4/` (`README.md`, `faults/`, `attacks/`)
- Modify: `CLAUDE.md`, `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` (mục mới 6.6)

- [ ] **Step 1: Commit trước mọi thay đổi còn lại của nhánh, rồi đo** (`<ngày>` là ngày chạy; `summary.md` ghi `git rev-parse HEAD`): `cd ai && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" .venv/bin/python -m evaluation.m4_bench faults --out ../docs/eval/results/<ngày>-m4/faults`, tương tự `attacks` — Expected: exit 0; mọi nhãn P = R = 1 (trừ `memory_leak` ở phương án "chưa đo"); bị chặn 15/15. Khác thì không sửa số: superpowers:systematic-debugging, sửa kèm test, đo lại
- [ ] **Step 2: Viết `README.md` của thư mục kết quả** — lệnh, commit, image, giới hạn, máy (Colima 4 CPU/8 GiB, arm64), hai bảng chép từ `summary.md` (Review Focus 5), giới hạn: nhãn chưa kiểm chéo (O8), chưa đo trên amd64
- [ ] **Step 3: Viết `docs/eval/runbook-m4.md`** theo khuôn `docs/eval/runbook-m1.md`: điều kiện, kéo image theo digest, hai lệnh đo, đọc kết quả, kiểm chéo nhãn (O8), đổi `SANDBOX_IMAGE` khi biết g++ của máy chấm (O4), chạy `runner` với Atlas bằng user giới hạn (O5: `find` trên `documents.files`, `documents.chunks`; `find`, `update` trên `jobs`), `STUDENT_REF_SECRET` (O7), giới hạn cần nêu trong luận văn (O9): sandbox dùng chung kernel VM, trần cả lượt 200 case/100 MiB/600 s, `main` giấu sau macro chỉ bị bắt lúc liên kết, thời gian đo phụ thuộc máy
- [ ] **Step 4: Spec mục 6.6 "Bổ sung đã duyệt ở M4"** — sau mục 6.5 của M2, cùng khuôn mục 6.4: collection `submissions`, `testgroups`, `selfcheckquotas`, field O2, route mới (C1, C9), biến môi trường mới; mỗi dòng kèm `path:line` ở HEAD, kiểm bằng `grep -n`. Không sửa mục khác của spec. `CLAUDE.md`: dòng `ai/` thêm tiến trình `runner`; dòng `deploy/` thêm profile `runner`; dòng `e2e/` đếm lại luồng; mục Verify của `ai` thêm biến sandbox và câu "cần image gcc đã kéo, xem `deploy/README.md`"
- [ ] **Step 5: Verify toàn bộ** theo Global Constraints (ba phần, e2e đã chạy ở Task 3) và `cd ai && .venv/bin/python -m app.contracts --check`; quét `git diff main...HEAD | grep -nE "AIza|gsk_|sk-lf-|pk-lf-|mongodb\+srv"` chỉ còn mẫu tìm trong tài liệu. Ghi lệnh và dòng tổng kết từng phần vào báo cáo
- [ ] **Step 6: Commit** — `git add -- docs/eval/runbook-m4.md docs/eval/results/<ngày>-m4 CLAUDE.md docs/superpowers/specs/2026-12-10-smartassign-v2-design.md && git commit -m "docs(eval): record the M4 measurements and runbook" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/eval/runbook-m4.md docs/eval/results/<ngày>-m4 CLAUDE.md docs/superpowers/specs/2026-12-10-smartassign-v2-design.md`
- [ ] **Step 7: Báo cáo** — trả DONE_WITH_CONCERNS với danh sách "Pending owner": O5, O6, O7, O8, O9 (và O10 nếu có). Review toàn nhánh, merge, fast-forward là việc của người điều phối

---

## Self-review

- **Tiêu chí xong của M4:** số đo hai tiêu chí ở Task 4, chạy lại trong CI ở Task 2; luồng người dùng ở Task 3.
- **Phủ spec:** mục 12.3 (`runner` ít quyền, Task 1), 15 (CI, Task 2), 11.3 (Task 3).
- **Review Focus:** 5 mục, test hay bước kiểm ở Task 1–4. **Số task:** 4.
