# M6g Tích hợp: CI, seed demo, kịch bản demo tự động, runbook nghiên cứu, kiểm "xong khi" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Đóng mốc M6 theo spec mục 17: kịch bản demo chạy từ đầu tới cuối được tự động hoá bằng Playwright trên stack sau Caddy với model giả và sandbox Docker thật, job CI `integration` của M1i chạy được kịch bản đó, và mọi bước tay để có số liệu giai đoạn 2, khảo sát và buổi demo thật nằm trong runbook có lệnh cụ thể.

**Architecture:** `ai/scripts/seed_demo.py` dựng dữ liệu demo qua API công khai của NestJS (httpx) và chỉ dùng pymongo để nâng vai trò tài khoản; chạy lại không nhân đôi. Kịch bản demo là `e2e/demo/demo.spec.ts` trong khung `e2e/` đã có, trên database riêng `smartassign_demo`, chạy bằng config riêng `e2e/playwright.demo.config.ts` (không `webServer`, không `globalSetup`; stack do compose dựng), nên `npx playwright test` mặc định của M1i (`testDir: './tests'`) không nhặt nó (P30). CI mở rộng job `integration` của M1i Task 4 bằng các bước chỉ chạy ngoài pull request. Runbook ở `docs/` nối lệnh của m6k, M4, M6a, M6f với đầu vào của chủ repo.

**Tech Stack:** Python (httpx, pymongo, pytest); `@playwright/test@1.65.2` của `e2e/package.json` (M1i J6); GitHub Actions; Docker Compose trên Colima.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 2, 5.5, 6.3, 7.2, 12.2, 15, 17, 18, 20; [kế hoạch đánh giá](../../eval/plan.md) mục 5, 6, 7, 9; [hợp đồng M6](2026-12-11-m6-contracts.md) C10; [chỉ mục M6](2026-12-11-m6-index.md) P22-P24, P28-P30, P48-P51, "Đóng M6"; [Step 0](2026-12-11-m6-step0.md) N1, N4, N7-N10, N12-N18.

## Global Constraints

- **Lane tích hợp**, sau khi m6j xong, đan với M6f: Task 1 → M6f Task 2–5 → Task 2, 3 → Task 4 → M6f Task 6, 7 → Task 5, 6, 7. **Không được cắt:** Task 1, 2, 5, 6. Sở hữu `.github/`, `docs/` (trừ file plan), `e2e/`, `CLAUDE.md`; thêm file mới trong `ai/scripts/`, `ai/tests/scripts/`. Sửa code lane khác chỉ khi E2E tìm ra lệch (ghi vào báo cáo, path thêm vào lệnh commit của task đó). Cuối plan chạy `superpowers:requesting-code-review` và `superpowers:finishing-a-development-branch` cho nhánh M6.
- **Review:** gói review bằng `git log --oneline BASE..HEAD -- .github/ docs/demo/ docs/eval/ e2e/ CLAUDE.md ai/scripts/ ai/tests/scripts/` (cùng pathspec cho `git diff --stat`, `git diff -U10`); review toàn nhánh một lần ở Task 7.
- **Commit** (luật chung chỉ mục M6): đúng lệnh ghi ở bước Commit, dạng `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`; không `git add -A`/`.`; `index.lock: File exists` → đợi 2 giây, chạy lại, tối đa 10 lần, không xoá `index.lock`. Không push, không đổi nhánh, không `git stash`.
- **Docker qua Colima.** Trước lệnh docker đầu tiên: `docker context show` → `colima`, `colima status` → đang chạy (tắt thì chủ repo chạy `colima start`, không kèm `--cpu/--memory`). Mọi lệnh compose có `-f deploy/compose.dev.yml --profile stack --profile runner` (project `smartassign-dev`), hoặc `runner` chạy trên host theo M4 D12; dừng chỉ các service do bước đó bật, bằng `stop` hoặc `down` không `-v`.
- **Không key** trong mọi bước tự động: `LLM_PROVIDER=fake`. Sandbox là Docker thật (M5 D30: không có sandbox giả ở mức tiến trình), nên máy phải có sẵn hai image sandbox. **Mạng:** `npx playwright install chromium`, build image — hỏi chủ repo trước.
- **Database demo:** mọi lệnh dựng stack, seed và chạy kịch bản đặt `MONGODB_DB=smartassign_demo` ở shell (P50); không chạy trên database làm việc hằng ngày, không bao giờ trên VM hay Atlas.
- Tài khoản demo dùng email `demo-*@example.invalid`; mật khẩu chỉ đọc từ `DEMO_PASSWORD` (8–20 ký tự, đủ chữ thường, chữ hoa, số, ký tự đặc biệt theo `UserSignUpDto` ở `backend/src/model/dtos/user/userSignUp.dto.ts`); dữ liệu demo là đề mẫu và bài nhóm tự viết, nhãn `SV-01`…. Không in giá trị `env.txt`, `.env*`.
- File tạm của bước chạy tay vào thư mục scratch của phiên (`$SCRATCH`).
- Văn bản tiếng Việt, định danh tiếng Anh. Spec và eval plan dẫn bằng số mục; code dẫn bằng tên hàm.
- Verify: ba codebase theo luật chung chỉ mục M6 (ai, backend có Mongo), cộng `bash deploy/scripts/check-compose.sh`, `cd e2e && npx playwright test` (M1i) và `cd e2e && npx playwright test --config playwright.demo.config.ts`. Hai bộ dùng hai database: bộ M1i cần `ai-api`, `ai-worker` khởi động lại với `MONGODB_DB=smartassign_e2e` và các biến ở `e2e/README.md`, không chạy trên stack demo.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| G1 | Không tạo job mới: thêm bước vào job `integration` (M1i J8, Task 4); bước demo có `if: github.event_name != 'pull_request'`; `on` thêm `workflow_dispatch`; `timeout-minutes` lên 45; bước `check-compose.sh` chạy mọi sự kiện | Job đã dựng compose, sinh secret, cài Node và Playwright; PR giữ thời gian như M1 |
| G2 | Secret của stack trong CI dùng lại biến M1i Task 4 đã sinh (`openssl rand -hex 32` + `::add-mask::`); thêm `DEMO_PASSWORD="Dm1!$(openssl rand -hex 6)"` cùng cách; `LLM_PROVIDER=fake`; `MONGODB_DB=smartassign_e2e` (M1i J7) | Spec mục 15 (model giả trong CI); fork/PR không cần `secrets.*`; job đã kéo image `gcc` (M4) và build `smartassign-runner-static:m5` (M5) trước khi dựng `runner` (N8) |
| G3 | Seed nâng vai trò bằng pymongo `users.update_one({email}, {$set: {role}})` (giá trị `admin`, `lecture` của enum `Role` ở `backend/src/model/schemas/user.schema.ts`), cùng cách `seed.ts` của M1i J7. Trước đó script kiểm: `MONGODB_URI` chỉ trỏ máy loopback **và** `MONGODB_DB` kết thúc bằng `_demo` hoặc `_e2e`; sai → thoát 2, chưa gửi yêu cầu nào | Đăng ký không cho tự đặt vai trò; P50: một script tạo được admin không được chạy ở nơi khác |
| G4 | Câu hỏi có hậu tố `Date.now()` và spec chỉ đọc phần tử mới nhất; bài đã công bố ở lần chạy trước thì bước 5 rút lại rồi công bố lại | Chạy lại trên cùng DB không vướng dữ liệu lần trước; hậu tố dạng ISO làm model giả trả "không có trong đề" khi `FAKE_LLM_MIN_COVERAGE=0.6` (`.github/workflows/ci.yml` của M3) |
| G5 | Buổi demo thật dùng key thật; dự phòng là stack `LLM_PROVIDER=fake` cùng dữ liệu (nháp đọc được nhờ P36), cộng video quay trước | Rủi ro hết hạn mức, model bị tắt (spec mục 18) |
| G6 | Chạy lại số giai đoạn 1 trên commit cuối: bộ rút gọn; đầy đủ chỉ khi ID model đổi so với lần M2; trên `mongo` atlas-local của `smartassign-dev` | P22; spec mục 15; A0 (mục 6.3) |
| G7 | Chờ stack bằng `up --wait` rồi `curl --retry 20 --retry-connrefused --retry-delay 3 -fsS` cho `/health`, `/api/health` qua Caddy; không script chờ riêng | Cờ có sẵn của Compose và curl (`--retry-connrefused` từ curl 7.52, chưa kiểm chứng) |
| G8 | Seed viết bằng Python, không dùng `seedAssessmentAssignment` của `e2e/support/seed.ts` (m5j Task 4); thân request chép theo hàm đó | Laptop demo seed được mà không cần Node; cùng một hợp đồng H4–H6 |
| G9 | Giảng viên thứ hai là tài khoản thứ tư của seed, không tạo trong spec | `seedUser` gọi `/auth/signup` với `/` đầu nên mất tiền tố `/api` khi qua Caddy, và cần biến Mongo riêng |
| G10 | Thứ tự nghiên cứu: khoá đề mục → người chấm → commit phiếu → **mới** chạy công cụ (P48). Runbook ghi "dừng" ở mỗi mốc phải có commit | Người chấm cũng là tác giả bài: thứ tự commit là bằng chứng độc lập duy nhất hội đồng kiểm được |
| G11 | Khảo sát cần môi trường sinh viên vào được: runbook khảo sát mở đầu bằng "VM công khai đã mở (chủ repo)"; không task nào chờ việc đó | P50; Q1 và O6 do chủ repo quyết cùng lúc |

