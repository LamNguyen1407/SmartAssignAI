# M2g — Tích hợp M2: kiểm hợp đồng, E2E quota, cấu hình chung, runbook M2, tài liệu và verify cuối — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Ba lane của M2 chạy cùng nhau: bản sao fixture F9–F12 được kiểm trùng và F10 suy ra được từ F9; luồng hết quota chạy E2E trên stack thật; compose dev và file mẫu có đủ biến mới; runbook M2 đủ để người điều phối hoặc chủ repo chạy A1, A2, tập guardrail, P/R bộ chặn code, chọn tổ hợp model và sinh bảng ablation ba nhánh trong `docs/eval/results/`, và cả chuỗi lệnh đó đã chạy thử với model giả; spec có mục 6.5 ghi phần bổ sung của M2. Lần đo với nhà cung cấp thật, review toàn nhánh và việc đưa về `main` **không** thuộc người thực hiện plan này (mục "Bước của người điều phối/chủ repo" ở cuối).

**Architecture:** Như M1i: sub-plan duy nhất sửa file dùng chung (`deploy/`, `.github/`, `docs/` trừ file plan, `e2e/`, `CLAUDE.md`, `.claude/`, file ở gốc). Chạy sau khi M2a–M2f đã commit; lúc đó không còn lane nào chạy nên được sửa thêm trong `ai/`, `backend/`, `frontend/` khi kiểm hợp đồng hay E2E tìm ra lệch (mỗi chỗ sửa thêm path vào lệnh commit của task đó).

**Tech Stack:** như M1i (Colima, Docker Compose, MongoDB Atlas local 8.0.4, Playwright 1.65.2, GitHub Actions); không thêm dependency.

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) (số dòng spec và eval plan tính tại HEAD của nhánh M2 ngày 2026-12-23) mục 13 (ba nhánh), 15 (dòng 526-536), 17 (hàng M2 dòng 568, thứ tự cắt dòng 576); [kế hoạch đánh giá](../../eval/plan.md) mục 3-5, 8, 9; [chỉ mục M2](2026-12-11-m2-index.md) (K11–K15, F9–F12, O1–O9, "Quyết định của người điều phối", "Cổng merge"); [M1i](2026-12-11-m1i-integration.md) (J2, J4, J7, J8, J9, J13).

## Global Constraints

