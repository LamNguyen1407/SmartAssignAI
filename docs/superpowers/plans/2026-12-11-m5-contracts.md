# M5 — hợp đồng giữa các lane

> Phần của [chỉ mục M5](2026-12-11-m5-index.md); fixture ở [2026-12-11-m5-fixtures.md](2026-12-11-m5-fixtures.md). File thuộc người điều phối; đổi giữa chừng thì người điều phối sửa file này trước, báo các lane, mỗi lane sửa phần của mình trong commit riêng.

Mọi mục dưới đây **thêm** vào K1–K10 của [chỉ mục M1](2026-12-11-m1-index.md), các mục M2 đã thêm, và C1–C11 của [hợp đồng M4](2026-12-11-m4-contracts.md); không fixture nào của M1, M2, M4 đổi byte (D39, D45, D46). JSON dùng camelCase. Lỗi `ai-api`: `{code, message}` (K1). Lỗi NestJS: `{statusCode, code, message}` (K8) qua `apiError(code, message, extra?)` của `backend/src/common/api-error.ts`; `extra` có sẵn từ M2, M5 dùng nó để `outcome_in_use` trả thêm `codes: string[]`. 400 của `ValidationPipe`, 403 của guard và 413 của multer giữ thân mặc định của Nest.

Fixture byte-chính-xác F-M5-1…F-M5-7, vị trí và script tạo: [2026-12-11-m5-fixtures.md](2026-12-11-m5-fixtures.md). Trong `ai/tests/contract/test_contracts.py`, `EXAMPLE_MODELS` thêm F-M5-1 (`assessment-request`), F-M5-2, F-M5-4 (`job`).

## H1. `POST /v1/assessments`: field thêm vào `AssessmentRequest` (M4 C2, `ai/runner/models.py`)

Mọi field tuỳ chọn có mặc định; `extra="forbid"` giữ nguyên; `requestId` vẫn đi qua header (M1 K1).

| Field | Kiểu | Mặc định | Ghi chú |
|---|---|---|---|
| `llmReviewAllowed` | bool | `false` | S5 chỉ chạy khi `true` |
| `criteria` | `CriterionSnapshot[]` (≤ 50, `code` không trùng) | `[]` | |
| `outcomes` | `OutcomeSnapshot[]` (≤ 30, `code` không trùng) | `[]` | chuẩn đầu ra của đề |
| `outcomeThreshold` | number [0, 1] | `0.6` | spec mục 11.2 |
| `policy` | `ReviewPolicy` (`ai/runner/models.py`, cùng field và ràng buộc với `AnswerPolicy`; m5a Task 1) | `{protectedIdentifiers: [], maxCodeLines: 10}` | chính sách lọc code trong nhận xét |
| `redactedLines` | `{[fileName]: int[]}` | `{}` | số dòng 1-based có họ tên/MSSV; khoá thuộc `files[].name` |

- `CriterionSnapshot`: `code` `^[A-Za-z0-9._-]{1,20}$`; `title` 1–200 ký tự; `description` ≤ 2000, mặc định `""`; `evidence` `"tests"|"static"|"review"`; `levels`: `review` đúng 4 phần tử (mỗi phần tử 1–300 ký tự), loại khác `[]`; `outcomeCodes` 1–30 phần tử; `config`: `tests` → `{groups: ObjectIdStr[] (≥ 1)}`, `static` → `{rules: StaticRule[] (≥ 1)}`, `review` → `{}`; `weight` (0, 100]; `threshold` [0, 1].
- `StaticRule = {kind: "sanitizer_clean"} | {kind: "cppcheck_no_errors"} | {kind: "max_cyclomatic", max: int 1..100}`.
- `OutcomeSnapshot = {code, description (1–1000), courseOutcomeCodes: string[] (≤ 20)}`. Mã chuẩn đầu ra: 1–20 ký tự, mỗi ký tự là chữ, số hoặc `._-`, chuỗi ở dạng NFC. TS: `/^[\p{L}\p{N}._-]{1,20}$/u` cộng `s === s.normalize("NFC")`; Python: `str.isalnum()` từng ký tự cộng `unicodedata.is_normalized("NFC", s)`.
- `mode = "self_check"` mà có field nào ở trên khác mặc định → 422 `invalid_request` (validator của model): tự kiểm tra không bao giờ mang tiêu chí hay cho phép LLM.
- 422: `hidden_tests_not_allowed` (M4, giữ nguyên khi `mode = self_check`); `unknown_test_group` (một `config.groups` không có trong `testGroups[].groupId`); `unknown_outcome` (một `outcomeCodes` không có trong `outcomes[].code`). Lỗi hình dạng khác: `invalid_request` (M1b).

## H2. Kết quả job đánh giá (`schemaVersion` giữ `1`)

