# M6k AI: chấm cả thư mục bài trên máy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Một lệnh chấm mọi bài trong một thư mục bằng đúng pipeline đánh giá của M5 (test, phân tích tĩnh, nhận xét LLM tuỳ chọn), không cần `ai-api`, MongoDB hay NestJS, dừng giữa chừng thì chạy lại chấm nốt. M6a đọc kết quả của lệnh này để tính số liệu giai đoạn 2.

**Architecture:** M5 D49 giao việc này cho M6. `ai/evaluation/assessment_config.py` đọc một file JSON cục bộ thành request đánh giá và các nhóm test trên đĩa. `ai/evaluation/assessment_runner.py` duyệt thư mục, gọi `run_assessment_checks` (M5b) rồi bước nhận xét và `build_final_result` (M5c, M5d), ghi mỗi bài một dòng JSONL. Hai file chỉ nối các hàm có sẵn, không chứa luật chấm.

**Tech Stack:** Python 3.12, pydantic v2, pytest. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 11.1, 11.2, 11.4; [kế hoạch đánh giá](../../eval/plan.md) mục 5, 6; [chỉ mục M6](2026-12-11-m6-index.md) P29; [hợp đồng M6](2026-12-11-m6-contracts.md) C10; [Step 0](2026-12-11-m6-step0.md) N9, N14–N16; chỉ mục M5 D49.

## Global Constraints

- **Lane `ai`.** Chỉ sửa trong `ai/`. Plan `ai` đầu tiên: M6f Task 1 → m6k → M6a → M6b → m6h, một người làm lần lượt. Worktree mới chưa có `ai/.venv`: cài theo Step 0 mục D trước Task 1.
- **Review theo lane:** gói review bằng `git log --oneline BASE..HEAD -- ai/`, `git diff --stat BASE..HEAD -- ai/`, `git diff -U10 BASE..HEAD -- ai/`; trước khi báo xong chạy `git status --porcelain -- ai/`.
- **Commit** đúng một lệnh ở bước Commit của từng task; đường dẫn có `(` hoặc `[` để trong nháy; không `git add -A`/`.`, không `git stash`/`reset`, không push, không đổi nhánh. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần, không xoá lock.
- **Dữ liệu:** không in giá trị `env.txt`, `.env*`; không tên, mã số, bài làm thật của sinh viên; id giả 24 hex, email `@example.invalid`. Không gọi nhà cung cấp LLM thật. Lane không chạy lệnh docker nào ngoài `docker compose -f deploy/compose.dev.yml ps mongo` (phải báo `healthy`).
- Văn bản tiếng Việt, định danh tiếng Anh. Số dòng dẫn trong plan là số đọc ngày 2026-12-24 để dễ tìm; tìm lại bằng tên hàm.
- **Verify lane:** `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`
- Test không cần Docker: hai sandbox là `FakeSandbox(handler)` của `ai/runner/sandbox.py`, truyền thẳng vào `main(argv, sandbox=…, static_sandbox=…)`. Không thêm cờ dòng lệnh hay biến môi trường bật sandbox giả (M5 D30).

## Quyết định

