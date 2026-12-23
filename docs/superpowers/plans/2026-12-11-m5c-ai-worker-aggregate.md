# M5c: Chấm tiêu chí, tổng hợp S6, bước `ai-worker` (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** `ai-worker` nhận job đánh giá ở stage `review` rồi làm lần lượt:
1. Chấm tiêu chí `tests`/`static` từ bằng chứng của `runner`.
2. Gọi bước đọc code nếu được phép; bước này do m5d cài.
3. Tổng hợp mức đạt chuẩn đầu ra của đề và của môn.
4. Kết thúc job với kết quả đúng H2.

Lệnh chạy pipeline trên một thư mục bài thuộc M6, không có ở đây (D49).

**Architecture:** Hàm thuần đặt trong `ai/pipelines/assessment/`: `scoring` (chấm), `aggregate` (S6), `review_types` (giao diện `ReviewStep` cho m5d), `finalize` (dòng bằng chứng cho prompt, kết quả cuối). Phần I/O (hàng đợi, đọc file) nằm ở `ai/jobs/assessment_ai.py`. `run_once` của M1b nhận thêm job `assessment` ở `AI_WORKER_STAGES`. Bộ vector H5 nằm ở F-M5-3; bản TypeScript của m5f chạy cùng file.

**Tech Stack:** Python ≥ 3.12, Pydantic 2, PyMongo async (M1b), pytest + anyio; marker `mongo` dùng `MONGODB_TEST_URI`. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): mục 11.1, 11.2, 13, 14; [ADR 005](../../adr/005-danh-gia-bang-chung-lai.md); [kế hoạch đánh giá](../../eval/plan.md) mục 5. Hợp đồng H2, H5, F-M5-2, F-M5-3: [hợp đồng M5](2026-12-11-m5-contracts.md). Quyết định D2, D4–D6, D16, D19, D25, D26, D37: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane `ai`.** Chỉ tạo, sửa file dưới `ai/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `backend/`, `frontend/`; hợp đồng giữa lane chỉ ở [hợp đồng M5](2026-12-11-m5-contracts.md) và [fixture M5](2026-12-11-m5-fixtures.md). Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Docker:** `docker context show` → `colima`; không `up`/`stop`/`restart`/`down` service nào (Mongo đã chạy), không `prune`, không `colima stop/start/restart/delete`, không `docker compose … config`/`docker inspect` khi chưa lọc `jq` lấy tên khoá. Container chỉ chạy `--rm` hoặc qua `DockerSandbox`, không nới khoá nào của M4. Code sinh viên không bao giờ được chạy ngoài sandbox.
- **Test:** tiền tố `$MONGO_ENV` trong các Step là `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1`. Không tạo `__init__.py` dưới `ai/tests/**`; tên file test không trùng nhau giữa các thư mục. Cú pháp không mới hơn Python 3.12.
- **Verify:** `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`. `test_cross_lane_fixtures.py` có thể đỏ cho tới khi cả ba lane tạo fixture (D38); đó là test đỏ duy nhất được chấp nhận, ghi vào báo cáo.
- Sau m5b. Test dùng `ReviewStep` giả và `FileSource` giả trong bộ nhớ (cùng chữ ký `read(storage_id, *, max_bytes)`).
- Không điểm tổng ở bất cứ đâu (D26).

## Cần từ mốc trước

| Nguồn | Cần gì |
|---|---|
| M1b (code) | `JobQueue`, `ClaimedJob`, `JobError` (`ai/jobs/queue.py`); `FileSource.read(storage_id, *, max_bytes)`, `StorageNotFound`, `FileTooLarge`, `IngestionDeps` (field `kb`, `queue`, `files`, `embedder`, `settings`), `run_ingestion` (`ai/jobs/ingestion.py`); `WORKER_JOB_TYPES`, `run_once(deps)`, `run_forever(deps, stop)`, `_main`, `main` (`ai/jobs/worker.py`); `Settings.ingest_max_attempts`, `Settings.spec_max_bytes` (`ai/app/settings.py`); `log_event`, `request_id_var` (`ai/app/logging.py`) |
| M1c | `LlmUnavailable`, `StreamInterrupted`, `DeadlineExceeded` (`ai/pipelines/llm/types.py`) |
| m4a | `CheckInput`, `safe_unzip`, `load_starter`, `load_test_group`, `FakeSandbox` |
| m4b | payload job = request + `requestId` |
| m5a | Model H1/H2 (`OutcomeResultView`), `AI_WORKER_STAGES`, `RUNNER_STAGES`, `hand_off`, `claim(*, types, stages=…)`, `fail(..., requeue_stage=…)`, F-M5-1, F-M5-2 |


M1b `run_once(deps: IngestionDeps)` chỉ nhận job nạp (`claim(types=WORKER_JOB_TYPES)`). Task 4 thêm tham số `assessment`.

## Review Focus

1. `ai-worker` gặp lỗi nhà cung cấp LLM và trả job về hàng đợi → job vẫn ở `AI_WORKER_STAGES`, `runner` không nhận nó, `ai-worker` nhận lại sau backoff → test ở Task 4.
2. Lần thử cuối của `ai-worker` vẫn lỗi nhà cung cấp → job vẫn `succeeded`, tiêu chí `review` có `score = null`, `review.status = "failed"`, kết quả S1–S4 còn nguyên → test ở Task 4.
3. Nhóm test ẩn có tên case gợi đáp án → tên nhóm ẩn, tên case không vào `ReviewInput`, chỉ có "Nhóm test ẩn: a/b đạt" → test ở Task 3.
4. Bài không biên dịch được:
   - tiêu chí `tests` = 0, không phải `null`;
   - `sanitizer_clean` không đạt;
   - `cppcheck_no_errors` vẫn được chấm.

   → test ở Task 1.
5. Mất lease trong lúc chờ LLM (worker khác nhận lại job) → bản cũ không ghi đè kết quả → test ở Task 4.
6. `ai-worker` chết nhiều lần giữa S5 → lần nhận cuối bỏ S5 và vẫn hoàn tất job, không mất kết quả S1–S4 → test ở Task 4.
7. File nộp vượt trần `SUBMIT_FILE_MAX_BYTES` → `runner` đã ghi vi phạm `file_too_large`; `ai-worker` không làm hỏng job, chỉ bỏ file đó khỏi phần đọc code → test ở Task 4.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `ai/pipelines/assessment/__init__.py`, `scoring.py` | Điểm tiêu chí `tests`/`static`, đổi mức ra điểm, đạt/không | 1 |
| `ai/pipelines/assessment/aggregate.py` | S6 | 2 |
| `ai/pipelines/assessment/review_types.py`, `finalize.py` | Giao diện S5, dòng bằng chứng, kết quả cuối | 3 |
| `ai/jobs/assessment_ai.py`, `ai/jobs/worker.py`, `ai/app/settings.py` | Bước `ai-worker`, phân loại job | 4 |

---

### Task 1: Chấm tiêu chí tất định

**Files:**
- Create: `ai/pipelines/assessment/__init__.py`, `ai/pipelines/assessment/scoring.py`, `ai/tests/assessment/test_scoring.py`

**Interfaces:**
- Consumes: `CriterionSnapshot`, `TestsConfig`, `StaticConfig`, `StaticRule`, `AssessmentResultView`, `TestGroupRef`, `StaticRuleRef` (m5a)
- Produces:
  - `@dataclass(frozen=True) class CriterionScore: score: float | None; evidence_refs: tuple[EvidenceRef, ...]`
  - `def level_to_score(level: int) -> float`: trả `level / 3`; `level ∉ 0..3` thì `ValueError`.
  - `EPSILON = 1e-9`; `def passed_of(score: float | None, threshold: float) -> bool | None`: `score >= threshold - EPSILON`; `None` khi `score is None` (H5)
  - `def score_tests(config: TestsConfig, result: AssessmentResultView) -> CriterionScore`
    - `score` = Σ`passed` / Σ`total` trên các nhóm của `config.groups`, tìm theo `group_id` trong `result.tests.groups`.
    - Thiếu một nhóm, hoặc Σ`total` = 0 → `score = None`.
    - Mỗi nhóm thành một `TestGroupRef`.
  - `def evaluate_static_rule(rule: StaticRule, result: AssessmentResultView) -> StaticRuleRef`
    - `sanitizer_clean`:
      - `summary.compile_ok is False` → `ok = False`, `detail = "không biên dịch được"`;
      - `tests.memory.skipped_reason == "evidence_untrusted"` và không có finding → `ok = False`, `detail = "mã nguồn can thiệp vào công cụ kiểm bộ nhớ, cần giảng viên xem"` (m5k Task 3, D51);
      - `summary.memory_clean is None` → `ok = None`, `detail` theo `skipped_reason`: `run_incomplete` → "có case không chạy hết", lý do khác → "không kiểm được bộ nhớ";
      - còn lại `ok = summary.memory_clean`; `detail` = `f"{n} phát hiện"` với `n = len(tests.memory.findings)`.
    - `cppcheck_no_errors`:
      - `static is None` hoặc `static.cppcheck.status != "ok"` → `ok = None`, `detail` theo `cppcheck.reason`: `unreadable` → "cppcheck không đọc được bài", `tool_failed` → "cppcheck không chạy xong", `image_missing` hoặc không có `static` → "máy chấm chưa có cppcheck";
      - còn lại `ok = error_count == 0`, `detail = f"{n} lỗi mức error"`.
    - `max_cyclomatic`:
      - `static is None`, `lizard_status != "ok"` hoặc không có hàm → `ok = None`, `detail = "không đo được độ phức tạp"`;
      - còn lại `ok` = mọi `ccn ≤ max`; `detail` liệt kê tối đa 5 hàm vượt, dạng `"<tên> (<file>:<dòng>) CCN <n>"`.
  - `def score_static(config: StaticConfig, result: AssessmentResultView) -> CriterionScore`: số luật `ok is True` chia **tổng số luật**, đúng spec mục 11.1. Luật `None` ở lại mẫu số và không được tính là đạt (D6): nếu loại nó ra thì một bài làm cppcheck không đọc được lại được điểm cao hơn. Điểm luôn là số; mọi luật `None` → `0.0`. Màn duyệt đánh dấu các luật này (m5h Task 5).
  - `def score_deterministic(criterion: CriterionSnapshot, result: AssessmentResultView) -> CriterionScore`: tiêu chí `review` → `CriterionScore(None, ())`.

- [ ] **Step 1: Viết `test_scoring.py`** (kết quả dựng tay từ model của m5a, không đọc file)
  - `test_level_to_score`: `[level_to_score(i) for i in range(4)] == [0, 1/3, 2/3, 1]`; `level_to_score(4)` → `ValueError`.
  - `test_passed_of_boundary`: `passed_of(0.5, 0.5) is True` (V9), `passed_of(None, 0.5) is None`.
  - `test_tests_sum_over_groups`: hai nhóm 7/10 và 1/2 → `score == 8/12`; hai `TestGroupRef` có `visibility`.
  - `test_compile_failure` (Review Focus 4): nhóm `status "skipped"`, `skipped_reason "compile_failed"`, `passed 0`, `total 4` → `score == 0.0`; `sanitizer_clean` → `ok is False`; `cppcheck_no_errors` với `error_count 0` → `ok is True`.
  - `test_missing_group_is_null`: id không có trong kết quả → `score is None`.
  - `test_static_rules` (parametrize):
    - `error_count 2` → `False`;
    - `status "tool_error"` → `None`;
    - `max_cyclomatic 10` với CCN 15 → `False`, `detail` chứa tên hàm và `charging.cpp:`;
    - `summary.memory_clean None` → `None`; cùng giá trị đó với `skipped_reason "evidence_untrusted"` → `False`;
    - nhóm `skipped`, `skipped_reason "rules_blocked"` (gồm bài bị `analysis_timeout`) → điểm `tests` 0.0.
  - `test_null_rules_stay_in_the_denominator`: một luật `True` và một luật `None` → `0.5`; cả hai `None` → `0.0`; `detail` của luật `None` khác rỗng ở từng nguyên nhân (parametrize `run_incomplete`, `unreadable`, `tool_failed`, `image_missing`, lizard hỏng).
  - `test_review_is_not_deterministic`: tiêu chí `review` → `score is None`.
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/assessment/test_scoring.py -q`** — Expected: FAIL (ImportError)
- [ ] **Step 3: Viết `scoring.py`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- ai/pipelines/assessment/__init__.py ai/pipelines/assessment/scoring.py ai/tests/assessment/test_scoring.py && git commit -m "feat(ai): score tests and static criteria from runner evidence" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/assessment/__init__.py ai/pipelines/assessment/scoring.py ai/tests/assessment/test_scoring.py
```

### Task 2: Tổng hợp S6 và vector dùng chung

**Files:**
- Create: `ai/pipelines/assessment/aggregate.py`, `ai/tests/assessment/test_aggregate.py`

**Interfaces:**
- Consumes: `OutcomeSnapshot`, `OutcomeRow` (m5a); `passed_of` (Task 1)
- Produces (bản TS cùng quy tắc ở m5f Task 4):
  - `def effective_score(score: float | None, lecturer_score: float | None, lecturer_level: int | None) -> float | None`: theo quy tắc H5.
  - `@dataclass(frozen=True) class ScoredCriterion: code: str; weight: float; outcome_codes: tuple[str, ...]; score: float | None`. `score` là điểm hiệu lực.
  - `def aggregate_outcomes(criteria: Sequence[ScoredCriterion], outcomes: Sequence[OutcomeSnapshot], threshold: float) -> list[OutcomeRow]`: quy tắc và thứ tự hàng theo H5; `met = attainment >= threshold - EPSILON`.

F-M5-3 (V1–V11) đã có từ m5a Task 1; không sửa số để code xanh.

- [ ] **Step 1: Viết `test_aggregate.py`**
  - `test_shared_vectors` (parametrize theo `name`): đọc file, tính `effective_score` cho từng tiêu chí rồi gọi `aggregate_outcomes`. So `attainment` bằng `pytest.approx(abs=tolerance)`, so `met`, `passed` bằng `==`.
  - `test_output_order`: hàng `assignment` theo thứ tự khai báo, sau đó tới hàng `course`.
  - `test_criterion_linked_to_two_outcomes_counts_in_both`
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/assessment/test_aggregate.py -q`** — Expected: FAIL
- [ ] **Step 3: Viết `aggregate.py`**
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- ai/pipelines/assessment/aggregate.py ai/tests/assessment/test_aggregate.py && git commit -m "feat(ai): aggregate outcome attainment with shared test vectors" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/assessment/aggregate.py ai/tests/assessment/test_aggregate.py
```

### Task 3: Giao diện S5, dòng bằng chứng, kết quả cuối

**Files:**
- Create: `ai/pipelines/assessment/review_types.py`, `ai/pipelines/assessment/finalize.py`, `ai/tests/assessment/test_finalize.py`


**Interfaces:**
- Consumes: Task 1–2; `AssessmentRequest`, `ReviewPolicy`, `OutcomeResultView`, `CriterionResult`, `ReviewSummary`, `CodeRef` (m5a)
- Produces (m5d cài `ReviewStep`):
  - `review_types.py` (dataclass frozen):
    - `ReviewTarget {code, title, description, evidence, levels: tuple[str, ...], score: float | None}`
    - `ReviewInput {request_id, student_ref, files: Mapping[str, str], redacted_lines: Mapping[str, Sequence[int]], policy: ReviewPolicy, targets: tuple[ReviewTarget, ...], evidence_lines: tuple[str, ...]}`
    - `ReviewedItem {code, level: int | None, comment: str, citations: tuple[tuple[str, int], ...]}`
    - `ReviewOutcome {status: Literal["done", "skipped", "failed"], reason: str | None, items, suggestions: tuple[str, ...], dropped_comments: int, model: str | None, trace_id: str | None}`
    - `class ReviewStep(Protocol): async def review(self, inp: ReviewInput) -> ReviewOutcome`. Mọi lỗi nhà cung cấp (`LlmUnavailable`, `StreamInterrupted`, `DeadlineExceeded`) thì ném `LlmUnavailable`; sai định dạng thì tự trả `status="failed"`.
    - `def skipped_review(reason: str) -> ReviewOutcome`
  - `finalize.py`:
    - `def review_targets(req: AssessmentRequest, scores: Mapping[str, CriterionScore]) -> tuple[ReviewTarget, ...]`: gồm mọi tiêu chí `review` và mọi tiêu chí `tests`/`static` có `passed_of(...) is False`, theo thứ tự của `req.criteria`.
    - `def build_evidence_lines(req: AssessmentRequest, result: AssessmentResultView) -> tuple[str, ...]`: dữ liệu cho prompt (D19). Không có tên nhóm ẩn, tên case, không có `visibility`, không có `diff`/`stderr`/`input`. Các dòng:
      - mỗi nhóm `public`: `"Nhóm <name>: <passed>/<total> đạt"`; mỗi nhóm `hidden`: `"Nhóm test ẩn: <passed>/<total> đạt"`;
      - mỗi vi phạm quy định: `"<code> tại <file>:<line>"`;
      - tối đa 20 **vị trí** lỗi biên dịch dạng `"Lỗi biên dịch tại <file>:<line>"`, lấy bằng regex `^(<file nộp>):(\d+):` từ `compile.log`; không chép chữ của log, vì log trích lại nguyên dòng code (có thể là dòng đã ẩn) và nằm ngoài vùng phân cách;
      - tối đa 20 finding cppcheck dạng `"<file>:<line> <id>"` (`message` chứa tên biến do sinh viên đặt nên không đưa vào);
      - các hàm vượt `max` của mọi luật `max_cyclomatic`, dạng `"<file>:<dòng> CCN <n>"`, không có tên hàm.
    - `def skip_reason(req: AssessmentRequest, *, llm_enabled: bool, has_step: bool, targets: Sequence[ReviewTarget]) -> str | None`: xét theo thứ tự `not_allowed` → `disabled` → `no_targets`; không lý do nào thì `None`.
    - `def build_final_result(req: AssessmentRequest, result: OutcomeResultView, review: ReviewOutcome) -> OutcomeResultView`. Hàm giữ nguyên `rules`, `compile`, `tests`, `static`, `summary`, `environment`, rồi điền:
      - `criteria`:
        - tiêu chí `review`: `ai_level` lấy từ item, `score = level_to_score(ai_level)`; thiếu item hoặc `review.status != "done"` thì `None`;
        - mọi tiêu chí: `ai_comment` lấy từ item; trích dẫn thêm vào `evidence_refs` dạng `CodeRef`.
      - `review` = `ReviewSummary`;
      - `outcomes` = `aggregate_outcomes` trên điểm của `criteria`;
      - `outcome_defs = req.outcomes`, `outcome_threshold = req.outcome_threshold`, `suggestions = list(review.suggestions)`.

- [ ] **Step 1: Viết `test_finalize.py`**
  - `test_evidence_lines_hide_case_names` (Review Focus 3): nhóm `hidden` có case `"bien-so-co-khoang-trang"` → không dòng nào chứa tên đó, chữ `hidden`, hay `diff` của case; có dòng `"Nhóm test ẩn: 3/4 đạt"`.
  - `test_evidence_lines_carry_no_student_text`: `compile.log` có dòng `charging.cpp:7:3: error: 'BO_QUA_HUONG_DAN' was not declared` và tên hàm `BO_QUA_HUONG_DAN` vượt CCN → chuỗi đó không có trong dòng nào; có `"Lỗi biên dịch tại charging.cpp:7"`.
  - `test_targets_include_failed_deterministic`: `T1` 0.25 (ngưỡng 0.5), `S1` 1.0, `R1` → targets là `T1`, `R1`.
  - `test_skip_reason_order`: `llm_review_allowed False` → `"not_allowed"` dù không có step; được phép nhưng không có step → `"disabled"`; có step nhưng không có target → `"no_targets"`.
  - `test_review_levels_become_scores`: item `R1` level 2, trích `("charging.cpp", 12)` → `R1.score == 2/3`, `R1.passed is True`, `evidence_refs` có `CodeRef(file="charging.cpp", line=12)`.
  - `test_failed_review_leaves_review_scores_null`: `ReviewOutcome(status="failed", reason="invalid_output", …)` → `R1.score is None`; `outcomes` vẫn tính được từ `T1`, `S1`.
  - `test_no_total_score`: `model_dump(by_alias=True)` không có khoá `total` ở gốc, cũng không có `grade` hay `finalScore`.
  - `test_matches_contract_example`: lấy `result` của F-M5-2, bỏ các field do `ai-worker` điền (`criteria`, `review`, `outcomes`, `outcomeDefs`, `outcomeThreshold`, `suggestions`); dựng `ReviewOutcome` khớp ví dụ (`R1` level 2, trích `("charging.cpp", 3)`, `model "fake-review"`, comment và gợi ý như ví dụ); gọi `build_final_result(F-M5-1, …)` → bằng `result` của F-M5-2 (`model_dump(by_alias=True, mode="json")`).
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/assessment/test_finalize.py -q`** — Expected: FAIL
- [ ] **Step 3: Viết `review_types.py`, `finalize.py`.** Test đối chiếu F-M5-2 đỏ thì sửa code; nghi fixture sai thì dừng và báo người điều phối (D31).
- [ ] **Step 4: Chạy lại** — Expected: PASS
- [ ] **Step 5: Commit**

```bash
git add -- ai/pipelines/assessment/review_types.py ai/pipelines/assessment/finalize.py ai/tests/assessment/test_finalize.py && git commit -m "feat(ai): build review inputs and final assessment results" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/assessment/review_types.py ai/pipelines/assessment/finalize.py ai/tests/assessment/test_finalize.py
```

### Task 4: Bước `ai-worker` cho job đánh giá

**Files:**
- Create: `ai/jobs/assessment_ai.py`, `ai/tests/jobs/test_assessment_ai.py`
- Modify: `ai/jobs/worker.py`, `ai/app/settings.py` (`assessment_llm_enabled`), `ai/.env.example`, `ai/tests/jobs/test_worker.py`

**Interfaces:**
- Consumes: Task 1–3; `JobQueue`, `ClaimedJob`, `JobError`, `FileSource`, `StorageNotFound`, `FileTooLarge`, `IngestionDeps`, `run_ingestion`, `request_id_var`, `log_event` (M1b); `LlmUnavailable` (M1c); `AI_WORKER_STAGES`, `fail(..., requeue_stage=…)` (m5a)
- Produces (m5d gán `review`; m5j dùng `python -m jobs.worker`):
  - Settings: `assessment_llm_enabled: bool = True` (`ASSESSMENT_LLM_ENABLED`, đọc như `GRAY_REVIEW_ENABLED` của M2) và `submit_file_max_bytes: int = 262144` (`SUBMIT_FILE_MAX_BYTES`, cùng tên và mặc định với `runner`). Thêm vào `Settings`, `load_settings`, `ai/.env.example`. Compose đã có hai tên này từ m5j Task 1 (D48), nên `ai/tests/contract/test_compose_env.py` phải vẫn xanh.
  - `@dataclass(frozen=True) class AssessmentAiDeps: queue: JobQueue; files: FileSource; settings: Settings; review: ReviewStep | None = None`
  - `async def run_assessment_ai(claimed: ClaimedJob, deps: AssessmentAiDeps) -> None`, chạy theo thứ tự:
    1. Đặt `request_id_var` từ `payload["requestId"]`. `req = AssessmentRequest.model_validate(payload` bỏ khoá `requestId)`; `result = OutcomeResultView.model_validate(job.result)`. Log `assessment_ai_started {jobId, submissionId, studentRef}`.
    2. Chấm điểm và lập `targets`. Nếu `skip_reason(...)` khác `None` thì `review = skipped_review(reason)`.
    3. Ngược lại:
       - `heartbeat(claimed, "review")`;
       - đọc file nộp bằng `await deps.files.read(f.storage_id, max_bytes=deps.settings.submit_file_max_bytes)` cho từng `req.files` thuộc `submit_files`, giải mã `utf-8`/`replace`. Chỉ đọc file nộp, không bao giờ đọc `starter` hay zip test (D19). `FileTooLarge` → bỏ file đó; không còn file nào → `skipped_review("no_targets")`;
       - gọi `await deps.review.review(ReviewInput(...))`;
       - nếu `LlmUnavailable` và `claimed.job.attempts < deps.settings.ingest_max_attempts`: `fail(claimed, JobError("provider_unavailable", …), retryable=True, requeue_stage="review")` rồi dừng (D37);
       - job nhận lại sau khi mất lease (`claimed.after_lost_lease`, m5a Task 2) và đang ở lần thử cuối (`attempts >= ingest_max_attempts`) → không gọi S5: `review = ReviewOutcome(status="failed", reason="interrupted", …)`. Xét **trước** khi gọi `review`. Không làm vậy thì lần chết tiếp theo thành `attempts_exhausted` và mất cả kết quả S1–S4;
       - nếu `LlmUnavailable` ở lần cuối: `review = ReviewOutcome(status="failed", reason="provider_unavailable", …)`.
    4. `heartbeat(claimed, "aggregate")` → `build_final_result` → `complete(claimed, final.model_dump(by_alias=True, mode="json"))`. `heartbeat` hoặc `complete` trả `False` thì log `lease_lost` và dừng, không ghi gì thêm. Log `assessment_ai_finished {jobId, reviewStatus, criteria, durationMs}`.
    5. `StorageNotFound` → `fail(JobError("storage_not_found", …), retryable=False)`. Ngoại lệ khác → log một lần có `exc_info`, rồi `fail(JobError("internal_error", …), retryable=True, requeue_stage="review")`.
  - `async def run_once(deps: IngestionDeps, assessment: AssessmentAiDeps | None = None) -> bool`
    - Có `assessment`: `claim(types=("ingestion", "assessment"), stages={"assessment": AI_WORKER_STAGES})`, rồi chia việc theo `job.type`.
    - `assessment is None`: hành vi M1b, không đổi (`claim(types=WORKER_JOB_TYPES)`).
  - `run_forever(deps, stop, assessment=None)`.
  - `_main()` dựng `AssessmentAiDeps(queue=built.queue, files=built.files, settings=settings, review=None)` và truyền vào `run_forever`; log `worker_started` có `types` gồm `assessment`. Bucket `documents` (`Settings.gridfs_bucket`) là bucket chung mà NestJS ghi file nộp (M1e `GridFsStorage`); m5d gán `review`.

- [ ] **Step 1: Viết `test_assessment_ai.py`** (marker `mongo`; dựng job bằng `enqueue_assessment` + `claim(types=("assessment",), stages={"assessment": RUNNER_STAGES})` + `hand_off` như `runner` làm; `FileSource` giả ghi lại các `storage_id` và `max_bytes` được đọc; `ReviewStep` giả ghi lại `ReviewInput`)
  - `test_job_ends_done`: `llmReviewAllowed false` → `status == "succeeded"`, `stage == "done"`, `review.reason == "not_allowed"`, `outcomes` có hàng `course`; `ReviewStep` không được gọi.
  - `test_only_submission_files_are_read`: `storageId` được đọc đúng bằng tập `files[].storageId`; không có `starter.storageId` hay `testGroups[].storageId`.
  - `test_provider_error_requeues_in_ai_stage` (Review Focus 1): lần đầu giả ném `LlmUnavailable` → job `queued`, `stage ∈ AI_WORKER_STAGES`; claim với `RUNNER_STAGES` → `None`; sau backoff, `run_once(..., assessment=…)` nhận lại.
  - `test_last_attempt_degrades` (Review Focus 2): `attempts == ingest_max_attempts` → `succeeded`, `review.reason == "provider_unavailable"`, `R1.score is None`, `result.tests` bằng kết quả của `runner`.
  - `test_lease_lost_during_review_writes_nothing` (Review Focus 5): trong lúc `ReviewStep` giả chạy, job bị đổi `leaseToken` → kết quả và `status` của lần nhận mới không đổi, log có `lease_lost`.
  - `test_repeated_crash_in_review_keeps_the_results` (Review Focus 6): claim rồi để hết lease `ingest_max_attempts - 1` lần, sau đó `run_once` → `succeeded`, `review.reason == "interrupted"`, `ReviewStep` không được gọi, `result.tests` còn nguyên.
  - `test_oversized_file_is_left_out` (Review Focus 7): `FileSource` ném `FileTooLarge` cho file duy nhất → `succeeded`, `review.reason == "no_targets"`, `ReviewStep` không được gọi.
  - `test_logs_carry_request_id`: mọi bản ghi log của job có `request_id` đúng giá trị trong payload.
- [ ] **Step 2: Thêm vào `test_worker.py`**: `test_run_once_dispatches_by_type`, có một job nạp và một job đánh giá ở `review`.
  - Hai lần `run_once(deps, assessment)` xử lý cả hai job.
  - Với `assessment=None`, job đánh giá không bị nhận.
- [ ] **Step 3: Chạy `cd ai && $MONGO_ENV .venv/bin/pytest tests/jobs -q`** — Expected: FAIL
- [ ] **Step 4: Viết `assessment_ai.py`; sửa `worker.py`, `settings.py`, `.env.example`**
- [ ] **Step 5: Chạy verify của Global Constraints** — Expected: PASS; ruff sạch; `test_run_once_ignores_jobs_of_other_types` của M1b vẫn xanh
- [ ] **Step 6: Commit**

```bash
git add -- ai/jobs/assessment_ai.py ai/tests/jobs/test_assessment_ai.py ai/jobs/worker.py ai/app/settings.py ai/.env.example ai/tests/jobs/test_worker.py && git commit -m "feat(ai): finish assessment jobs in the ai worker with outcome aggregation" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/jobs/assessment_ai.py ai/tests/jobs/test_assessment_ai.py ai/jobs/worker.py ai/app/settings.py ai/.env.example ai/tests/jobs/test_worker.py
```

---

## Self-review

- **Phủ spec:**
  - Mục 11.1 (thang điểm, ngưỡng 0,5, trọng số): Task 1–2.
  - Mục 11.2 (S6, ngưỡng 0,6, CĐR môn): Task 2.
  - Mục 11.2 (bài mới nhất): NestJS làm ở m5f2.
  - Mục 14 (`requestId` trong log): Task 4.
- **Thử lại không quay về `runner`:** mọi `fail(retryable=True)` của `ai-worker` truyền `requeue_stage="review"` (D37); test `test_provider_error_requeues_in_ai_stage`.
- **Không có `ReviewStep`:** `review=None` → `disabled`, pipeline vẫn chạy trọn vòng; đó là trạng thái sau m5c và trước m5d.
- **Tên dùng ở m5d:** `ReviewStep`, `ReviewInput`, `ReviewTarget`, `ReviewOutcome`, `ReviewedItem`, `skipped_review`, `build_evidence_lines`, `AssessmentAiDeps.review`, `jobs.worker._main`.