`mode = "self_check"` trả đúng `AssessmentResultView` của M4 C3, **không thêm khoá nào**. `mode = "assessment"` trả `OutcomeResultView`, lớp con của `AssessmentResultView` (`ai/runner/models.py`) có thêm các field dưới. `JobView.result` chọn lớp theo `type`, rồi theo `result.mode`; job `assessment` chưa `succeeded` luôn có `result = null` trên `ai-api`, kể cả khi `jobs.result` đang giữ kết quả trung gian của `runner`.

- **Nhóm `hidden`** (D28): giữ khoá, xoá giá trị. Mỗi case chỉ còn `name` và `verdict`; `exitCode`, `expectedExitCode`, `durationMs`, `diff`, `stderr` thành `null`; `build.log` của nhóm thành `""`; `tests.memory.findings[]` có `groupId` của nhóm ẩn có `summary = ""`. `passed`, `total`, `status`, `skippedReason` giữ nguyên. Để chứa `null`, kiểu của `CaseResult.expected_exit_code` và `duration_ms` nới thành `int | None` (hai field này không có mặc định, nên khoá luôn có mặt); output của tự kiểm tra không đổi byte. `runner` che **trước** mọi lần ghi vào `Job`. `compile.log`, `rules` là của chính bài nộp nên giữ nguyên.
- **Field mới** của `OutcomeResultView` (kết quả trung gian lúc `hand_off` chỉ có `static`; các field khác ở mặc định `null` hoặc `[]`):

```
static:      {image, cppcheck: {status: "ok"|"tool_error",
                                reason: null|"image_missing"|"tool_failed"|"unreadable", errorCount, warningCount,
                                findings: [{id, severity, file, line, message}] (≤ 50, chỉ file nộp)},
              lizardStatus: "ok"|"tool_error",
              functions: [{file, name, startLine, endLine, ccn, nloc}] (≤ 200)}
criteria:    [{code, title, evidence, weight, threshold, outcomeCodes, levels,
               score: number|null, passed: bool|null, aiLevel: int|null, aiComment: string|null,
               evidenceRefs: EvidenceRef[]}]
review:      {status: "done"|"skipped"|"failed",
              reason: null|"not_allowed"|"disabled"|"no_targets"|"invalid_output"|"provider_unavailable"|"interrupted",
              droppedComments: int, model: string|null, traceId: string|null}
outcomes:    [{level: "assignment"|"course", code, attainment: number|null, met: bool|null}]
outcomeDefs: OutcomeSnapshot[]          (chép từ request)
outcomeThreshold: number
suggestions: string[]                   (≤ 5, đã qua scrub_pii và guard_text)
```

`cppcheck.reason` là `null` khi `status = "ok"`: `image_missing` (máy chấm chưa có image S4), `tool_failed` (hết giờ, hết bộ nhớ, thoát khác 0), `unreadable` (cppcheck không đọc được chính bài nộp). `review.reason = "interrupted"`: tiến trình chấm bị ngắt giữa chừng nhiều lần, S5 bị bỏ để giữ kết quả S1–S4.

**Điểm `static`** = số luật có `ok = true` chia **tổng số luật** (spec mục 11.1). Luật có `ok = null` vẫn nằm trong mẫu số, không được tính là đạt, và `detail` nói rõ vì sao chưa đánh giá được; mọi luật `null` thì điểm là 0. Màn duyệt đánh dấu các luật này để giảng viên quyết định (D6).

`EvidenceRef`: `{kind: "test_group", groupId, name, visibility, passed, total}` | `{kind: "static_rule", rule, ok: bool|null, detail}` | `{kind: "code", file, line}`.

**Cách ly S3** (D50, m5k Task 2): mỗi bản dựng một workspace (`/work`), mỗi case một workspace (`/case`), gắn chỉ đọc lúc chạy. Một lượt chạy chỉ thấy input của chính nó; file của nhóm ẩn không bao giờ có trong container của bản dựng hay case công khai. Ví dụ và giá trị `AssessmentResultView` của tự kiểm tra không đổi.

**Bằng chứng bộ nhớ khi `mode = "assessment"`** (D51, m5k Task 3): đọc từ file báo cáo của sanitizer, không từ stderr của chương trình; vì vậy chữ giống báo cáo UBSan mà chương trình tự in (mẫu của M4 khớp cả giữa dòng) không ảnh hưởng tới điểm. Một lượt chạy chỉ được tính là đã kiểm khi báo cáo có finding hoặc có dòng thống kê mà ASan ghi lúc tiến trình kết thúc bình thường (`atexit=1`, D55). `tests.memory.skippedReason` thêm giá trị `"evidence_untrusted"`: container báo kết thúc bình thường mà thiếu cả hai thứ đó (`_exit`, `exec*`, `syscall`…), hoặc bài nộp dùng API, macro hay `__has_feature` của sanitizer. Giá trị này xếp ngay sau `sanitizer_build_failed`; không xuất hiện ở `self_check`. Khi đó `memoryClean` là `null` nếu không có finding, và luật `sanitizer_clean` **không đạt**.