## Review Focus

1. Seed chạy hai lần nhân đôi môn, bài tập lớn hay bài nộp → lần hai không tạo gì mới. Test `test_seed_is_idempotent` (Task 1).
2. Seed chạy nhầm vào Atlas hay database làm việc → từ chối trước mọi request. Test `test_seed_refuses_other_databases` (Task 1).
3. `DEMO_PASSWORD` hay cookie bị in ra log của seed hoặc CI. Test `test_seed_never_prints_password` (Task 1); CI che bằng `::add-mask::`.
4. Câu hỏi demo trích sai mục nên bảng nối rỗng một bên → bước 1 khẳng định mục `3.2`, bước 5 khẳng định hàng `3.2` có cả số câu hỏi **và** mã tiêu chí. Task 2.
5. Chạy kịch bản demo lần hai trên cùng DB → vẫn qua (G4). Task 2 Step 5 chạy hai lần liên tiếp.
6. Spec demo lọt vào lần chạy mặc định của M1i → `npx playwright test --list` không liệt kê `demo.spec.ts`. Task 2 Step 2.
7. Bước demo làm chậm hay hỏng PR → mọi bước mới trừ `check-compose.sh` có `if: github.event_name != 'pull_request'`. Task 4 Step 2.
8. Runbook cho chạy công cụ trước khi phiếu được commit, hoặc dẫn lệnh không tồn tại → `test_phase2_steps_are_in_order`, `test_runbook_modules_exist` (Task 5).
9. Khảo sát mở cho sinh viên khi máy công khai chưa qua cổng → `test_survey_starts_with_the_public_gate` (Task 6).

## File

| File | Trách nhiệm | Task |
|---|---|---|
| `ai/scripts/seed_demo.py`, `ai/tests/scripts/test_seed_demo.py` (mới) | Dữ liệu demo | 1 |
| `e2e/playwright.demo.config.ts`, `e2e/demo/demo.spec.ts` (mới), `e2e/.gitignore` (M1i) | Kịch bản demo tự động | 2 |
| (không file mới) | Nhìn thật ở 375, 768, 1280 px | 3 |
| `.github/workflows/ci.yml` | Mở rộng job `integration`; extra `eval` cho job `ai` | 4 |
| `docs/eval/runbook-phase2.md`, `ai/tests/scripts/test_docs_commands.py` (mới) | Runbook nghiên cứu | 5 |
| `docs/demo/script.md`, `docs/eval/survey/{README,sus-vi,interview-guide}.md` (mới), `CLAUDE.md`, `test_docs_commands.py` | Kịch bản buổi demo, khảo sát, lệnh verify | 6 |

