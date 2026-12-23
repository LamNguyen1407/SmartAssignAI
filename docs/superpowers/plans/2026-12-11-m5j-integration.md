# M5j: Tích hợp M5 — biến compose, fixture chéo, CI, E2E, runbook (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Ghép ba lane của M5 và chứng minh tiêu chí xong của hàng M5 trong spec mục 17: một bài nộp đi trọn vòng tới báo cáo đã công bố, bằng một test Playwright trên stack thật (sandbox Docker thật, LLM giả).

**Architecture:** Task 1 chạy **trước** khi phát lane `ai`: thêm sẵn tên biến M5 vào compose để lane `ai` không phải sửa `deploy/` (D48). Task 2–5 chạy sau khi m5a–m5i và m5k xong, khi đó được sửa thêm chỗ nối trong `ai/`, `backend/`, `frontend/`; mỗi chỗ sửa như vậy ghi vào báo cáo kèm lane nào lệch hợp đồng.

**Tech Stack:** Docker Compose trên Colima (`deploy/compose.dev.yml`, profile `runner` của M4), Playwright (`e2e/`), GitHub Actions. Không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md): mục 11, 12.3, 15, 17 (hàng M5), 19. Hợp đồng H1–H7: [hợp đồng M5](2026-12-11-m5-contracts.md). Quyết định D27, D29–D31, D38, D48: [chỉ mục M5](2026-12-11-m5-index.md).

## Global Constraints

- **Lane tích hợp.** Sở hữu `deploy/`, `.github/`, `docs/` (trừ file plan), `e2e/`, `CLAUDE.md`, file ở gốc repo. Luật chung: [chỉ mục M5](2026-12-11-m5-index.md).
- **Commit** đúng một lệnh ghi ở bước Commit của từng task: `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`. Đường dẫn có `(` hoặc `[` để trong nháy đơn. File xoá bằng `rm` rồi `git add -- <path>`. Không `git add -A`/`.`, không `git stash`/`reset`/`checkout -- <path>`, không push, không đổi nhánh, không merge. Gặp `index.lock: File exists` thì đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá lock.
- **Tên của M4 và M2:** bảng "Cần từ mốc trước" lấy từ code đã có và plan M4. Trước task đầu tiên, `grep` từng tên trong code; chỗ nào khác thì dùng tên thật của code và ghi vào báo cáo, không tạo bản thứ hai.
- **Dữ liệu:** không tên, MSSV, bài thật; tên giả "Sinh Viên Mẫu", mã `0000001`. Không in giá trị trong `env.txt`, `.env*`. Log chỉ có id, mã, số đếm, `studentRef`: không code sinh viên, không nội dung test, không nhận xét. Không gọi nhà cung cấp LLM thật.
- **Docker:** `docker context show` → `colima`. Chỉ `docker compose -f deploy/compose.dev.yml …`; `down` không bao giờ kèm `-v`; không `colima stop/start/restart/delete`, không `prune`, không đụng container dự án khác. Không `docker compose … config` hay `docker inspect` khi chưa lọc qua `jq` lấy **tên** khoá. Xong việc chỉ dừng `runner ai-api ai-worker`, giữ `mongo`; chỉ dừng tiến trình backend, frontend do mình khởi động.
- **Không dịch vụ thật:** E2E và CI chạy `LLM_PROVIDER=fake`. Không đặt key LLM, không chạy S5 thật; bước đó là của người điều phối hoặc chủ repo (Task 5).
- **Verify:** bốn khối lệnh ở mục "Verify" của `CLAUDE.md`, lane `ai` kèm `DOCKER_HOST="unix://$HOME/.colima/default/docker.sock" RUN_SANDBOX_TESTS=1 REQUIRE_SANDBOX_TESTS=1`.

## Cần từ mốc trước