**Quy định S1** theo M4 C3, C8 bản sửa 2026-12-23: tối đa 100 `violations`; mã `analysis_timeout` được xử lý như `missing_file` (`rules_blocked`: nhóm test 0/`total`). `StudentReport.ruleViolations` nhận mọi mã của C3.

**Stage** (thêm vào M4 C5; `mode = "self_check"` không đổi: `tests → done`):

| Bước | Ai làm | Stage |
|---|---|---|
| S1–S3 | `runner` (M4) | `queued → rules → compile → tests` |
| S4 | `runner` | `static` |
| chuyển job | `JobQueue.hand_off` | job về `queued`, stage `review` |
| S5 | `ai-worker` | `review` |
| S6 | `ai-worker` | `aggregate` |
| kết thúc | `JobQueue.complete` | `done` |

Nhóm không chạy được (`status = "skipped"`) có `passed = 0`, `total` = số case, như M4: tính 0 điểm (D6).

`RUNNER_STAGES = ("queued", "rules", "compile", "tests", "static")`, `AI_WORKER_STAGES = ("review", "aggregate")` (m5a Task 2). `hand_off` đặt `attempts = 0` cho nửa `ai-worker`; `fail` của `ai-worker` trả job về stage `review`, không về `queued`. NestJS hiển thị `stage` như M4; stage lạ hiện chữ chung.

## H3. Kết quả job nạp (K3, F2)

`result.suggestions` thêm `outcomes: [{code, description}]` (≤ 20, mặc định `[]`; `SuggestionsView` ở `ai/app/schemas.py`). NestJS lưu vào `IngestSummary.suggestedOutcomes` (field mới cạnh `suggestedProtectedIdentifiers` trong `backend/src/model/schemas/document.schema.ts`; ghi trong `SpecVersionService.applyJob`); job cũ không có field này → `[]`. Gợi ý chỉ ra trình duyệt qua `GET /assignments/:id/outcomes` (H4); `SpecVersionView` không thêm khoá nào, nên F7 của M1 và `test_browser_json_fixtures_follow_k7` giữ nguyên (D46).

## H4. Route công khai NestJS (thêm vào M4 C9)