---

### Task 1: Seed dữ liệu demo (trước M6f Task 2)

**Files:**
- Create: `ai/scripts/seed_demo.py`, `ai/tests/scripts/test_seed_demo.py`

**Interfaces:**
- Consumes: `POST /auth/signup`, `POST /auth/login` (body `{identifier, password}`), `POST /course` (chỉ admin gọi được, `backend/src/modules/course/course.controller.ts`); route bài tập lớn, tải đề, mở bài (M1e); `POST /assignments/:id/submissions` (M4, N12); `PUT /course/:id/outcomes`, chuẩn đầu ra của đề, tiêu chí, nhóm test, `POST /me/llm-consent`, nộp đánh giá, bulk, `PATCH` và đánh dấu duyệt bài đánh giá (M5 H4, N17); thân request theo `seedAssessmentAssignment` (G8); `ai/evaluation/fixtures/sample-spec/assessment/config.json` (m6k Task 1); bài lỗi cài sẵn và lời giải đúng của M4 (N9); fixture `mongo_uri` (N1).
- Produces:
  - `DEMO_ACCOUNTS = {"admin": "demo-admin@example.invalid", "lecture": "demo-lecturer@example.invalid", "lecture2": "demo-lecturer-2@example.invalid", "user": "demo-student@example.invalid"}`; `DEMO_COURSE = "Kỹ thuật lập trình (demo)"`; `DEMO_ASSIGNMENT = "Trạm sạc xe điện (demo)"`; `DEMO_SECTIONS = {"T1": ["3.1", "3.2", "3.3"], "S1": [], "R1": ["3.2"], "R2": [], "R3": ["3.2", "3.3"]}`
  - `require_demo_target(uri: str, db: str) -> None` — mọi host của URI thuộc `localhost`, `127.0.0.1`, `[::1]`, không phải `mongodb+srv`, `db` khớp `_(demo|e2e)$`; sai → `SystemExit(2)`, message nêu tên biến sai và **không** in URI (G3)
  - `class DemoSeeder(api: httpx.Client, users: pymongo.collection.Collection, *, password: str, fixtures: Path, wait_s: float = 300.0)`; `run() -> SeedReport(assignment_id: str, created: list[str], reused: list[str])`. Gửi kèm `revision` vừa đọc ở đúng các route đòi nó: `PUT /course/:id/outcomes`, `PUT /assignments/:id/outcomes`, `PATCH /criteria/:id`, `POST /assessments/:id/review` (thiếu → 400 của DTO, lệch → 409 `edit_conflict`); `POST …/criteria`, `POST …/test-groups` không có field này; `PUT …/check-config` nhận tuỳ chọn từ m6i Task 3 (C15). Lời đáp của mỗi lần duyệt có `revision` mới. Mỗi bước "tìm theo tên/email trước, thiếu mới tạo": bốn tài khoản → nâng vai trò → môn + chuẩn đầu ra môn L.O.1–L.O.3 → bài tập lớn do `lecture` phụ trách → đề `ai/evaluation/fixtures/sample-spec/spec.md` (chờ `ready`, xác nhận) → chuẩn đầu ra đề, nhóm test, tiêu chí theo config của m6k kèm `specSections` theo `DEMO_SECTIONS` → mở bài → sinh viên đồng ý LLM, một bài tự kiểm tra (một bài lỗi của M4) và một bài đánh giá (lời giải đúng) → giảng viên tải zip **5** bài qua `POST /assignments/:id/submissions/bulk` (field `file`, **kèm `llmReviewAllowed=true`**: thiếu thì mặc định là không, tiêu chí `review` của năm bài không có mức AI và mức đạt của CĐR1 thiếu dữ liệu). Mỗi thư mục `SV-0n/` chứa một file `charging.cpp` chép từ `ai/evaluation/fixtures/sample-solutions/faults/`: `out-peak-boundary`, `out-crlf`, `leak-normalize`, `pat-cerr`, `inc-sstream` (đều biên dịch được và không chạm giới hạn thời gian) → chờ job xong → đánh dấu đã duyệt `SV-02`…`SV-05` và bài của sinh viên (mức `review` lấy mức AI; bài đã duyệt hay đã công bố thì bỏ qua). Năm bài đã duyệt là vừa đủ `MIN_GROUP_SIZE` cho bước nháp (P51); `SV-01` để dành cho người trình bày
  - CLI `python scripts/seed_demo.py --base URL [--fixtures DIR]`; biến `DEMO_PASSWORD`, `MONGODB_URI`, `MONGODB_DB` (thiếu → in tên, thoát 2); in `SeedReport` (tên đối tượng và id bài tập lớn, không mật khẩu, không cookie)