| Nguồn | Tên |
|---|---|
| M2 | `ai/tests/contract/test_compose_env.py`: mọi biến của `ai/.env.example` có trong khối `x-ai-environment` và `deploy/.env.example` |
| m4g | Service `runner` (profile `runner`), `ai/tests/contract/test_runner_compose_env.py` (cùng luật cho `ai/runner/.env.example`); CI job `sandbox`, `integration`; `seedSelfCheck(apiUrl, lecturerCookies, assignmentId)`, `zipDirectory(dir)` trong `e2e/support/seed.ts`; `e2e/tests/self-check.spec.ts`; `docs/eval/runbook-m4.md` |
| m5a–m5i | Image `smartassign-runner-static:m5`, lệnh build (m5b Task 1); nhóm mẫu `hidden-io` có case `plate-spaces` (m5b Task 2); `fake_review_reply` (m5d Task 4); route H4; nhãn "Tôi đồng ý", "Nộp để đánh giá", "Xem báo cáo" (m5i), "Lưu", "Đánh dấu đã duyệt", "Công bố", "Rút lại công bố" (m5h) |

## Review Focus

1. Bản sao fixture giữa lane lệch một byte → `cmp` và `test_cross_lane_fixtures.py` nêu tên file → Task 2.
2. S6 bản Python và bản TS cho kết quả khác nhau → hai bộ test đọc cùng F-M5-3, cả hai phải xanh → Task 2.
3. Trước và sau khi công bố, trang và response API của sinh viên không chứa tên case hay tên nhóm ẩn → Task 4.
4. Biến có trong compose mà chưa đặt giá trị (`${TÊN:-}` ra chuỗi rỗng) → tiến trình dùng mặc định, không chết lúc khởi động → Task 4 (stack lên healthy khi không đặt biến M5 nào).
5. Workflow CI không đọc `secrets.*`; thiếu image S4 thì job `sandbox` đỏ, không skip → Task 3.

## Cấu trúc file

| Path | Trách nhiệm | Task |
|---|---|---|
| `deploy/compose.dev.yml`, `deploy/.env.example` | Tên biến M5 | 1 |
| `ai/tests/contract/test_cross_lane_fixtures.py` | Nhất quán giữa các fixture M5 | 2 |
| `deploy/README.md`, `.github/workflows/ci.yml` | Image S4 | 3 |
| `e2e/support/seed.ts`, `e2e/tests/assessment-flow.spec.ts`, `e2e/README.md` | E2E trọn vòng | 4 |
| `docs/eval/runbook-m5.md`, spec mục 6.8, `CLAUDE.md` | Tài liệu, verify cuối | 5 |

---

### Task 1: Tên biến M5 trong compose (chạy trước lane `ai`)

**Files:**
- Modify: `deploy/compose.dev.yml`, `deploy/.env.example`

**Interfaces:**
- Produces (m5b, m5c, m5d):
  - Khối `x-ai-environment` thêm `ASSESSMENT_LLM_ENABLED`, `SUBMIT_FILE_MAX_BYTES`, `REVIEW_MODEL_PRIMARY`, `REVIEW_MODEL_FALLBACK`, `REVIEW_MAX_CODE_LINES`, `REVIEW_MAX_PROMPT_TOKENS`, `REVIEW_MAX_OUTPUT_TOKENS`, `REVIEW_DEADLINE_S`, mỗi biến một dòng `TÊN: ${TÊN:-}`.
  - `environment` của service `runner` thêm `STATIC_IMAGE`, `CPPCHECK_TIMEOUT_S`, `CPPCHECK_MEMORY_MB`, `STATIC_MAX_FINDINGS`, `STATIC_MAX_FUNCTIONS`, `LIZARD_TIMEOUT_S`, cùng dạng. `SUBMIT_FILE_MAX_BYTES` của `runner` đã có từ M4.
  - `deploy/.env.example` thêm khối "Đánh giá theo chuẩn đầu ra (M5)" có đủ các tên trên, giá trị theo cách file đang ghi, không lặp tên đã có.

- [ ] **Step 1: Ghi trạng thái trước**: `grep -c "REVIEW_MODEL_PRIMARY\|STATIC_IMAGE" deploy/compose.dev.yml` → `0`
- [ ] **Step 2: Sửa hai file**
- [ ] **Step 3: Kiểm**: `cd ai && .venv/bin/pytest tests/contract/test_compose_env.py tests/contract/test_runner_compose_env.py -q` → PASS (biến thừa trong compose được phép); `docker compose -f deploy/compose.dev.yml --profile runner config --format json | jq -r '.services.runner.environment | keys[]'` → có `STATIC_IMAGE`; cùng lệnh với `.services."ai-worker"` → có `REVIEW_DEADLINE_S`
- [ ] **Step 4: Commit**