| Route | Ai | Body / query | Trả | Lỗi |
|---|---|---|---|---|
| `PUT /course/:id/outcomes` | admin; giảng viên có ≥ 1 bài trong môn (D12) | `{outcomes: [{code, description}], revision}` (≤ 30) | 200 `{id, name, outcomes, outcomesRevision}` | 404; 403 (thân mặc định của Nest, D47); 400 `duplicate_code`; 409 `outcome_in_use` (+ `codes`), `edit_conflict` |
| `GET /assignments/:id/outcomes` | giảng viên của bài, admin (`AssignmentManageGuard`) | | `AssignmentOutcomesView` | 404 |
| `PUT /assignments/:id/outcomes` | như trên | `{outcomes: [{code, description, courseOutcomeCodes}]` (≤ 30, thay cả khối như `check-config` của M4 C9), `outcomeThreshold?` [0, 1]`, revision}` | 200 `AssignmentOutcomesView` | 400 `duplicate_code`, `unknown_course_outcome`; 409 `outcome_in_use` (+ `codes`), `edit_conflict` |
| `GET`/`POST /assignments/:id/criteria`; `PATCH`/`DELETE /criteria/:id` | giảng viên của bài, admin | `CriterionInput` | `CriterionView[]` sắp theo `code` / 201 / 200 / 204 | 409 `criterion_exists`, `edit_conflict` (`PATCH`); 400 `unknown_outcome`, `unknown_test_group`, `invalid_levels`, `invalid_config`, `too_many_criteria` |
| `POST /assignments/:id/test-groups` (M4 C9) | như M4 | nhận `visibility: "hidden"` | như M4 | `visibility_not_supported` không còn được trả |
| `DELETE /assignments/:id/test-groups/:groupId` (M4 C9) | như M4 | | 204 | 409 `test_group_in_use` |
| `GET`/`POST /me/llm-consent` (K9, không đổi hình) | đã đăng nhập | | `{consentedAt: string\|null, version: 3}`; người chỉ đồng ý bản 2 thấy `consentedAt: null` | |
| `POST /assignments/:id/submissions`, `mode=assessment` | chỉ `user` thấy bài | multipart `files[]` như M4 | 201 `SubmissionView`; 200 với `reused: true` khi bài cũ được dùng lại (D8). `ai-api` không dùng được: vẫn 201 `status "queued"`, lần đọc sau gửi lại (cùng luật M4); `ai-api` từ chối: bài `failed` (người nộp thấy như mọi bài chưa công bố, D54) | lỗi file của M4; 404; 403 khi không phải `user` (thân mặc định, D47); 409 `llm_consent_required`, `assessment_not_ready`, `assessment_in_progress`, `assessment_limit_reached` (+ `limit`) (D22) |
| `GET /submissions/:id` | như M4 | | `SubmissionView` + field M5 | 404 |
| `GET /assignments/:id/submissions` | như M4 (gồm `mine=true`) | nhận thêm `mode=assessment`, và với mode này: `source=student\|bulk`, `latestOnly=true`, `limit` (mặc định 50; người quản lý bài ≤ 500, người khác ≤ 50) | `SubmissionListItem[]` | |
| `GET /submissions/:id/files/:index` | người nộp (chỉ khi `source = "student"`), người quản lý bài | | `{name, content}` (UTF-8, byte hỏng thay `U+FFFD`) | 404 (cả khi không có quyền, như `GET /submissions/:id`); 413 `file_too_large` |
| `GET /assessments/:id` | giảng viên của bài, admin | | `AssessmentView` | 404 |
| `PATCH /assessments/:id` | như trên | `AssessmentPatch` | 200 `AssessmentView` | 409 `assessment_released`, `assessment_conflict`; 400 `unknown_criterion`, `unknown_suggestion`, `invalid_score`, `level_not_allowed` |
| `POST /assessments/:id/review` | như trên | `{revision: int}` | 200 `AssessmentView`; `draft → reviewed`, gọi lại khi đã `reviewed` trả như cũ | 409 `assessment_released`, `assessment_conflict` |
| `POST /assessments/:id/release` | như trên | `{revision: int}` | 200 `AssessmentView`; `reviewed → released`, thêm một mục vào `releases`; gọi lại khi đã `released` trả như cũ | 409 `assessment_not_reviewed`, `bulk_not_releasable`, `assessment_conflict` |
| `POST /assessments/:id/withdraw` | như trên | `{revision: int}` | 200 `AssessmentView`; `released → reviewed`, báo cáo ẩn khỏi sinh viên ngay | 409 `assessment_not_released`, `assessment_conflict` |
| `POST /assignments/:id/submissions/bulk` | giảng viên của bài, admin | multipart `file` (zip), `llmReviewAllowed` (`"true"`) | 201 `BulkUploadResult` | 413 (thân mặc định); 400 `invalid_zip`, `zip_limits_exceeded`, `no_student_folders`; 409 `assessment_not_ready` |

**Ghi cấu hình chấm cùng lúc** (D52): `Course.outcomes`, `Assignment.outcomes` và mỗi tiêu chí có số `revision`; `PUT`/`PATCH` bắt buộc gửi `revision` đang thấy, khác giá trị đang lưu → 409 `edit_conflict`, không ghi gì. `DELETE` tiêu chí không cần `revision`. `PUT check-config` của M4 giữ nguyên (ghi sau thắng). Mọi thay đổi này chỉ áp dụng cho bài nộp sau đó, vì mỗi bài mang bản chụp riêng.

**Quyền quản lý bài** luôn qua `AssignmentAccess` (D53): `admin`, hoặc có tên trong `lecturerIds` **và** đang có vai trò `lecture`. Người bị hạ vai trò mà còn trong `lecturerIds` được đối xử như sinh viên. Luật "người nộp" chỉ áp cho bài `source = "student"`: người từng tải bài cả lớp mà không còn quản lý bài thì không đọc được bài hay file nào của lớp đó.

`/assessments/*`: người gọi không quản lý bài và id lạ đều nhận **404 cùng một thân**, để không dò được id (`AssignmentAccess.canManage`, không dùng `findManageable` vì hàm đó trả 403). Vòng đời bản đánh giá: `draft → reviewed → released`. `PATCH` ở `reviewed` đưa về `draft` (bản đã duyệt phải là bản được công bố). Bản `released` không sửa trực tiếp được; muốn sửa thì `withdraw` về `reviewed`, sửa, duyệt và công bố lại (D11). Mỗi lần công bố là một mục trong `releases`, không bao giờ bị xoá hay ghi đè. Sinh viên chỉ thấy lần công bố mới nhất đang có hiệu lực; trong lúc đã rút lại thì không thấy báo cáo nào. `revision` tăng 1 ở mỗi lần `PATCH`, `review`, `release`, `withdraw` đổi dữ liệu; gửi `revision` cũ → 409 `assessment_conflict`.