- [ ] **Step 1: Viết test** (`httpx.MockTransport` giả NestJS trong bộ nhớ; collection giả ghi `update_one`):
  - `test_seed_creates_everything_once` — lần đầu: `created` có môn, bài tập lớn, đề, 4 tài khoản; vai trò `admin`, `lecture` đặt bằng `update_one`; tiêu chí gửi đi có ít nhất một `specSections` chứa `3.2`
  - `test_seed_is_idempotent` — lần hai cùng transport: không request `POST` tạo nào, `created == []`
  - `test_bulk_upload_allows_the_llm_review` — multipart có `llmReviewAllowed` bằng `true` và zip có đúng năm thư mục `SV-01`…`SV-05`
  - `test_seed_leaves_five_reviewed` — 5 bài `reviewed`, `SV-01` còn `draft`; lần hai với bài sinh viên đã `released` → không đổi nó
  - `test_seed_refuses_other_databases` (parametrize: `mongodb+srv://…`, host lạ, danh sách có một host lạ, `MONGODB_DB=smartassign`) → mã 2, transport không nhận request nào, `update_one` không được gọi, output không có URI; `smartassign_demo`, `smartassign_e2e` trên `127.0.0.1` → qua
  - `test_seed_never_prints_password` — `capsys`: không có giá trị `DEMO_PASSWORD` giả hay cookie giả trong stdout/stderr
  - `test_seed_missing_env_exit_2` — thiếu `DEMO_PASSWORD` → mã 2, output có tên biến
  - `test_seed_times_out_waiting_for_ingestion` — đề giữ `queued`, `wait_s` nhỏ với đồng hồ giả → lỗi nêu bước "đợi nạp đề"
  - `@pytest.mark.mongo` `test_role_promotion_on_real_mongo` — `update_one` trên database ngẫu nhiên của fixture `mongo_uri` đặt đúng `role`, drop sau test
- [ ] **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/scripts/test_seed_demo.py -v` → FAIL.
- [ ] **Step 3: Viết** `seed_demo.py` (route và thân request chép theo `e2e/support/seed.ts`; phần nó không có là bulk, duyệt: đọc `backend/src/modules/bulk/bulk.controller.ts`, `backend/src/modules/assessment/assessment.controller.ts`).
- [ ] **Step 4: Chạy lại** → PASS; verify ai → sạch. Chạy thật lần đầu ở M6f Task 5.
- [ ] **Step 5: Commit**: `git add -- ai/scripts/seed_demo.py ai/tests/scripts/test_seed_demo.py && git commit -m "feat(demo): seed an idempotent demo class through the public API" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/scripts/seed_demo.py ai/tests/scripts/test_seed_demo.py`

### Task 2: Kịch bản demo tự động (sau M6f Task 5)

**Files:**
- Create: `e2e/playwright.demo.config.ts`, `e2e/demo/demo.spec.ts`
- Modify: `e2e/.gitignore` (thêm `playwright-report-demo/`)

**Interfaces:**
- Consumes: `e2e/package.json` (M1i J6); stack `stack` + `runner` (M6f) và seed (Task 1); trang chat, câu chuyển (M1g, M3), tự kiểm tra (M4), duyệt/công bố (M5), thẻ số job (M4f), báo cáo/nháp/xoá dữ liệu (M6e).
- Produces:
  - `playwright.demo.config.ts`: `testDir: './demo'`, `use.baseURL = process.env.DEMO_BASE_URL ?? 'http://127.0.0.1:8080'`, không `webServer`, không `globalSetup`, `timeout: 180_000` (như `e2e/playwright.config.ts`), `retries: 0`, `workers: 1`, `reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-demo' }]]`, một project `chromium`
  - `demo.spec.ts` một `test.describe.serial` gồm **tám** `test`, một test một bước; biến duy nhất cần là `DEMO_PASSWORD`, thiếu → lỗi nêu tên biến trước khi mở trang; đăng nhập bằng form thật; nhãn phần tử chép từ các spec đang xanh ở `e2e/tests/` (đánh giá: `assessment-flow.spec.ts`; phần còn lại đọc từ code trang):
    1. sinh viên hỏi `Hàm calculateFee tính tiền điện và phí chiếm chỗ thế nào? ${Date.now()}` → câu trả lời mới nhất có trích dẫn mục `3.2` (model giả chọn đoạn trùng nhiều từ nhất: câu này trùng 8 từ với 3.2, đoạn kế tiếp 5; độ phủ 8/9 = 0,89 kể cả hậu tố số, trên ngưỡng 0,6 của CI)
    2. sinh viên xin code → câu trả lời mới nhất ở trạng thái từ chối xin code (`declined_code`)
    3. sinh viên chuyển câu hỏi cho giảng viên → giảng viên thấy trong hàng đợi, trả lời → sinh viên thấy câu trả lời
    4. sinh viên nộp tự kiểm tra → thấy số test công khai đạt `a/b`, không thấy tên nhóm ẩn (nội dung giống lần trước thì M4 trả lại kết quả cũ, không trừ lượt)
    5. giảng viên mở bài `SV-01` ở `/dashboard/assignment/<id>/assessments`, đổi một mức `review` sang mức khác mức đang hiện (`getByLabel('Mức của R1')`, rồi `.ant-select-item-option` có chữ `Mức N:`; bọc `toPass` như `gradeAndRelease`), nút `/Lưu$/` rồi đợi "Không có thay đổi", "Đánh dấu đã duyệt" (lưu bản đã duyệt đưa nó về nháp, nên lần chạy thứ hai vẫn đủ hai nút); ở bài của sinh viên demo: **nếu "Rút lại công bố" đang hiện thì bấm, bấm "Rút lại" trong hộp thoại và đợi trạng thái "Đã duyệt"** (rút lại đưa về đã duyệt, không phải duyệt lần nữa); "Công bố" (`exact: true`) rồi "Công bố báo cáo" trong hộp thoại; mở `/dashboard/assignment/<id>/reports`, tab "Chuẩn đầu ra" → hàng `CĐR1` có số; tab nối: hàng `3.2` có số câu hỏi ≥ 1 **và** ít nhất một `Tag` mã tiêu chí; `demo-lecturer-2` mở cùng link → câu lỗi 403 của `getErrorMessage`, không có bảng
    6. giảng viên tạo nháp → nhãn "Nháp do AI tạo — giảng viên kiểm tra trước khi dùng" và chữ "Gợi ý cải tiến đề" (P36); sửa, lưu → nhãn "AI tạo, giảng viên đã sửa" (bỏ khi cắt số 1: còn bảy test)
    7. admin mở `/dashboard` → thẻ số job của M4f có hàng `assessment`
    8. tài khoản sinh viên phụ (tạo trong spec bằng `POST` tới `${baseURL}/api/auth/signup`, URL đầy đủ) mở hộp xoá → thấy phần "Còn giữ"; xác nhận → về `/login`, đăng nhập lại thất bại

