# M5b: Test ẩn ở `runner`, S4 phân tích tĩnh, chuyển job sang `ai-worker` (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Ở chế độ `assessment`, `runner` chạy cả nhóm test ẩn nhưng không lưu nội dung của chúng. Sau đó nó chạy S4 (cppcheck trong sandbox, độ phức tạp vòng theo hàm bằng lizard) và chuyển job sang `ai-worker`.

**Architecture:**
- Bốn module mới trong `ai/runner/`: `hidden` (lọc, che), `static_analysis` (cppcheck), `metrics` (lizard), `static_stage` (ghép S4 và `run_assessment_checks`).
- `process_job` của m4b gọi `run_assessment_checks`. Với `assessment`, nó gọi tiếp `JobQueue.hand_off` (m5a).
- cppcheck chạy trong instance `Sandbox` thứ hai có `image = STATIC_IMAGE`, cùng mọi khoá của M4 (D29).
- lizard chỉ phân tích văn bản, không chạy code; nó chạy trong **tiến trình con giết được** của `runner`, có timeout và trần bộ nhớ, theo mẫu `ai/pipelines/isolation.py` (D14).
- Test đơn vị dùng `FakeSandbox` (m4a); test với Docker thật mang marker `sandbox` (m4b) và là phần bắt buộc của verify lane.