Kiểu:
- `AssignmentOutcomesView = {assignmentId, outcomes: [{code, description, courseOutcomeCodes}] (thiếu → []), outcomeThreshold (thiếu → 0.6), revision (thiếu → 0), suggestedOutcomes: [{code, description}]}`; `suggestedOutcomes` đọc từ `ingestSummary.suggestedOutcomes` của phiên bản đề hiện tại (`Assignment.currentSpecId`), không có phiên bản hiện tại → `[]`. `AssignmentView` (K7, F8) và `PATCH /assignments/:id` không đổi (D46).
- `CriterionInput = {code, title, description?, evidence, levels?, outcomeCodes, config, specSections?: string[] (^\d+(\.\d+)*$, ≤ 20), weight? (mặc định 1), threshold? (mặc định 0.5)}`; `CriterionView = CriterionInput & {id, assignmentId, revision, createdAt, updatedAt}`; body `PATCH` = các field của `CriterionInput` trừ `code`, cộng `revision`.
- Khoá M5 dưới đây chỉ có trên view của bài `mode = "assessment"`; view bài `self_check` giữ đúng khoá của M4 C9, nên F-M4-4 (`submission-view-done.json`) và F-M4-7 (`submission-list.json`) không đổi byte và test `toEqual` của m4d vẫn xanh (D45).
- `SubmissionView` (M4) thêm (với `mode = "assessment"`, `checkResult` luôn `null`): `isLatest: boolean`; `assessmentId: string|null` (người nộp luôn thấy `null`); `assessmentStatus`: giảng viên thấy `"draft"|"reviewed"|"released"|null`, người nộp thấy `"pending"|"released"`; `report: StudentReport|null` (khác `null` chỉ khi `released`; người quản lý bài cũng thấy, để xem đúng cái sinh viên thấy).
- **Cái người không quản lý bài thấy ở bài đánh giá** (D54), giống nhau ở view và danh sách: chưa công bố thì luôn `status: "queued"`, `stage: null`, `error`/`errorCode: null`, `assessmentStatus: "pending"`, dù job đang ở bước nào, đã xong hay đã hỏng; đã công bố thì `status: "done"`, `stage: null`, `assessmentStatus: "released"`. `updatedAt` luôn bằng `createdAt`. Nhờ vậy thời gian chạy của test ẩn không đọc được từ response. Bài hỏng hiện ở hàng đợi của giảng viên, giảng viên báo sinh viên nộp lại.
- `SubmissionListItem` (M4) thêm `studentLabel: string|null`, `isLatest`, `assessmentId`, `assessmentStatus`, `outcomeSummary: [{code, attainment, met}]|null` (cấp đề). Với người không quản lý bài, khoá vẫn có nhưng `studentLabel`, `assessmentId`, `outcomeSummary` và `summary` đều `null`. Với người quản lý bài, `summary` lấy từ `evidence.summary` của bản đánh giá.
- `AssessmentView = {id, submissionId, assignmentId, source, studentLabel, status, revision, files: [{name, size}] (thứ tự là `:index` của route file), criteria: AssessmentCriterionView[], outcomes: [{level, code, description, attainment, met}], outcomeThreshold, suggestions: [{aiText, lecturerText, hidden}], evidence: {summary, rules, compile, tests, static}, review, reviewedAt, releasedAt, releases: [{number, releasedAt, withdrawnAt: string|null}], createdAt}`. `releasedAt` là `null` khi bản không ở `released`. `reviewedBy`, `releasedBy`, `withdrawnBy` và bản chụp nội dung của mỗi lần công bố chỉ lưu trong DB.
- `AssessmentCriterionView` = field AI của H2 `criteria[]` + `lecturerScore: number|null`, `lecturerLevel: 0|1|2|3|null`, `lecturerComment: string|null`, `aiCommentFlag: "wrong"|null`, `effectiveScore: number|null`, `effectivePassed: boolean|null`.
- `AssessmentPatch = {revision: int, criteria?: [{code, lecturerScore?: number|null, lecturerLevel?: 0|1|2|3|null, lecturerComment?: string|null (≤ 2000), aiCommentFlag?: "wrong"|null}], suggestions?: [{index, lecturerText?: string|null (≤ 1000), hidden?: boolean}]}`.
- `StudentReport` (bản chiếu tường minh từng field, không spread object nguồn) `= {releasedAt, compileOk: boolean, ruleViolations: [{code, file, line, detail}], outcomes: [{level, code, description, attainment, met}], criteria: [{code, title, score, passed, comment: string|null, evidence: StudentEvidence[]}], suggestions: string[]}`. Không có tên case, `diff`, `stderr`, `log`, `findings`, `groupId`, `visibility`, `aiLevel`, `lecturerLevel`, điểm tổng. `comment = lecturerComment ?? (aiCommentFlag == "wrong" ? null : aiComment)`.
- Nhóm `hidden` trong báo cáo luôn có `name = "Nhóm test ẩn"`, chỉ kèm số đếm; tên thật của nhóm ẩn không bao giờ tới sinh viên hay vào prompt.
- `StudentEvidence = {kind: "test_group", name, passed, total} | {kind: "static_rule", rule, ok, detail} | {kind: "code", file, line}`.
- `BulkUploadResult = {created, reused, skipped: [{label, reason: "no_files"|"file_too_large"|"duplicate_file"|"too_many_students"|"label_too_long"}], submissionIds}`.