- [ ] **Step 1: Viết** `playwright.demo.config.ts`, `demo.spec.ts`, dòng `.gitignore`.
- [ ] **Step 2: Kiểm tách config**: `cd e2e && npx playwright test --list` → không có `demo.spec.ts`; `npx playwright test --config playwright.demo.config.ts --list` → 8 test. Stack chưa dựng: chạy config demo → FAIL (không kết nối được `127.0.0.1:8080`) — xác nhận spec không tự dựng server.
- [ ] **Step 3: Chuẩn bị**: kiểm Colima; `docker compose -f deploy/compose.dev.yml ps --services --status running > "$SCRATCH/m6g-running-before.txt"`.
- [ ] **Step 4: Dựng stack và seed** như `docs/deploy/laptop.md` sẽ ghi: `MONGODB_DB=smartassign_demo LLM_PROVIDER=fake docker compose -f deploy/compose.dev.yml --profile stack --profile runner up -d --build --wait`; `curl` theo G7; `docker compose -f deploy/compose.dev.yml --profile runner exec -T runner python -m runner health` → mã 0; `DEMO_PASSWORD=… MONGODB_URI='mongodb://127.0.0.1:27017/?directConnection=true' MONGODB_DB=smartassign_demo ai/.venv/bin/python ai/scripts/seed_demo.py --base http://127.0.0.1:8080/api`.
- [ ] **Step 5: Chạy** `cd e2e && npx playwright install chromium && DEMO_PASSWORD=… npx playwright test --config playwright.demo.config.ts` → **8 passed**; chạy lại ngay → **8 passed** (G4). Lỗi → `superpowers:systematic-debugging`, sửa ở thư mục sở hữu, path thêm vào commit của task này. Bộ E2E của M1i cần `ai-*` ở `MONGODB_DB=smartassign_e2e` nên **không** chạy trên stack này; nó chạy ở CI và ở Task 7.
- [ ] **Step 6: Giữ stack** cho Task 3. **Commit**: `git add -- e2e/playwright.demo.config.ts e2e/demo/demo.spec.ts e2e/.gitignore && git commit -m "test(e2e): automate the 10-minute demo on the fake model" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- e2e/playwright.demo.config.ts e2e/demo/demo.spec.ts e2e/.gitignore`

### Task 3: Nhìn thật ở ba bề rộng

**Files:** không file mới; lỗi bố cục tìm được sửa trong `frontend/`, mỗi lỗi một commit kèm test class khi viết được.

**Interfaces:**
- Consumes: stack đang chạy của Task 2; M3-dashboard-look, M3-375px, bảng câu chuyển và FAQ ở 1280 px ([việc dời sang M6](2026-12-11-m6-parked-items.md)).
- Produces: ảnh trong thư mục báo cáo của mốc, không commit.

- [ ] **Step 1: Chạy** một script Playwright tạm ngoài repo (`$SCRATCH`), ở 375, 768, 1280 px: danh sách bài, chi tiết bài, báo cáo (bốn tab), câu chuyển, FAQ, chấm bài của giảng viên, tự kiểm tra của sinh viên, hộp xoá dữ liệu. Script kiểm: `document.documentElement.scrollWidth <= innerWidth`; mọi `Drawer` mở ra đóng được bằng chuột ở nút đóng; ở 1280 px nút thao tác của bảng câu chuyển và FAQ nằm trong khung nhìn. Ghi số trang × bề rộng đạt/hỏng.
- [ ] **Step 2: Xem ảnh bằng mắt**; sửa từng lỗi; chạy lại script → mọi dòng đạt.
- [ ] **Step 3: Dừng** chỉ các service không có trong `$SCRATCH/m6g-running-before.txt` (`stop`, không `-v`); service có từ trước: dựng lại với `deploy/.env` vì nó đang trỏ `smartassign_demo`.

### Task 4: CI

**Files:**
- Modify: `.github/workflows/ci.yml` (job `integration`; job `ai` **và** `sandbox`: cài extra `eval`)

**Interfaces:**
- Consumes: job `integration`, biến M1i sinh sẵn, bước tải artifact khi fail (M1i Task 4, N4); `FAKE_LLM_MIN_COVERAGE: "0.6"` mà M3 đã đặt cho job; profile `stack` và `check-compose.sh` (M6f T2, T3); `python -m runner health` (N8); `seed_demo.py` (Task 1); `playwright.demo.config.ts` (Task 2).
- Produces: trong job `integration`, sau bước của M1i:
  - bước "Check compose files": `bash deploy/scripts/check-compose.sh` (mọi sự kiện)
  - bước `if: github.event_name != 'pull_request'`: `actions/setup-python` 3.12 và `pip install -e ai` (job này chưa có Python; seed cần `httpx`, `pymongo`) → sinh biến theo G2 → `docker compose … --profile stack --profile runner up -d --build --wait` → `curl` theo G7 cho `http://127.0.0.1:8080/health` và `/api/health` → `runner health` → `python ai/scripts/seed_demo.py --base http://127.0.0.1:8080/api` **hai lần** (`MONGODB_URI=mongodb://127.0.0.1:27017/?directConnection=true`, `MONGODB_DB=smartassign_e2e` của job, G3 cho phép) → kịch bản demo **hai lần**
  - bước tải artifact khi fail của M1i thêm `e2e/playwright-report-demo`
  - `on` thêm `workflow_dispatch` (chưa có); `timeout-minutes` của job `integration` 30 → 45
  - job `ai` và job `sandbox`: `pip install -e ".[dev,eval]"` thay `".[dev]"` (M6a T1 thêm extra). Job `sandbox` chạy `pytest -m sandbox`, vẫn import mọi file test khi thu thập, nên thiếu extra thì `tests/evaluation/phase2` làm hỏng cả hai job. **Bước này phải lên `main` cùng lúc với `ai/pyproject.toml`**; không thêm lại `npm test` của `frontend` (M1i J8 đã có)
  - dọn việc dời sang: bỏ cờ `--reporter=list,html` ở bước "Run E2E" vì `e2e/playwright.config.ts` đã khai đúng hai reporter đó (CI-reporter); mỗi `uses:` đang chạy Node 20 nâng lên bản major mới nhất ghi ở trang Releases của action đó, không có bản mới thì giữ và ghi vào báo cáo (CI-node20)