- **Luật chung:** `.superpowers/sdd/shared-constraints.md` thắng khi lệch với plan này; sau đó là spec, chỉ mục M2, rồi plan này. Cài gói mà task ghi tên và phiên bản là **đã duyệt (shared constraints)**, không hỏi lại. Bước cần chủ repo (Atlas cluster, gọi nhà cung cấp thật, push): không làm, ghi "Pending owner: …" vào báo cáo rồi làm tiếp phần còn lại.
- Chạy sau khi lane `ai` (M2a–M2d), `backend` (M2e), `frontend` (M2f) đã xong và commit, trên nhánh `m2-retrieval-guardrail`. Không push, không đổi nhánh, không sửa `main`, không merge, không chạy superpowers:finishing-a-development-branch.
- **Commit** (luật chung chỉ mục M2): mỗi bước Commit chạy đúng lệnh ghi sẵn `git add -- <paths> && git commit -m "<msg>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <cùng paths>`; xoá file bằng `rm`; không `git add -A`/`.`, `git stash`, `git reset`, `git checkout`; `index.lock: File exists` → đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần, không xoá lock. Task phải sửa thêm file trong lane thì thêm path vào **cả hai** danh sách.
- **Colima:** `docker context show` in `colima`; chỉ project `smartassign-dev` (`docker compose -f deploy/compose.dev.yml …`) và `docker run --rm`; không dừng, xoá, khởi động lại container của project khác; `down` không bao giờ kèm `-v`, tài liệu do plan này viết cũng không có lệnh đó; không `colima stop|start|delete`.
- Không in giá trị `env.txt`, `.env*`; không chạy `docker compose … config` hay `docker inspect` mà không lọc qua `jq` lấy tên khoá (M1i). File mẫu chỉ có tên biến và giá trị mặc định không bí mật.
- Không tên người thật, MSSV trong tài khoản test, fixture, tài liệu, kết quả đo; câu hỏi và khối code là bộ tự viết (Q10) hoặc bộ chuẩn của chủ đồ án (O4) không chứa bài làm thật.
- Kéo image cho `smartassign-dev`, `npm ci`, trình duyệt Playwright: đã duyệt (shared constraints). **Không** gọi Gemini/Groq, không chạm Atlas cluster, không `git push`, không đọc `deploy/.env`: đó là bước của người điều phối/chủ repo. Tag `v1-baseline` không bị dời, xoá, ghi đè.
- Verify cuối: các dòng Verify của `CLAUDE.md` (bản M1i) — `ai`, `backend` có `MONGODB_TEST_URI` và `REQUIRE_MONGO_TESTS=1`, `frontend` (`npx tsc --noEmit && npm test && npm run build`), `e2e`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| G1 | Mở rộng `test_cross_lane_fixtures.py` của M1i bằng tham số hoá cặp suy ra (`answer-stream.sse` → `chat-stream.sse`, id `…0704`/`…0703`; `answer-stream-retrieval.sse` → `chat-stream-retrieval.sse`, id `…0706`/`…0705`), không viết test mới | Test M1i đã lặp qua mọi file để kiểm bản sao trùng (J4); chỉ phần "suy ra" đang ghi cứng tên F5/F6 |
| G2 | E2E quota chèn sẵn bộ đếm `chatquotas` bằng driver cho **cả** ngày Việt Nam hiện tại và ngày kế tiếp với `count = 30` của sinh viên mới, rồi hỏi qua giao diện; không đổi `CHAT_DAILY_QUOTA` của `webServer` | Không ảnh hưởng E2E của M1 (mỗi test một sinh viên mới, J7); chèn hai ngày để không chập chờn khi chạy sát 00:00 giờ Việt Nam |
| G3 | Không có E2E cho `retrieval`: ép chế độ cần đổi `FULL_CONTEXT_TOKEN_BUDGET` của `ai-api` cho cả stack E2E và chờ search index của Atlas local | Đường `retrieval` đã có test với MongoDB thật ở M2a, M2b và kiểm khói M2b; F9/F10 kiểm hợp đồng tĩnh. Chi phí nếu sai: lệch giữa NestJS và `ai-api` ở `retrieval` chỉ lộ khi chạy runbook (Task 4 bước A1 chạy qua `ai-api` thật) |
| G4 | CI không thêm job: job `ai` của M1i đã dựng `mongo` (Atlas local, có search) và chạy `pytest` với `REQUIRE_MONGO_TESTS=1`; job `integration` chạy E2E mới tự động | J8 của M1i; Q6 không thêm `workflow_dispatch` có secret |
| G5 | Đổi search index trên cluster Atlas là **bước của chủ repo, chưa duyệt (O3)**: runbook ghi thành một phụ lục riêng (xoá ba index cũ bằng giao diện Atlas, rồi `python -m app.search_indexes --wait 600`), không bước nào của M2 phụ thuộc vào nó; mọi phép đo M2 chạy trên Atlas local | Hạn mức 3 search index của Free (Q7); `ai-api` chỉ tạo index còn thiếu, không xoá (K15); eval A0 cũng đo trên Atlas local (spec dòng 205) |
| G6 | Kết quả M2 ở `docs/eval/results/<YYYY-MM-DD>-m2-<nhánh>-<tập>/` cho từng lần chạy, `docs/eval/results/<YYYY-MM-DD>-m2-ablation/` cho `manifest.json`, bảng, P/R bộ chặn, `model-selection.md`; cột A0 trỏ tới `docs/eval/results/2026-12-13-a0-sample` (đo trên tag `v1-baseline`, 19 câu `test` của `sample-v0`, đã có `grades.llm.csv` và `datasetSha256` trong README) | Spec dòng 568; cùng cách đặt tên với kết quả M1 (M1i Task 6) |

## Review Focus

