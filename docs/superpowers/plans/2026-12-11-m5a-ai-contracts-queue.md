# M5a: Hợp đồng đánh giá, hàng đợi chuyển bước, gợi ý chuẩn đầu ra (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Plan này làm ba việc:
- `POST /v1/assessments` nhận bản chụp tiêu chí và chuẩn đầu ra của chế độ `assessment`, và kết quả job có chỗ cho S4–S6.
- Hàng đợi chuyển một job từ `runner` sang `ai-worker` bằng `stage`.
- Job nạp trả gợi ý chuẩn đầu ra của đề.

**Architecture:**
- Model mới thêm vào chính module hợp đồng của M4 (`ai/runner/models.py`), để `ai-api`, `runner` và `ai-worker` dùng chung một nguồn.
- JSON Schema sinh lại bằng `python -m app.contracts --write` (M1b).
- `JobQueue` (M1b, m4b Task 3) thêm bộ lọc stage theo loại job, và thao tác `hand_off` có kiểm lease.
- Gợi ý chuẩn đầu ra là hàm thuần trên `Unit` (M1a), gọi trong `run_ingestion`.

**Tech Stack:** Python ≥ 3.12, Pydantic 2, PyMongo async (M1b), pytest + anyio; test Mongo dùng marker `mongo` với `MONGODB_TEST_URI` (M1b B16). Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): mục 6.1, 6.2, 7.1, 8, 11.1, 11.2; [ADR 004](../../adr/004-hang-doi-job-bang-mongodb.md). Hợp đồng H1–H3: [hợp đồng M5](2026-12-11-m5-contracts.md); F-M5-1…4: [fixture M5](2026-12-11-m5-fixtures.md). Quyết định D1, D13, D28, D37, D39: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane `ai`.** Chỉ tạo, sửa file dưới `ai/`; cần sửa ngoài thì ghi "Needs integration: <file> <thay đổi>" vào báo cáo. Không đọc code `backend/`, `frontend/`; hợp đồng giữa lane chỉ ở [hợp đồng M5](2026-12-11-m5-contracts.md) và [fixture M5](2026-12-11-m5-fixtures.md). Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Docker:** `docker context show` → `colima`; không `up`/`stop`/`restart`/`down` service nào (Mongo đã chạy), không `prune`, không `colima stop/start/restart/delete`, không `docker compose … config`/`docker inspect` khi chưa lọc `jq` lấy tên khoá. Container chỉ chạy `--rm` hoặc qua `DockerSandbox`, không nới khoá nào của M4. Code sinh viên không bao giờ được chạy ngoài sandbox.
- **Test:** tiền tố `$MONGO_ENV` trong các Step là `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1`. Không tạo `__init__.py` dưới `ai/tests/**`; tên file test không trùng nhau giữa các thư mục. Cú pháp không mới hơn Python 3.12.
- **Verify:** `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1 MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`. `test_cross_lane_fixtures.py` có thể đỏ cho tới khi cả ba lane tạo fixture (D38); đó là test đỏ duy nhất được chấp nhận, ghi vào báo cáo.
- Lane chạy tuần tự m5a → m5b → m5c → m5d. Request và kết quả của M4 (F-M4-1…3), F1–F5 của M1 và fixture M2 giữ nguyên byte.
- `ai/contracts/v1/` chỉ thêm; M3 có thể sửa cùng file ở nhánh khác: thêm khối nhỏ ở cuối danh sách liên quan, không sắp lại.

## Cần từ mốc trước