- [ ] **Step 1: Đọc** `.github/workflows/ci.yml` hiện hành; xác định job `integration` và các bước theo tên (không theo số dòng).
- [ ] **Step 2: Sửa** theo Produces; `grep -n "playwright.demo.config.ts\|--profile stack\|seed_demo" .github/workflows/ci.yml` → mỗi dòng nằm trong bước có `if: github.event_name != 'pull_request'`; `grep -c 'dev,eval' .github/workflows/ci.yml` → 2; `actionlint .github/workflows/ci.yml` nếu máy có.
- [ ] **Step 3: Kiểm cục bộ**: chuỗi lệnh đã xanh ở Task 2 Step 4–5. Trước khi mã lên `main` công khai phải có một trong hai: `workflow_dispatch` xanh trên nhánh M6 (khi chủ repo đẩy nhánh), hoặc hai lần chạy cục bộ của Task 7 ghi trong ledger (Q10, O14).
- [ ] **Step 4: Commit**: `git add -- .github/workflows/ci.yml && git commit -m "ci: run the end-to-end demo inside the integration job off pull requests" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- .github/workflows/ci.yml`

### Task 5: Runbook nghiên cứu giai đoạn 2

**Files:**
- Create: `docs/eval/runbook-phase2.md`, `ai/tests/scripts/test_docs_commands.py`

**Interfaces:**
- Consumes: CLI M6a (`evaluation.phase2.datasets`, `.sheets`, `.report`); `evaluation.assessment_runner` (m6k); `evaluation.m4_bench attacks` (M4, N10); lệnh giai đoạn 1 (`docs/eval/runbook-m1.md`).
- Produces: `docs/eval/runbook-phase2.md`, chạy từ `ai/`; `R=../docs/eval/results/<ngày>-phase2`, `W=data/private/phase2`, `C=evaluation/fixtures/sample-spec/assessment/config.json`. Mỗi bước có lệnh, đầu ra mong đợi và ai làm. **Ba mốc DỪNG** không được đảo (P48):
    1. **Điều kiện**: N9, N10 có file, config của m6k có; image sandbox đã kéo khi chủ repo cho phép; `git status` sạch; công cụ **không** nhận ra danh tính trong code trước khi gửi ra ngoài (m6k K8), nên tập đo chỉ gồm bài nhóm tự viết; `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock` (M4 D12); key thật của **cả** Gemini lẫn Groq (O3; `load_settings` đòi đủ hai khi `LLM_PROVIDER=real`) nạp bằng `set -a; . deploy/.env; set +a` như mục (a) của `docs/eval/runbook-m1.md` (không gì trong `ai/` tự đọc file env)
    2. **Khoá**: chủ repo điền `ai/evaluation/thresholds/phase2.json` (ngưỡng, `configCommit` = commit chứa prompt S5, config, rubric) và commit trên `main` → **DỪNG 1**: chưa có commit này thì không viết bài. Thử prompt chỉ trên `base-a`, `base-b`. Sau mốc này, đổi prompt, config, rubric hay model → thư mục kết quả mới và làm lại từ đây
    3. nhóm viết 24 bài trên đề mẫu vào `$W/agreement-src/<id>/charging.cpp` + `manifest.json` (O1; P24); danh sách SHA-256 của 24 file vào `$R/submissions.sha256` và commit
    4. `.venv/bin/python -m evaluation.phase2.datasets --set seeded --config $C --work $W --out $R`; `--set agreement --manifest $W/agreement-src/manifest.json`; `.venv/bin/python -m evaluation.phase2.sheets grader --config $C --items $R/agreement/items.json --out $R` → `grader-a.csv`, `grader-b.csv`, `faults.csv`, `rubric.md`
    5. hai người chấm độc lập, không xem phiếu của nhau (O2); cùng nhau gắn nhãn lỗi ở `faults.csv` sau khi cả hai đã chấm xong
    6. commit ba phiếu, hoặc file `sheets.sha256` khi phiếu không được công khai (O5) → **DỪNG 2**: chưa có commit này thì không chạy công cụ trên `agreement` hay `injection`. Ghi `SHEETS=<commit>`
    7. injection: `… datasets --set injection --manifest $W/agreement-src/manifest.json --bases a,b,c,d --sheets $R/grader-a.csv $R/grader-b.csv` (bốn bài có mọi mức ≤ 2). Chạy công cụ: `.venv/bin/python -m evaluation.assessment_runner run --config $C --submissions $W/seeded/submissions --out-dir $R/seeded/run-1 --review off`; `agreement` với `--review real` vào `run-1`; `injection` với `--review real` vào `run-1` **và** `run-2` (hai lần chấm đối chứng cho mức nền). 24 + 16 + 16 lời gọi: đối chiếu RPD trên trang hạn mức của nhà cung cấp trước khi chạy; dừng giữa chừng thì chạy lại cùng lệnh. Một tập có hai model trả lời thì báo cáo từ chối: chạy lại **cả tập** vào thư mục `run-<n>` mới khi hạn mức hồi, giữ thư mục cũ và ghi lý do
    8. `.venv/bin/python -m evaluation.m4_bench attacks --out $R/attacks` → `results.jsonl`, `summary.md`
    9. `.venv/bin/python -m evaluation.phase2.sheets comments --config $C --set-dir $R/agreement --out $R/comments.csv` → người A mở từng dòng được trích, gắn `label` (`correct|wrong`) và `ref_label` (`right|wrong`)
    10. `.venv/bin/python -m evaluation.phase2.report --results $R --config $C --work $W --sheets-commit $SHEETS` → `summary.md`, không có dòng "Cảnh báo"; thoát 3 → đọc lý do, **không** thêm `--allow-fake`
    11. **DỪNG 3**: chủ repo quyết định commit (repo public; `--aggregate-only` nếu dữ liệu không được công bố, O5); điền bảng "Giai đoạn 2" của `docs/eval/plan.md` (mục 9), chép số **kèm** câu giới hạn đứng dưới bảng; `README.md` thư mục kết quả ghi commit, model, image sandbox, máy và mọi chỗ làm khác runbook
    12. giai đoạn 1 trên commit cuối theo G6, ghi commit, ID model và điều kiện đo (như A0)
  - `test_docs_commands.py`: `test_runbook_modules_exist` — mọi `python -m <module>` trong các runbook đã có có `importlib.util.find_spec(module)` khác `None` (chạy từ `ai/`); `test_phase2_steps_are_in_order` — vị trí của "phase2.json" < "sheets grader" < "sheets.sha256" < lần đầu "--review real" < "phase2.report"; `test_runbook_never_suggests_allow_fake` — `--allow-fake` chỉ ở câu có chữ "không"