| # | Quyết định | Lý do |
|---|---|---|
| K1 | Nhãn thư mục khớp `^[A-Za-z0-9_-]{1,64}$` (`LABEL_PATTERN`); sai → một dòng `status: "failed", error: "invalid_label"`, chạy tiếp | Nhãn đi vào JSONL và tên file; một thư mục lạ không làm hỏng cả lượt |
| K2 | Dòng đã có `status: "succeeded"` thì bỏ qua; dòng `failed` chạy lại và thay dòng cũ | Lượt có LLM tốn hạn mức |
| K3 | `run.json` có `configSha256`; chạy lại vào cùng `--out-dir` với config, `--review` hoặc commit khác → thoát 2 | Không trộn hai điều kiện đo trong một bảng (cách `_started_meta` của `ai/evaluation/a2_runner.py`) |
| K4 | `--review` mặc định `off` | Không vô tình tốn hạn mức |
| K5 | `--review real` mà thiếu key → thoát 2, nêu **tên** biến | Không để cả lượt ra `skipped` |
| K6 | Lệnh không cần Mongo hay token: `RunnerSettings` dựng từ `load_sandbox_settings()` và `load_static_settings()` với hai field Mongo điền `"-"`; cấu hình LLM bằng `load_settings({**os.environ, **unused, "LLM_PROVIDER": "fake" hoặc "real"})` với `unused = {"AI_SERVICE_TOKEN": "-" * 32, "MONGODB_URI": "-", "MONGODB_DB": "-"}` | `load_runner_settings` và `load_settings` đòi ba biến đó (`ai/runner/settings.py`, `ai/app/settings.py`); khuôn có sẵn: `_settings` của `ai/evaluation/code_guard_eval.py` |
| K7 | `--review real` từ chối cây làm việc có thay đổi chưa commit (thoát 2). `run.json` ghi `dirty`, `promptVersion`; model **đã trả lời** đọc từ `review.model` của từng dòng, không từ cấu hình. `dirty` đúng khi `commit_label(<thư mục ai/>)` **không** phải chuỗi 40 ký tự hex: cây có thay đổi hay không đọc được git thì hàm trả chuỗi khác (`ai/evaluation/m4_bench.py:422`) | Hai cây khác nhau chưa commit không phân biệt được; spec mục 15 và kế hoạch đánh giá mục 8 cần model thật |
| K8 | Lệnh **không** có bộ dò danh tính: `redactedLines` luôn rỗng, vì bộ dò nằm ở NestJS (`backend/src/modules/assessment/pii-lines.ts`). `--review real` in ra stderr trước lời gọi đầu tiên: "Lệnh này không che tên, mã số sinh viên: chỉ dùng với bài do nhóm viết, không có danh tính" | Bài gửi thẳng tới nhà cung cấp LLM; runbook M6g T5 nhắc lại câu này |
| K9 | `ping()` cả hai sandbox trước bài đầu tiên; hỏng → thoát 3, nêu lệnh `docker pull` hoặc `docker build` cần chạy | Thiếu image tĩnh thì `_cppcheck` không báo lỗi mà ghi `tool_error`/`image_missing` (`ai/runner/static_stage.py`): cả lượt mất cppcheck mà vẫn `succeeded` |

## Review Focus

1. Lượt có LLM bị `failed` giữa chừng phải giữ `review.status` trong kết quả, không ghi thành mức 0. Test `test_failed_review_is_kept_as_failed` (Task 2).
2. Dừng bằng Ctrl-C khi đang ghi → dòng JSON cụt cuối file; lần sau bỏ dòng cụt và chấm lại bài đó. Test `test_truncated_last_line_is_retried` (Task 2).
3. Thư mục bài thiếu file nộp hoặc có file ngoài `submitFiles` → dòng `missing_file`; file lạ bị bỏ qua. Test `test_missing_file_is_reported` (Task 2).
4. Nhóm test trong config trỏ ra ngoài thư mục fixture (`../`) → `ConfigError`. Test `test_group_path_must_stay_inside` (Task 1).
5. Docker tắt hoặc thiếu một trong hai image → dừng ngay, thoát 3, không ghi 24 dòng `failed` hay 24 dòng không có cppcheck. Test `test_sandbox_down_stops_the_run`, `test_missing_static_image_stops_the_run` (Task 2).
6. Máy không có `MONGODB_URI`, `AI_SERVICE_TOKEN` → `off` và `fake` vẫn chạy; `real` thiếu key thì lỗi nêu key LLM, không nêu biến Mongo. Test `test_fake_review_fills_levels`, `test_real_review_without_keys_exits_2` (Task 2).

---

### Task 1: Config cục bộ

**Files:**
- Create: `ai/evaluation/assessment_config.py`, `ai/evaluation/fixtures/sample-spec/assessment/config.json`, `ai/tests/evaluation/test_assessment_config.py`