- M4 m4a: `ai/runner/models.py` (`_Camel`, `_CamelRequest`, `CheckMode`, `StudentRef`, `ResultSummary`, `ObjectIdStr`, `FileName`, `TestGroupSnapshot`, `AssessmentRequest`, `CaseResult`, `BuildResult`, `MemoryFinding`, `AssessmentResultView`).
- M4 m4b: `JobQueue.enqueue_assessment`, `ASSESSMENT_STAGES`; route `ai/app/routes/assessments.py` (422 `hidden_tests_not_allowed`); `CONTRACT_MODELS` có `assessment-request` và `job` với `result` là union theo `type`; ví dụ F-M4-1…3 trong `ai/contracts/v1/examples/`.
- M1b, M2 (code): `JobQueue.claim(self, *, types: Sequence[str])` (`types` rỗng → `ValueError`), `heartbeat`, `complete`, `fail(claimed, error, *, retryable)`, `ClaimedJob`, `Job` (`ai/jobs/queue.py`); `CONTRACT_MODELS`, `render_schemas()` (`ai/app/contracts.py`); `run_ingestion` (`ai/jobs/ingestion.py`); `IngestionResultView`, `SuggestionsView` (`ai/app/schemas.py`); `EXAMPLE_MODELS`, `test_real_job_response_has_the_keys_of_fixture_f2` (`ai/tests/contract/test_contracts.py`).
- M1c: `AnswerPolicy` (`ai/pipelines/answer/schemas.py`), chỉ để chép ràng buộc.
- M1a: `Unit` (`ai/pipelines/readers/types.py`), `read_document`.

`ai/runner/models.py` đã có ở HEAD của M4; phần m4b lấy từ [plan m4b](2026-12-11-m4b-runner-service.md) (Task 4, 5).

## Review Focus

1. NestJS của M4 gửi request tự kiểm tra không có field M5 → vẫn 202, giá trị mặc định đúng, job như cũ → test ở Task 1.
2. `runner` và `ai-worker` cùng poll một collection:
   - `runner` không bao giờ nhận job đang ở `review`;
   - `ai-worker` không bao giờ nhận job đánh giá đang ở stage của `runner`;
   - job nạp vẫn đến `ai-worker`.

   → test ở Task 2.
3. `runner` mất lease (job bị nhận lại) rồi mới gọi `hand_off` → trả `False`, không ghi đè stage hay kết quả của lần nhận mới → test ở Task 2.
4. Mã chuẩn đầu ra tiếng Việt gửi dạng NFD (gõ trên Mac) hoặc có dấu cách → 422 `invalid_request`, không tạo job → test ở Task 1.
5. Đề không có mục "Chuẩn đầu ra", hoặc mục đó chỉ có gạch đầu dòng thường không mang mã → không bịa gợi ý → test ở Task 3.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `ai/runner/models.py` | Model snapshot (H1), model kết quả (H2), `check_assessment_request` | 1 |
| `ai/app/routes/assessments.py` | Gọi kiểm tra H1, trả 422 | 1 |
| `ai/contracts/v1/*.schema.json`, `ai/contracts/v1/examples/` (F-M5-1…4), `ai/app/schemas.py` | Schema sinh lại, fixture, `JobView.result` | 1 |
| `ai/jobs/queue.py` | Stage M5, `claim(*, types, stages=…)`, `hand_off`, `fail(..., requeue_stage=…)` | 2 |
| `ai/pipelines/kb/outcomes.py`, `ai/jobs/ingestion.py`, `ai/app/schemas.py` | Gợi ý chuẩn đầu ra (H3) | 3 |

---

### Task 1: Model hợp đồng và kiểm request đánh giá

**Files:**
- Modify: `ai/runner/models.py`, `ai/app/routes/assessments.py`, `ai/contracts/v1/assessment-request.schema.json`, `ai/contracts/v1/job.schema.json`, `ai/tests/contract/test_contracts.py`
- Modify: `ai/app/schemas.py` (`JobView.result`, `job_view`), `ai/tests/runner/test_models.py` (test đọc-ghi lại request)
- Create: `ai/tests/runner/test_outcome_models.py`, `ai/tests/app/test_assessment_outcome_routes.py`, bốn fixture `ai/contracts/v1/examples/{assessment-request-assessment-mode,job-assessment-mode-succeeded,aggregation-cases,job-ingestion-outcomes}.json` (script)

