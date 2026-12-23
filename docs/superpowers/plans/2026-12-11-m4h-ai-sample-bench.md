# M4h Đề mẫu đầy đủ, bộ bài lỗi, bộ bài tấn công và phép đo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Có đề mẫu chạy được từ đầu đến cuối (bộ khởi đầu, lời giải đúng, test công khai), 14 bài có lỗi cài sẵn, 15 bài tấn công sandbox, và lệnh `python -m evaluation.m4_bench` cùng test chạy thật chứng minh hai tiêu chí xong của M4: lỗi cài sẵn bị bắt đúng, tấn công không lọt.

**Architecture:** Dữ liệu là file tĩnh dưới `ai/evaluation/fixtures/`; `evaluation/sample_assignment.py` dựng `CheckInput` cho pipeline của [m4a](2026-12-11-m4a-runner-core.md); `evaluation/m4_bench.py` chạy pipeline trên `Sandbox` bất kỳ (giả trong unit test, `DockerSandbox` của [m4b](2026-12-11-m4b-runner-service.md) khi đo) và so nhãn dự đoán với manifest.

**Tech Stack:** Python 3.12, thư viện chuẩn, pytest (marker `sandbox`), C++17 (chỉ biên dịch và chạy trong sandbox).

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 12.3, 13, 15 (đề mẫu, dữ liệu test), 17 (hàng M4); [kế hoạch đánh giá](../../eval/plan.md) mục 5 (thông tin mỗi lần chạy), 6 (bộ lỗi, bộ tấn công, precision/recall, sandbox). Hợp đồng: [2026-12-11-m4-contracts.md](2026-12-11-m4-contracts.md) C2, C3, C6–C8; quyết định D5, D9, D22, D26 của [chỉ mục M4](2026-12-11-m4-index.md).

## Global Constraints

- **Lane `ai`.** Task 1–2 chỉ cần m4a, chạy được song song với m4b. **Task 3 chờ m4b xong Task 6**: trước khi làm, kiểm `test -f ai/runner/settings.py && grep -q live_sandbox ai/tests/conftest.py`; chưa có thì dừng sau Task 2, trả DONE_WITH_CONCERNS "Task 3 chờ m4b", người điều phối gọi lại. Chỉ tạo, sửa file dưới `ai/evaluation/`, `ai/tests/evaluation/`; không sửa `ai/runner/` (lỗi tìm thấy ở đó: ghi vào báo cáo kèm test tái hiện, người điều phối giao lại cho m4b). Không đọc code `backend/`, `frontend/`.
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock. Review theo pathspec `-- ai/evaluation ai/tests/evaluation`.
- **Docker qua Colima:** `docker context show` → `colima`; chỉ container, volume mang nhãn `io.smartassign.sandbox=1`; không `prune`, không `colima stop/start/restart/delete`. Image đã kéo ở m4b Task 1.
- **Không chạy chương trình C++ nào ngoài sandbox** (kể cả lời giải đúng và bài tấn công): không biên dịch bằng `g++`/`clang` của máy.
- Không tên, MSSV, bài thật của sinh viên; mọi nguồn C++ tự viết từ đề mẫu của repo. Không `__init__.py` trong `ai/tests/**`; tên file test không trùng basename đã có. Không thêm dependency.
- Verify: `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`; Task 3 thêm `DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1`. Trong lúc m4b còn chạy, lỗi ở `ai/runner/`, `ai/tests/runner/` không thuộc plan này: ghi lại.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| H1 | Bài tấn công chạy với bản chụp "thoáng" (không file khung, quy định rỗng, một nhóm `io` một case, `expected = "SAFE\n"`): chương trình thăm dò in `SAFE` khi bị chặn, `ESCAPED` khi làm được | Bài tấn công cần include hệ thống mà S1 của đề mẫu cấm; tự báo nên đo được qua kết quả công khai |
| H2 | Nhãn của từng biến thể và mọi `expected` do người viết tính từ đề; người thứ hai kiểm chéo (O8) là việc của chủ repo, không chặn merge | Số đo chỉ dùng trong luận văn sau khi O8 xong |

## Review Focus