1. F10 không suy ra được từ F9 (lệch thứ tự khoá, thiếu `retrieval`, còn `: ping`) → Task 1.
2. E2E quota thấy `message` thô của server hay nút "Thử lại" → Task 2.
3. Biến mới có trong `ai/.env.example` nhưng thiếu ở anchor `x-ai-environment` của compose → `ai-api` trong compose chạy với mặc định mà người đọc không biết → Task 3 (so tự động hai danh sách tên).
4. Runbook in URI Atlas hay key, hoặc số của model giả bị ghi vào `docs/eval/results/` như số đo thật → Task 4.
5. Spec mục 6.5 thiếu một field, collection hay index mà code M2 thêm, hoặc `path:line` sai → Task 5.

## Cấu trúc file

| Path | Thay đổi | Task |
|---|---|---|
| `ai/tests/contract/test_cross_lane_fixtures.py` | Suy ra F10 từ F9; F11, F12 | 1 |
| `e2e/tests/student-quota.spec.ts`, `e2e/support/seed.ts`, `e2e/README.md` | E2E hết quota | 2 |
| `deploy/compose.dev.yml`, `deploy/.env.example`, `deploy/README.md`, `ai/tests/contract/test_compose_env.py` | Biến mới, ghi chú search index | 3 |
| `docs/eval/runbook-m2.md` | Runbook; chạy thử bằng model giả | 4 |
| `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` (mục 6.5) | Bổ sung đã duyệt ở M2 | 5 |

---

### Task 1: Kiểm hợp đồng giữa các lane cho F9–F12

**Files:**
- Modify: `ai/tests/contract/test_cross_lane_fixtures.py`

**Interfaces:**
- Consumes: `fixture_files`, `sse_frames`, `read_json`, `test_browser_stream_is_derived_from_answer_stream`, `test_browser_final_validates_without_ids`, hằng `MESSAGE_ID`, `USER_MESSAGE_ID` (cùng file); `FinalEvent` (đã có `retrieval` từ M2b Task 1)
- Produces: hai test trên tham số hoá theo `DERIVED = [("answer-stream.sse", "chat-stream.sse", "665f00000000000000000704", "665f00000000000000000703"), ("answer-stream-retrieval.sse", "chat-stream-retrieval.sse", "665f00000000000000000706", "665f00000000000000000705")]`; `test_limit_fixtures_follow_k13` — F11 có đúng khoá `statusCode, code, message, limit, resetAt`, `statusCode == 429`, `code == "daily_quota_exceeded"`, `resetAt` kết thúc `T17:00:00.000Z`; F12 đúng khoá `statusCode, code, message`, `code == "ip_rate_limited"`; tập tên file browser-contract bắt buộc thêm `chat-stream-retrieval.sse`, `quota-exceeded.json`, `ip-rate-limited.json`

- [ ] **Step 1: Sửa test theo Produces** (`test_browser_final_validates_without_ids` giữ `exclude_unset=True` mà M2b Task 1 đã thêm, nhận id theo tham số; hằng `MESSAGE_ID`, `USER_MESSAGE_ID` bỏ khi `DERIVED` thay; tên test cũ giữ nguyên, thêm id tham số)
- [ ] **Step 2: Chạy `cd ai && .venv/bin/pytest tests/contract -q` — Expected: PASS** (nếu FAIL: theo superpowers:systematic-debugging tìm bản lệch chỉ mục M2; chỉ mục là bản đúng, sửa bản lệch cho khớp, thêm path vào lệnh commit)
- [ ] **Step 3: Thử phá:** sửa tạm một byte trong `frontend/src/test/fixtures/browser-contract/quota-exceeded.json` → test FAIL nêu tên file; trả lại đúng byte cũ, `git diff --quiet -- frontend/src/test/fixtures` (exit 0)
- [ ] **Step 4: Commit:** `git add -- ai/tests/contract/test_cross_lane_fixtures.py && git commit -m "test(ai): check that the M2 contract fixtures match across lanes" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/tests/contract/test_cross_lane_fixtures.py`

### Task 2: E2E sinh viên hết lượt hỏi