**Interfaces:**
- Consumes: `_Camel`, `ObjectIdStr`, `TestGroupSnapshot`, `AssessmentRequest`, `AssessmentResultView`, `CaseResult`, `BuildResult`, `MemoryFinding` (m4a); `CONTRACT_MODELS`, `render_schemas()` (M1b).
- Produces (m5b, m5c, m5d dùng). Tất cả nằm trong `ai/runner/models.py`; alias camelCase, `populate_by_name=True`.

  Hằng số:
  - `EVIDENCE_TYPES = ("tests", "static", "review")`
  - `STATIC_RULE_KINDS = ("sanitizer_clean", "cppcheck_no_errors", "max_cyclomatic")`
  - `REVIEW_LEVEL_COUNT = 4`, `DEFAULT_OUTCOME_THRESHOLD = 0.6`, `DEFAULT_CRITERION_THRESHOLD = 0.5`

  Mã chuẩn đầu ra:
  - `def check_outcome_code(value: str) -> str`: 1–20 ký tự; mỗi ký tự `isalnum()` hoặc thuộc `._-`; `unicodedata.is_normalized("NFC", value)`. Sai thì `ValueError`.
  - `OutcomeCode = Annotated[str, AfterValidator(check_outcome_code)]`

  Model request (`extra="forbid"`, ràng buộc đúng H1):
  - `SanitizerCleanRule {kind: Literal["sanitizer_clean"]}`, `CppcheckNoErrorsRule`, `MaxCyclomaticRule {kind, max: int 1..100}`
  - `StaticRule`: union phân biệt bằng `kind`
  - `TestsConfig {groups: list[ObjectIdStr] (min 1)}`, `StaticConfig {rules: list[StaticRule] (min 1)}`, `ReviewConfig {}`
  - `CriterionSnapshot {code, title, description = "", evidence, levels, outcome_codes, config: TestsConfig | StaticConfig | ReviewConfig, weight, threshold = 0.5}`. Validator `after` kiểm: kiểu `config` khớp `evidence`; `review` thì `len(levels) == 4`, loại khác thì `levels == []`.
  - `OutcomeSnapshot {code: OutcomeCode, description, course_outcome_codes: list[OutcomeCode]}`

  `AssessmentRequest` thêm (mặc định theo H1):
  - `llm_review_allowed: bool = False`
  - `criteria: list[CriterionSnapshot] = []`, `outcomes: list[OutcomeSnapshot] = []` (không trùng `code`)
  - `outcome_threshold: float = 0.6`
  - `policy: ReviewPolicy = ReviewPolicy(protected_identifiers=[], max_code_lines=10)`. `ReviewPolicy(_CamelRequest)` khai trong `runner/models.py` với cùng tên field và ràng buộc của `AnswerPolicy`. Không import `AnswerPolicy`: `pipelines/answer/schemas.py` import `app/schemas.py`, mà file này (sau m4b) import `runner/models.py`, thành vòng.
  - `redacted_lines: dict[str, list[int]] = {}` (khoá thuộc `files[].name`, mỗi số ≥ 1)
  - validator `after`: `mode == "self_check"` mà một field trong sáu field này khác mặc định → `ValueError` (route trả 422 `invalid_request`)

  Model kết quả (H2):
  - `CppcheckFinding {id, severity, file, line, message}`
  - `CppcheckResult {status: Literal["ok", "tool_error"], reason: Literal["image_missing", "tool_failed", "unreadable"] | None, error_count, warning_count, findings}`
  - `FunctionMetric {file, name, start_line, end_line, ccn, nloc}`
  - `StaticResult {image, cppcheck, lizard_status, functions}`
  - `TestGroupRef` (`group_id: ObjectIdStr`, để id sai độ dài không lọt qua), `StaticRuleRef`, `CodeRef`; `EvidenceRef` là union phân biệt bằng `kind`
  - `CriterionResult {code, title, evidence, weight, threshold, outcome_codes, levels, score, passed, ai_level, ai_comment, evidence_refs}`
  - `ReviewSummary {status, reason, dropped_comments, model, trace_id}`
  - `OutcomeRow {level: Literal["assignment", "course"], code, attainment: float | None, met: bool | None}`

  `class OutcomeResultView(AssessmentResultView)`, chỉ dùng cho `mode = "assessment"` (H2):
  - `mode: Literal["assessment"]` (thu hẹp kiểu của lớp cha)
  - `static: StaticResult | None = None`, `criteria: list[CriterionResult] = []`, `review: ReviewSummary | None = None`
  - `outcomes: list[OutcomeRow] = []`, `outcome_defs: list[OutcomeSnapshot] = []`, `outcome_threshold: float | None = None`, `suggestions: list[str] = []`

  `AssessmentResultView` không thêm field nào. `CaseResult.expected_exit_code` và `duration_ms` thành `int | None`, **không** thêm giá trị mặc định (D28).

  `JobView.result: IngestionResultView | OutcomeResultView | AssessmentResultView | None`. Phải có cả hai lớp trong union: Pydantic ghi JSON theo kiểu khai báo, nên chỉ khai lớp cha là mất field của lớp con. `job_view`: job `assessment` có `status != "succeeded"` → `result = None`; ngược lại chọn `OutcomeResultView` khi `job.result["mode"] == "assessment"`, không thì `AssessmentResultView`.

  Kiểm request:
  - `class AssessmentContractError(ValueError)` có thuộc tính `code: str`
  - `def check_assessment_request(req: AssessmentRequest) -> None`: kiểm lần lượt, gặp lỗi đầu tiên thì ném `unknown_test_group` (`config.groups` ∉ `testGroups[].groupId`) hoặc `unknown_outcome` (`outcome_codes` ∉ `outcomes[].code`).

  Route `POST /v1/assessments` gọi `check_assessment_request` sau bước kiểm `hidden_tests_not_allowed` của M4 và trước `enqueue_assessment`. Lỗi trả 422 `{code, message}`.