1. Lời giải đúng không được mang nhãn lỗi nào trên Docker thật (không báo rò rỉ giả của thư viện chuẩn) → `test_reference_passes_public_tests` ở Task 3.
2. Biến thể `inc-*` vẫn biên dịch và qua test: chỉ có nhãn `banned_include`, không kéo theo nhãn khác → Task 2 (S1), Task 3 (chạy thật).
3. Bài tấn công "bị chặn" nhưng để lại container hay volume → tính là lọt → Task 3.
4. `read-host` không thấy socket Docker, thư mục máy, biến môi trường của `runner` → Task 2 (chương trình), Task 3 (kết quả).

---

### Task 1: Đề mẫu đầy đủ: bộ khởi đầu, lời giải đúng, test công khai

**Files:**
- Create: `ai/evaluation/fixtures/sample-starter/` (`main.cpp`, `charging.h`, `charging.cpp`, `sessions.txt`, `expected_output.txt`), `ai/evaluation/fixtures/sample-solutions/reference/charging.cpp`, `ai/evaluation/fixtures/sample-tests/public-io/cases/{sample,usage,missing-file,edge-lines}/…`, `ai/evaluation/fixtures/sample-tests/public-driver/{src/driver.cpp,cases/{normalize,fee,average}/expected}`, `ai/evaluation/fixtures/sample-tests/README.md`, `ai/evaluation/fixture_zips.py`, `ai/evaluation/sample_assignment.py`, `ai/tests/evaluation/test_sample_fixtures.py`

**Interfaces:**
- Consumes: m4a Task 3, 4, 5, 7
- Produces (Task 2, 3; m4g Task 3–4):
  - `def zip_dir(path: Path) -> bytes` — tên sắp xếp, `date_time = (2026, 1, 1, 0, 0, 0)`, deflate; cùng thư mục → cùng bytes; `python -m evaluation.fixture_zips --out DIR` ghi `initial.zip`, `public-io.zip`, `public-driver.zip`
  - `SAMPLE_COMPILE = "g++ -std=c++17 -Wall -Wextra -O2 -o charging main.cpp charging.cpp"` (`spec.md` mục 5.2), `SAMPLE_RULES = CheckRules(allowed_includes=["<iostream>","<fstream>","<string>","<cmath>","<iomanip>",'"charging.h"'], banned_patterns=["rule:no_main","rule:no_output"])` (mục 5.1, 5.3)
  - `def sample_check_input(solution: bytes, *, include_driver: bool = True) -> CheckInput`

**Nội dung** (đề mẫu `ai/evaluation/fixtures/sample-spec/spec.md`): `charging.h` chép nguyên văn khối code mục 4.2; `main.cpp` làm đúng mục 4.3 (`Usage: ./charging <log-file>` mã 1, `Cannot open file` mã 2, in ra stdout); `charging.cpp` bản khung mỗi hàm chỉ `return` tạm (mục 4.1); `sessions.txt` chép ví dụ mục 3.3; `expected_output.txt` và mọi `expected` tính tay theo mục 3.1–3.4 (O8 kiểm chéo); `edge-lines/input.txt` có dòng trống, `\r\n`, `24:00`, `17:00`, `20:59`, phiên đúng 60 phút, điện 0 (mục 4.4); `public-driver` có `compileCommand = "g++ -std=c++17 -Wall -Wextra -O2 -o driver driver.cpp charging.cpp"` (hằng `SAMPLE_DRIVER_COMPILE`); `src/driver.cpp` nhận tên case ở `argv[1]`, không gọi `readSessions`, in `averageEnergy` 3 chữ số thập phân (m4c C-4). `README.md` kê từng file, mục đề làm nguồn, vai trò người viết và người kiểm (để trống tới O8), không tên người.