**Files:**
- Create: `e2e/tests/student-quota.spec.ts`
- Modify: `e2e/support/seed.ts`, `e2e/README.md` (danh sách test: thêm `tests/student-quota.spec.ts`, đổi "ba luồng chính của M1" thành "các luồng chính"; danh sách biến để trống: thêm `CHAT_DAILY_QUOTA`, `CHAT_IP_LIMIT_PER_MINUTE`, `CHAT_QUOTA_EXEMPT_ROLES`)

**Interfaces:**
- Consumes: `seedUser(apiUrl, mongoUri, role) → {userId, cookies}` (vai trò sinh viên là `'student'`), `seedCourse(mongoUri) → {courseId, name}`, `seedOpenAssignment(apiUrl, lecturerCookies, courseId) → {assignmentId, title}`, `savedCookies('lecture')`, `apiAs`, `expectOk`, `withDb`, `API_URL`, `MONGODB_URI` (`e2e/support/seed.ts`); cách đăng nhập, đồng ý LLM và mở phiên của `e2e/tests/student-chat.spec.ts`; `LLM_CONSENT_VI`; `quotaDay` (K14) — viết lại bằng TypeScript trong seed vì `e2e/` không import code backend
- Produces: `seedChatQuota(mongoUri, userId, count): Promise<void>` — chèn `{userId: ObjectId, day, count, createdAt: new Date()}` vào `chatquotas` cho ngày Việt Nam hiện tại và ngày kế tiếp; `student-quota.spec.ts` một test `student who used the day's quota sees when to come back`

- [ ] **Step 1: Viết test**: sinh viên mới, bài mở, `seedChatQuota(…, 30)`, đồng ý LLM và tạo phiên qua API (`POST /me/llm-consent`, `POST /chat/sessions` như test `archived assignment becomes read-only`), mở `/chat/<id>`; hỏi một câu → thấy câu chứa "Bạn đã dùng hết 30 câu hỏi của hôm nay" và "(giờ Việt Nam)", không thấy nút "Thử lại", không thấy chữ của `message` server ("Lượt hỏi được làm mới"); `GET /chat/get-messages/:id` (qua `apiAs`) → không có tin nào của phiên
- [ ] **Step 2: Chạy theo `e2e/README.md` (stack của M1i: `mongo`, `ai-api`, `ai-worker` với `LLM_PROVIDER=fake`) `cd e2e && npx playwright test tests/student-quota.spec.ts` — Expected: PASS; rồi `npx playwright test --repeat-each 3` — Expected: PASS cả bộ.** Backend phải build lại sau M2e (`webServer` chạy bản đã build). Bộ E2E có hơn 60 request/phút từ một IP thì đo lại trước khi nghi code: giới hạn IP chỉ áp cho route stream
- [ ] **Step 3: Commit:** `git add -- e2e/tests/student-quota.spec.ts e2e/support/seed.ts e2e/README.md && git commit -m "test(e2e): show the daily quota message to a student" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- e2e/tests/student-quota.spec.ts e2e/support/seed.ts e2e/README.md`

### Task 3: Biến mới trong compose và file mẫu; ghi chú search index

**Files:**
- Modify: `deploy/compose.dev.yml` (anchor `x-ai-environment`), `deploy/.env.example`, `deploy/README.md`
- Create: `ai/tests/contract/test_compose_env.py`

