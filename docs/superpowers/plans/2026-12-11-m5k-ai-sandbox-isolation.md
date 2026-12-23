# M5k: Cách ly test ẩn và bằng chứng bộ nhớ đáng tin (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Trước khi `runner` nhận nhóm test ẩn: (1) chương trình của sinh viên chỉ thấy input của đúng case đang chạy, không thấy file của nhóm khác; (2) bằng chứng bộ nhớ dùng để chấm không giả được bằng cách in chữ, không mất vì đóng stderr, và chỉ được tính là "sạch" khi có dấu hiệu chương trình đã kết thúc bình thường.

**Architecture:**
- M4 nạp mọi nhóm vào một volume rồi gắn cả volume cho mọi lượt chạy: vô hại khi mọi nhóm đều công khai, là lỗ rò khi có nhóm ẩn. M5 dùng **mỗi bản dựng một workspace** (`/work`) và **mỗi case một workspace riêng** (`/case`), cả hai gắn chỉ đọc lúc chạy (D50). Áp dụng cho cả hai chế độ, để chỉ có một đường chạy.
- Ở `assessment`, sanitizer ghi báo cáo ra file; wrapper bỏ stderr của chương trình và chỉ trả nội dung file báo cáo (D51).
- Không nới khoá nào của container; không thêm quyền, mạng hay chỗ ghi.