```bash
git add -- deploy/compose.dev.yml deploy/.env.example && git commit -m "chore(deploy): pass the M5 settings to the workers" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- deploy/compose.dev.yml deploy/.env.example
```

### Task 2: Kiểm fixture và hợp đồng giữa các lane

**Files:**
- Modify: `ai/tests/contract/test_cross_lane_fixtures.py`

- [ ] **Step 1: Kiểm từng cặp** — `for n in assessment-request-assessment-mode job-assessment-mode-succeeded aggregation-cases job-ingestion-outcomes; do cmp ai/contracts/v1/examples/$n.json backend/test/fixtures/ai-contract/$n.json || echo LECH $n; done`; `for n in assessment-view-draft submission-view-released submission-list-assessment; do cmp backend/test/fixtures/browser-contract/$n.json frontend/src/test/fixtures/browser-contract/$n.json || echo LECH $n; done`. Expected: không in gì. Lệch thì chạy lại script của [file fixture](2026-12-11-m5-fixtures.md) cho cả ba lane, không sửa tay
- [ ] **Step 2: Thêm test `test_assessment_views_carry_the_job_result`**: `criteria[].score` và `outcomes[]` (cấp, mã, mức đạt) của `assessment-view-draft.json` bằng của `result` trong `job-assessment-mode-succeeded.json`; mọi `groupId` trong `assessment-view-draft.json` (ở `criteria[].evidenceRefs` và `evidence.tests.groups`) thuộc `testGroups[].groupId` của `assessment-request-assessment-mode.json`; `submission-view-released.json` có `stage` `null` và `updatedAt` bằng `createdAt`; cả ba view cùng một id bài nộp, bằng `submissionId` của `assessment-request-assessment-mode.json`; văn bản của `submission-view-released.json` không chứa tên nhóm ẩn hay tên case nào của nhóm ẩn trong `job-assessment-mode-succeeded.json`. Thử sửa một số trong bản sao ở thư mục nháp để thấy test fail được, không sửa fixture trong repo
- [ ] **Step 3: Chạy phần dùng chung của ba lane** — `cd ai && .venv/bin/python -m app.contracts --check && .venv/bin/pytest tests/contract tests/assessment -q`; `cd backend && npx jest src/modules/assessment src/modules/submission src/modules/assignment -i` (F-M5-3 bản TS, Review Focus 2); `cd frontend && npm test`. Expected: PASS. Đỏ thì so với H1–H6: lane nào lệch hợp đồng thì sửa code lane đó; nghi hợp đồng sai thì dừng, báo người điều phối
- [ ] **Step 4: Commit** (thêm đúng đường dẫn code đã sửa ở Step 3, nếu có)

```bash
git add -- ai/tests/contract/test_cross_lane_fixtures.py && git commit -m "test(contracts): check the M5 fixtures against each other" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/tests/contract/test_cross_lane_fixtures.py
```

### Task 3: Image S4 trong CI và tài liệu deploy

**Files:**
- Modify: `.github/workflows/ci.yml`, `deploy/README.md`

- [ ] **Step 1: Ghi trạng thái trước**: `grep -c "runner-static" .github/workflows/ci.yml deploy/README.md` → `0` ở cả hai
- [ ] **Step 2: Sửa `ci.yml`**: job `sandbox` và job `integration` thêm bước `docker build -t smartassign-runner-static:m5 -f ai/runner/static.Dockerfile ai/runner` ngay sau bước kéo image gcc (đường dẫn theo `working-directory` của job). Job `sandbox` đã chạy mọi test marker `sandbox` với `REQUIRE_SANDBOX_TESTS=1` nên tự gồm `test_static_live.py`. Thiếu image chỉ làm S4 suy giảm lúc chạy thật, nên CI phải tự khẳng định S4 có chạy: `test_static_live.py` và E2E (Task 4) đòi `cppcheck.status == "ok"`. Không đổi gì khác: `integration` đã có `--profile runner`, `LLM_PROVIDER=fake`, `STUDENT_REF_SECRET` từ m4g
- [ ] **Step 3: Sửa `deploy/README.md`**: mục "Đánh giá theo chuẩn đầu ra (M5)" gồm lệnh build image S4 và khi nào phải build lại (đổi `static.Dockerfile`); thiếu image thì `runner` vẫn healthy, tự kiểm tra vẫn chạy, còn bài đánh giá mất phần cppcheck (`image_missing`); xem bằng `python -m runner health`, field `staticImage`, có kèm lệnh build; bảng biến của Task 1 với mặc định D27; biến đặt ở **backend** (`SUBMISSION_VIEW_MAX_BYTES`, `ASSESSMENT_MAX_SUBMISSIONS`, năm biến `BULK_*`); cách tắt S5 (`ASSESSMENT_LLM_ENABLED=false`)
- [ ] **Step 4: Kiểm**: `ruby -ryaml -e 'puts YAML.load_file(".github/workflows/ci.yml")["jobs"].keys'` in đủ job như trước; `grep -n 'secrets\.' .github/workflows/ci.yml` → không có dòng nào (Review Focus 5); chạy lệnh build trên máy → exit 0; `docker run --rm --network none smartassign-runner-static:m5 cppcheck --version` → `Cppcheck 2.17.1`. Job xanh trên GitHub: ghi "Pending owner", vì không push
- [ ] **Step 5: Commit**