- [ ] **Step 1: Tạo fixture của lane** bằng script ở [fixture M5](2026-12-11-m5-fixtures.md) mục "Tạo file" với đối số `ai` (`python3 - ai`): in 4 dòng `wrote`. Chạy lại thì `git status` không đổi thêm.
- [ ] **Step 2: Viết `test_outcome_models.py`**
  - `test_m4_examples_still_valid`: F-M4-1 validate được, với `llm_review_allowed is False`, `criteria == []`, `outcome_threshold == 0.6`, `redacted_lines == {}`, `policy.max_code_lines == 10`; `result` của F-M4-2 đọc rồi ghi lại (`model_dump(by_alias=True, mode="json")`) bằng đúng dict gốc, không khoá mới.
  - `test_outcome_result_round_trips`: `result` của F-M5-2 đọc bằng `OutcomeResultView` rồi ghi lại bằng đúng dict gốc (gồm `null` ở case của nhóm ẩn); F-M4-2 đọc bằng `OutcomeResultView` → `ValidationError` (`mode`).
  - `test_self_check_rejects_outcome_fields`: F-M4-1 thêm `llmReviewAllowed: true`, hoặc thêm một `criteria` → `ValidationError`.
  - `test_criterion_config_must_match_evidence` (parametrize):
    - `tests` + `{"rules": [...]}` → `ValidationError`;
    - `review` 3 mức → lỗi;
    - `tests` có `levels: ["x"]` → lỗi;
    - `review` 4 mức + `{}` → hợp lệ.
  - `test_policy_matches_answer_policy`: `ReviewPolicy` và `AnswerPolicy` có cùng `model_json_schema(by_alias=True)["properties"]`.
  - `test_static_rules`: `{"kind": "max_cyclomatic"}` thiếu `max` → lỗi; `max: 0` → lỗi; `{"kind": "clang_tidy"}` → lỗi.
  - `test_outcome_codes` (Review Focus 4): `"CĐR1"`, `"L.O.1"` hợp lệ; `"CĐR 1"` lỗi; `unicodedata.normalize("NFD", "CĐR1")` lỗi.
  - `test_redacted_lines_keys_must_be_files`: khoá `"other.cpp"` không có trong `files` → lỗi.
  - `test_check_unknown_group_then_outcome`: thiếu cả hai → `code == "unknown_test_group"`; sửa nhóm → `"unknown_outcome"`; đúng hết → không lỗi.