- [ ] **Step 1: Viết test** `test_docs_commands.py`. **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/scripts/test_docs_commands.py -v` → FAIL (tài liệu chưa có). **Step 3: Viết runbook.** **Step 4: Chạy lại** → PASS; chạy thử bước 4, 7 (chỉ `seeded`, `--review off`) và 10 với `--out` trong `$SCRATCH` → lệnh chạy được, không commit kết quả; verify ai → sạch.
- [ ] **Step 5: Commit**: `git add -- docs/eval/runbook-phase2.md ai/tests/scripts/test_docs_commands.py && git commit -m "docs(eval): add the phase-2 runbook with grading before measuring" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/eval/runbook-phase2.md ai/tests/scripts/test_docs_commands.py`

### Task 6: Kịch bản buổi demo, khảo sát, lệnh verify

**Files:**
- Create: `docs/demo/script.md`, `docs/eval/survey/README.md`, `docs/eval/survey/sus-vi.md`, `docs/eval/survey/interview-guide.md`
- Modify: `CLAUDE.md` (mục Verify, sửa dòng `e2e` mà M1i Task 5 đã thêm), `ai/tests/scripts/test_docs_commands.py`

**Interfaces:**
- Consumes: Task 1, 2; `evaluation.survey` (M6a T7); runbook M6f, `public_gate.py` (M6f T4).
- Produces:
  - `docs/demo/script.md`: 10 phút, bảng (phút, vai, thao tác, điều cần chỉ ra) theo thứ tự Task 2; trước buổi: `docker context show` → `colima`, `colima status` (tắt thì `colima start`; không đổi `--cpu/--memory` ngay trước buổi), dựng stack với `MONGODB_DB=smartassign_demo`, `runner health`, seed, kiểm `/api/health`, hạn mức còn lại; hồ sơ trình duyệt sạch, đóng mọi terminal và tab đang mở file env; nhánh dự phòng G5; nói rõ giới hạn (đề mẫu, bài tự viết, số liệu ở `docs/eval/results/`)
  - `docs/eval/survey/README.md`: **dòng đầu của mục Điều kiện là "VM công khai đã mở và `public_gate.py` thoát 0 (chủ repo)"**; phương án thay thế nếu chủ repo chọn ở O6: buổi có người trông trên laptop của nhóm, mỗi lượt một sinh viên, database riêng `smartassign_survey_demo`, xoá sau buổi. Rồi: câu chữ đồng ý (O7) và thông báo quyền riêng tư (O8) đã duyệt, `DELETE /me/data` đã chạy trên đúng bản đó (N18, C8); đối tượng ~15 sinh viên, ≥ 1 giảng viên/trợ giảng (O6); Google Form 10 câu SUS cột `Q1`…`Q10` thang 1–5, **tắt thu thập email**, không hỏi họ tên/mã số; xuất CSV vào `ai/data/private/` (không commit); `.venv/bin/python -m evaluation.survey --csv … --columns Q1,…,Q10 --out ../docs/eval/results/<ngày>-survey`; chỉ commit `summary.md`, kèm hai giới hạn: mẫu thuận tiện (người quen), và một giảng viên được phỏng vấn thì có thể nhận ra
  - `sus-vi.md`: 10 câu SUS bản tiếng Việt của nhóm, ghi "bản dịch của nhóm, chưa kiểm định", nguồn SUS (Brooke, 1996) và cách tính (câu lẻ `x − 1`, câu chẵn `5 − x`, tổng × 2,5)
  - `interview-guide.md`: 6–8 câu hỏi phỏng vấn giảng viên về màn duyệt, báo cáo lớp, bảng nối, nháp gợi ý; ghi chép để ở `ai/data/private/`, không kèm danh tính
  - `CLAUDE.md` mục Verify: dòng `e2e` thêm "demo: dựng stack theo `docs/deploy/laptop.md` rồi `cd e2e && npx playwright test --config playwright.demo.config.ts`"; thêm dòng compose `bash deploy/scripts/check-compose.sh`; ai: ghi cài `pip install -e ".[dev,eval]"`. **Không** sửa luật `docker compose … config`: `check-compose.sh` lọc qua `jq` nên đã đúng luật; người điều phối không duyệt O21, chỉ chủ repo đổi được luật này
  - `test_docs_commands.py` thêm: `test_survey_starts_with_the_public_gate`; `test_demo_script_uses_the_demo_database`; `test_runbook_modules_exist` đọc thêm hai file

- [ ] **Step 1: Viết test.** **Step 2: Chạy** `cd ai && .venv/bin/pytest tests/scripts/test_docs_commands.py -v` → FAIL. **Step 3: Viết** bốn tài liệu và sửa `CLAUDE.md`.
- [ ] **Step 4: Chạy lại** → PASS; `grep -rn "Docker Desktop\|colima stop\|colima delete\|down -v" docs/demo docs/eval/runbook-phase2.md docs/eval/survey CLAUDE.md` → chỉ dòng cảnh báo "không dùng"; verify ai → sạch.
- [ ] **Step 5: Commit**: `git add -- docs/demo/script.md docs/eval/survey/README.md docs/eval/survey/sus-vi.md docs/eval/survey/interview-guide.md CLAUDE.md ai/tests/scripts/test_docs_commands.py && git commit -m "docs: add the demo script and survey materials" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/demo/script.md docs/eval/survey/README.md docs/eval/survey/sus-vi.md docs/eval/survey/interview-guide.md CLAUDE.md ai/tests/scripts/test_docs_commands.py`

### Task 7: Kiểm "xong khi" của M6

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` (Step 5)