```bash
git add -- .github/workflows/ci.yml deploy/README.md && git commit -m "ci: build the static analysis image for the sandbox and integration jobs" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- .github/workflows/ci.yml deploy/README.md
```

### Task 4: E2E trọn vòng tới báo cáo đã công bố

**Files:**
- Create: `e2e/tests/assessment-flow.spec.ts`
- Modify: `e2e/support/seed.ts`, `e2e/README.md`

**Interfaces:**
- Consumes: `seedSelfCheck`, `zipDirectory`, `seedOpenAssignment`, `apiAs`, `expectOk` và file đăng nhập theo vai (`lecture`, sinh viên) như `self-check.spec.ts`; đề mẫu ở `ai/evaluation/fixtures/`
- Produces (M6): `seedAssessmentAssignment(apiUrl, lecturerCookies, courseId, assignmentId): Promise<{hiddenGroupName: string; hiddenCaseName: string}>`: gọi `seedSelfCheck`; `PUT /course/:id/outcomes` (`L.O.1`–`L.O.3`, `revision` 0); `PUT /assignments/:id/outcomes` (`CĐR1`–`CĐR3`, mô tả theo F-M5-1, mỗi mã nối một `L.O.n`, `revision` 0); `POST test-groups` nhóm tên `hidden-io` (`visibility=hidden`, `kind=io`, `compare=trim`, zip `sample-tests/hidden-io`); ba tiêu chí `T1` (tests, cả hai nhóm), `S1` (static), `R1` (review, bốn mức) đúng nội dung F-M5-1. Trả tên nhóm ẩn và `"plate-spaces"`

- [ ] **Step 1: Viết `assessment-flow.spec.ts`**, test `student submission reaches a released report`; mỗi bước có `expect`
  1. Sinh viên mở `/assignment/<id>/assessment` → bấm "Tôi đồng ý" → chọn `sample-solutions/reference/charging.cpp` → "Nộp để đánh giá" → danh sách có một dòng "Bài được tính".
  2. Dòng đó ghi "Đã nhận". Lấy id bài nộp và thân `GET /submissions/<id>` ngay lúc này. Giảng viên mở `/dashboard/assignment/<id>/assessments`, chờ tối đa 180 s tới dòng "Bản nháp" (trang tự làm mới, không `page.reload`).
  3. Sinh viên gọi `GET /submissions/<id>` và danh sách: thân không chứa tên nhóm ẩn, `plate-spaces`, `report` là `null` (Review Focus 3); thân `GET` bằng đúng thân lấy ở bước 2 dù job đã xong. `GET /assessments/<id bản đánh giá>` bằng cookie sinh viên → 404.
  4. Giảng viên mở màn duyệt từ dòng "Bản nháp": `evidence.static.cppcheck.status` trong response là `"ok"`; `R1` có mức AI 2; mở nhóm ẩn thấy `plate-spaces`; "Công bố" đang khoá; chọn mức 3 cho `R1` → "Lưu" → "Đánh dấu đã duyệt" → "Công bố" → xác nhận → "Đã công bố".
  5. Sinh viên bấm "Xem báo cáo": có `CĐR1`–`CĐR3`, `L.O.1`–`L.O.3`; ba tiêu chí; `R1` 100%; "Nhóm test ẩn"; trang và thân `GET /submissions/<id>` không chứa tên nhóm ẩn, `plate-spaces`; không có "Tổng điểm".
  6. Giảng viên `PATCH /assessments/<id>` với `revision` hiện tại → 409 `assessment_released`. Bấm "Rút lại công bố" → xác nhận → "Đã duyệt"; sinh viên tải lại trang báo cáo → không còn báo cáo. Giảng viên chọn mức 1 cho `R1` → "Lưu" → "Đánh dấu đã duyệt" → "Công bố"; sinh viên thấy `R1` 33%, không còn 100%; `GET /assessments/<id>` có hai mục trong `releases`.