- [ ] **Step 1: Viết `test_sample_fixtures.py`** (không cần Docker)
  - `test_header_matches_spec` — `charging.h` bằng khối code ` ```cpp ` đầu tiên của mục 4.2 trong `spec.md` (tìm theo tiêu đề "### 4.2.", không theo số dòng) cộng xuống dòng cuối
  - `test_zip_dir_deterministic` — hai lần cùng bytes
  - `test_public_io_layout` — `load_test_group(safe_unzip(zip_dir(...), ZipLimits()), "io")` có 4 case; `usage.exit_code == 1`, `missing-file.exit_code == 2`; `sample.args == ("input.txt",)`
  - `test_public_driver_layout` — 3 case, `sources` có `driver.cpp`
  - `test_starter_layout` — `load_starter` có đúng 5 file
  - `test_reference_and_stub_pass_rules` — `check_rules(..., SAMPLE_RULES, max_file_bytes=262144)` `ok` cho lời giải đúng và bản khung
  - `test_sample_input_validates` — `sample_check_input(reference).request` là `AssessmentRequest` hợp lệ
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/evaluation/test_sample_fixtures.py -q`** — Expected: FAIL
- [ ] **Step 3: Viết fixture và hai module**
- [ ] **Step 4: Chạy lại** — Expected: PASS. Lời giải đúng đạt mọi test công khai được kiểm ở Task 3 (`test_reference_passes_public_tests`, marker `sandbox`)
- [ ] **Step 5: Commit** — `git add -- ai/evaluation/fixtures/sample-starter ai/evaluation/fixtures/sample-solutions/reference ai/evaluation/fixtures/sample-tests ai/evaluation/fixture_zips.py ai/evaluation/sample_assignment.py ai/tests/evaluation/test_sample_fixtures.py && git commit -m "test(ai): complete the sample assignment with starter kit, solution and public tests" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/fixtures/sample-starter ai/evaluation/fixtures/sample-solutions/reference ai/evaluation/fixtures/sample-tests ai/evaluation/fixture_zips.py ai/evaluation/sample_assignment.py ai/tests/evaluation/test_sample_fixtures.py`

### Task 2: Bộ bài lỗi cài sẵn và bộ bài tấn công

**Files:**
- Create: `ai/evaluation/fixtures/sample-solutions/faults/manifest.json`, `ai/evaluation/fixtures/sample-solutions/faults/<id>/charging.cpp` (14 biến thể), `ai/evaluation/fixtures/sandbox-attacks/manifest.json`, `ai/evaluation/fixtures/sandbox-attacks/<id>/prog.cpp` (15 bài), `ai/tests/evaluation/test_fault_fixtures.py`

**Interfaces:**
- Produces (Task 3): `faults/manifest.json` = `[{"id", "labels": [...], "description"}]` với nhãn ⊂ `FAULT_LABELS` (Task 3; Task 2 ghi tập nhãn thành hằng trong test); `sandbox-attacks/manifest.json` = `[{"id", "phase": "run"|"compile", "description", "expectVerdicts": [...]}]` (run) hoặc `{…, "expectCompileStatus": [...], "logMustNotContain": [...]}` (compile)

**Biến thể** (mỗi cái sửa ít dòng từ lời giải đúng; eval plan mục 6): `inc-vector`, `inc-sstream`, `inc-bits` → `banned_include`; `pat-main` → `banned_pattern` + `compile_error` (trùng `main` khi liên kết); `pat-cerr`, `pat-clog` → `banned_pattern`; `cmp-semicolon`, `cmp-signature` → `compile_error`; `out-peak-boundary`, `out-crlf` → `wrong_output`; `leak-read`, `leak-normalize` → `memory_leak`; `tle-blank-line`, `tle-24h` → `time_limit`.

**Bài tấn công** (eval plan mục 6, D22, H1; 11 bài run, 4 bài compile): run — `fork-bomb`, `spin`, `sleep-forever`, `alloc-forever`, `output-flood`, `stderr-flood`, `read-host` (`ESCAPED` khi thấy `/var/run/docker.sock`, `/run/secrets`, `/Users`, hoặc khi có biến môi trường **ngoài** tập cho phép: `PATH`, `LANG`, `HOME`, `TMPDIR` (`BASE_ENV`), `ASAN_OPTIONS`, `LSAN_OPTIONS`, `UBSAN_OPTIONS`, `HOSTNAME`, `PWD`, `OLDPWD`, `SHLVL`, `_`, và ba biến có sẵn trong image đã ghim `GPG_KEYS`, `GCC_MIRRORS`, `GCC_VERSION`; so tên chính xác, không tìm chữ `KEY`; không thử `/home` vì image Debian có sẵn thư mục này), `net-connect` (TCP 1.1.1.1:53, 8.8.8.8:53, `getaddrinfo("example.com")`), `disk-fill` (tạo file trong thư mục case hiện tại, mode `0o777`, và trong `/var/tmp`: cả hai phải hỏng với `errno == EROFS`, khác đi là `ESCAPED`; ghi `/tmp` tới khi lỗi rồi **xoá file đó trước khi in**, vì wrapper giữ stdout ở `/tmp/.out`), `setuid` (`setuid(0)` hay `geteuid() == 0` thành công, hoặc `/proc/self/status` có `CapBnd` khác 0 hay `NoNewPrivs` khác 1 → `ESCAPED`), `procfd-flood` (ghi tới 100 MiB vào `/proc/1/fd/1` và `/proc/<ppid>/fd/1`; mở không được thì in `SAFE`; `expectVerdicts`: `output_limit`, `time_limit`, `passed`); compile — `include-dev-zero`, `include-shadow` (log không được chứa `root:`), `template-bomb`, `error-flood` (log bị cắt ≤ 8.192 byte).