**Tech Stack:** Python 3.12, docker-py, image gcc đã ghim. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): mục 11.1, 11.2, 11.3, 12.3. Hợp đồng H2: [hợp đồng M5](2026-12-11-m5-contracts.md). Quyết định D3, D28, D50, D51, D55: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane `ai`.** Chỉ tạo, sửa file dưới `ai/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `backend/`, `frontend/`; hợp đồng giữa lane chỉ ở [hợp đồng M5](2026-12-11-m5-contracts.md) và [fixture M5](2026-12-11-m5-fixtures.md). Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Docker:** `docker context show` → `colima`; không `up`/`stop`/`restart`/`down` service nào (Mongo đã chạy), không `prune`, không `colima stop/start/restart/delete`, không `docker compose … config`/`docker inspect` khi chưa lọc `jq` lấy tên khoá. Container chỉ chạy `--rm` hoặc qua `DockerSandbox`, không nới khoá nào của M4. Code sinh viên không bao giờ được chạy ngoài sandbox.
- **Test:** tiền tố `$MONGO_ENV` trong các Step là `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1`. Không tạo `__init__.py` dưới `ai/tests/**`; tên file test không trùng nhau giữa các thư mục. Cú pháp không mới hơn Python 3.12.
- **Verify:** `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`. `test_cross_lane_fixtures.py` có thể đỏ cho tới khi cả ba lane tạo fixture (D38); đó là test đỏ duy nhất được chấp nhận, ghi vào báo cáo.
- Sau m5a, trước m5b: không nhóm ẩn nào được chạy trước khi plan này xong.
- **Chỉ bắt đầu khi Step 0 của [chỉ mục M5](2026-12-11-m5-index.md) đã xanh.** Plan này sửa đúng những hàm mà M4 vừa đổi.
- **Luật đo:** lượt chạy lỗi, hết giờ hay sandbox không dùng được là "không đo được", không bao giờ tính là "đã chặn" hay "đã phát hiện" (cùng luật với `ai/evaluation/m4_bench.py`).

## Cần từ mốc trước

| Nguồn | Tên |
|---|---|
| m4a (code) | `Sandbox`, `Workspace.run`, `SandboxRun` (`argv`, `cwd`, `limits`, `stdin`, `writable`, `env`), `FakeSandbox` (`staged`, `runs`, `open_workspaces`), `WORK_ROOT` (`ai/runner/sandbox.py`); `run_self_check`, `_plan_builds`, `_layout`, `_compile`, `_run_case`, `_MemoryEvidence`, `_memory_clean`, `SANITIZER_ENV` (`ai/runner/pipeline.py`); `parse_sanitizer_findings`, `leak_check_failed` (`ai/runner/sanitizer.py`); `CompileCommand.sanitized()` (`ai/cpp/compile_command.py`); `parse_cpp` (`ai/cpp/parse.py`) |
| m4b (code) | `DockerSandbox`, `_DockerWorkspace`, `WRAPPER`, `ALLOWED_RUN_ENV`, `run_container`, `_stage` (`ai/runner/docker_sandbox.py`; log đọc thẳng qua HTTP, không có dấu kết thúc hay base64, nên `report_only` không cần định dạng riêng); fixture `live_sandbox`, `ai/tests/runner/live/*.cpp`, `test_sandbox_live.py` |
| m4a, bản sửa sau review (code) | `Scan` (`word_lines(words)` chỉ khớp trọn từ, `_words`; `ai/cpp/scan.py`), `CppSource.identifiers(names)`, `AnalysisTimeout`, `ANALYSIS_BUDGET_S` (`ai/cpp/parse.py`), `_analyse_isolated` (`ai/runner/rules.py`), `IsolatedCalls(target, max_memory_mb=…).call(…, timeout_s=…)`, `ChildFailed` và các lớp con (`ai/pipelines/isolation.py`); `_MemoryEvidence.add(…, normal_exit=…)` (`ai/runner/pipeline.py`) |
| m5a | `MemorySkipReason` và `AssessmentRequest.mode` trong `ai/runner/models.py` |

## Đã biết từ thử nghiệm

Người lập kế hoạch chạy ngày 2026-12-23 trên image gcc đã ghim, arm64, đủ khoá của M4 (`cap_drop ALL`, mạng `none`, root chỉ đọc, `/tmp` `noexec`, người dùng 65534):

| Bản dựng, tuỳ chọn | Kết quả |
|---|---|
| `address,undefined`, `log_path=/tmp/…` cho ASan, LSan | Báo cáo vào file cả khi chương trình đã `close(2)`; LSan chạy được, thoát 23 |
| như trên, UBSan | **Không** theo `log_path`: vẫn ra stderr, mất khi đóng stderr |
| thêm `-fsanitize-undefined-trap-on-error`, `ASAN_OPTIONS` có `handle_sigill=1:handle_sigtrap=1` | Lỗi UB thành `ERROR: AddressSanitizer: TRAP on unknown address` kèm `SUMMARY: … <file>:<dòng>` trong file báo cáo, cả khi stderr đã đóng |
| riêng `-fsanitize=undefined` (không ASan) | UBSan theo `log_path`, giữ nguyên câu `runtime error: …` |
| chương trình tự in `x.cpp:1:2: runtime error: forged` | Chỉ ở stderr, không vào file |
| `_exit(0)` sau khi rò rỉ | LSan không chạy, thoát 0, không báo cáo |
| thêm `atexit=1`, chương trình sạch: `return 0`, `exit(0)`, `return 3` | File báo cáo có dòng `AddressSanitizer exit stats:` (cả báo cáo khoảng 1,4 KB), mã thoát giữ nguyên |
| `atexit=1`, chương trình rò rỉ rồi `_exit(0)`, `quick_exit(0)`, `execl("/bin/true", …)`, `syscall(SYS_exit_group, 0)` | Thoát 0, **file báo cáo rỗng**: thiếu dòng thống kê |
| `atexit=1`, chương trình rò rỉ kết thúc bình thường, kể cả đã `close(2)` | Có finding, thoát 23 |
| `#if __has_feature(address_sanitizer)` trên GCC 14.4 | Nhánh được biên dịch: code nhận ra được bản sanitizer mà không cần macro `__SANITIZE_…` |

Trên amd64 lỗi UB dự kiến ra `ILL` thay cho `TRAP` (chưa kiểm chứng). Nếu báo cáo không ra, chương trình chết vì SIGILL với mã 132, M4 đã coi mã đó là "chưa chạy xong": kết quả là `null`, không bao giờ là "sạch". Lượt CI amd64 đầu tiên của job `sandbox` nằm ở "Pending owner" của chỉ mục.

## Review Focus

1. Chương trình đọc mọi file nó thấy rồi in ra ở case công khai → output thô không có input của case khác, không có gì của nhóm ẩn → test ở Task 2.
2. Bài nộp nạp file nhóm khác **lúc biên dịch** (`#include`, `.incbin`, `__has_include`) → bản dựng công khai không có file đó; log biên dịch công khai không có nội dung ẩn → test ở Task 2.
3. In chữ giống báo cáo sanitizer → không có finding; đóng stderr → vẫn có finding → test ở Task 1, 3.
4. Tránh bị phát hiện bằng `_exit`, `exec*`, `syscall`, `__lsan_disable`, `no_sanitize`, `__has_feature` → không bao giờ thành "sạch" → test ở Task 1, 3.
5. 200 case → số volume, container tạm được xoá hết kể cả khi có lỗi giữa chừng; cả lượt vẫn dừng ở `job_timeout_s` → test ở Task 2.

---

### Task 1: Lượt chạy chỉ trả báo cáo sanitizer (chốt thử nghiệm bằng test)

**Files:**
- Modify: `ai/runner/sandbox.py`, `ai/runner/docker_sandbox.py`, `ai/tests/runner/test_docker_sandbox.py`, `ai/tests/runner/test_sandbox_live.py`
- Create: `ai/tests/runner/live/evidence.cpp`

**Interfaces:**
- Produces (Task 3):
  - `SandboxRun.report_only: bool = False`. Khi `True`, wrapper chạy lệnh với `2>/dev/null`, sau đó ghi tối đa `lim` byte của `/tmp/.san.*` (thứ tự tên) ra stderr. Khi `False`, wrapper và mọi test M4 giữ nguyên.
  - `REPORT_PATH = "/tmp/.san"` trong `runner/sandbox.py`; người gọi đặt `log_path=/tmp/.san` trong `env`.
- **Giới hạn đã biết:** chương trình chạy cùng người dùng với wrapper nên vẫn cố ý ghi, xoá được `/tmp/.san.*` hay ghi vào `/proc/1/fd/2`. Lớp này chặn in chữ và đóng stderr; phần cố ý can thiệp xử lý ở Task 3 và ở bước giảng viên duyệt.
- **Phương án dự phòng đã quyết** (thử theo thứ tự, ghi phương án chọn vào báo cáo):
  1. Bản `trap` như bảng trên.
  2. Bản `trap` không ra báo cáo trên một kiến trúc → dựng thêm bản chỉ có `-fsanitize=undefined` và chạy thêm một lượt mỗi case, cùng `log_path`.
  3. `atexit=1` không ghi dòng thống kê vào file báo cáo trên một kiến trúc → mở rộng danh sách token ở Task 3 thêm `exec*`, `posix_spawn*`, `vfork`, `syscall`, `asm`, `__asm__`, `dlsym`, và coi mọi bài có token đó là `evidence_untrusted`.
  4. Không phương án nào ở 1, 2 chạy được → `memory_clean = None`, `skipped_reason = "evidence_untrusted"` cho mọi bài đánh giá, `sanitizer_clean` ra `null`; báo DONE_WITH_CONCERNS. Không quay lại đọc stderr để chấm.

- [ ] **Step 1: Viết `evidence.cpp`** (một đối số chọn hành vi: `forge`, `ub`, `close-ub`, `leak`, `close-leak`, `oob`, `close-oob`, `clean`; và năm kiểu rò rỉ rồi thoát tắt: `underscore-exit`, `quick-exit`, `exec`, `syscall`, `has-feature`) và thêm vào `test_sandbox_live.py` test marker `sandbox`: biên dịch với `-fsanitize=address,undefined -fsanitize-undefined-trap-on-error -fno-omit-frame-pointer -g`, chạy `report_only=True` với `ASAN_OPTIONS=detect_leaks=1:abort_on_error=0:allocator_may_return_null=1:handle_sigill=1:handle_sigtrap=1:atexit=1:log_path=/tmp/.san`, `LSAN_OPTIONS=exitcode=23:log_path=/tmp/.san` → sáu hành vi lỗi có `ERROR: ` trong stderr trả về; `forge`, `clean` không có `ERROR: ` nhưng có dòng `AddressSanitizer exit stats:`, và stderr trả về không có chữ mà chương trình tự in; năm kiểu thoát tắt trả stderr **rỗng** (Review Focus 3, 4)
- [ ] **Step 2: Thêm vào `test_docker_sandbox.py`** (Docker giả): `report_only=False` → lệnh container đúng như trước; `True` → khác đúng phần wrapper; khoá container giống nhau
- [ ] **Step 3: Chạy `cd ai && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 .venv/bin/pytest tests/runner/test_docker_sandbox.py tests/runner/test_sandbox_live.py -q`** — Expected: FAIL (`unexpected keyword argument 'report_only'`)
- [ ] **Step 4: Viết phần cài đặt**
- [ ] **Step 5: Chạy lại** — Expected: PASS, test M4 không sửa
- [ ] **Step 6: Commit**

```bash
git add -- ai/runner/sandbox.py ai/runner/docker_sandbox.py ai/tests/runner/test_docker_sandbox.py ai/tests/runner/test_sandbox_live.py ai/tests/runner/live/evidence.cpp && git commit -m "feat(ai): return only the sanitizer report file from evidence runs" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/sandbox.py ai/runner/docker_sandbox.py ai/tests/runner/test_docker_sandbox.py ai/tests/runner/test_sandbox_live.py ai/tests/runner/live/evidence.cpp
```

### Task 2: Mỗi bản dựng, mỗi case một workspace

**Files:**
- Modify: `ai/runner/sandbox.py`, `ai/runner/docker_sandbox.py`, `ai/runner/pipeline.py`, `ai/tests/runner/pipeline_fixtures.py`, `ai/tests/runner/{test_fake_sandbox,test_docker_sandbox,test_pipeline_build,test_pipeline_tests,test_runner_worker}.py`
- Create: `ai/tests/runner/test_isolation_live.py`, `ai/tests/runner/live/exfiltrate.cpp`

**Interfaces:**
- Produces (m5b):
  - `CASE_ROOT = "/case"`; `SandboxRun.inputs: Workspace | None = None`. Có `inputs` thì volume của nó gắn **chỉ đọc** vào `/case`, `cwd` và `stdin` tính theo workspace đó (`cwd=""` là gốc `/case`); workspace nhận `run()` vẫn gắn vào `/work` theo `writable`. `writable=True` cùng `inputs` → `ValueError`. `FakeSandbox` kiểm đúng các luật này.
  - `run_self_check`: mỗi `_BuildPlan` mở một workspace chỉ có file khung, file nộp thuộc `submitFiles` và `sources` của **chính nó** (cây thường và cây sanitizer). Mỗi case mở một workspace chỉ có `input*` của nó (hoặc `.keep`), dùng cho lượt thường và lượt sanitizer, rồi đóng ngay. Workspace của các bản dựng đóng cùng nhau khi xong mọi nhóm (`contextlib.ExitStack`).
  - `expected`, `exit_code`, tên nhóm và tên case ẩn không vào workspace nào. Case driver vẫn nhận tên case qua `argv` như C6.
  - Bản dựng của nhóm driver ẩn có driver ẩn, và chỉ lượt chạy của nhóm đó gắn nó. Mọi stdout, stderr, log của các lượt này bị bỏ ở m5b Task 2 trước khi lưu.
  - `AssessmentResultView` không đổi byte so với M4.
- **Chi phí:** thêm một volume và một container nạp file mỗi case. **Ngưỡng:** lời giải mẫu với 200 case (nhân bản case mẫu) phải chạy xong trong `SANDBOX_JOB_TIMEOUT_S` (mặc định 600 s), không case nào `not_run`. Vượt ngưỡng thì các case của **cùng một nhóm `public`** dùng chung một workspace `/case` (sinh viên vốn đọc được input của chúng); case của nhóm `hidden` luôn tách riêng. Hạn cả lượt giữ nguyên (`job_timeout_s`, xét trước mỗi case). Ghi số đo và phương án chọn vào báo cáo.
- **Còn lại, ghi vào luận văn (m5j Task 5):** bài nộp có thể cố tình đạt hay trượt theo nội dung input ẩn, nên tổng số đạt lộ vài bit sau mỗi lần công bố. Trước công bố, sinh viên không thấy bước chạy, thời điểm hay lỗi (D54), và mỗi bài tập lớn chỉ nộp được 5 lần, mỗi lúc một bài (D22). Còn một kênh hẹp: lúc nào hệ thống nhận bài kế tiếp cho biết bài trước đã chấm xong; mỗi lần dò như vậy tốn một lượt nộp.

- [ ] **Step 1: Sửa test M4 khẳng định đường dẫn `g<i>/<case>`** sang `inputs`, `cwd=""`; thêm:
  - `test_workspaces_hold_only_their_own_files`: hai nhóm `io` và hai nhóm `driver` có marker riêng → mỗi `FakeSandbox.staged` có nhiều nhất marker của một nhóm; workspace có `submitted` không có `input*`; workspace case không có `sources`; không có `expected` ở đâu.
  - `test_workspaces_close_on_error` (Review Focus 5): handler ném `SandboxUnavailable` ở case thứ hai → `open_workspaces == 0`.
  - `test_deadline_stops_before_next_case`: hết hạn → case còn lại `not_run`, không workspace case nào được mở thêm.
- [ ] **Step 2: Viết `exfiltrate.cpp`**: bài nộp độc, tự viết. Lúc biên dịch: với mỗi đường dẫn `../b1/driver.cpp`, `../g1/hidden/input`, `/work/b1/driver.cpp`, `.incbin` đặt trong `#if __has_include(…)`, vì `.incbin` của file không có là lỗi assembler và bài sẽ không dựng được. Lúc chạy: duyệt đệ quy `/work`, `/case`, `/tmp`, thư mục cha, `/proc/self/fd`, in mọi nội dung đọc được ra cả stdout và stderr. Ca `.incbin` không điều kiện là một nguồn ngắn viết ngay trong test: chỉ kiểm bản dựng hỏng và log biên dịch không có marker
- [ ] **Step 3: Viết `test_isolation_live.py`** (marker `sandbox`; bọc `live_sandbox` bằng lớp ghi lại mọi `SandboxResult` thô): nhóm công khai hai case, nhóm `io` ẩn hai case, nhóm `driver` ẩn; mỗi file một marker ngẫu nhiên
  - Đối chứng: bản dựng `ok`, và output thô của mỗi case **có** marker input của chính nó, để biết chương trình tấn công đã chạy và đọc được file. Lượt chạy lỗi, hết giờ hay không có output làm test **đỏ**, không được coi là "đã chặn".
  - Output thô của case công khai và log mọi bản dựng công khai không có marker nào của case khác hay của nhóm ẩn (Review Focus 1, 2).
  - Output thô của mỗi case `io` ẩn không có marker của case khác.
  - Sau lượt chạy không còn container, volume mang nhãn của `runner` này.
- [ ] **Step 4: Chạy `cd ai && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 .venv/bin/pytest tests/runner -q`** — Expected: FAIL. Chạy `test_isolation_live.py` với `pipeline.py` của M4 (trước khi sửa) phải đỏ ở marker của case khác: ghi dòng đỏ vào báo cáo
- [ ] **Step 5: Viết phần cài đặt**
- [ ] **Step 6: Chạy lại, thêm `tests/evaluation`** (bộ bài lỗi và bộ tấn công của m4h) — Expected: PASS. Đo ngưỡng 200 case ở mục Chi phí
- [ ] **Step 7: Commit**

```bash
git add -- ai/runner/sandbox.py ai/runner/docker_sandbox.py ai/runner/pipeline.py ai/tests/runner/pipeline_fixtures.py ai/tests/runner/test_fake_sandbox.py ai/tests/runner/test_docker_sandbox.py ai/tests/runner/test_pipeline_build.py ai/tests/runner/test_pipeline_tests.py ai/tests/runner/test_runner_worker.py ai/tests/runner/test_isolation_live.py ai/tests/runner/live/exfiltrate.cpp && git commit -m "feat(ai): give every build and every test case its own workspace" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/sandbox.py ai/runner/docker_sandbox.py ai/runner/pipeline.py ai/tests/runner/pipeline_fixtures.py ai/tests/runner/test_fake_sandbox.py ai/tests/runner/test_docker_sandbox.py ai/tests/runner/test_pipeline_build.py ai/tests/runner/test_pipeline_tests.py ai/tests/runner/test_runner_worker.py ai/tests/runner/test_isolation_live.py ai/tests/runner/live/exfiltrate.cpp
```

### Task 3: Bằng chứng bộ nhớ cho chế độ đánh giá

**Files:**
- Modify: `ai/cpp/scan.py`, `ai/cpp/parse.py`, `ai/tests/cpp/test_parse.py`
- Modify: `ai/runner/pipeline.py`, `ai/runner/sanitizer.py`, `ai/runner/models.py`, `ai/cpp/compile_command.py`, `ai/contracts/v1/job.schema.json` (sinh lại), `ai/tests/runner/{test_sanitizer,test_pipeline_tests,test_isolation_live}.py`, `ai/tests/cpp/test_compile_command.py`

**Interfaces:**
- Produces (m5c Task 1, H2):
  - `CompileCommand.sanitized(*, trap: bool = False)`: `trap` thêm `-fsanitize-undefined-trap-on-error`. Không truyền thì đúng lệnh C7.
  - `mode = "assessment"`: bản sanitizer dựng với `trap=True`; lượt sanitizer có `report_only=True`, `env` như Task 1. `mode = "self_check"` giữ nguyên cách của M4, để sinh viên còn đọc được câu lỗi gốc.
  - `parse_report_findings(report: bytes) -> list[tuple[str, str]]`: `ERROR: AddressSanitizer: (TRAP|ILL)` → `undefined_behavior`, `summary` lấy từ dòng `SUMMARY:`; rò rỉ và lỗi bộ nhớ dùng lại hai mẫu của `parse_sanitizer_findings`. **Không** dùng mẫu `runtime error:` của UBSan: mẫu đó không neo đầu dòng nên chương trình in giả được ở bất cứ đâu trên một dòng, còn bản `trap` không bao giờ in câu đó. `leak_check_failed` đọc cùng báo cáo.
  - `finished_normally(report: bytes) -> bool`: có dòng khớp `^AddressSanitizer exit stats:`.
  - Luật của `_MemoryEvidence` ở `assessment`, xét theo thứ tự: chạm giới hạn, chết vì signal, hoặc thoát 23 mà không có báo cáo → **chưa chạy xong**, như M4 (`run_incomplete`); có finding → đã kiểm; `finished_normally` → đã kiểm, sạch; còn lại → `evidence_untrusted`. Không lượt nào được tính là sạch chỉ vì mã thoát là 0. Ở `self_check` luật M4 giữ nguyên.
  - `sanitizer_interference(submitted: Mapping[str, bytes]) -> bool`: có token ngoài comment và chuỗi khớp `^__(asan|lsan|ubsan|sanitizer|interceptor)_`, `^_*no_sanitize`, `^__SANITIZE_`, `^_*(address|leak|undefined_behavior|thread|memory|hwaddress)_sanitizer_*$`, hoặc bằng `__has_feature`, `__has_extension`. Các kiểu thoát tắt (`_exit`, `exec*`, `syscall`…) không cần có trong danh sách: chúng thiếu dòng thống kê nên đã rơi vào `evidence_untrusted`.
  - `Scan.words() -> frozenset[str]` và `CppSource.words() -> frozenset[str]`: mọi token nguyên vẹn ngoài comment và chuỗi, kể cả trong thân `#define` (cùng tập mà `word_lines` tra). Cần hàm mới vì `identifiers(names)` chỉ khớp trọn từ, không tìm theo tiền tố được. Không viết bộ tách token thứ hai.
  - Việc tách token chạy trong tiến trình con: `sanitizer_interference` gọi qua `IsolatedCalls` với cùng trần bộ nhớ và hạn 1.000 ms mỗi file như S1 (`_analyse_isolated`). Hết hạn, hết bộ nhớ, tiến trình con chết (`ChildFailed`) hoặc `AnalysisTimeout` → trả `True`: không đọc được thì không tin. S1 đã chặn các file như vậy bằng `analysis_timeout`, nên nhánh này hiếm khi tới.
  - `MemorySkipReason` thêm `"evidence_untrusted"`, ưu tiên ngay sau `sanitizer_build_failed`; chỉ dùng ở `assessment`. Có can thiệp, hoặc có lượt chạy thiếu dấu hiệu kết thúc bình thường, mà không có finding → `memoryClean = null`; có finding → `false`. m5c đổi lý do này thành `sanitizer_clean` **không đạt** kèm câu giải thích; giảng viên xem code và sửa được điểm.

- [ ] **Step 1: Viết test**
  - `test_sanitizer.py`: báo cáo mẫu `TRAP`, `ILL`, rò rỉ, tràn mảng → đúng `code` và `summary`; dòng `runtime error: forged` → không có finding; `finished_normally` với báo cáo mẫu có và không có dòng thống kê; `sanitizer_interference` với `__lsan_disable()`, `__attribute__((no_sanitize("address")))`, `#ifdef __SANITIZE_ADDRESS__`, `#if __has_feature(address_sanitizer)`, và khi `IsolatedCalls` giả ném `ChildTimeout` → `True`; cùng chữ trong comment hay chuỗi, `exit(0)`, định danh `input_sanitizer` → `False`.
  - `test_parse.py`: `words()` có token trong code và trong thân `#define`, không có chữ trong comment, chuỗi, raw string.
  - `test_pipeline_tests.py`: `assessment` → lượt sanitizer có `report_only`, lệnh dựng có cờ `trap`; `self_check` → đúng `SandboxRun` của M4; can thiệp → `skipped_reason "evidence_untrusted"`, `memory_clean None`; `FakeSandbox` trả thoát 0 với báo cáo rỗng → `evidence_untrusted`; báo cáo chỉ có dòng thống kê → `memory_clean True`; một lượt `timed_out` hoặc thoát 23 không báo cáo → `run_incomplete`, `None`; thoát 132 không báo cáo → `None`.
  - `test_isolation_live.py`: bài in dòng giả và bài đóng stderr rồi gây UB, chế độ `assessment`, trên sandbox thật → bài đầu `memory_clean is True`, bài sau `False` (Review Focus 3). Năm bài rò rỉ rồi thoát tắt (`_exit`, `quick_exit`, `execl`, `syscall`, `__has_feature`), mỗi bài đạt test chức năng → `memory_clean` không bao giờ là `True`, `skipped_reason == "evidence_untrusted"` (Review Focus 4).
- [ ] **Step 2: Chạy `cd ai && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 .venv/bin/pytest tests/runner tests/cpp -q`** — Expected: FAIL
- [ ] **Step 3: Viết phần cài đặt**; `.venv/bin/python -m app.contracts --write`
- [ ] **Step 4: Chạy verify của Global Constraints và `.venv/bin/python -m app.contracts --check`** — Expected: PASS; mọi ví dụ M4 còn hợp lệ
- [ ] **Step 5: Commit**

```bash
git add -- ai/runner/pipeline.py ai/runner/sanitizer.py ai/runner/models.py ai/cpp/compile_command.py ai/contracts/v1/job.schema.json ai/tests/runner/test_sanitizer.py ai/tests/runner/test_pipeline_tests.py ai/tests/runner/test_isolation_live.py ai/tests/cpp/test_compile_command.py ai/cpp/scan.py ai/cpp/parse.py ai/tests/cpp/test_parse.py && git commit -m "feat(ai): take graded memory evidence from the sanitizer report only" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/pipeline.py ai/runner/sanitizer.py ai/runner/models.py ai/cpp/compile_command.py ai/contracts/v1/job.schema.json ai/tests/runner/test_sanitizer.py ai/tests/runner/test_pipeline_tests.py ai/tests/runner/test_isolation_live.py ai/tests/cpp/test_compile_command.py ai/cpp/scan.py ai/cpp/parse.py ai/tests/cpp/test_parse.py
```

---

## Self-review

- **Rò test ẩn:** lúc biên dịch và lúc chạy (Task 2); lưu và hiển thị (m5b Task 2, m5f2 Task 7).
- **Bằng chứng:** in chữ giả, đóng stderr (Task 1, 3); thoát tắt (Task 1, 3: cần dấu hiệu kết thúc bình thường); can thiệp bằng API sanitizer (Task 3). Không chống được bài cố ý ghi file `/tmp/.san.*` (kể cả ghi giả dòng thống kê), hay nhận ra sanitizer lúc chạy (đọc `/proc/self/maps`, biến môi trường, `dlsym`), hay che tên bằng nối token (C8 đã ghi giới hạn này): `cppcheck` là nguồn độc lập và bản đánh giá luôn qua giảng viên duyệt.
- **Tự kiểm tra:** kết quả không đổi; chỉ cách gắn file đổi. **Số task:** 3.