**Interfaces:**
- Consumes: `AssessmentRequest`, `CriterionSnapshot`, `OutcomeSnapshot`, `check_assessment_request`, `AssessmentContractError` của M5 (`ai/runner/models.py`; mã nhóm test hay chuẩn đầu ra lạ đã có hàm kiểm, bọc lỗi của nó thành `ConfigError`), `CheckInput` (`ai/runner/pipeline.py`), `load_test_group`, `safe_unzip`, `zip_limits` (`ai/runner/`), `zip_dir`, `FIXTURES_DIR` (`ai/evaluation/fixture_zips.py`), `sample_check_input`, `SAMPLE_COMPILE`, `SAMPLE_DRIVER_COMPILE`, `SAMPLE_RULES` (`ai/evaluation/sample_assignment.py`).
- Produces:
  - `class ConfigError(ValueError)`
  - `@dataclass(frozen=True) class LocalAssessmentConfig { sha256: str; submit_files: tuple[str, ...]; criteria: tuple[CriterionSnapshot, ...]; outcomes: tuple[OutcomeSnapshot, ...]; outcome_threshold: float; compile_command: str; rules; starter_dir: Path; groups: tuple[LocalGroup, ...] }`, `LocalGroup(id, name, visibility, kind, compare, compile_command: str, directory: Path)`. `TestGroupSnapshot.compile_command` là field bắt buộc (`ai/runner/models.py`), và nhóm `driver` biên dịch bằng lệnh khác nhóm `io`. `id` trong file config là tên ngắn (`public-io`); `load_local_config` đổi nó, cả trong `config.groups` của tiêu chí `tests`, thành id giả 24 hex tất định
  - `load_local_config(path: Path) -> LocalAssessmentConfig`; đường dẫn tương đối tính từ thư mục chứa file config, phải nằm trong `ai/evaluation/fixtures/` hoặc trong thư mục chứa config
  - `LocalAssessmentConfig.check_input(files: Mapping[str, bytes], *, label: str, review_allowed: bool) -> CheckInput` — `mode = "assessment"`, `studentRef` = `sha256(label)` cắt 32 hex, id giả 24 hex tất định theo nhãn
  - `config.json`: `compileCommand` = `SAMPLE_COMPILE`, `submitFiles ["charging.cpp"]`, `rules` = `SAMPLE_RULES`, ba nhóm `sample-tests/public-io` (public, `io`, `SAMPLE_COMPILE`), `sample-tests/public-driver` (public, `driver`, `SAMPLE_DRIVER_COMPILE`), `sample-tests/hidden-io` (hidden, `io`, `SAMPLE_COMPILE`); tiêu chí `T1` (`tests`, trọng số 2, cả ba nhóm, `CĐR2`, `CĐR3`), `S1` (`static`, `cppcheck_no_errors`, `max_cyclomatic` 10, `CĐR1`), `R1` "Phân rã hàm" (`CĐR1`), `R2` "Đặt tên và trình bày" (`CĐR1`), `R3` "Xử lý dữ liệu biên" (`CĐR3`), mỗi tiêu chí `review` bốn mức (`R1` chép bốn mức của `ai/contracts/v1/examples/assessment-request-assessment-mode.json`); mọi `threshold` 0,5; `outcomeThreshold 0.6`; mô tả `CĐR1`–`CĐR3` chép từ mục 1 của `sample-spec/spec.md`. File không có `specSections`: nó không thuộc request đánh giá; seed demo tự gửi (M6g T1)

- [ ] **Step 1: Viết test**: `test_sample_config_loads` — 5 tiêu chí theo thứ tự `T1,S1,R1,R2,R3`, 3 nhóm, mọi mã trong `outcomeCodes` có trong `outcomes`; `test_check_input_is_a_valid_m5_request` — `AssessmentRequest.model_validate(inp.request.model_dump(by_alias=True))` không lỗi và hai lần gọi cùng nhãn cho cùng id; `test_group_path_must_stay_inside` — `"../../../etc"` → `ConfigError`; `test_each_group_keeps_its_compile_command` — nhóm `driver` có `SAMPLE_DRIVER_COMPILE`; `test_unknown_outcome_code_is_rejected`, `test_unknown_group_is_rejected` → `ConfigError` nêu mã; `test_sha256_changes_with_content`.
- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/test_assessment_config.py -v` → FAIL (chưa có module).
- [ ] **Step 3: Viết** module và `config.json`.
- [ ] **Step 4: Chạy lại** → PASS.
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/assessment_config.py ai/evaluation/fixtures/sample-spec/assessment/config.json ai/tests/evaluation/test_assessment_config.py && git commit -m "feat(ai): describe a local assessment run in one config file" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/assessment_config.py ai/evaluation/fixtures/sample-spec/assessment/config.json ai/tests/evaluation/test_assessment_config.py`

### Task 2: Lệnh chấm thư mục