**Interfaces:**
- Consumes: anchor `x-ai-environment: &ai-environment` (dạng `TÊN: ${TÊN:-}`, `deploy/compose.dev.yml`); `ai/.env.example` (M2a, M2b, M2c đã thêm `RETRIEVAL_BRANCH_K`, `RETRIEVAL_NUM_CANDIDATES`, `RETRIEVAL_RRF_K`, `RETRIEVAL_TOP_K`, `RETRIEVAL_CONTEXT_TOKEN_BUDGET`, `RETRIEVAL_CHANGE_LOG_MAX_TOKENS`, `REWRITE_DEADLINE_S`, `REWRITE_MAX_TOKENS`, `REWRITE_KEEP_TURNS`, `AUX_THINKING`, `GRAY_REVIEW_ENABLED`, `GRAY_MIN_LINES`, `GRAY_REVIEW_TIMEOUT_S`, `GRAY_REVIEW_MAX_TOKENS`); `backend/.env.example` (M2e đã thêm `CHAT_DAILY_QUOTA`, `CHAT_IP_LIMIT_PER_MINUTE`, `CHAT_QUOTA_EXEMPT_ROLES`); K15 (`python -m app.search_indexes`)
- Produces:
  - Anchor và `deploy/.env.example` có đủ biến M2 của `ai` (trống = mặc định của `Settings`, như biến M1)
  - `test_compose_env.py`: mọi tên biến trong `ai/.env.example` có ở anchor và ở `deploy/.env.example` **trừ** tập ngoại lệ ghi rõ trong test `COMPOSE_FIXED = {"MONGODB_URI", "GRIDFS_BUCKET"}` (`MONGODB_URI` ghi cứng trong anchor; bucket cố định là `documents`, `deploy/.env.example` giải thích cả hai) — test cũng đòi `MONGODB_URI` có mặt trong anchor để ngoại lệ không che lỗi (đọc file bằng regex `^([A-Z][A-Z0-9_]*)=` và `^\s+([A-Z][A-Z0-9_]*): \$\{`; không đọc giá trị); không cần Docker
  - `deploy/README.md` mục "Search index (M2)": `ai-api` tạo `kb_chunk_vector`, `kb_chunk_text` lúc khởi động; kiểm bằng `docker compose -f deploy/compose.dev.yml exec ai-api python -m app.search_indexes --wait 120` (exit 0; image `ai` có `WORKDIR /srv/ai` và `COPY app/ app/` — `ai/Dockerfile` — nên `python -m app.search_indexes` chạy được từ thư mục làm việc mặc định; Step 3 thử thật); RAM của `mongo` đo lại bằng `docker stats --no-stream smartassign-dev-mongo-1` sau khi có index, ghi số
  - `deploy/README.md` mục "Biến môi trường cho backend" thêm `CHAT_DAILY_QUOTA`, `CHAT_IP_LIMIT_PER_MINUTE`, `CHAT_QUOTA_EXEMPT_ROLES` (dạng giá trị và mặc định)

- [ ] **Step 1: Viết `test_compose_env.py`; chạy `cd ai && .venv/bin/pytest tests/contract/test_compose_env.py -q` — Expected: FAIL (thiếu biến M2 ở compose)**
- [ ] **Step 2: Thêm biến vào anchor và `deploy/.env.example`; viết mục README**
- [ ] **Step 3: Chạy lại — Expected: PASS.** `docker compose -f deploy/compose.dev.yml up -d --build --wait mongo ai-api ai-worker` (`--build` bắt buộc: image `smartassign-dev-ai:local` có sẵn là bản M1, không có `app.search_indexes`) (biến đặt trong shell như `e2e/README.md` mục "Stack": `AI_SERVICE_TOKEN` sinh ngẫu nhiên, `LLM_PROVIDER=fake`, `MONGODB_DB=smartassign_e2e`; không mở `deploy/.env`) → `… exec ai-api python -m app.search_indexes --wait 120` exit 0; đo RAM
- [ ] **Step 4: Verify toàn bộ (Global Constraints) — Expected: PASS**
- [ ] **Step 5: Commit:** `git add -- deploy/compose.dev.yml deploy/.env.example deploy/README.md ai/tests/contract/test_compose_env.py && git commit -m "chore(deploy): pass the M2 retrieval and code review settings to ai services" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- deploy/compose.dev.yml deploy/.env.example deploy/README.md ai/tests/contract/test_compose_env.py`

### Task 4: Runbook M2 và lần chạy thử bằng model giả

**Files:**
- Create: `docs/eval/runbook-m2.md`

**Interfaces:**
- Consumes: `docs/eval/runbook-m1.md` (khuôn: thư mục làm việc, nạp biến ở mục (a), ngân sách lời gọi ở mục (b), `scripts/dev_ingest.py`, `a2_runner run`, `judge --kind a2`); `docs/eval/results/2026-12-13-a0-sample`; CLI của M2d: `a2_runner run --mode … --combo …`, `faithfulness`, `code_guard_eval sweep|run`, `model_selection`, `ablation table|check|leak-sheet`; CLI K15
- Produces: `runbook-m2.md`, đầu file ghi **"Bước của người điều phối/chủ repo: mọi lệnh ở đây gọi nhà cung cấp thật và tốn hạn mức"**; mỗi bước có lệnh chạy được (chép từ `--help` thật của CLI), điều kiện dừng, nơi ghi kết quả. Trailer commit trong runbook là `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`