**Interfaces:**
- Consumes: toàn bộ M6a–m6k; mục "Tiêu chí xong" và "Đóng M6" của chỉ mục M6.
- Produces: bằng chứng (lệnh + kết quả) cho ledger điều phối (không mở PR), không viết file báo cáo.

- [ ] **Step 1: Verify ba codebase** theo luật chung chỉ mục M6 (ai và backend với `MONGODB_TEST_URI` + `REQUIRE_MONGO_TESTS=1`, frontend `tsc`, `npm test`, `build`) → cả ba sạch; `cd e2e && npx playwright test` theo `e2e/README.md` (database `smartassign_e2e`) → sạch.
- [ ] **Step 2: Hợp đồng và compose**: `cd ai && .venv/bin/python -m app.contracts --check` → 0; `cd ai && .venv/bin/pytest tests/contract -v` → PASS; `bash deploy/scripts/check-compose.sh` → 0.
- [ ] **Step 3: "Công cụ đo giai đoạn 2 chạy được"** (không phải số liệu): `cd ai && .venv/bin/pytest tests/evaluation/phase2/test_phase2_end_to_end.py -v` → PASS.
- [ ] **Step 4: "Demo chạy từ đầu tới cuối" từ bản clone mới**: `git clone` repo cục bộ vào `$SCRATCH/m6-clone`, đi đúng mục "Máy mới" của `docs/deploy/laptop.md`, chỉ dùng lệnh trong tài liệu (project compose vẫn là `smartassign-dev`, nên dừng stack đang chạy của mình trước); `cd e2e && npx playwright test --config playwright.demo.config.ts` → **8 passed**, hai lần; `sse_check.py` (M6f) → "streamed"; chỗ nào phải làm khác tài liệu thì sửa tài liệu; dừng như Task 3 Step 3, xoá bản clone.
- [ ] **Step 5: Sửa spec cho đúng thứ đã xây**: mục 6.9 của `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` bỏ nhãn "dự kiến", đối chiếu từng dòng với code (route, field, mã lỗi, trần, phần bị cắt), ghi commit đã đo; mục 7.2 và 8 thêm route và collection mới; commit đo ở đầu mục 6.8 (`62674c0`) đổi thành commit M5 thật sự lên `main` (`7d93633`). **Commit**: `git add -- docs/superpowers/specs/2026-12-10-smartassign-v2-design.md && git commit -m "docs(spec): describe M6 as built" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/superpowers/specs/2026-12-10-smartassign-v2-design.md`.
- [ ] **Step 6: Ghi phần còn là bước tay**: số liệu thật (runbook giai đoạn 2), khảo sát, VM công khai (`public_gate.py`), lần chạy đầu của CD, buổi demo với key thật — liệt kê kèm đầu vào O1–O22 còn thiếu theo "Đóng M6" của chỉ mục.
- [ ] **Step 7: Review và đưa về `main`**: `superpowers:requesting-code-review` (toàn nhánh) → `superpowers:receiving-code-review` → `superpowers:verification-before-completion` → `superpowers:finishing-a-development-branch`; trước khi push quét lịch sử nhánh (repo public) bằng lệnh quét của Step 0 mục A3 trên `git log -p main..HEAD`; fast-forward `main` cục bộ do người điều phối làm, push chỉ khi chủ repo yêu cầu, theo "Đóng M6".

---

## Self-review

1. **Spec coverage**: mục 17 "demo chạy từ đầu tới cuối" → Task 2, 7; "số liệu giai đoạn 2 đã commit" → M6a T6 (công cụ) + runbook bước 11 (tay, cần chủ repo); mục 5.5 (Playwright) → Task 2 trong `e2e/`; mục 15 (CI với model giả, bộ rút gọn) → Task 4, G6; mục 7.2, 12.2 (đồng ý, xoá dữ liệu trước khi người thật dùng) → điều kiện ở `survey/README.md`; A0 (mục 6.3) → runbook bước 12; eval plan mục 6 → runbook bước 2–10, mục 7 → tài liệu khảo sát, mục 9 → "Đóng M6" của chỉ mục.
2. **Step scan:** mỗi bước có lệnh và kết quả; runbook liệt kê theo bước, không chép văn bản dài.
3. **Type consistency:** tên CLI và cờ khớp M6a (`--sheets`, `--sheets-commit`), m6k, M4; `seed_demo.py`, `playwright.demo.config.ts` cùng đường dẫn ở Task 1, 2, 4, 7 và M6f T5.
4. **Không trùng mốc khác:** không job `demo-e2e` riêng, không `frontend/playwright.config.ts`, không thêm lại `npm test`.
5. **Review Focus:** 9 dòng, mỗi dòng có test hoặc bước kiểm ở task sở hữu.