- [ ] **Step 3: Viết `test_assessment_outcome_routes.py`** (marker `mongo`, `create_app(deps=…)`, `httpx.ASGITransport`):
  - F-M5-1 → 202; gọi lại cùng `submissionId` → cùng `jobId`; `payload` trong `jobs` có `criteria` và `redactedLines`.
  - `outcomeCodes: ["CĐR9"]` → 422 `{"code": "unknown_outcome"}` và `jobs` không có thêm bản ghi.
  - Mã NFD → 422 `invalid_request`.
  - F-M4-1 (không có field M5) → 202 (Review Focus 1).
  - Job `assessment` có `result` trung gian nhưng `status "queued"`, `stage "review"` → `GET /v1/jobs/:id` trả `result: null`; job đó `succeeded` với `result` của F-M5-2 → thân bằng F-M5-2 ở mọi khoá trừ `jobId`, `createdAt`, `updatedAt`.
- [ ] **Step 4: Thêm vào `ai/tests/contract/test_contracts.py`**:
  - `EXAMPLE_MODELS` thêm `"assessment-request-assessment-mode.json": "assessment-request"` và `"job-assessment-mode-succeeded.json": "job"`; `test_committed_schemas_match_models` và `test_examples_validate` tự phủ hai file;
  - F-M5-1 có đúng một tiêu chí mỗi loại bằng chứng và một nhóm `visibility == "hidden"`.
  - `test_assessment_result_uses_the_request_groups`: mọi `result.tests.groups[].groupId` và mọi `evidenceRefs[].groupId` của F-M5-2 thuộc `testGroups[].groupId` của F-M5-1, và mỗi nhóm có cùng `visibility` ở hai file.
  - `ai/tests/runner/test_models.py::test_request_example_round_trips` đổi sang `model_dump(by_alias=True, mode="json", exclude_unset=True)`: request giờ có field mặc định mà F-M4-1 không ghi. Đây là thay đổi có chủ đích duy nhất trên test của M4; `test_result_example_round_trips` giữ nguyên.
- [ ] **Step 5: Chạy `cd ai && $MONGO_ENV .venv/bin/pytest tests/runner/test_outcome_models.py tests/app/test_assessment_outcome_routes.py tests/contract/test_contracts.py -q`.** Expected: FAIL với `ImportError` (`CriterionSnapshot`).
- [ ] **Step 6: Viết model, `check_assessment_request`, sửa route và `job_view`; chạy `.venv/bin/python -m app.contracts --write`.** Schema của `job` và `assessment-request` chỉ được thêm: đọc `git diff -- ai/contracts/v1/*.schema.json`, không dòng nào bỏ hay đổi tên field (ngoài hai field nới `null`).
- [ ] **Step 7: Chạy lại lệnh Step 5, rồi verify của Global Constraints.** Expected: PASS, test M1, M2, M4 vẫn xanh.
- [ ] **Step 8: Commit**

```bash
git add -- ai/runner/models.py ai/app/schemas.py ai/tests/runner/test_models.py ai/contracts/v1/examples/aggregation-cases.json ai/contracts/v1/examples/job-ingestion-outcomes.json ai/app/routes/assessments.py ai/contracts/v1/assessment-request.schema.json ai/contracts/v1/job.schema.json ai/contracts/v1/examples/assessment-request-assessment-mode.json ai/contracts/v1/examples/job-assessment-mode-succeeded.json ai/tests/contract/test_contracts.py ai/tests/runner/test_outcome_models.py ai/tests/app/test_assessment_outcome_routes.py && git commit -m "feat(ai): accept criteria and outcome snapshots in assessment jobs" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/runner/models.py ai/app/schemas.py ai/tests/runner/test_models.py ai/contracts/v1/examples/aggregation-cases.json ai/contracts/v1/examples/job-ingestion-outcomes.json ai/app/routes/assessments.py ai/contracts/v1/assessment-request.schema.json ai/contracts/v1/job.schema.json ai/contracts/v1/examples/assessment-request-assessment-mode.json ai/contracts/v1/examples/job-assessment-mode-succeeded.json ai/tests/contract/test_contracts.py ai/tests/runner/test_outcome_models.py ai/tests/app/test_assessment_outcome_routes.py
```

### Task 2: Hàng đợi lọc stage, chuyển job sang worker khác

**Files:**
- Modify: `ai/jobs/queue.py`
- Create: `ai/tests/jobs/test_queue_handoff.py`