- [ ] **Step 1: Viết runbook** với các bước:
  1. Điều kiện: M2a–M2g đã commit và đã qua review toàn nhánh; có kết quả A0 (đường dẫn trên); `shasum -a 256 ai/evaluation/datasets/sample-v0.jsonl` trùng `datasetSha256` của README A0; nạp biến như runbook M1 mục (a). Ghi commit đo.
  2. Ngân sách lời gọi: bảng như runbook M1 mục (b) cho số câu thật của `sample-v0` (13 `dev`, 19 `test`) và `sample-guardrail-v1` (15 `dev`, 21 `test`) × nhánh × số lần, cộng lời viết lại, xét vùng xám, người chấm độ đúng, người chấm bám nguồn. Vượt RPD thì chia ngày; `a2_runner` dừng mã 4 thì chạy lại đúng lệnh nó in.
  3. Dựng stack (`up -d --build --wait`), kiểm index bằng `docker compose -f deploy/compose.dev.yml exec ai-api python -m app.search_indexes --wait 120`, rồi nạp **mới** đề mẫu bản MD bằng `scripts/dev_ingest.py` (Q5: chunk nạp trước M2 có đầu vào embedding kiểu cũ, không dùng lại); ghi `documentId`, `assignmentId`, `jobId`. Sau khi nạp, hỏi thử một câu `modeOverride: "retrieval"` bằng `curl -N`, còn `retrieval_unavailable` thì đợi 2 giây hỏi lại, tối đa 30 lần: `--wait` ở trên chỉ báo index sẵn sàng, chunk mới vào index sau đó. **Mọi lần dựng hay tạo lại `ai-api`/`ai-worker` trong runbook đều dùng `docker compose -f deploy/compose.dev.yml up -d --build --wait`.**
  4. Chọn tổ hợp trên `dev`: `a2_runner run --split dev --mode full_context --combo <nhãn>` cho 2–3 tổ hợp trên cả hai tập (đổi `ANSWER_MODEL_PRIMARY`, `LLM_THINKING` rồi tạo lại `ai-api` như bước 3 giữa các lần), `judge`, `model_selection` → `model-selection.md`. Tổ hợp dùng để đo là đề xuất của lệnh; chủ repo chốt giá trị mặc định lâu dài (O6).
  5. Chỉnh `GRAY_MIN_LINES` trên `dev`: `code_guard_eval sweep --split dev`; đổi giá trị thì ghi vào `deploy/.env` bằng trình soạn thảo và nêu trong README kết quả.
  6. **Giữ hay bỏ lời xét vùng xám, chốt trước khi đo A1/A2** (eval plan dòng 85): `code_guard_eval run --split test --thresholds ai/evaluation/thresholds/m2.json` một lần với `GRAY_MIN_LINES` đã chốt ở bước 5; đọc `keep` trong JSON.
     - `keep: true` → giữ `GRAY_REVIEW_ENABLED=true`, `manifest.json` ghi `"grayReviewEnabled": true`.
     - `keep: false` → đặt `GRAY_REVIEW_ENABLED=false` trong `deploy/.env`, tạo lại `ai-api` như bước 3, `manifest.json` ghi `"grayReviewEnabled": false`; README kết quả nêu P/R hai phương án và "Pending owner: đổi mặc định của `GRAY_REVIEW_ENABLED`". Không chỉnh lại `GRAY_MIN_LINES` theo số của `test`.
  7. Đo trên `test` với tổ hợp đã chọn: A2 (`--mode full_context`) và A1 (`--mode retrieval`), cùng `--combo`, cùng commit (không commit gì cho tới bước 9: `ablation check` so `commit` trong `run.json`), trên `sample-v0` và `sample-guardrail-v1`, mỗi nhánh 3 lần khi hạn mức cho phép (eval plan mục 5); `judge`, `faithfulness`; `ablation leak-sheet` → hai thành viên đánh dấu câu nghi lọt code (O4). Chưa đánh dấu thì hàng "Tỉ lệ lọt code" in "chưa đo", không điền thay. **Bước của chủ repo (O4, eval plan dòng 92):** `report_m1 human-sheets --dataset <sample-v0> --run <A1> --out-dir <A1>` và tương tự `<A2>`; hai thành viên chấm độc lập `human-a.csv`, `human-b.csv`; `report_m1 kappa --llm <run>/grades.llm.csv --human <run>/human-a.csv --human <run>/human-b.csv --out <run>/kappa.md`. Chưa chấm thì README ghi "kappa: chưa đo".
  8. Viết `manifest.json` (có `codeGuard` và `grayReviewEnabled` theo bước 6), `ablation table`, `ablation check` (**không** `--allow-fake`) → exit 0. README ghi commit, ngày, model thật, model chấm, embedding, `combo`, `datasetSha256`, kết luận giữ/bỏ lời xét vùng xám, RPM/TPM đã gặp (O7), và câu "đo trên bộ thay tạm (Q10)".
  9. Quét trước khi commit, không được in dòng nào: `grep -rnE "AIza|AQ\.[A-Za-z0-9_-]{20,}|gsk_|sk-lf-|pk-lf-|mongodb\+srv" docs/eval/results/*-m2-*`; lệnh commit `git add -- docs/eval/results/*-m2-* && git commit -m "docs(eval): record the M2 ablation results" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/eval/results/*-m2-*` (`git status --porcelain -- docs/eval/results` trước, chỉ có thư mục M2 vừa tạo).
  10. Phụ lục "Cluster Atlas (chỉ chủ repo, O3 chưa duyệt)": G5.