**Files:**
- Create: `ai/evaluation/assessment_runner.py`, `ai/tests/assessment_fakes.py`, `ai/tests/evaluation/test_assessment_runner.py`

**Interfaces:**
- Consumes: Task 1; `run_assessment_checks(inp, sandbox, static_sandbox, settings, progress, beat)` (`ai/runner/static_stage.py`, m5b T5); `score_deterministic`, `review_targets`, `build_evidence_lines`, `skip_reason`, `skipped_review`, `build_final_result(req, result, review)`, `ReviewInput`, `ReviewOutcome` (`ai/pipelines/assessment/`, m5c); `LlmReviewStep`, `build_llm_clients(settings).review` (m5d). Cách nối các hàm này lấy đúng `_review` và `_review_input` của `ai/jobs/assessment_ai.py`; gọi `skip_reason(req, llm_enabled=True, has_step=…, targets=…)` để `ASSESSMENT_LLM_ENABLED=false` còn sót trong shell không làm cả lượt ra `skipped`; `ReviewInput.request_id` là nhãn; `DockerSandbox.from_env`, `load_sandbox_settings`, `load_static_settings`, `RunnerSettings` (`ai/runner/`); `load_settings` (`ai/app/settings.py`, K6); `commit_label` (`ai/evaluation/m4_bench.py`); `ASSESSMENT_REVIEW_PROMPT_ID` (`ai/pipelines/review/prompt.py`, hiện là `assessment_review/v1`). Khoá LLM: route chính là Gemini, dự phòng là Groq (`Settings.review_model_*`), nên `real` cần cả `GEMINI_API_KEY` và `GROQ_API_KEY`.
- Produces:
  - `LABEL_PATTERN: re.Pattern[str]`
  - `main(argv: list[str] | None = None, *, sandbox: Sandbox | None = None, static_sandbox: Sandbox | None = None) -> int`; lệnh `python -m evaluation.assessment_runner run --config PATH --submissions DIR --out-dir DIR [--review off|fake|real]`
  - `STATUS_OK = "succeeded"`, `STATUS_FAILED = "failed"`; `result_row(label, *, result: OutcomeResultView | None, error: str | None, duration_ms: int) -> dict` — chỗ duy nhất dựng một dòng; M6a dùng chính hàm này trong test
  - `results.jsonl`: mỗi dòng `{"label", "status": "succeeded"|"failed", "error": str|null, "durationMs": int, "result": OutcomeResultView|null}`, theo thứ tự nhãn
  - `run.json`: `{commit, dirty: bool, date, review, models: {primary, fallback}|null, promptVersion: str|null, sandboxImage, staticImage, configSha256, count}`; không có đường dẫn tuyệt đối, không giá trị key
  - Mã thoát: 0 mọi bài `succeeded`; 1 có dòng `failed`; 2 tham số, config, cây chưa commit với `real` (K7), thiếu key hoặc `run.json` lệch; 3 sandbox không dùng được
  - `ai/tests/assessment_fakes.py` (cạnh `answer_fixtures.py`, để `tests/evaluation/phase2/` của M6a cũng nhập được: chỉ `ai/tests/` luôn nằm trên `sys.path`, nhờ `conftest.py`): `reference_run(run, files) -> SandboxResult` — trả output đúng cho mọi case của ba nhóm (cách `correct_run` ở `ai/tests/evaluation/test_m4_bench.py`). Hai điều `correct_run` không làm: (a) lượt sanitizer (`run.env` khác rỗng) phải có dòng `AddressSanitizer exit stats:` ở **stderr**, như `EXIT_STATS` của `ai/tests/runner/test_pipeline_tests.py`, nếu không thì mode `assessment` báo `evidence_untrusted`; (b) sandbox tĩnh nhận lệnh `sh -c …` (`with_gcc_macros`, `ai/runner/static_analysis.py`) và phải trả XML cppcheck rỗng ở **stderr**: `b'<results version="2"><errors></errors></results>'`. Không giả lizard: nó chạy thật trong tiến trình con trên máy (`measure_functions_isolated`, `ai/runner/metrics.py`), không qua sandbox