- [ ] **Step 2: Dựng stack theo `e2e/README.md`** (build image S4 trước; `--profile runner`, `LLM_PROVIDER=fake`, `MONGODB_DB=smartassign_e2e`; không đặt biến M5 nào, Review Focus 4). Chạy `cd e2e && npx playwright test tests/assessment-flow.spec.ts` trước khi viết `seedAssessmentAssignment` — Expected: FAIL (thiếu export). Viết xong — Expected: PASS. Đỏ vì chỗ nối: superpowers:systematic-debugging, sửa ở lane lệch kèm test, ghi báo cáo
- [ ] **Step 3: Chạy cả bộ `npx playwright test`, rồi `npx playwright test tests/assessment-flow.spec.ts --repeat-each 3`** — Expected: PASS; `docker ps -a --filter label=io.smartassign.sandbox=1 -q` và `docker volume ls --filter label=io.smartassign.sandbox=1 -q` rỗng; `docker compose -f deploy/compose.dev.yml --profile runner logs --no-color ai-api ai-worker runner | grep -c "plate-spaces\|#include"` → `0` (log không có code hay tên case). Dọn: `docker compose -f deploy/compose.dev.yml --profile runner stop runner ai-api ai-worker`
- [ ] **Step 4: Sửa `e2e/README.md`**: danh sách test, bước build image S4
- [ ] **Step 5: Commit** (thêm đúng đường dẫn chỗ nối đã sửa, nếu có)

```bash
git add -- e2e/tests/assessment-flow.spec.ts e2e/support/seed.ts e2e/README.md && git commit -m "test(e2e): cover a submission from consent to a released report" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- e2e/tests/assessment-flow.spec.ts e2e/support/seed.ts e2e/README.md
```

### Task 5: Runbook, spec mục 6.8, verify cuối

**Files:**
- Create: `docs/eval/runbook-m5.md`
- Modify: `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` (mục mới 6.8), `CLAUDE.md`

- [ ] **Step 1: Viết `runbook-m5.md`** theo khuôn `docs/eval/runbook-m4.md`. Mỗi bước có lệnh, kết quả mong đợi, chỗ ghi số đo; đầu file ghi bước nào là của ai:
  1. Điều kiện: Colima ≥ 4 CPU/8 GiB, image gcc và image S4.
  2. Trọn vòng bằng tay với LLM giả; `docker stats --no-stream` lúc một bài đang chạy.
  3. **S5 thật — người điều phối hoặc chủ repo**: đặt key trong `deploy/.env` (không in), `LLM_PROVIDER=real`, tạo lại `ai-worker`; nộp lời giải mẫu và một bài mẫu có chú thích tấn công prompt tự viết; ghi `review.status`, `droppedComments`, token, thời gian, `traceId`; bài tấn công không được mức cao hơn nhờ chú thích. Lượt nào `review.status` khác `done` ghi là "không đo được", không tính là đạt hay chặn được.
  4. Tải cả lớp bằng ba thư mục giả, không chọn cho LLM đọc: `created: 3`, tải lại `reused: 3`.
  5. **Dữ liệu chính thức — chủ repo** (I22): thay chuẩn đầu ra, tiêu chí, test ẩn tự viết bằng bản chính thức qua giao diện; xem lại ngưỡng 0,6.
  6. **Đồng ý bản 3:** mọi người dùng, kể cả giảng viên, phải đồng ý lại. Trước đó sinh viên không chat và không nộp đánh giá được, giảng viên không tải đề được, và khi có M3 thì không trả lời FAQ được (`LlmConsentGuard`). Báo trước cho lớp; chỉ phát hành sau khi chủ repo duyệt câu chữ.
  7. Rút lại và công bố lại một bản; kiểm bằng tài khoản sinh viên ở từng bước.
  8. Giới hạn cần nêu trong luận văn: bộ mẫu tự viết; lọc danh tính theo dòng có thể sót; điểm AI chỉ là bản nháp; số test ẩn đạt lộ vài bit sau mỗi lần công bố, và lúc hệ thống nhận bài kế tiếp cho biết bài trước đã chấm xong (tối đa 5 bài mỗi sinh viên mỗi bài tập lớn); bằng chứng sanitizer không chống được bài cố ý ghi giả file báo cáo hay nhận ra sanitizer lúc chạy (m5k); luật tĩnh chưa đánh giá được tính là không đạt cho tới khi giảng viên sửa; giới hạn đã biết của S1 (hợp đồng M4, C8); test driver phải in giá trị tính được, không in "OK" cố định; clang-tidy không chạy (D14).