**Tech Stack:** Python ≥ 3.12.
- lizard 1.26.1 (MIT, thuần Python, phụ thuộc `pygments`, `pathspec`; có trên PyPI, đọc 2026-12-23: https://pypi.org/project/lizard/). API `lizard.analyze_file.analyze_source_code(name, src)`: [tech](2026-12-11-m5-research/maps/tech.md) dòng 99.
- cppcheck 2.17.1-2, gói Debian trixie cho cả `amd64` và `arm64` (`Packages.xz` của `deb.debian.org/debian/dists/trixie/main`, đọc 2026-12-23). Base image là trixie: annotation `org.opencontainers.image.base.name` của digest `gcc` đã ghim là `buildpack-deps:trixie` cho cả hai kiến trúc.
- `xml.etree.ElementTree` (thư viện chuẩn).

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): mục 11.1, 11.2, 12.3; [kế hoạch đánh giá](../../eval/plan.md) mục 6. Hợp đồng H2: [hợp đồng M5](2026-12-11-m5-contracts.md). Quyết định D3, D6, D14, D15, D19, D28, D29, D37: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane `ai`.** Chỉ tạo, sửa file dưới `ai/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `backend/`, `frontend/`; hợp đồng giữa lane chỉ ở [hợp đồng M5](2026-12-11-m5-contracts.md) và [fixture M5](2026-12-11-m5-fixtures.md). Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Docker:** `docker context show` → `colima`; không `up`/`stop`/`restart`/`down` service nào (Mongo đã chạy), không `prune`, không `colima stop/start/restart/delete`, không `docker compose … config`/`docker inspect` khi chưa lọc `jq` lấy tên khoá. Container chỉ chạy `--rm` hoặc qua `DockerSandbox`, không nới khoá nào của M4. Code sinh viên không bao giờ được chạy ngoài sandbox.
- **Test:** tiền tố `$MONGO_ENV` trong các Step là `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1`. Không tạo `__init__.py` dưới `ai/tests/**`; tên file test không trùng nhau giữa các thư mục. Cú pháp không mới hơn Python 3.12.
- **Verify:** `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`. `test_cross_lane_fixtures.py` có thể đỏ cho tới khi cả ba lane tạo fixture (D38); đó là test đỏ duy nhất được chấp nhận, ghi vào báo cáo.
- Sau m5k, và cần image `gcc` đã kéo (m4b). Image `smartassign-runner-static:m5` build tại máy ở Task 1, dùng cho verify của mọi task sau trong lane. Khi chạy thật, thiếu image này chỉ làm S4 mất phần cppcheck; tự kiểm tra không phụ thuộc vào nó (D56).
- **Luật đo:** lượt chạy lỗi hay công cụ không dùng được là "không đo được", không tính là "không có lỗi" hay "đã chặn" (cùng luật với `ai/evaluation/m4_bench.py`).
- Test ẩn trong repo là tự viết cho đề mẫu; test ẩn thật không bao giờ vào repo.

## Cần từ mốc trước

- m4a: `IsolatedCalls`, `ChildFailed` (`ai/pipelines/isolation.py`), `Scan` (`ai/cpp/scan.py`), `CheckInput`, `GroupInput`, `CheckConfig`, `run_self_check`, `Sandbox`, `Workspace`, `SandboxRun`, `SandboxLimits`, `SandboxResult`, `SandboxUnavailable`, `FakeSandbox`, `fake_result`, `WORK_ROOT`, `safe_unzip`, `load_test_group`; `run_self_check(inp, sandbox, cfg, progress, *, clock)`, `LeaseLost`; helper `tests/runner/zips.py` (`make_zip`), `tests/runner/pipeline_fixtures.py` (`make_input`, `make_config`, `scripted`).
- m4b: `SandboxImageMissing`, `SandboxState`, `DockerSandbox` (`from_env`, `cleanup_leftovers`, `ping`), `SandboxSettings`, `load_sandbox_settings`, `RunnerSettings`, `load_runner_settings`, `RunnerDeps`, `process_job`, `run_once`, `main`, `check_health`; marker `sandbox`, fixture `live_sandbox`; `ai/runner/.env.example`.
- m4h: `zip_dir` (`ai/evaluation/fixture_zips.py`), `SAMPLE_COMPILE`, `sample_check_input(solution, include_driver=True)` (`ai/evaluation/sample_assignment.py`); fixture `ai/evaluation/fixtures/{sample-starter,sample-solutions,sample-tests}/`.
- m5k: `SandboxRun.inputs`, `CASE_ROOT`, workspace riêng cho từng bản dựng và từng case; `ai/tests/runner/live/exfiltrate.cpp`; lý do `evidence_untrusted`.
- m5a: `AssessmentRequest`, `AssessmentResultView`, `OutcomeResultView`, `StaticResult`, `CppcheckResult`, `CppcheckFinding`, `FunctionMetric`, `RUNNER_STAGES`, `JobQueue.claim(*, types, stages=…)`, `JobQueue.hand_off`.
- M1b: `log_event` (`ai/app/logging.py`), `SettingsError` (`ai/app/settings.py`, thông báo chỉ nêu tên biến).
- Tên m4b lấy từ [plan m4b](2026-12-11-m4b-runner-service.md) Task 2, 3, 6; m4h từ [plan m4h](2026-12-11-m4h-ai-sample-bench.md).

## Review Focus

1. Case ẩn sai output: `input`, `expected`, stdout, stderr của nó không xuất hiện trong `Job` (kể cả `result` trung gian) hay trong log; chỉ còn tên case và verdict → test ở Task 2.
2. Payload `self_check` lọt nhóm `hidden` (bỏ qua lớp kiểm của `ai-api`) → `runner` không chạy nhóm đó → test ở Task 2.
3. Sinh viên viết `// cppcheck-suppress …`, hoặc output chứa `<!DOCTYPE`/`<!ENTITY` → không tắt được phát hiện; parser trả `tool_error`, không mở rộng entity → test ở Task 3.
4. cppcheck treo, bị OOM, thoát khác 0, output bị cắt, hoặc chỉ báo lỗi của chính công cụ (`syntaxError`, `internalError`), hoặc máy thiếu image S4 → `cppcheck.status = "tool_error"`, job vẫn được chuyển sang `review` → test ở Task 3, Task 5.
5. Code hỏng cú pháp, rất dài, hoặc cố giấu hàm phức tạp bằng chú thích của lizard → lizard vẫn đo được, hoặc trả `tool_error` trong `LIZARD_TIMEOUT_S`; tiến trình con bị giết hẳn, job không hỏng → test ở Task 4, Task 5.
6. S4 dài hơn lease (cppcheck 60 s rồi lizard 20 s, lease 120 s) → có `heartbeat` trước mỗi công cụ; mất lease thì dừng, không `hand_off` → test ở Task 5.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `ai/runner/static.Dockerfile`, `ai/tests/runner/test_static_image.py` | Image có cppcheck; kiểm cờ, id lỗi, khoá sandbox | 1 |
| `ai/runner/hidden.py`, `ai/evaluation/fixtures/sample-tests/hidden-io/` | Chỉ nhóm công khai cho `self_check`; che nhóm ẩn; test ẩn tự viết | 2 |
| `ai/runner/static_analysis.py`, `ai/runner/settings.py` | Lệnh, chạy, đọc XML của cppcheck; `StaticSettings` | 3 |
| `ai/runner/metrics.py`, `ai/evaluation/fixtures/sample-solutions/static-faults/` | lizard; biến thể lỗi cho S4 | 4 |
| `ai/runner/static_stage.py`, `ai/runner/worker.py`, `ai/runner/health.py` | Ghép S4, chuyển job | 5 |

---

### Task 1: Image cppcheck và kiểm chứng dưới khoá sandbox (spike)

**Files:**
- Create: `ai/runner/static.Dockerfile`, `ai/tests/runner/test_static_image.py`

**Đã biết** (người lập kế hoạch chạy thử 2026-12-23 trong `debian:trixie-slim`, arm64, người dùng 65534, đúng gói `2.17.1-2`; chưa chạy dưới khoá của `DockerSandbox`):
- `cppcheck --version` in `Cppcheck 2.17.1`; bộ cờ `--xml --enable=warning,style,performance,portability --language=c++ --std=c++17 -q -I <dir>` được nhận; `--std` nhận `c++98`, `c++20`, `c++23`.
- XML ra **stderr**, thoát 0 cả khi có lỗi. File sạch vẫn có `<results version="2">` với `<errors>` rỗng.
- Ghi mảng ngoài biên → `arrayIndexOutOfBounds` mức `error`; thiếu `}` → `syntaxError` mức `error` có `location`; rò rỉ → `memleak`. `// cppcheck-suppress` trong code **không** có tác dụng khi không có `--inline-suppr`.

**Interfaces:**
- Produces (Task 3, 5; m5j): image `smartassign-runner-static:m5`; lệnh build `docker build -t smartassign-runner-static:m5 -f ai/runner/static.Dockerfile ai/runner` (cùng kiểu với `leak.Dockerfile` của m4b nếu có).
  - `FROM gcc:14.4.0@sha256:ae5dd864170e7b0829922d8f25a9bf69443d304ef2b86aef6f86b858a4899779`
  - `RUN apt-get update && apt-get install -y --no-install-recommends cppcheck=2.17.1-2 && rm -rf /var/lib/apt/lists/*`
  - Không `COPY` gì. Người dùng, khoá, giới hạn do `DockerSandbox` đặt, giống image `gcc`.
- **Phương án dự phòng đã quyết** (thử theo thứ tự, ghi phương án chọn vào báo cáo):
  1. apt không còn đúng `2.17.1-2` → lấy từ `https://snapshot.debian.org/package/cppcheck/2.17.1-2/` bằng dòng `deb [check-valid-until=no] https://snapshot.debian.org/archive/debian/<mốc>/ trixie main`.
  2. Build được nhưng không chạy được dưới khoá của M4 → **không nới khoá**; `run_cppcheck` trả `tool_error` với log `static_image_unusable`, luật `cppcheck_no_errors` ra `null`, lizard vẫn chạy; báo DONE_WITH_CONCERNS.

- [ ] **Step 1: Viết `test_static_image.py`**
  - `test_static_dockerfile_is_pinned` (không cần Docker): dòng `FROM` có đúng digest trên, có `cppcheck=2.17.1-2`, không có `:latest`, `COPY`, `ADD`.
  - Các test sau mang marker `sandbox`, dựng `DockerSandbox.from_env(image="smartassign-runner-static:m5", runner_id=…)` rồi dùng `workspace(...)` như `test_sandbox_live.py`. Image chưa có thì **fail** khi `REQUIRE_SANDBOX_TESTS=1` (không skip):
    - `test_cppcheck_runs_under_the_sandbox_locks`: file sạch → `exit_code == 0`, stderr parse được bằng `xml.etree.ElementTree`, `errors` rỗng;
    - `test_cppcheck_error_ids`: ba nguồn ngắn viết trong test → đúng `arrayIndexOutOfBounds`, `syntaxError`, `memleak`; bản có `// cppcheck-suppress arrayIndexOutOfBounds` ngay trên dòng lỗi vẫn ra lỗi;
    - `test_static_container_keeps_the_m4_locks`: đọc `HostConfig` của container qua docker-py như test khoá của m4b (mạng `none`, root chỉ đọc, `cap_drop` ALL, `no-new-privileges`, pids/bộ nhớ có trần).
- [ ] **Step 2: Chạy `cd ai && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 .venv/bin/pytest tests/runner/test_static_image.py -q`** — Expected: FAIL (chưa có Dockerfile, chưa có image)
- [ ] **Step 3: Viết Dockerfile, build image** (`docker context show` → `colima` trước)
- [ ] **Step 4: Chạy lại** — Expected: PASS. Ghi vào báo cáo: thời gian một lượt cppcheck, dung lượng thêm so với image `gcc`, phương án chọn
- [ ] **Step 5: Commit**

```bash
git add -- ai/runner/static.Dockerfile ai/tests/runner/test_static_image.py && git commit -m "feat(ai): build the static analysis image from the pinned compiler image" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/static.Dockerfile ai/tests/runner/test_static_image.py
```

### Task 2: Nhóm test ẩn trong `runner`

**Files:**
- Create: `ai/runner/hidden.py`, `ai/tests/runner/test_hidden.py`, `ai/evaluation/fixtures/sample-tests/hidden-io/README.md`, `ai/evaluation/fixtures/sample-tests/hidden-io/cases/{plate-spaces,peak-crossing,broken-line,no-sessions}/…`
- Modify: `ai/runner/worker.py`, `ai/tests/evaluation/test_sample_fixtures.py`

**Interfaces:**
- Consumes: `CheckInput`, `GroupInput` (m4a); `AssessmentResultView` (m5a); `process_job` (m4b).
- Produces:
  - `def public_only(inp: CheckInput) -> CheckInput`: bản sao (`dataclasses.replace`) chỉ còn `GroupInput` có `snapshot.visibility == "public"`.
  - `def redact_hidden(result: AssessmentResultView) -> AssessmentResultView`: bản sao (`model_copy(deep=True)`) che theo D28:
    - với mỗi nhóm `visibility == "hidden"`: case giữ `name`, `verdict`; `exit_code`, `expected_exit_code`, `duration_ms`, `diff`, `stderr` thành `None`;
    - `build.log` của nhóm đó thành `""`;
    - mọi `tests.memory.findings[]` có `group_id` của nhóm ẩn có `summary = ""`;
    - nhóm `public` giữ nguyên.
  - `process_job`: `mode == "self_check"` thì lọc **trước khi đọc GridFS**, nên zip của nhóm ẩn cũng không được tải. Mọi lần ghi kết quả vào `Job` đều đi qua `redact_hidden`.
  - Lỗi `invalid_test_group` của nhóm `hidden`: `message` chỉ là `<tên nhóm>: file test không hợp lệ`, không có tên case. NestJS còn thay message này trước khi trả cho sinh viên (H4).

**Fixture:** bốn case dạng `io` theo đúng C6 của M4 (`args`, `input.txt`, `expected`, `exit_code`), viết tay từ `ai/evaluation/fixtures/sample-spec/spec.md`, mục 3 và 4.3:
- `plate-spaces`: biển số có dấu cách và chữ thường;
- `peak-crossing`: phiên bắt đầu trong giờ cao điểm, xe thành viên;
- `broken-line`: tệp có một dòng hỏng bị bỏ qua;
- `no-sessions`: tệp chỉ có dòng hỏng.

`README.md` ghi ba điều: đây là test tự viết, không phải test ẩn thật; `expected` được tính tay theo `spec.md`; test `sandbox` ở Task 5 xác nhận lời giải đúng của M4 đạt 4/4.

- [ ] **Step 1: Viết `test_hidden.py`**
  - `test_public_only_drops_hidden` (Review Focus 2): `make_input` với một nhóm `public` và một nhóm `hidden` → còn một nhóm. Chạy `run_self_check` qua `process_job` với payload `self_check` có nhóm ẩn → không file nào của nhóm ẩn có trong `FakeSandbox.staged`.
  - `test_redact_keeps_only_name_and_verdict`: `AssessmentResultView` dựng tay. Nhóm ẩn có case `wrong_output` với `diff`, `stderr`, `exit_code` → các field đó `None`, `name`/`verdict`/`passed`/`total` giữ nguyên. `build.log` → `""`. Finding bộ nhớ của nhóm ẩn có `summary == ""`. Nhóm công khai bằng bản gốc.
  - `test_hidden_content_never_stored` (marker `mongo`, Review Focus 1):
    - nhóm ẩn dựng bằng `make_zip`: `expected` chứa `HIDDEN-EXPECTED-MARKER`, `input.txt` chứa `HIDDEN-INPUT-MARKER`;
    - `scripted` cho biên dịch `ok`, mọi lượt chạy trả stdout `HIDDEN-STDOUT-MARKER`, stderr `HIDDEN-STDERR-MARKER`;
    - `process_job` chế độ `assessment` xong → `json.dumps(job_doc, default=str)` và mọi bản ghi log (`caplog`) không chứa bốn chuỗi đó.
  - `test_invalid_hidden_group_error_has_no_case_name`: zip ẩn thiếu `expected` ở case `ten-case-bi-mat` → job `failed`, `error.message` không chứa tên case.
- [ ] **Step 2: Thêm vào `test_sample_fixtures.py`**: `test_hidden_io_layout`: `load_test_group(safe_unzip(zip_dir(...hidden-io), zip_limits(SandboxSettings())), "io")` có 4 case với đúng tên trên.
- [ ] **Step 3: Chạy `cd ai && $MONGO_ENV .venv/bin/pytest tests/runner/test_hidden.py tests/evaluation/test_sample_fixtures.py -q`.** Expected: FAIL (`ImportError runner.hidden`).
- [ ] **Step 4: Viết `hidden.py`, sửa `process_job`, viết fixture**
- [ ] **Step 5: Chạy `cd ai && $MONGO_ENV .venv/bin/pytest tests/runner tests/evaluation -q`.** Expected: PASS, kể cả test m4a/m4b.
- [ ] **Step 6: Commit**

```bash
git add -- ai/runner/hidden.py ai/tests/runner/test_hidden.py ai/evaluation/fixtures/sample-tests/hidden-io ai/runner/worker.py ai/tests/evaluation/test_sample_fixtures.py && git commit -m "feat(ai): run hidden test groups without storing their contents" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/hidden.py ai/tests/runner/test_hidden.py ai/evaluation/fixtures/sample-tests/hidden-io ai/runner/worker.py ai/tests/evaluation/test_sample_fixtures.py
```

### Task 3: cppcheck trong sandbox và cấu hình S4

**Files:**
- Create: `ai/runner/static_analysis.py`, `ai/tests/runner/test_static_analysis.py`
- Modify: `ai/runner/settings.py`, `ai/tests/runner/test_runner_settings.py`, `ai/runner/.env.example`

**Interfaces:**
- Consumes: `Sandbox`, `SandboxRun`, `SandboxLimits`, `SandboxResult`, `FakeSandbox`, `fake_result`, `WORK_ROOT`, `CheckInput` (m4a); `SandboxSettings`, `RunnerSettings`, `load_runner_settings` (m4b); `CppcheckResult`, `CppcheckFinding` (m5a).
- Produces:
  - `@dataclass(frozen=True) class StaticSettings` với các field (D27):
    - `image = "smartassign-runner-static:m5"` (`STATIC_IMAGE`). Không áp luật "phải có `@sha256:`" của `SANDBOX_IMAGE`: image build tại máy không có digest của registry; bản ghim nằm ở Dockerfile (D29). Chỉ kiểm khác rỗng và không kết thúc bằng `:latest`
    - `cppcheck_timeout_s = 60` (`CPPCHECK_TIMEOUT_S`), `cppcheck_memory_mb = 512` (`CPPCHECK_MEMORY_MB`)
    - `max_findings = 50` (`STATIC_MAX_FINDINGS`), `max_functions = 200` (`STATIC_MAX_FUNCTIONS`)
    - `lizard_timeout_s = 20.0` (`LIZARD_TIMEOUT_S`)

    Hàm đi kèm: `def load_static_settings(env: Mapping[str, str] | None = None) -> StaticSettings`. `RunnerSettings` thêm field `static: StaticSettings`. Giá trị sai thì `SettingsError` nêu **tên** biến. `load_runner_settings`: phép kiểm `RUNNER_LEASE_S` tính cả `CPPCHECK_TIMEOUT_S` và `LIZARD_TIMEOUT_S` vào `longest_run`, và câu lỗi nêu hai tên đó.
  - `TOOL_ERROR_IDS = frozenset({"syntaxError", "internalAstError", "internalError", "cppcheckError", "unknownMacro"})`. `syntaxError` đã kiểm ở Task 1; các id còn lại lấy từ mã nguồn cppcheck (chưa kiểm chứng), sai thì chỉ mất phần phân loại.
  - `def cppcheck_std(compile_command: str) -> str | None`: lấy token đầu khớp `^-std=(c|gnu)\+\+(98|03|11|14|17|20|23)$` trong `shlex.split(compile_command)`, trả `c++NN`. Không có thì `None`.
  - `def cppcheck_argv(submit_files: Sequence[str], std: str | None) -> tuple[str, ...]`: `submit_files` là các file **đã nạp vào workspace** (có trong `inp.submitted`), không phải mọi tên được khai báo; trả đúng `("cppcheck", "--xml", "--enable=warning,style,performance,portability", "--language=c++", *(("--std=" + std,) if std else ()), "-q", "-I", f"{WORK_ROOT}/starter", *(f"{WORK_ROOT}/src/{f}" for f in submit_files))`.
    - **Không** có `--inline-suppr`. Cờ này mặc định tắt (tech.md:79, 87); không bật để `// cppcheck-suppress` của sinh viên không có tác dụng.
    - Bộ cờ này đã kiểm ở Task 1.
  - `def parse_cppcheck_xml(xml_text: str, *, allowed_files: Collection[str], max_findings: int) -> CppcheckResult`. XML ra stderr dạng `<results version="2"><errors><error id severity msg><location file line/></error>…` (https://cppcheck.sourceforge.io/manual.html theo tech.md:79). Quy tắc:
    1. Chuỗi rỗng, chứa `<!DOCTYPE` hoặc `<!ENTITY`, hoặc XML hỏng → `tool_error`, `reason = "tool_failed"`.
    2. Có lỗi với `id ∈ TOOL_ERROR_IDS` → `tool_error`, `reason = "unreadable"`.
    3. Chỉ giữ lỗi có `location` mà `basename(file) ∈ allowed_files`; `file` ghi bằng basename.
    4. `error_count`/`warning_count` đếm trên mọi lỗi được giữ.
    5. `findings` sắp theo (`severity != "error"`, `file`, `line`), cắt ở `max_findings`; `message` dài tối đa 300 ký tự.
  - `def run_cppcheck(sandbox: Sandbox, inp: CheckInput, static: StaticSettings, base: SandboxSettings) -> CppcheckResult`. Đây là hàm đồng bộ, vì `Sandbox` của m4a đồng bộ.
    - Không file nào trong `submit_files` có mặt → trả ngay `tool_error`, `reason = "unreadable"`, không mở workspace (thư mục `src` không tồn tại thì `Workspace.run` ném `ValueError`).
    - Workspace gồm `src/<tên>` cho mỗi tên trong `submit_files` có trong `inp.submitted`, và `starter/<đường dẫn>` cho file khung.
    - Một lần `Workspace.run(SandboxRun(argv=cppcheck_argv(...), cwd="src", limits=SandboxLimits(wall_s=static.cppcheck_timeout_s, memory_mb=static.cppcheck_memory_mb, cpus=base.cpus, pids=base.pids, output_bytes=base.output_limit_bytes, file_size_bytes=base.output_limit_bytes + 1, tmpfs_mb=base.run_tmpfs_mb)))`.
    - `timed_out`, `oom_killed`, `output_truncated` hoặc `exit_code != 0` → `tool_error`, `reason = "tool_failed"`. Ngược lại `parse_cppcheck_xml(stderr.decode("utf-8", "replace"), …)`.
    - `SandboxUnavailable` lan ra ngoài.

- [ ] **Step 1: Viết test**
  - `test_static_settings_defaults_and_errors`: mặc định đúng bảng trên; `CPPCHECK_TIMEOUT_S=abc` → `SettingsError` có chuỗi `CPPCHECK_TIMEOUT_S`; `CPPCHECK_TIMEOUT_S=200` với lease 120 → lỗi nêu `RUNNER_LEASE_S` và `CPPCHECK_TIMEOUT_S`.
  - `test_std_from_compile_command`: `SAMPLE_COMPILE` → `"c++17"`; `-std=gnu++20` → `"c++20"`; không có → `None`.
  - `test_argv_never_enables_inline_suppression` (Review Focus 3): không phần tử nào chứa `inline-suppr`; có `/work/src/charging.cpp`.
  - `test_parse_filters_to_submitted_files`: XML viết tay có một `error` ở `/work/src/charging.cpp:12`, một `warning` ở `/work/starter/main.cpp:3`, một `information` không có `location` → một finding `file == "charging.cpp"`, `error_count == 1`, `warning_count == 0`.
  - `test_parse_caps_findings_but_counts_all`: 60 lỗi `error` → 50 finding, `error_count == 60`.
  - `test_parse_rejects_entities_garbage_and_tool_errors` (Review Focus 3, 4): parametrize các đầu vào `<!DOCTYPE`, `<!ENTITY`, `"not xml"`, `""`, lỗi `id="syntaxError"` → `status == "tool_error"`.
  - `test_run_lays_out_files`: `FakeSandbox` ghi lại `staged` và `runs` → có `src/charging.cpp` và `starter/charging.h`; `runs[0].argv == cppcheck_argv(["charging.cpp"], "c++17")`; `runs[0].limits.wall_s == 60`. Khai hai file mà bài chỉ có một → `argv` chỉ có file đó; bài không có file nào → `tool_error`, `FakeSandbox.runs` rỗng.
  - `test_run_limits_are_tool_errors` (Review Focus 4): parametrize ba cờ của `fake_result` và `exit_code = 1` → `tool_error`, `reason "tool_failed"`; XML có `syntaxError` → `reason "unreadable"`.
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/runner/test_static_analysis.py tests/runner/test_runner_settings.py -q`.** Expected: FAIL.
- [ ] **Step 3: Viết `static_analysis.py`, `StaticSettings`.** Thêm sáu biến vào `ai/runner/.env.example`; compose và `deploy/.env.example` đã có sáu tên này từ m5j Task 1 (D48), nên `test_runner_compose_env.py` phải vẫn xanh.
- [ ] **Step 4: Chạy lại, thêm `tests/contract/test_runner_compose_env.py tests/runner/test_runner_settings.py`.** Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add -- ai/runner/static_analysis.py ai/tests/runner/test_static_analysis.py ai/runner/settings.py ai/tests/runner/test_runner_settings.py ai/runner/.env.example && git commit -m "feat(ai): run cppcheck in the sandbox and parse its findings" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/static_analysis.py ai/tests/runner/test_static_analysis.py ai/runner/settings.py ai/tests/runner/test_runner_settings.py ai/runner/.env.example
```

### Task 4: Độ phức tạp vòng theo hàm và biến thể lỗi cho S4

**Files:**
- Create: `ai/runner/metrics.py`, `ai/tests/runner/test_metrics.py`, `ai/evaluation/fixtures/sample-solutions/static-faults/{high-ccn,cppcheck-error,syntax-error}/charging.cpp`, `ai/evaluation/fixtures/sample-solutions/static-faults/manifest.json`, `ai/evaluation/fixtures/sample-solutions/static-faults/README.md`
- Modify: `ai/pyproject.toml` (`lizard~=1.26.1`), `ai/cpp/scan.py`, `ai/tests/cpp/test_parse.py`

**Interfaces:**
- Consumes: `FunctionMetric` (m5a); lời giải đúng `ai/evaluation/fixtures/sample-solutions/reference/charging.cpp` (m4h).
- Produces:
  - `def measure_functions(sources: Mapping[str, str], *, max_functions: int) -> list[FunctionMetric]`
    - Xoá chữ trong chú thích trước khi đo, bằng `Scan(data, checkpoint).without_comments() -> bytes` (hàm mới của `ai/cpp/scan.py`: thay mỗi chú thích bằng dấu cách, giữ mọi ký tự xuống dòng nên số dòng không đổi, không đụng chuỗi và raw string). Lý do: lizard nghe theo chú thích trong file được đo (`#lizard forgive`, `#lizard forgives(…)`, `#lizard forgive global`, `GENERATED CODE`; `comment_counter` trong `lizard_core/file_analyzer.py`, 1.26.1), nên một dòng chú thích đủ giấu hàm phức tạp.
    - Đo từng file bằng `lizard.analyze_file.analyze_source_code(name, text)`.
    - Field lấy từ `function_list[i]`: `name`, `cyclomatic_complexity`, `start_line`, `end_line`, `nloc` (tech.md:99).
    - Quá `max_functions` thì giữ các hàm có CCN **cao nhất** (bằng nhau thì theo `file`, `start_line`), sau đó mới sắp theo (`file`, `start_line`) để hiển thị.
  - `def measure_functions_isolated(sources, *, max_functions: int, timeout_s: float, memory_mb: int = 512) -> list[FunctionMetric]`: gọi `measure_functions` qua `IsolatedCalls` của `ai/pipelines/isolation.py` (M4 đã tách ra dùng chung; đây cũng là cách S1 chạy). Hết giờ, hết bộ nhớ, tiến trình chết hay ngoại lệ → `ChildFailed` lan ra. Không viết bộ quản lý tiến trình thứ hai. Tiến trình này và S1 không bao giờ chạy cùng lúc; đo RAM đỉnh với 10 file 256 KiB và ghi vào báo cáo, vì `mem_limit` của `runner` (m4g, dự kiến 768 MB) phải chứa nó cùng tiến trình chính. Vượt thì hạ `memory_mb`, không tự nâng `mem_limit`.

**Fixture** (G12, requirements.md:336), mỗi biến thể là lời giải đúng của M4 sửa một chỗ:
- `high-ccn`: một hàm viết lại thành chuỗi nhánh dài, CCN ≥ 15, output vẫn đúng.
- `cppcheck-error`: thêm một lần ghi mảng cố định ra ngoài biên, đặt trong nhánh không bao giờ chạy. Id là `arrayIndexOutOfBounds` (Task 1).
- `syntax-error`: thiếu `}` cuối file.

`manifest.json`: `{"high-ccn": ["max_cyclomatic"], "cppcheck-error": ["cppcheck_no_errors"], "syntax-error": []}`. `README.md` ghi: tự viết; kỳ vọng của cppcheck được test `sandbox` ở Task 5 kiểm.

- [ ] **Step 1: Viết `test_metrics.py`**
  - `test_counts_logical_operators`: `int f(int a, int b) { if (a && b) return 1; for (;;) { if (a) break; } return 0; }` → `ccn == 5`, cùng ví dụ tech.md:112.
  - `test_reference_solution_functions`: lời giải đúng → có `normalizePlate`, `calculateFee`, `readSessions` (khai báo trong `ai/evaluation/fixtures/sample-spec/spec.md`, mục bộ khởi đầu), mỗi hàm `ccn ≥ 1`.
  - `test_high_ccn_fixture`: `max(ccn) >= 15`.
  - `test_comments_cannot_hide_a_function` (Review Focus 5; parametrize `#lizard forgive`, `#lizard forgives(length)`, `#lizard forgive global`, `GENERATED CODE`, dạng `//` và `/* */`): chèn vào đầu file và vào trong hàm của `high-ccn` → vẫn `max(ccn) >= 15`, `start_line` đúng.
  - `test_parse.py`: `without_comments` giữ số dòng và độ dài, giữ nguyên `"// x"` trong chuỗi và raw string, xử lý chú thích bị ngắt bằng gạch chéo ngược.
  - `test_broken_syntax_does_not_raise` (Review Focus 5): `syntax-error` → không ném ngoại lệ.
  - `test_cap`: 300 hàm nhỏ → 200 phần tử; 250 hàm nhỏ rồi tới `high-ccn` → 200 phần tử, vẫn có hàm `ccn >= 15`.
  - `test_isolated_timeout_kills_the_child` (Review Focus 5): `timeout_s=0.01` → `ChildTimeout` trong dưới 10 s, `multiprocessing.active_children()` rỗng; đường thường trả đúng kết quả của `measure_functions`.
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/runner/test_metrics.py -q`.** Expected: FAIL.
- [ ] **Step 3: Cài phụ thuộc và viết code:** thêm `lizard~=1.26.1` vào `dependencies` của `ai/pyproject.toml`, chạy `cd ai && .venv/bin/pip install -e ".[dev]"` (cách cài của `ai/README.md`); viết `metrics.py`, ba fixture, `manifest.json`, `README.md`.
- [ ] **Step 4: Chạy lại.** Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add -- ai/runner/metrics.py ai/tests/runner/test_metrics.py ai/evaluation/fixtures/sample-solutions/static-faults ai/pyproject.toml ai/cpp/scan.py ai/tests/cpp/test_parse.py && git commit -m "feat(ai): measure per-function cyclomatic complexity with lizard" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/metrics.py ai/tests/runner/test_metrics.py ai/evaluation/fixtures/sample-solutions/static-faults ai/pyproject.toml ai/cpp/scan.py ai/tests/cpp/test_parse.py
```

### Task 5: Ghép S4 vào `runner`, chuyển job

**Files:**
- Create: `ai/runner/static_stage.py`, `ai/tests/runner/test_static_stage.py`, `ai/tests/runner/test_static_live.py`
- Modify: `ai/runner/worker.py`, `ai/runner/health.py`, `ai/tests/runner/test_runner_worker.py`, `ai/tests/runner/test_runner_health.py`, `ai/README.md`

**Interfaces:**
- Consumes: Task 1–4; `RUNNER_STAGES`, `hand_off`, `claim(*, types, stages=…)` (m5a); `RunnerDeps`, `process_job`, `run_once`, `main`, `check_health`, `DockerSandbox.from_env` (m4b).
- Produces (m5c, m5j):
  - `async def run_static_stage(inp: CheckInput, static_sandbox: Sandbox, settings: RunnerSettings, beat: Callable[[], Awaitable[None]]) -> StaticResult`. `beat` là `heartbeat(claimed, "static")` gọi trước cppcheck và trước lizard; `False` → `LeaseLost`.
    - cppcheck chạy qua `asyncio.to_thread(run_cppcheck, …)`.
    - lizard chạy bằng `asyncio.to_thread(measure_functions_isolated, sources, max_functions=…, timeout_s=settings.static.lizard_timeout_s)`. Không dùng `wait_for` quanh một thread: hết giờ thì thread vẫn chạy tiếp. `sources` là các file thuộc `submit_files`, giải mã `utf-8`/`replace`. `ChildFailed` → `functions = []`, `lizard_status = "tool_error"`, log `lizard_failed {code}`.
    - `image = static_sandbox.image`.
    - Trước cppcheck gọi `static_sandbox.ping()` (trong `to_thread`). `SandboxImageMissing` → `cppcheck = {status: "tool_error", reason: "image_missing"}`, log một cảnh báo `static_image_missing`, lizard vẫn chạy, job vẫn sang `review` (D56). `SandboxUnavailable` khác vẫn lan ra.
  - `async def run_assessment_checks(inp: CheckInput, sandbox: Sandbox, static_sandbox: Sandbox, settings: RunnerSettings, progress: Callable[[str], None], beat: Callable[[], Awaitable[None]]) -> AssessmentResultView`
    - `self_check`: `run_self_check(public_only(inp), …)` trong `asyncio.to_thread`, rồi `redact_hidden`.
    - `assessment`: `run_self_check(inp, …)` trong `to_thread`, rồi `progress("static")`, rồi `static = await run_static_stage(...)`, rồi dựng `OutcomeResultView(**kết quả S1–S3, static=static)` và `redact_hidden`.
    - S4 chạy cả khi bài không biên dịch được: lỗi phân tích tĩnh vẫn là bằng chứng (D6).
    - `progress` giống m4b: nối với `heartbeat`; ném `LeaseLost` khi mất lease. `job_timeout_s` của M4 chỉ bao S1–S3; S4 có trần riêng `cppcheck_timeout_s + lizard_timeout_s`.
    - `SandboxUnavailable` từ sandbox tĩnh, trừ thiếu image → xử lý như m4b (`sandbox_unavailable`, thử lại).
  - `RunnerDeps` thêm `static_sandbox: Sandbox`, đặt trước hai field có mặc định (`sandbox_state`, `activity`).
  - `process_job`: dùng `run_assessment_checks`. `assessment` → `hand_off(claimed, stage="review", result=…)`. `self_check` → `complete` như m4b. `False` → log `lease_lost`, không ghi gì.
  - `run_once` claim bằng `claim(types=("assessment",), stages={"assessment": RUNNER_STAGES})`. Trước khi claim chỉ `ping()` sandbox gcc như M4. Lỗi khi chạy S1–S4 vẫn gọi `fail` như m4b (mặc định `requeue_stage="queued"`, job quay lại `runner`).
  - `main()` dựng `DockerSandbox` thứ hai bằng `from_env(image=settings.static.image, …)`, cùng `runner_id` với sandbox biên dịch. `check_health` báo thêm `staticImage`; image thiếu → `"missing: docker build -t smartassign-runner-static:m5 -f ai/runner/static.Dockerfile ai/runner"`, nhưng `status` **không** thành `error`: `runner` vẫn healthy và vẫn nhận mọi job.

- [ ] **Step 1: Viết `test_static_stage.py`**
  - `test_static_result_shape`: `FakeSandbox` trả XML có một `error` ở `charging.cpp`; nguồn là `high-ccn` → `cppcheck.error_count == 1`, `lizard_status == "ok"`, có hàm `ccn >= 15`, `image == static_sandbox.image`; `model_dump(by_alias=True)` có khoá `errorCount`, `lizardStatus`.
  - `test_lizard_timeout_is_tool_error` (Review Focus 5): `measure_functions_isolated` được monkeypatch ném `ChildTimeout` → `lizard_status == "tool_error"`, `functions == []`.
  - `test_assessment_job_is_handed_to_review` (marker `mongo`): `process_job` trên job `assessment` → job `queued`, `stage == "review"`, `attempts == 0`, `result` có `rules`, `compile`, `tests`, `static`. Job `self_check` → `succeeded`, `result` không có khoá `static` (đúng khoá của F-M4-2).
  - `test_lease_lost_during_static_does_not_hand_off` (marker `mongo`, Review Focus 6): worker khác nhận lại job giữa cppcheck và lizard → không `hand_off`, `result` không đổi.
  - `test_cppcheck_failure_still_hands_off` (marker `mongo`, Review Focus 4): cppcheck `timed_out` → `static.cppcheck.status == "tool_error"`, job ở `review`.
  - `test_runner_never_claims_review_stage` (marker `mongo`): job đã `hand_off` → `run_once` trả `False`.
  - `test_health_reports_static_image`: client Docker giả không có image tĩnh → `staticImage` bắt đầu bằng `"missing:"`, `status == "ok"`; thiếu image gcc → vẫn `"error"` như M4.
  - `test_missing_static_image_only_degrades_assessments` (marker `mongo`, D56): sandbox tĩnh giả ném `SandboxImageMissing` → job `self_check` `succeeded`; job `assessment` tới `review` với `cppcheck.reason == "image_missing"`, `lizard_status == "ok"`, đúng một cảnh báo `static_image_missing`. Ném `SandboxUnavailable` thường → job quay lại hàng đợi.
- [ ] **Step 2: Viết `test_static_live.py`** (marker `sandbox`, `DockerSandbox` với `STATIC_IMAGE` như Task 1):
  - `test_reference_has_no_cppcheck_errors`: `run_cppcheck` trên lời giải đúng → `status "ok"`, `error_count == 0`.
  - `test_cppcheck_error_fixture_detected`: `cppcheck-error` → `error_count >= 1`, có id `arrayIndexOutOfBounds`.
  - `test_syntax_error_is_tool_error`: `syntax-error` → `status == "tool_error"`, `reason == "unreadable"`.
  - `test_exfiltration_leaves_no_trace` (Review Focus 1): bài nộp `exfiltrate.cpp` (m5k) với nhóm công khai và nhóm ẩn có marker, qua `run_assessment_checks` trên sandbox thật → JSON kết quả không có marker nào của nhóm ẩn, ở mọi field; case công khai của nó có verdict thật (bài đã chạy, không phải bị lỗi); nhóm ẩn chỉ còn tên case, verdict và số đếm.
  - `test_hidden_io_reference_passes`: dùng `live_sandbox` với `SANDBOX_IMAGE`; lời giải đúng chạy nhóm `hidden-io` → 4/4. Sai thì tính lại `expected` bằng tay theo `spec.md`, không chép output của lời giải.
- [ ] **Step 3: Chạy `cd ai && $MONGO_ENV .venv/bin/pytest tests/runner -q`.** Expected: FAIL.
- [ ] **Step 4: Viết phần cài đặt**
  - Viết `static_stage.py`.
  - Sửa `worker.py`, `health.py`.
  - `ai/README.md` thêm mục "S4 và image `smartassign-runner-static`": lệnh build của Task 1.
- [ ] **Step 5: Chạy verify của Global Constraints.** Expected: PASS, không test `sandbox` nào skip; ruff sạch.
- [ ] **Step 6: Commit**

```bash
git add -- ai/runner/static_stage.py ai/tests/runner/test_static_stage.py ai/tests/runner/test_static_live.py ai/runner/worker.py ai/runner/health.py ai/tests/runner/test_runner_worker.py ai/tests/runner/test_runner_health.py ai/README.md && git commit -m "feat(ai): add the static analysis stage and hand assessment jobs to the ai worker" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/static_stage.py ai/tests/runner/test_static_stage.py ai/tests/runner/test_static_live.py ai/runner/worker.py ai/runner/health.py ai/tests/runner/test_runner_worker.py ai/tests/runner/test_runner_health.py ai/README.md
```

---

## Self-review

- **Phủ spec:**
  - Spec mục 11.1, 11.2 (test ẩn chỉ giảng viên thấy, không vào prompt): Task 2 che ngay ở nguồn; `ai-worker` không đọc zip (D19, m5c).
  - Spec mục 11.1 (so output): dùng lại M4.
  - Spec mục 11.2 (S4): cppcheck và độ đo theo hàm ở Task 3–5; clang-tidy ra ngoài theo D14.
  - Spec mục 12.3: cppcheck chạy trong container có đủ khoá sandbox của M4 (D29).
- **Luật `sanitizer_clean`** không cần S4: m5c đọc `tests.memory` của M4 (D15).
- **Tên dùng ở m5c/m5j:** `run_assessment_checks`, `run_static_stage`, `StaticSettings`, `RunnerDeps.static_sandbox`.
- **Chỗ chưa kiểm chứng:** cppcheck dưới khoá của `DockerSandbox` (Task 1 kiểm, có phương án dự phòng).