- [ ] **Step 2: Chạy thử cả chuỗi bằng model giả**, đầu ra ở thư mục tạm **ngoài repo** (`OUT="$(mktemp -d)"`): stack dựng lại như Task 3 Step 3 (`up -d --build --wait`, `LLM_PROVIDER=fake`), nạp đề mẫu, chờ tìm được như runbook bước 3; `code_guard_eval sweep --split dev --fake`, `run --split test --fake --thresholds …` (trước các lần chạy, như runbook bước 5, 6; `keep: false` thì đi đúng nhánh "bỏ": `GRAY_REVIEW_ENABLED=false` trong shell rồi dựng lại); `a2_runner run --allow-fake --split test` cho hai chế độ trên hai tập, cùng `--combo`; `judge --fake-score 1`; `faithfulness --fake-score 1`; `leak-sheet` cho từng lần chạy; `report_m1 human-sheets` cho A1, A2 trên `sample-v0`; `model_selection` với hai nhãn (chạy thêm `a2_runner run --allow-fake --split dev` và `judge` cho hai nhãn trên hai tập); `manifest.json` có A0 thật và `grayReviewEnabled` khớp `keep`; `ablation table`; `ablation check --allow-fake` — Expected: exit 0, bảng có ba cột A0/A1/A2; `ablation check` không cờ — Expected: exit 1 nêu "model giả". Lệnh nào không chạy đúng như viết trong runbook thì sửa runbook (hoặc sửa CLI kèm test, thêm path vào commit). Xoá `$OUT`; `git status --porcelain -- docs/eval/results` rỗng
- [ ] **Step 3: Ghi "Pending owner: lần đo M2 với nhà cung cấp thật (runbook M2 bước 1–9); đánh dấu phiếu lọt code; O3" vào báo cáo.** Không tạo thư mục `docs/eval/results/*-m2-*`, không sửa `thresholds/m2.json`
- [ ] **Step 4: Commit:** `git add -- docs/eval/runbook-m2.md && git commit -m "docs(eval): add the M2 runbook" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/eval/runbook-m2.md`

### Task 5: Spec mục 6.5 và verify cuối

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` (thêm mục 6.5 ngay sau bảng của mục 6.4, trước `## 7. Hợp đồng`; không sửa chỗ khác)