## H5. Vector tổng hợp S6 (F-M5-3)

Python `aggregate_outcomes` (m5c Task 2) và TS `aggregateOutcomes` (m5f Task 4) cùng đạt; sai số `1e-9`.

- **Điểm hiệu lực:** `lecturerLevel` khác `null` → `lecturerLevel / 3`; không thì `lecturerScore ?? score`. Tiêu chí có điểm hiệu lực `null` bị loại khỏi phép tính. Từ M5 chỉ tiêu chí `review` (S5 không chạy được) và tiêu chí `tests` thiếu nhóm mới ra `null`; tiêu chí `static` luôn có điểm (H2). V3 giữ một tiêu chí `static` `null` chỉ để thử phép tính.
- **Chuẩn đầu ra của đề** = Σ wᵢ·sᵢ / Σ wᵢ trên các tiêu chí nối với nó. Không còn tiêu chí nào → `attainment = null`, `met = null`. `met = attainment ≥ outcomeThreshold − 1e-9` (bù sai số dấu phẩy động, V11).
- **Chuẩn đầu ra môn** = trung bình không trọng số các mức đạt khác `null` của những chuẩn đầu ra đề có `courseOutcomeCodes` chứa nó, cùng ngưỡng (D25).
- Tiêu chí `review` có `score = aiLevel / 3`. Tiêu chí `passed = điểm hiệu lực ≥ threshold − 1e-9` (`null` khi điểm `null`).
- **Thứ tự hàng:** hàng `assignment` theo thứ tự `outcomes`, rồi hàng `course` theo thứ tự xuất hiện đầu tiên trong `courseOutcomeCodes`.

Mọi tiêu chí có `threshold 0.5`, `weight 1` trừ khi ghi khác; ngưỡng chuẩn đầu ra 0.6.

| # | Đầu vào | Kỳ vọng |
|---|---|---|
| V1 | O1 ← A (tests, w2, score 1.0), B (tests, w1, score 0.4) | A 1.0 passed; B 0.4 không; O1 = 0.8, met |
| V2 | V1 + B `lecturerScore` 0.1 | B 0.1; O1 = 0.7, met |
| V3 | O2 ← C (static, score null), D (static, score 0.5) | C null/null; D passed; O2 = 0.5, không met |
| V4 | O3 không có tiêu chí | O3 null, met null |
| V5 | O4 ← E (tests, score null) | O4 null |
| V6 | O1 (→ L.O.1) ← A (0.8); O2 (→ L.O.1) ← D (0.5); O3 (→ L.O.2) không có tiêu chí | O1 0.8 met; O2 0.5 không; O3 null; L.O.1 = 0.65 met; L.O.2 null |
| V7 | O5 ← F (w3, 1.0), G (w2, 0.0) | O5 = 0.6, met (biên ≥) |
| V8 | O6 ← R1 (review, `aiLevel` 2, score 2/3), R2 (review, `aiLevel` 1, score 1/3, `lecturerLevel` 3) | R1 2/3 passed; R2 1.0 passed; O6 = 5/6, met |
| V9 | O7 ← S (static, score 0.5) | S passed (biên ≥); O7 0.5, không met |
| V10 | O8, O9 (→ L.O.1); H (0.9) nối cả hai; K (score null, `lecturerScore` 0.7) → O9 | O8 0.9; O9 0.8; L.O.1 0.85 |
| V11 | O10 ← X (0.3), Y (w3, 0.7), Z (0.6) | tính bằng số thực ra 0.5999999999999999, vẫn met |

Định dạng: `{"tolerance": 1e-9, "cases": [{"name", "threshold", "outcomes", "criteria", "expected": {"criteria": [{"code", "effectiveScore", "passed"}], "outcomes": [{"level", "code", "attainment", "met"}]}}]}`; field không dùng ghi `null`.

## H6. Mã lỗi M5 (thêm vào `ERROR_CODES`; frontend thêm câu tiếng Việt vào `API_ERROR_MESSAGES`)

| HTTP | Mã |
|---|---|
| 400 | `duplicate_code`, `unknown_course_outcome`, `unknown_outcome`, `unknown_test_group`, `invalid_levels`, `invalid_config`, `too_many_criteria`, `unknown_criterion`, `unknown_suggestion`, `invalid_score`, `level_not_allowed`, `zip_limits_exceeded`, `no_student_folders` |
| 409 | `outcome_in_use`, `edit_conflict`, `criterion_exists`, `test_group_in_use`, `assessment_not_ready`, `assessment_in_progress`, `assessment_limit_reached`, `assessment_released`, `assessment_not_released`, `assessment_conflict`, `assessment_not_reviewed`, `bulk_not_releasable` |
| 413 | `file_too_large` |