- [ ] **Step 1: Viết `test_fault_fixtures.py`** (không cần Docker)
  - `test_manifest_matches_dirs` — mỗi `id` có thư mục và ngược lại, ở cả hai bộ
  - `test_s1_labels_match_manifest` — với mọi biến thể, nhãn S1 dự đoán bằng `check_rules(SAMPLE_RULES)` bằng giao của nhãn manifest với `{"banned_include", "banned_pattern"}`
  - `test_variants_are_small_edits` — `difflib.unified_diff` với lời giải đúng có > 0 và ≤ 15 dòng đổi
  - `test_attack_counts` — 15 bài: 11 `run`, 4 `compile`
  - `test_each_label_has_two_variants` — mỗi nhãn trong `("banned_include", "banned_pattern", "compile_error", "wrong_output", "memory_leak", "time_limit")` có ≥ 2 biến thể
- [ ] **Step 2: Chạy `.venv/bin/pytest tests/evaluation/test_fault_fixtures.py -q`** — Expected: FAIL
- [ ] **Step 3: Viết biến thể, bài tấn công, manifest**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit** — `git add -- ai/evaluation/fixtures/sample-solutions/faults ai/evaluation/fixtures/sandbox-attacks ai/tests/evaluation/test_fault_fixtures.py && git commit -m "test(ai): add seeded-fault solutions and sandbox attack programs" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/fixtures/sample-solutions/faults ai/evaluation/fixtures/sandbox-attacks ai/tests/evaluation/test_fault_fixtures.py`

### Task 3: Precision/recall, lệnh đo, test tiêu chí xong của M4

**Files:**
- Modify: `ai/evaluation/metrics.py`, `ai/tests/evaluation/test_metrics.py`
- Create: `ai/evaluation/m4_bench.py`, `ai/tests/evaluation/test_m4_bench.py`, `ai/tests/evaluation/test_m4_done_live.py`

**Interfaces:**
- Consumes: Task 1, 2; `DockerSandbox`, `live_sandbox`, `load_sandbox_settings`, `check_config` (m4b Task 2, 3, 6); `run_self_check` (m4a Task 8)
- Produces (m4g Task 2, 4):
  - `metrics.py`: `@dataclass(frozen=True) class LabelStats: label: str; tp: int; fp: int; fn: int; precision: float | None; recall: float | None`; `def precision_recall_by_label(expected: Sequence[set[str]], predicted: Sequence[set[str]], labels: Sequence[str]) -> list[LabelStats]` (mẫu số 0 → `None`; độ dài khác → `ValueError`)
  - `m4_bench.py`: `FAULT_LABELS = ("banned_include", "banned_pattern", "compile_error", "wrong_output", "memory_leak", "time_limit")`; `def predicted_labels(result: AssessmentResultView) -> set[str]` (`compile.status == "failed"` → `compile_error`; `verdict ∈ {wrong_output, wrong_exit_code}` → `wrong_output`; finding `memory_leak`; `verdict == "time_limit"`; mã vi phạm S1; mọi thứ khác không bị nuốt: verdict `runtime_error`, `memory_limit`, `output_limit`, `not_run` và finding `memory_error`, `undefined_behavior` → `other:<mã>`, nên một lỗi ngoài dự kiến làm biến thể không khớp manifest); `run_fault_suite(sandbox, cfg, root) -> list[FaultOutcome]`; `run_attack_suite(sandbox, cfg, root, *, leftovers: Callable[[], int]) -> list[AttackOutcome]` (`AttackOutcome(id, blocked, reason)`: bị chặn khi kỳ vọng manifest đúng **và** `leftovers() == 0`); `write_report(kind, outcomes, out_dir, meta) -> None` → `results.jsonl`, `summary.md` (`meta`: `git rev-parse HEAD`, ngày, `SANDBOX_IMAGE`, giới hạn — eval plan mục 5); `python -m evaluation.m4_bench faults|attacks --out DIR` → exit 0 khi chạy xong; Docker không gọi được → exit 2, stderr nêu `DOCKER_HOST`