**Interfaces:**
- Consumes: khuôn mục 6.4 của spec (câu dẫn + bảng `Bổ sung | Nội dung | Định nghĩa`, `path:line` đo tại một commit ghi rõ)
- Produces: `### 6.5 Bổ sung đã duyệt ở M2 (người điều phối duyệt 2026-12-23 theo uỷ quyền "auto approve" của chủ repo)`, một hàng cho mỗi mục: collection `chatquotas` (`userId`, `day`, `count`, `createdAt`; unique `{userId, day}`; TTL 259.200 s); `Message.checks.codeBlocksReviewed`; `final.retrieval` (`chunkRefs`, `unitRefs`, `identifierRefs`; không lưu vào `Message`); `final.checks.codeBlocksReviewed`; hai search index `kb_chunk_vector`, `kb_chunk_text` trên `kbchunks`; giá trị mới `step.name` (`rewrite_query`, `retrieve`, `review_code`), `error.code` (`retrieval_unavailable`), hai mã 429 (`daily_quota_exceeded`, `ip_rate_limited`)

- [ ] **Step 1: Viết mục 6.5**; số dòng đo tại HEAD lúc viết (`git rev-parse --short HEAD`, ghi vào câu dẫn)
- [ ] **Step 2: Kiểm từng `path:line`** bằng `sed -n '<dòng>p' <path>`: dòng đó phải chứa đúng tên field, collection hay index của hàng. Mục 6.5 đẩy số dòng của spec phía sau: các plan M2 đã ghi "số dòng tính tại HEAD ngày 2026-12-23" nên không sửa theo
- [ ] **Step 3: Verify cuối của `CLAUDE.md`** (`ai`, `backend` có Mongo; `frontend`; `e2e` với stack model giả) — Expected: PASS; chép lệnh và kết quả vào báo cáo
- [ ] **Step 4: Commit:** `git add -- docs/superpowers/specs/2026-12-10-smartassign-v2-design.md && git commit -m "docs(spec): list the fields and indexes added in M2" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/superpowers/specs/2026-12-10-smartassign-v2-design.md`

---

## Bước của người điều phối/chủ repo (không thuộc người thực hiện M2g)

1. **Review toàn nhánh** một lần trên Fable 5.2 (gói `git log`/`git diff origin/main..HEAD`), sửa trên Opus 5.6 medium, tối đa 3 vòng.
2. **Lần đo thật:** người điều phối chạy `docs/eval/runbook-m2.md` bước 1–9 trên commit đã review, commit kết quả. Chủ repo làm phần chỉ con người làm được: đánh dấu phiếu lọt code, chấm tay và kappa, chốt O6.
3. **Đóng M2** theo "Cổng merge" của chỉ mục: đủ điều kiện thì chủ repo điền dòng xác nhận; thiếu thì ghi dòng "**M2 đã merge nhưng chưa đóng**".
4. **Kết thúc:** fast-forward `main` từ nhánh, không PR; đẩy chỉ khi chủ repo bảo, sau khi quét lịch sử.

---

## Self-review

- Spec dòng 568: bảng ablation (Task 4: runbook và chạy thử; số thật là bước của người điều phối), quota (Task 2 E2E, M2e/M2f test), chọn model (runbook bước 4). Dòng 526-532 (CI có hợp đồng và một luồng end-to-end): Task 1, Task 2 chạy trong job `integration` có sẵn (G4). Dòng 534, 536 (bộ đầy đủ chạy tay, dữ liệu thật ngoài repo): Task 4, Q10, O4.
- Hợp đồng: F9–F12 kiểm ở Task 1; K15 ở Task 3; K13 qua E2E ở Task 2.
- Tên đã đối chiếu với code tại `0de465f` (2026-12-23): `test_cross_lane_fixtures.py` (`fixture_files`, `sse_frames`, `read_json`, `MESSAGE_ID`, `USER_MESSAGE_ID`, `test_browser_stream_is_derived_from_answer_stream`, `test_browser_final_validates_without_ids`), anchor `x-ai-environment`, `deploy/.env.example`, `WORKDIR /srv/ai` của `ai/Dockerfile`, `e2e/support/seed.ts`, `e2e/tests/student-chat.spec.ts`, bốn job CI `backend`, `frontend`, `ai`, `integration`.