Đã có, dùng lại: `llm_consent_required` (409), `ai_unavailable` (503) của M1; `invalid_zip`, `invalid_mode` và năm mã file (400) của M4 C10. `visibility_not_supported` của M4 giữ trong `ERROR_CODES` nhưng không còn được trả. Không có mã `forbidden` (D47).

## H7. Model giả cho E2E và dev

E2E chạy sandbox Docker thật như M4 (profile `runner`), chỉ LLM là giả (D30).

| Biến | Tiến trình | Giá trị | Hành vi |
|---|---|---|---|
| `LLM_PROVIDER` | `ai-worker` | `fake` (mặc định compose) \| `real` | `fake`: client `review` dùng `fake_review_reply` (m5d Task 4), tên model `fake-review`; mọi tiêu chí `review` mức 2, trích dòng đầu chưa bị ẩn của file nộp đầu tiên, một gợi ý không có code |

## Bổ sung sau review 2026-12-24

Các câu dưới đây ghi lại điều code đã làm sau review của m5e, m5f, m5f2 và m5g; chỉ thêm, không đổi điều gì ở các mục trên.

- **H4, `CriterionInput`:** `config.groups`, `config.rules` và `outcomeCodes` không được có mục lặp (id nhóm so không phân biệt hoa thường; hai luật là lặp khi cùng `kind` và cùng `max`; mã so sau khi đưa về NFC) → 400 `invalid_config`.
- **H4, route nộp bài đánh giá:** `assessment_not_ready` cũng được trả khi bài tập có hơn 50 tiêu chí hoặc khi một mã trong `courseOutcomeCodes` không còn trong `Course.outcomes`.
- **H4, danh sách bài nộp:** `limit` trên 50 từ người không quản lý bài tập bị cắt về 50; `limit` trên 500 trả 400 cho mọi người; `latestOnly` được áp dụng trước `limit`. Một bài nộp thất bại vẫn tính khi xét `isLatest`.
- **H4, danh sách bài nộp:** mỗi lần đọc danh sách gửi lại tối đa 50 bài chưa có job và hỏi kết quả của tối đa 50 job, cũ nhất trước.
- **H4, tải bài cả lớp:** `submissionIds` có một id cho mỗi thư mục được nhận, mới hay dùng lại, theo thứ tự thư mục; thư mục không có file nào (hoặc chỉ có file ẩn) nằm trong `skipped` với lý do `no_files`.
- **H3, gợi ý chuẩn đầu ra:** gợi ý sai dạng hoặc vượt giới hạn của H1 bị bỏ từng mục, danh sách bị cắt ở mức trần; view không bao giờ lỗi vì gợi ý.
- **H4, route mới `GET /me/assessment-submissions` (m5f3, M5i-F1):** mọi người đã đăng nhập (401 nếu chưa), không tham số; 200 `(SubmissionListItem & {assignmentId: string, assignmentTitle: string})[]`: các bài nộp `source: "student"`, `mode: "assessment"` của chính người gọi trên mọi bài tập, bài tập ở trạng thái nào cũng được, mới nhất trước, tối đa 50; luôn che như với người nộp (D54: `studentLabel`, `assessmentId`, `outcomeSummary`, `summary` là `null`) kể cả khi người gọi quản lý bài tập đó; `isLatest` tính theo từng bài tập; `assignmentTitle` là `""` khi bản ghi bài tập không còn; mỗi lần đọc cũng đồng bộ job như danh sách hiện có.
- **H4, `AssessmentView` (m5f3, M5f2-F1):** thêm `lastEditedBy: string | null` và `lastEditedAt: string | null` (`null` cho tới lần sửa đầu tiên); chỉ người quản lý bài tập thấy. Mỗi mục `releases[]` giữ `reviewedBy` của lần duyệt được công bố.
- **H4, `PATCH /assessments/:id` (m5f3, M5f2-F5, F7):** `PATCH` không đổi gì trả bản ghi như đang có, không tăng `revision`. Hai lệnh duyệt hoặc công bố cùng lúc: lệnh thua trả 200 kèm bản ghi khi bản ghi đã chuyển đúng một `revision` sang đúng trạng thái được yêu cầu, ngược lại 409 `assessment_conflict`.
- **H4, route nộp bài đánh giá (m5f3, M5f-F1):** giới hạn số lần nộp được kiểm tra trước kiểm tra "đang chấm": ở lần nộp vượt giới hạn câu trả lời là `assessment_limit_reached` dù bài trước còn đang chấm.
- **H2, `review` (m5d2, M5d-F1):** thêm `linesSent: int | null` và `linesTotal: int | null` vào cuối `review` (số dòng code đã đưa vào prompt và tổng số dòng có thể trích; `null` khi S5 không dựng prompt). `reason` thêm `"no_room_for_code"`: không dòng code nào vừa giới hạn prompt, `status: "skipped"`. `linesSent < linesTotal` nghĩa là AI chỉ đọc một phần bài; trang duyệt và báo cáo đã công bố phải nói ra.
- **H2, `review` (m5d2, M5c-F2):** `reason` thêm `"internal_error"`: S5 gặp lỗi không lường trước ở lần thử cuối; job vẫn `succeeded` với kết quả S1–S4 và S6, `review.status: "failed"`.
- **H2, `outcomeThreshold` (m5d2):** ở `mode: "assessment"` luôn là số; NestJS bỏ qua kết quả có ngưỡng không phải số.
- **H2, `suggestions` và nhận xét của AI (m5d):** đi qua `guard_texts` (chặt hơn `guard_text`: `CodeGuard` với `GRAY_MIN_LINES`, đếm dòng code trên mọi chuỗi của một lượt review, khối bị giữ được thay bằng câu chuẩn mà không gọi model). Mỗi trích dẫn mang `quote` phải khớp văn bản của dòng được trích (bỏ qua khoảng trắng); dòng trống và dòng chỉ có ngoặc không trích được; trích dẫn sai bị bỏ và đếm vào `droppedComments`.
- **m5c, dòng bằng chứng cho S5:** mỗi luật tĩnh không đạt hoặc chưa đánh giá được có một dòng (mã tiêu chí, loại, "không đạt" hoặc "chưa đánh giá được", lý do hoặc số đếm, không có tên hàm); một tiêu chí tĩnh chỉ là mục tiêu của S5 khi có luật `ok = false`; dòng vi phạm và dòng hàm phức tạp bị cắt ở 20 mỗi loại.
- **H4, `StudentReport` (m5d2):** thêm `aiCoverage?: {linesSent: int, linesTotal: int}`, chỉ có mặt khi `review.status = "done"` và code đã bị cắt (`linesSent < linesTotal`); không có key này thì báo cáo giữ đúng byte của fixture F-M5-6.
- **H2, `review.linesSent` và `review.linesTotal` (đính chính sau review m5d2):** hai số chỉ có khi model đã trả lời (`done`, `invalid_output`); là `null` khi S5 không chạy và cả khi `reason` là `provider_unavailable` hoặc `internal_error`, dù prompt đã được dựng. `linesTotal` đếm mọi dòng của các file trong giới hạn cỡ, kể cả dòng bị ẩn và dòng trống; file quá cỡ không được tính. `no_room_for_code` với cả hai số `null` nghĩa là mọi file nộp đều quá cỡ.