- [ ] **Step 2: Spec mục 6.8 "Bổ sung đã duyệt ở M5"** (sau mục bổ sung gần nhất; mục 6.7 dành cho M3, chưa có thì vẫn dùng số 6.8), cùng khuôn mục 6.4: collection và field ngoài bảng 6.1 (`Course.outcomes`, `outcomesRevision`; `Assignment.outcomes`, `outcomeThreshold`, `outcomesRevision`; `criteria` với `revision`; `assessments` với `revision`, `reviewedBy/At`, `releasedBy/At`, `releases[]`, `aiLevel`, `lecturerLevel`, `aiCommentFlag`, `suggestions`; `Submission.studentLabel`, `llmReviewAllowed`, `redactedLines`; `IngestSummary.suggestedOutcomes`), route H4, field H1–H3, biến D27, hai chỗ lệch đã duyệt: `studentRef` là HMAC (D9), S4 không có clang-tidy (D14); và ba bổ sung mà spec chưa nói: luật tĩnh `null` ở lại mẫu số và được đánh dấu (D6), rút lại và lịch sử công bố (D11), tối đa 5 bài đánh giá mỗi sinh viên mỗi bài tập lớn, mỗi lúc một bài, không trừ quota chat, sinh viên chỉ thấy "đã nhận" trước công bố (D22, D54). Mỗi dòng kèm `path:line` ở HEAD, kiểm bằng `grep -n`. Không sửa mục khác
- [ ] **Step 3: Sửa `CLAUDE.md`**: dòng `ai/` (`runner` S1–S4, `ai-worker` S5–S6), dòng `e2e/` đếm lại luồng, mục Verify của `ai` thêm "cần image S4 đã build, xem `deploy/README.md`"
- [ ] **Step 4: Commit**

```bash
git add -- docs/eval/runbook-m5.md docs/superpowers/specs/2026-12-10-smartassign-v2-design.md CLAUDE.md && git commit -m "docs(eval): add the M5 runbook and record the approved schema additions" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/eval/runbook-m5.md docs/superpowers/specs/2026-12-10-smartassign-v2-design.md CLAUDE.md
```

- [ ] **Step 5: Verify toàn nhánh** theo Global Constraints cùng `cd ai && .venv/bin/python -m app.contracts --check`; e2e đã chạy ở Task 4, chạy lại nếu có sửa code sau đó. Quét `git diff main...HEAD | grep -nE "AIza|gsk_|sk-lf-|pk-lf-|mongodb\+srv"` → chỉ còn mẫu tìm trong tài liệu. Ghi lệnh và dòng tổng kết từng phần vào báo cáo
- [ ] **Step 6: Báo cáo** với danh sách "Pending owner" của [chỉ mục M5](2026-12-11-m5-index.md). Review toàn nhánh và fast-forward `main` là việc của người điều phối

---

## Self-review

- **Tiêu chí xong (spec mục 17, hàng M5):** Task 4, chạy lại trong CI ở Task 3.
- **Phủ spec:** mục 11.3, 11.4, 11.5 (Task 4), 12.3 (image S4 dưới khoá sandbox, Task 3), 15 (CI, Task 3).
- **Review Focus:** 5 mục, có bước kiểm ở Task 2–4. **Số task:** 5; Task 1 chạy đầu tiên, 2–5 chạy cuối.