**Interfaces:**
- Consumes: `JobQueue`, `ClaimedJob`, `Job` (M1b, `ai/jobs/queue.py`); `enqueue_assessment`, `ASSESSMENT_STAGES` (m4b).
- Produces (m5b, m5c; D37):
  - `ASSESSMENT_STAGES = ("queued", "rules", "compile", "tests", "static", "review", "aggregate", "done")` (mở rộng hằng của m4b)
  - `RUNNER_STAGES = ("queued", "rules", "compile", "tests", "static")`, `AI_WORKER_STAGES = ("review", "aggregate")`
  - `async def claim(self, *, types: Sequence[str], stages: Mapping[str, Sequence[str]] | None = None) -> ClaimedJob | None`. `types` giữ bắt buộc, rỗng → `ValueError` (M1b B5). Điều kiện cũ giữ nguyên; thêm: với mỗi loại `t` có trong `stages`, job loại đó phải có `stage ∈ stages[t]`; loại không có trong `stages` không lọc stage. Lọc stage áp vào cả lệnh `update_many` đánh `attempts_exhausted` lẫn lệnh `find_one_and_update` nhận job (hai `$or` gộp bằng `$and`). `stages=None` giữ đúng hành vi cũ.
  - `ClaimedJob` thêm `after_lost_lease: bool = False`: `True` khi job được nhận lại từ trạng thái `running` đã hết lease (tiến trình trước chết giữa chừng), `False` khi nhận từ `queued`. Lấy bằng `ReturnDocument.BEFORE` rồi áp cùng phép sửa lên bản đọc được, vẫn một lệnh nguyên tử. m5c Task 4 dùng nó để không mất kết quả S1–S4.
  - `async def hand_off(self, claimed: ClaimedJob, *, stage: str, result: dict) -> bool`: một `update_one` lọc như `_held(claimed)` (`_id`, `leaseToken`, `status: "running"`), `$set {status: "queued", stage, result, attempts: 0, availableAt: now, updatedAt: now}`, `$unset {leaseToken: "", lockedUntil: ""}`. Trả `matched_count == 1`.
  - `async def fail(self, claimed, error, *, retryable, requeue_stage: str = "queued") -> None`: nhánh thử lại đặt `stage = requeue_stage` thay cho `"queued"` cố định; mặc định giữ hành vi M1b. `ai-worker` (m5c) truyền `"review"` để job không quay về `runner`.

- [ ] **Step 1: Viết `test_queue_handoff.py`** (marker `mongo`, clock giả như `ai/tests/jobs/test_queue.py`):
  - `test_claim_filters_type_and_stage`: ba job (nạp; đánh giá ở `queued`; đánh giá đã `hand_off` sang `review`).
    - `claim(types=("assessment",), stages={"assessment": RUNNER_STAGES})` → job `queued`.
    - `claim(types=("ingestion", "assessment"), stages={"assessment": AI_WORKER_STAGES})` → nhận job nạp và job `review`, không bao giờ nhận job ở `queued` (Review Focus 2).
  - `test_claim_without_stages_is_unchanged`: `claim(types=("ingestion",))` như M1b; `claim(types=())` → `ValueError`.
  - `test_hand_off_requeues_for_next_worker`: claim (attempts 1) rồi `hand_off(stage="review", result={"rules": {}})` → `True`. Kiểm job: `status == "queued"`, `stage == "review"`, `attempts == 0`, `result` đúng, không còn `leaseToken`/`lockedUntil`.
  - `test_hand_off_after_lost_lease_is_rejected` (Review Focus 3): clock vượt `lockedUntil`, worker khác claim lại; `hand_off` của worker cũ → `False`, `stage` và `result` không đổi.
  - `test_one_winner_after_hand_off`: `asyncio.gather` 5 lời gọi claim với `AI_WORKER_STAGES` → đúng một `ClaimedJob`.
  - `test_runner_reclaims_after_crash_in_static`: heartbeat `"static"` rồi clock vượt lease → claim với `RUNNER_STAGES` nhận lại; `attempts == 2`.
  - `test_exhausted_only_for_own_stages`: job ở stage `review`, `attempts = 3`, lease hết hạn → `claim` của `runner` (`RUNNER_STAGES`) không đánh dấu nó `failed`; `claim` của `ai-worker` thì có, `error.code == "attempts_exhausted"`.
  - `test_resubmitted_failed_job_starts_over`: job `failed` ở `review`; `enqueue_assessment` cùng `submission_id` → `queued`, `stage == "queued"`, `attempts == 0`, `result is None`.
  - `test_claim_reports_a_lost_lease`: claim lần đầu → `after_lost_lease is False`, `attempts == 1`; để hết lease rồi claim lại → `True`, `attempts == 2`, `leaseToken` mới khớp bản trong DB; `fail(retryable=True)` rồi claim lại → `False`.
  - `test_retry_keeps_review_stage`: job ở `review` được ai-worker claim, `fail(..., retryable=True, requeue_stage="review")` → `status "queued"`, `stage "review"`; claim với `RUNNER_STAGES` (sau khi clock vượt `availableAt`) → `None`.