- [ ] **Step 1: Viết test** (fixture `autouse` xoá `MONGODB_URI`, `MONGODB_DB`, `AI_SERVICE_TOKEN` khỏi môi trường; `commit_label` được thay bằng hàm giả):
  - `test_grades_every_folder` — hai thư mục `ref-a`, `ref-b` chứa lời giải đúng (`REFERENCE_SOLUTION`), `--review off` → thoát 0, hai dòng `succeeded`, `T1.score == 1.0`, `S1.score == 0.5` (lời giải đúng vượt ngưỡng độ phức tạp 10, như `e2e/tests/assessment-flow.spec.ts`), `review.status == "skipped"`, `R1.score is None`, `tests.memory.checked is True` (thiếu dòng thống kê ASan thì `skippedReason` là `evidence_untrusted`)
  - `test_second_run_skips_finished` — chạy lại → `FakeSandbox.runs` không tăng, file không đổi byte
  - `test_truncated_last_line_is_retried` — cắt nửa dòng cuối → chạy lại có đủ hai dòng hợp lệ
  - `test_failed_row_is_replaced` — lần một handler ném lỗi cho `ref-b` → dòng `failed`; lần hai thành `succeeded`, vẫn đúng hai dòng
  - `test_missing_file_is_reported` — thư mục rỗng → `error == "missing_file"`, mã 1; `test_bad_label_is_reported` — `"bai 1"` → `invalid_label`
  - `test_changed_config_refuses_to_mix` — đổi `outcomeThreshold` rồi chạy vào cùng `--out-dir` → mã 2, file cũ còn nguyên
  - `test_fake_review_fills_levels` — `--review fake` → `review.status == "done"`, `R1.aiLevel` trong 0–3
  - `test_failed_review_is_kept_as_failed` — bước nhận xét giả ném `LlmUnavailable` → dòng `succeeded` với `review.status == "failed"`, mọi `aiLevel` của tiêu chí `review` là `None`
  - `test_real_review_without_keys_exits_2` — xoá mọi key LLM → mã 2, stderr có `GEMINI_API_KEY`, không có `MONGODB_URI`
  - `test_real_review_refuses_a_dirty_tree` — `commit_label` giả trả nhãn cây có thay đổi → mã 2, không ghi file; `--review off` cùng điều kiện → chạy, `run.json.dirty is True`
  - `test_real_review_warns_about_identity` — `real` với bước nhận xét giả → stderr có câu của K8; `off`, `fake` → không
  - `test_a_disabled_flag_in_the_shell_is_ignored` — `ASSESSMENT_LLM_ENABLED=false` và `--review fake` → `review.status == "done"`
  - `test_run_json_names_the_prompt_version` — `--review fake` → `promptVersion == ASSESSMENT_REVIEW_PROMPT_ID`; `off` → `null`
  - `test_sandbox_down_stops_the_run` — `FakeSandbox.unavailable = True` → mã 3, không dòng nào được ghi; `test_missing_static_image_stops_the_run` — chỉ sandbox tĩnh `unavailable` → mã 3, stderr có lệnh `docker build`
- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/evaluation/test_assessment_runner.py -v` → FAIL.
- [ ] **Step 3: Viết code**; `beat` là hàm rỗng, `progress` in `label · stage` ra stderr; ghi JSONL bằng file tạm rồi `os.replace` khi phải thay dòng, còn lại mở `"a"` và `flush` sau mỗi bài.
- [ ] **Step 4: Chạy lại** → PASS; verify lane → sạch.
- [ ] **Step 5: Commit**: `git add -- ai/evaluation/assessment_runner.py ai/tests/assessment_fakes.py ai/tests/evaluation/test_assessment_runner.py && git commit -m "feat(ai): grade a folder of submissions from the command line" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/evaluation/assessment_runner.py ai/tests/assessment_fakes.py ai/tests/evaluation/test_assessment_runner.py`

---

## Self-review

1. **Coverage:** D49 của M5 → Task 1–2; lệnh runbook giai đoạn 2 bước 7 (M6g T5) → Task 2; A1, A9 của M6a → `run.json`, `review.status`; điều kiện từ chối của báo cáo M6a → `dirty`, `promptVersion`, `review`.
2. **Type consistency:** M6a dùng `load_local_config`, `LABEL_PATTERN`, `result_row`, `STATUS_OK`, `STATUS_FAILED`, `main(argv, sandbox=…, static_sandbox=…)`, `reference_run`; tên trùng nhau ở hai plan.
3. **Giả định trên M5:** đã so với code ở `7d93633` (Step 0, S1, S2).