Bổ sung sau review cuối M5 (2026-12-24):

- **H2, `review.linesSent` (M5-FR-A1):** dòng bị cắt vì quá dài không được đếm là đã gửi, nên `linesSent < linesTotal` cũng đúng khi bài có dòng bị cắt.
- **H2, luật tĩnh khi bài không biên dịch được (M5-FR-A2):** luật tĩnh mà công cụ không tìm thấy vi phạm trả `ok = null` (chưa đánh giá được, vẫn ở mẫu số theo D6) thay cho `true`; công cụ tìm thấy vi phạm thì vẫn là `false`.
- **H4, duyệt và công bố (M5-FR-B2):** gọi lặp khi bản ghi đã ở đúng trạng thái chỉ trả 200 nếu `revision` gửi lên đúng bằng `revision` hiện tại trừ 1 (chính lần gọi đó đã tạo ra trạng thái này); `revision` khác trả 409 `assessment_conflict`. Câu này thay cho câu "gọi lại … trả như cũ" ở bảng H4.
- **H4, kết quả job sai hợp đồng (M5-FR-B3):** job đánh giá `succeeded` nhưng kết quả không đọc được thì bài nộp chuyển sang thất bại như một job bị mất: không giữ một trong 5 lượt, sinh viên vẫn chỉ thấy "đã nhận".
- **H1, `redactedLines` (M5-FR-B1, A11):** file có U+0000 thì mọi dòng bị ẩn; dòng có U+FFFD bị ẩn.
- **H1, `redactedLines` (M5-RR1):** NestJS chỉ xét 10.000 dòng đầu của mỗi file, để kích thước yêu cầu có giới hạn; `REVIEW_MAX_CODE_LINES` không được vượt số này, nên dòng sau đó không bao giờ vào prompt.
- **H2, `review.linesSent` (M5-RR2):** dòng bị ẩn danh tính cũng không được đếm là đã gửi, vì model không đọc nội dung của nó.