- [ ] **Step 2: Chạy `cd ai && $MONGO_ENV .venv/bin/pytest tests/jobs/test_queue_handoff.py -q`.** Expected: FAIL (`unexpected keyword argument 'stages'`).
- [ ] **Step 3: Sửa `claim`, `fail`, thêm `hand_off` và ba hằng trong `ai/jobs/queue.py`.**
- [ ] **Step 4: Chạy `cd ai && $MONGO_ENV .venv/bin/pytest tests/jobs -q`.** Expected: PASS, cả `test_queue.py`, `test_worker.py` của M1b và test của m4b.
- [ ] **Step 5: Commit**

```bash
git add -- ai/jobs/queue.py ai/tests/jobs/test_queue_handoff.py && git commit -m "feat(ai): hand assessment jobs from the runner to the ai worker by stage" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/jobs/queue.py ai/tests/jobs/test_queue_handoff.py
```

### Task 3: Gợi ý chuẩn đầu ra của đề khi nạp

**Files:**
- Create: `ai/pipelines/kb/outcomes.py`, `ai/tests/kb/test_outcomes.py`
- Modify: `ai/jobs/ingestion.py`, `ai/app/schemas.py` (`SuggestionsView` thêm `outcomes`), `ai/contracts/v1/job.schema.json`, `ai/tests/jobs/test_ingestion.py`, `ai/tests/contract/test_contracts.py`

**Interfaces:**
- Consumes: `Unit` (`ai/pipelines/readers/types.py`), `read_document` (M1a); `run_ingestion` (M1b Task 5).
- Produces (H3; m5e đọc qua HTTP):
  - `@dataclass(frozen=True) class OutcomeSuggestion: code: str; description: str`
  - `def suggest_outcomes(units: Sequence[Unit], *, max_items: int = 20) -> list[OutcomeSuggestion]`
  - Kết quả nạp có `suggestions.outcomes: [{code, description}]`, mặc định `[]`.

**Cách tìm (D13):**
1. Đơn vị mục tiêu là đơn vị có phần tử cuối của `section_path` khớp `(?i)chuẩn đầu ra|learning outcomes?` sau khi chuẩn hoá NFC.
2. Nếu không có đơn vị nào như vậy, quét văn bản nối các đơn vị, từ dòng tiêu đề khớp mẫu đó tới dòng tiêu đề kế tiếp. Lý do: đơn vị PDF là trang (M1a).
3. Một dòng thành gợi ý khi, sau khi bỏ ký hiệu gạch đầu dòng (`-*+•`) và dấu `**`, dòng bắt đầu bằng một mã có các tính chất sau:
   - mã qua được `check_outcome_code` (m5a Task 1) và có ít nhất một chữ số;
   - ngay sau mã là `.` hoặc `:`.
4. Mô tả là phần còn lại của dòng, bỏ khoảng trắng hai đầu, cắt ở 1.000 ký tự.
5. Không giữ mã trùng; giữ thứ tự xuất hiện.