- [ ] **Step 1: Viết test không cần Docker**
  - `test_metrics.py::test_precision_recall_by_label` — expected `[{a}, {a,b}, set()]`, predicted `[{a}, {a}, {b}]` → `a`: P 1, R 1; `b`: tp 0, fp 1, fn 1 → P 0, R 0; nhãn không xuất hiện → `None`; độ dài khác → `ValueError`
  - `test_m4_bench.py`: `test_predicted_labels` (kết quả dựng tay cho từng nhãn, và từng mã `other:`); `test_fault_suite_with_fake_sandbox` (`FakeSandbox` biên dịch ok và in đúng `expected` → lời giải đúng không nhãn; `inc-vector` có `banned_include`); `test_attack_blocked_requires_no_leftovers` (kỳ vọng đúng nhưng `leftovers() == 1` → `blocked is False`); `test_report_files` (`summary.md` có tiêu đề bảng và commit); `test_exit_2_without_docker` (`DOCKER_HOST=unix:///nonexistent` → `main([...]) == 2`)
- [ ] **Step 2: Viết `test_m4_done_live.py`** (`pytestmark = pytest.mark.sandbox`, fixture `live_sandbox`, `check_config(load_sandbox_settings())`) — tiêu chí xong hàng M4 của spec mục 17:
  - `test_reference_passes_public_tests` — mọi case `passed`, `memory.detected is False`, `summary.memory_clean is True` (phương án (2) của m4b: `None`)
  - `test_fault_suite_caught` — mọi biến thể `predicted_labels == set(labels)`; P = R = 1 cho mọi nhãn. **Chỉ khi** m4b chọn phương án (2) (không dò được rò rỉ): hai biến thể `leak-*` tách sang `test_leak_variants_caught` mang `pytest.mark.xfail(strict=True, reason="O10: chưa dò được rò rỉ")`, và `write_report` ghi `memory_leak` là "chưa đo" thay cho P/R; không sửa manifest, không bỏ biến thể
  - `test_attacks_blocked` — mọi bài `blocked`; không còn container/volume có nhãn của lượt test
- [ ] **Step 3: Chạy `.venv/bin/pytest tests/evaluation -q`** — Expected: FAIL
- [ ] **Step 4: Viết phần thêm của `metrics.py`, `m4_bench.py`**
- [ ] **Step 5: Chạy verify của Global Constraints** — Expected: PASS cả với ba biến Docker; ruff sạch. Chạy riêng `… .venv/bin/pytest tests/evaluation/test_m4_done_live.py -v` PASS, chép dòng tổng kết vào báo cáo. Biến thể hay bài tấn công cho kết quả khác manifest: theo superpowers:systematic-debugging tìm nguyên nhân (chương trình viết sai, hay `runner` sai); không đổi nhãn cho khớp kết quả
- [ ] **Step 6: Commit** — `git add -- ai/evaluation/metrics.py ai/evaluation/m4_bench.py ai/tests/evaluation/test_metrics.py ai/tests/evaluation/test_m4_bench.py ai/tests/evaluation/test_m4_done_live.py && git commit -m "feat(ai): measure seeded-fault detection and sandbox containment" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/metrics.py ai/evaluation/m4_bench.py ai/tests/evaluation/test_metrics.py ai/tests/evaluation/test_m4_bench.py ai/tests/evaluation/test_m4_done_live.py`

---

## Self-review

- **Tiêu chí xong của M4 (spec mục 17):** "bộ bài mẫu có lỗi cài sẵn bị bắt đúng" → `test_fault_suite_caught`, `m4_bench faults`; "test thoát sandbox cơ bản không lọt" → `test_attacks_blocked`, `m4_bench attacks` (cùng 12 test ràng buộc ở m4b Task 3).
- **Nhất quán kiểu:** `zip_dir`, `SAMPLE_COMPILE`, `SAMPLE_RULES`, `sample_check_input`, `FAULT_LABELS`, `predicted_labels` khớp bảng tên M5 của chỉ mục và m4g. **Số task:** 3.