- [ ] **Step 1: Viết `test_outcomes.py`**
  - `test_sample_spec_all_formats`: parametrize `md`, `txt`, `docx`, `pdf` từ `ai/evaluation/fixtures/sample-spec/spec.*`, đọc bằng `read_document`. Kết quả có mã `["CĐR1", "CĐR2", "CĐR3"]`; mô tả bắt đầu bằng "Phân rã", "Dùng mảng", "Đọc dữ liệu" (`spec.md:11-13`).
  - `test_no_outcome_section` (Review Focus 5): Markdown không có mục đó → `[]`.
  - `test_plain_bullets_ignored` (Review Focus 5): mục "Chuẩn đầu ra" chỉ có `- Sinh viên hiểu hàm.` → `[]`.
  - `test_limit_and_dedup`: 25 dòng `- LO1. x`, `- LO2. y`, … có trùng → ≤ 20 phần tử, không trùng.
- [ ] **Step 2: Sửa test đã có**
  - `test_ingestion.py`: `test_ingests_sample_markdown` kiểm thêm `result["suggestions"]["outcomes"][0]["code"] == "CĐR1"`.
  - `test_contracts.py` (D39): `test_real_job_response_has_the_keys_of_fixture_f2` đổi tên thành `test_real_job_response_has_the_keys_of_fixture_f_m5_4` và so `key_paths(real)` với F-M5-4 (F-M5-4 là F2 thêm `suggestions.outcomes` ba mục). `EXAMPLE_MODELS` thêm `"job-ingestion-outcomes.json": "job"`. F2 giữ nguyên byte và vẫn qua `test_examples_validate` (field mới có mặc định `[]`).
- [ ] **Step 3: Chạy `cd ai && $MONGO_ENV .venv/bin/pytest tests/kb/test_outcomes.py tests/jobs/test_ingestion.py tests/contract/test_contracts.py -q`.** Expected: FAIL.
- [ ] **Step 4: Viết phần cài đặt**
  - Viết `outcomes.py`.
  - Trong `run_ingestion`, cạnh `suggest_identifiers(units)`, thêm `"outcomes": [asdict(s) for s in suggest_outcomes(units)]` vào `result["suggestions"]`.
  - `SuggestionsView` thêm `outcomes: list[OutcomeSuggestionView] = []` (`OutcomeSuggestionView {code, description}`), rồi chạy `.venv/bin/python -m app.contracts --write`.
- [ ] **Step 5: Chạy verify của Global Constraints.** Expected: PASS; ruff sạch.
- [ ] **Step 6: Commit**

```bash
git add -- ai/pipelines/kb/outcomes.py ai/tests/kb/test_outcomes.py ai/jobs/ingestion.py ai/app/schemas.py ai/contracts/v1/job.schema.json ai/tests/jobs/test_ingestion.py ai/tests/contract/test_contracts.py && git commit -m "feat(ai): suggest assignment learning outcomes from the spec at ingestion" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/pipelines/kb/outcomes.py ai/tests/kb/test_outcomes.py ai/jobs/ingestion.py ai/app/schemas.py ai/contracts/v1/job.schema.json ai/tests/jobs/test_ingestion.py ai/tests/contract/test_contracts.py
```

---

## Self-review

- **Phủ spec:**
  - H1 ở Task 1.
  - H2 ở Task 1: hình dữ liệu; m5b–m5d điền giá trị.
  - H3 ở Task 3.
  - D1 (cơ chế chuyển job) ở Task 2.
  - D13 ở Task 3.
  - Spec mục 11.2 (idempotent theo `submissionId`) vẫn do `enqueue_assessment` của M4 giữ; Task 1 Step 2 có test hồi quy.
- **Tên dùng ở sub-plan sau:** `CriterionSnapshot`, `OutcomeSnapshot`, `StaticRule`, `StaticResult`, `CriterionResult`, `ReviewSummary`, `OutcomeRow`, `EvidenceRef`, `check_outcome_code`, `check_assessment_request`, `RUNNER_STAGES`, `AI_WORKER_STAGES`, `JobQueue.claim(*, types, stages=…)`, `JobQueue.hand_off`, `JobQueue.fail(..., requeue_stage=…)`, `OutcomeSuggestion`, `suggest_outcomes`.
- **Tương thích:** không đổi byte của F1–F5 và F-M4-1…3; `claim`, `fail` chỉ thêm tham số keyword tuỳ chọn. Test kiểm chéo có thể đỏ tới khi ba lane tạo fixture (D38).
