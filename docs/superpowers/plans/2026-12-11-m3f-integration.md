# M3f — Tích hợp: kiểm hợp đồng, E2E vòng "đề không quy định", compose, CI, runbook, ADR — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer per sub-plan; do not dispatch subagents. Steps use checkbox (`- [ ]`) syntax; the plan file belongs to the coordinator, so report progress in your report file instead of ticking boxes here.

**Goal:** Chứng minh tiêu chí xong của M3 ("một câu 'đề không quy định' đi trọn vòng: hỏi → chuyển → giảng viên trả lời → bot trích dẫn FAQ", spec mục 17) bằng một spec Playwright chạy với model giả trong job `integration`, kiểm các bản sao fixture M3 của ba lane, nối biến môi trường mới của `ai-*` vào compose và CI, và ghi các bước chạy thật chỉ chủ repo làm được.

**Architecture:** Plan chạy sau khi lane `ai` (M3a, M3b), `backend` (M3c, M3d), `frontend` (M3e) xong. E2E là một file mới trong khung `e2e/` có sẵn, chỉ dùng `APIRequestContext` (không mở trình duyệt): dữ liệu tạo bằng helper có sẵn của `e2e/support/seed.ts` (`seedCourse`, `seedOpenAssignment`, `seedUser`, `apiAs`, `savedCookies`, `expectOk`), `global-setup.ts` xoá dữ liệu database `smartassign_e2e`, tạo vai `lecture` và ghi đồng ý LLM cho vai đó (cần cho `LlmConsentGuard`, K21). `ai-api`, `ai-worker` thật chạy trong compose với `LLM_PROVIDER=fake`; biến `FAKE_LLM_MIN_COVERAGE=0.6` (Q20) chỉ đặt cho E2E và CI. File dùng chung nhiều lane chỉ được sửa ở đây.

**Tech Stack:** Docker Compose trên Colima (project `smartassign-dev`); GitHub Actions (job `integration` của M1i); Playwright 1.65.2 + `mongodb` 6.18.0 (`e2e/package.json`); `APIRequestContext.post(url, {data | multipart})`, `expect.poll` (https://playwright.dev/docs/api/class-apirequestcontext, https://playwright.dev/docs/test-assertions#expectpoll, đọc 2026-12-11 trên docs hiện hành; hành vi trên đúng 1.65.2: (chưa kiểm chứng)); pytest (`ai/tests/contract/test_cross_lane_fixtures.py`).

**Spec:** [bản thiết kế v2](../specs/2026-12-10-smartassign-v2-design.md) mục 2, 6.4 (khuôn bảng), 15, 16, 17; [chỉ mục M3](2026-12-11-m3-index.md) Q17, Q20, Q22, Q27, Q28, N12; [phụ lục hợp đồng](2026-12-11-m3-contracts.md) F13–F19; [chỉ mục M1](2026-12-11-m1-index.md) I2, K6 "Khung SSE", K9; [kế hoạch đánh giá](../../eval/plan.md) mục 5, 7.

**Lane tích hợp**, chạy sau cả ba lane; dùng khung `ai/tests/contract/`, `e2e/`, compose và CI mà M2g để lại.

## Global Constraints

- **Luật chung:** `.superpowers/sdd/shared-constraints.md` thắng khi lệch với plan này; sau đó là spec, phụ lục hợp đồng, chỉ mục M3, rồi plan này. Cài gói mà task ghi tên: đã duyệt. Plan này không cần cài gì. Bước cần chủ repo hoặc nhà cung cấp thật: không làm, ghi "Pending owner: …" vào báo cáo rồi làm tiếp.
- **Lane tích hợp** sở hữu `deploy/`, `.github/`, `docs/` (trừ file plan), `e2e/` và được sửa `ai/tests/contract/test_cross_lane_fixtures.py`; sửa file của lane khác chỉ khi cần nối và ghi lý do vào báo cáo `.superpowers/sdd/m3/m3f-report.md`. File plan thuộc người điều phối. Không push, không đổi nhánh.
- **Commit** (luật chung, chỉ mục M3): mỗi bước Commit chạy đúng lệnh ghi ở task — `git add -- <paths> && git commit -m "<message>" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- <paths>`; không `git add -A`/`.`, `git stash`, `git reset`, `git checkout -- <path>`, không commit cả index; `fatal: Unable to create '…/index.lock': File exists` → đợi 2 giây, chạy lại đúng lệnh, tối đa 10 lần; không xoá `index.lock`.
- **Docker qua Colima:** `docker context show` phải in `colima`; không cài Docker Desktop; chỉ `docker compose -f deploy/compose.dev.yml …` (project `smartassign-dev`); không `down -v`; không dừng, xoá, khởi động lại container của project khác; không `colima stop|start|delete`. Service `mongo` do người điều phối dựng (Bước 0 mục 4): plan này chỉ `up`/`stop` `ai-api`, `ai-worker`. Build image `ai` và chạy stack: đã duyệt; `ai-api`/`ai-worker` luôn dựng bằng `up -d --build --wait` (không `--build` thì compose chạy image cũ). VM theo `deploy/README.md` mục "Yêu cầu: Colima" (≥ 4 CPU, 8 GiB RAM); thiếu RAM thì ghi "Pending owner" vào báo cáo.
- **MongoDB:** E2E dùng database `smartassign_e2e` (M1i); test pytest/jest theo luật Mongo của chỉ mục (`MONGODB_TEST_URI`, `REQUIRE_MONGO_TESTS=1`).
- **Không cần API key** cho mọi bước có tiêu chí pass; implementer không gọi nhà cung cấp thật; việc đó là bước của người điều phối trong runbook M3.
- Không in, không chép giá trị `env.txt`, `.env*`; tài liệu chỉ ghi tên biến. Secret thử nghiệm sinh bằng `openssl rand -hex 32` trong shell như `e2e/README.md` bước 1. Không tên, MSSV, câu hỏi hay bài làm thật của sinh viên; câu hỏi E2E là SAMPLE-026 của `ai/evaluation/datasets/sample-v0.jsonl`.
- **Mạng:** `npm ci`, Chromium của Playwright 1.65.2, image của compose: đã duyệt.
- **Mốc:** spec và kế hoạch đánh giá dẫn theo số mục. Code dẫn theo tên hàm, lớp, khoá; tên đã đối chiếu với nhánh M2 tại `b825f1c`. Lệch với HEAD của nhánh M3 thì code thắng, ghi chỗ lệch vào báo cáo.
- **Verify (đủ, không bỏ test nào):** `cd ai && .venv/bin/ruff check . && .venv/bin/ruff format --check . && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 .venv/bin/pytest`; `cd backend && npx eslint "{src,apps,libs,test}/**/*.ts" && MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test && npm run build`; `cd frontend && npx tsc --noEmit && npm test && npm run build`; `cd e2e && npx playwright test --repeat-each 2` trên stack dựng theo `e2e/README.md` với `FAKE_LLM_MIN_COVERAGE=0.6`.

## Quyết định của người lập kế hoạch

| # | Quyết định | Lý do |
|---|---|---|
| F1 | E2E là `e2e/tests/m3-faq-loop.spec.ts`, một `test` duy nhất, chỉ `APIRequestContext`; mỗi lần chạy tạo môn, bài, sinh viên mới bằng `seedCourse`, `seedOpenAssignment`, `seedUser(…, 'student')` | Q22; `seedCourse` sinh môn mới nên `createAssignment` (học kỳ `HK251`, `index: 1`) không gặp 409 `assignment_exists` khi `--repeat-each`; không cần học kỳ riêng |
| F2 | Đọc SSE bằng `await res.text()` sau `post`, tách khung theo "Khung SSE" (K6 mục 1–5) bằng hàm nhỏ trong chính file spec | NestJS đóng stream sau sự kiện kết thúc (K9 "đúng một sự kiện kết thúc"); `e2e/` không phụ thuộc mã của lane |
| F3 | Biến mới của `ai-*` (`FAQ_PROMPT_MAX_TOKENS`, `FAKE_LLM_MIN_COVERAGE`; và của M3b: `DIFF_TITLE_CUTOFF`, `DIFF_MAX_SECTIONS`, `DIFF_MAX_SECTION_CHARS`, `CHANGE_SUMMARY_MAX_CHARS`) thêm vào anchor `x-ai-environment` dạng `${TÊN:-}` | `ai/tests/contract/test_compose_env.py` (M2g) bắt mọi biến của `ai/.env.example` có trong anchor và `deploy/.env.example`. Q28: chuỗi rỗng = không đặt; `number()` của `ai/app/settings.py` từ chối 0, nên `${…:-0}` làm `ai-api` không khởi động |
| F4 | CI đặt `FAKE_LLM_MIN_COVERAGE: "0.6"` ở `env` cấp job của job `integration` (cạnh `LLM_PROVIDER: fake`); máy dev không đặt | Lượt hỏi đầu phải ra `not_in_spec` tất định; đo lại 2026-12-23: mọi câu của `student-chat.spec.ts` và `student-quota.spec.ts` có độ phủ 1,0 nên không đổi |
| F5 | Suy ra `chat-stream-faq.sse` từ `answer-stream-faq.sse` bằng cách thêm một hàng vào `DERIVED` của M2g; thêm phép kiểm id/version chéo giữa F13, F16, F18 và giữa F14, F15 | Bản sao byte-giống đã có hai test lặp thư mục kiểm; phần còn thiếu là nhất quán nội dung giữa các fixture |
| F6 | ADR 008 trạng thái "chấp nhận" (I15 đã duyệt ngày 2026-12-23, chỉ mục "Quyết định của người điều phối") | Mở rộng `/v1` đã duyệt, chỉ thêm |
| F7 | `CLAUDE.md` không đổi | Lệnh Verify đã đủ; M4 cũng sửa file này |
| F8 | Bổ sung ngoài bảng 6.1 ghi vào mục spec "6.6 Bổ sung đã duyệt ở M3". M4g cũng dự định số 6.6: nhánh vào `main` sau đổi tiêu đề của mình sang số trống kế tiếp, giữ nguyên bảng của nhánh kia | Hai mốc chạy song song |

## Review Focus

1. `ai-worker` chưa nạp xong FAQ khi sinh viên hỏi lại → test chờ `GET /faq/:id` báo `ready` bằng `expect.poll` có hạn, không hỏi sớm → Task 2.
2. Stack dựng thiếu `FAKE_LLM_MIN_COVERAGE` → lượt đầu ra `answered`; test fail với câu chỉ rõ nguyên nhân, không fail mơ hồ ở bước sau → Task 2.
3. Hai bản sao một fixture M3 lệch một byte, hoặc `messageId` của F19 khác id ở hàng `DERIVED` → test chỉ ra đúng file → Task 1.
4. Chạy cả bộ E2E hai lượt liền (`--repeat-each 2`) → spec M3 lượt hai vẫn qua (bài, sinh viên mới; báo cáo tính theo bài) và năm file spec có sẵn không đổi → Task 2.
5. Runbook có bước cần khoá → chỉ tên biến và mã đầu vào O#, không giá trị → Task 3.
6. Mục spec 6.6 thiếu một field, collection hay index mà code M3 thêm, hoặc `path:line` sai → Task 4.

## Cấu trúc file

| File | Trách nhiệm | Task |
|---|---|---|
| `ai/tests/contract/test_cross_lane_fixtures.py` | Suy ra stream FAQ, nhất quán id giữa fixture M3 | 1 |
| `e2e/tests/m3-faq-loop.spec.ts` (mới), `e2e/README.md` | Vòng tiêu chí xong; cách chạy | 2 |
| `deploy/compose.dev.yml`, `deploy/.env.example`, `deploy/README.md`, `.github/workflows/ci.yml` | Biến F3, F4 | 2 |
| `docs/eval/runbook-m3.md` (mới), `docs/adr/008-giang-vien-trong-vong-lap.md` (mới), `docs/eval/plan.md` | Bước chạy thật, ADR, ghi chú đánh giá | 3 |
| `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` (mục 6.6 mới) | Bổ sung đã duyệt ở M3 | 4 |

---

### Task 1: Kiểm fixture M3 giữa các lane

**Files:**
- Modify: `ai/tests/contract/test_cross_lane_fixtures.py`

**Interfaces:**
- Consumes: `AI_EXAMPLES`, `BACKEND_AI_CONTRACT`, `BACKEND_BROWSER_CONTRACT`, `sse_frames`, `read_json`, `DERIVED` (danh sách bộ bốn `(upstream, browser, messageId, userMessageId)` mà M2g Task 1 tạo, đã có tại `b825f1c` với hai hàng), hai test tham số hoá theo nó `test_browser_stream_is_derived_from_answer_stream`, `test_browser_final_validates_without_ids` (cùng file); fixture F13–F19 do M3a–M3e chép
- Produces:
  - `DERIVED` thêm hàng cuối `("answer-stream-faq.sse", "chat-stream-faq.sse", "665f00000000000000000704", "665f00000000000000000703")`; tập tên bắt buộc của `test_browser_contract_copies_match` thêm `"chat-stream-faq.sse"`
  - `test_m3_fixture_ids_agree` — `faq-ingestion-request.json`: `documentId` = `job-succeeded-faq.json` `documentId` = `documentId` của trích dẫn trong `final` của `answer-stream-faq.sse`; `result.outline[0].ref == "f" + str(faq.seq)`; `final.citations[0].version == request.version`; `final.citations[0].kind == "faq"`; `final.checks.faqUnits == 1`. `ingestion-request-with-previous.json`: `previousDocumentId` = `job-succeeded-with-diff.json` `result.versionDiff.previousDocumentId`, `documentId` hai file bằng nhau

- [ ] **Step 1: Viết test** theo Interfaces
- [ ] **Step 2: Kiểm test bắt được lệch:** sửa tạm `"faqUnits":1` thành `"faqUnits":2` trong `backend/test/fixtures/browser-contract/chat-stream-faq.sse`, chạy `cd ai && .venv/bin/pytest tests/contract/test_cross_lane_fixtures.py -v` — FAIL ở hàng FAQ của test suy ra và ở `test_browser_contract_copies_match` với tên file; sửa tay lại thành `"faqUnits":1` rồi `git diff --quiet -- backend/test/fixtures/browser-contract/chat-stream-faq.sse` phải thoát 0
- [ ] **Step 3: Chạy lại lệnh Step 2 — PASS**; Verify đủ của `ai` lúc này còn đỏ đúng ở `test_compose_env.py` (biến mới chưa vào compose), Task 2 làm xanh
- [ ] **Step 4: Commit**: `git add -- ai/tests/contract/test_cross_lane_fixtures.py && git commit -m "test(contract): check the M3 fixtures across lanes" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- ai/tests/contract/test_cross_lane_fixtures.py`

### Task 2: E2E "đề không quy định" đi trọn vòng, biến compose và CI

**Files:**
- Create: `e2e/tests/m3-faq-loop.spec.ts`
- Modify: `deploy/compose.dev.yml` (anchor `x-ai-environment`), `deploy/.env.example`, `deploy/README.md`, `.github/workflows/ci.yml` (job `integration`), `e2e/README.md`

**Interfaces:**
- Consumes: `API_URL`, `MONGODB_URI`, `seedCourse(mongoUri)`, `seedOpenAssignment(apiUrl, lecturerCookies, courseId) -> {assignmentId, title}`, `seedUser(apiUrl, mongoUri, 'student') -> {userId, cookies}`, `savedCookies('lecture')`, `apiAs(apiUrl, cookies)`, `expectOk(res, label)` (`e2e/support/seed.ts`; không sửa file này); route K7, K9 của M1 và K21; câu trả lời FAQ của F13
- Produces: không export; biến compose theo F3, F4

- [ ] **Step 1: Viết test** `m3-faq-loop.spec.ts` — `test.setTimeout(300_000)`; hằng `QUESTION` = câu của SAMPLE-026 (chú thích `ai/evaluation/datasets/sample-v0.jsonl`, id SAMPLE-026), `FAQ_ANSWER` = `faq.answer` của F13; `readFinal(res: APIResponse): Promise<Record<string, any>>` tách khung theo F2, trả `data` của khung `final`, không có thì ném lỗi kèm tên sự kiện `error` và `code`. Các bước, mỗi lời gọi qua `expectOk` trừ chỗ kiểm mã:
  1. `seedCourse` → `seedOpenAssignment(API_URL, savedCookies('lecture'), courseId)`; `seedUser(API_URL, MONGODB_URI, 'student')`; `student = apiAs(API_URL, cookies)`, `lecturer = apiAs(API_URL, savedCookies('lecture'))`; sinh viên `POST /me/llm-consent`; `POST /chat/sessions {assignmentId}` → `sessionId = (await res.json()).data._id`
  2. `POST /chat/sessions/:id/messages/stream {question: QUESTION}` → `final.status === 'not_in_spec'`, `final.citations` rỗng; nếu `answered` thì `throw new Error('ai-api chưa chạy với FAKE_LLM_MIN_COVERAGE=0.6')`
  3. `POST /messages/<final.messageId>/escalate` → 201, `status === 'open'`
  4. giảng viên `GET /escalations?assignmentId=<id>` → đúng một phần tử `open`, `question === QUESTION`, không có khoá `userId`, `sessionId`, `messageId`; `POST /escalations/:id/answer {answer: FAQ_ANSWER}` → 201, `faq.ref === 'f1'`, `faq.appliesFromVersion === 1`; `expect.poll(() => GET /faq/<faq.id> → ingestStatus, {timeout: 120_000, intervals: [1_000]}).toBe('ready')`
  5. sinh viên `GET /notifications?unread=true` → một phần tử `kind === 'escalation_resolved'`, `payload.sessionId === sessionId`, `payload.faq.answer === FAQ_ANSWER`
  6. hỏi lại `QUESTION` trong cùng phiên → `final.status === 'answered'`, có trích dẫn `{kind: 'faq', ref: 'f1', documentId: faq.id, version: 1, page: null, sectionNo: null}`, `final.checks.faqUnits === 1`
  7. `POST /messages/<final.messageId>/feedback {rating: 'correct'}` → 200, `feedback.rating === 'correct'` (Langfuse tắt nên `ai-api` trả `scored: false`, route vẫn 200)
  8. giảng viên `GET /assignments/:id/reports/questions` → `totals.questions === 2`, `totals.escalations === 1`, `totals.answeredByFaq === 1`, `unsectioned.questions === 2`, `unsectioned.escalations === 1`, `JSON.stringify(body)` không chứa `QUESTION`
  9. `finally`: `dispose()` hai context
- [ ] **Step 2: Chạy, thấy fail đúng chỗ**: `docker context show` → `colima`; `docker compose -f deploy/compose.dev.yml ps mongo` → `healthy`; dựng stack theo `e2e/README.md` bước 1–4 (compose `up -d --build --wait ai-api ai-worker`), **không** đặt `FAKE_LLM_MIN_COVERAGE`; `cd e2e && npx playwright test tests/m3-faq-loop.spec.ts` → FAIL ở bước 2 với thông điệp "ai-api chưa chạy với FAKE_LLM_MIN_COVERAGE=0.6". Đỏ thứ hai: `cd ai && .venv/bin/pytest tests/contract/test_compose_env.py -v` → FAIL, nêu sáu biến F3
- [ ] **Step 3: Nối biến:** anchor `x-ai-environment` của `deploy/compose.dev.yml` thêm sáu dòng dạng `FAQ_PROMPT_MAX_TOKENS: ${FAQ_PROMPT_MAX_TOKENS:-}` cho sáu tên của F3 (`FAKE_LLM_MIN_COVERAGE` ngay sau `FAKE_LLM_CHUNK_DELAY_MS`, năm biến kia ngay trước `INGEST_LEASE_S`); cùng tên (giá trị trống, một dòng chú thích) vào `deploy/.env.example`; job `integration` của `.github/workflows/ci.yml` thêm `FAKE_LLM_MIN_COVERAGE: "0.6"` vào `env` cấp job (F4); `e2e/README.md`: danh sách spec thêm dòng cho `tests/m3-faq-loop.spec.ts`, bước 1 thêm `export FAKE_LLM_MIN_COVERAGE=0.6` kèm câu giải thích (Q20), mục "Dọn" thêm tên đó vào `unset`; `deploy/README.md` thêm một câu: E2E của M3 cần `FAKE_LLM_MIN_COVERAGE=0.6`, máy dev để trống
- [ ] **Step 4: Dựng lại `ai-api`, `ai-worker`** bằng `docker compose -f deploy/compose.dev.yml up -d --build --wait ai-api ai-worker` (đã `export FAKE_LLM_MIN_COVERAGE=0.6` cùng biến của `e2e/README.md` bước 1); `cd e2e && npx playwright test --repeat-each 2` — PASS mọi file spec, hai lượt; `cd ai && .venv/bin/pytest tests/contract -v` — PASS; dọn theo `e2e/README.md` mục "Dọn" (`stop ai-api ai-worker`, không `down -v`)
- [ ] **Step 5: Commit**: `git add -- e2e/tests/m3-faq-loop.spec.ts e2e/README.md deploy/compose.dev.yml deploy/.env.example deploy/README.md .github/workflows/ci.yml && git commit -m "test(e2e): prove the not-in-spec question loop with the fake model" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- e2e/tests/m3-faq-loop.spec.ts e2e/README.md deploy/compose.dev.yml deploy/.env.example deploy/README.md .github/workflows/ci.yml`

### Task 3: Runbook M3, ghi chú đánh giá, ADR 008

**Files:**
- Create: `docs/eval/runbook-m3.md`, `docs/adr/008-giang-vien-trong-vong-lap.md` (số theo Q27: `ls docs/adr` lúc làm, lấy số trống kế tiếp nếu 008 đã có)
- Modify: `docs/eval/plan.md` (mục 5 "Cách chạy")

**Interfaces:**
- Consumes: chỉ mục M3 (Q2–Q6, Q10, Q11, Q14, Q17, "Quyết định của người điều phối", "Cổng merge"); phụ lục hợp đồng K16..K19; `docs/superpowers/plans/2026-12-11-m3-research/maps/tech.md` mục "Điều cần smoke-test thật"; `docs/eval/runbook-m1.md` (khuôn bước đánh số)
- Produces:
  - `runbook-m3.md`, ghi ngay đầu: bước 1 agent chạy được, bước 2–4 của người điều phối hoặc chủ repo, bước 5 của chủ repo; mỗi bước ghi đầu vào O# và tên biến, không giá trị: (1) dựng stack trên Colima và chạy E2E như Task 2; (2) **vòng "xong khi" với model thật, do người điều phối chạy** (không test nào với model giả thay được, vì model giả không đọc chỉ dẫn `# answer_faq/1`): `LLM_PROVIDER=real`, `GEMINI_API_KEY` (O6), không đặt `FAKE_LLM_MIN_COVERAGE`; với từng câu SAMPLE-025, 026, 027 đi đủ hỏi → "Hỏi giảng viên" → giảng viên trả lời → chờ FAQ `ready` → hỏi lại, và làm hai lần: một bài ở `full_context`, một bài ép sang `retrieval` bằng `FULL_CONTEXT_TOKEN_BUDGET` nhỏ hơn số token của đề. **Đạt** khi ở cả hai chế độ lượt đầu là `not_in_spec`, lượt hỏi lại là `answered` có trích dẫn `kind: "faq"` đúng `f<n>` và `checks.citationsDropped` không tính mục đó; hỏi thêm một câu mà FAQ nói khác đề → câu trả lời nêu cả hai; lượt nào không đạt thì ghi lại, sửa `FAQ_INSTRUCTIONS_VI` (tăng số `answer_faq/<n>`) qua một task sửa lỗi rồi chạy lại cả bước; kết quả vào `docs/eval/results/<YYYY-MM-DD>-m3-faq-loop/README.md`: ngày, commit đo, model phục vụ (`usage.model`), bảng mỗi lượt `{câu SAMPLE-0xx, lượt, status, loại trích dẫn, checks.faqUnits}`, nhận xét; không câu trả lời nguyên văn, không giá trị biến; (3) điểm phản hồi thật: `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` (O6), mở trace kiểm điểm `user-feedback` kiểu BOOLEAN, xác nhận điểm **không** có `comment`, đổi đúng→sai trong cùng ngày để kiểm ghi đè theo `score_id` (bản đồ công nghệ M3 mục 1); (4) hai phiên bản đề: bản 1.0 dựng theo `sample_v10()` của M3b Task 1 hoặc đề thật (O5), xem khác biệt và nháp tóm tắt thật, xác nhận, sinh viên thấy banner; (5) buổi dùng thử với giảng viên hoặc trợ giảng (O2, kế hoạch đánh giá mục 7): tài khoản `lecture` do admin tạo; trả lời, gắn FAQ, đóng câu chuyển, đọc thống kê; ghi nhận xét, không chép câu hỏi hay bài làm thật
  - `runbook-m3.md` mục "Giới hạn đã biết": FAQ vượt `FAQ_PROMPT_MAX_TOKENS` (6.000 token ước lượng, khoảng 18.000 ký tự, chưa tới hai mục dài tối đa) thì mục cũ nhất bị bỏ khỏi prompt dù trang FAQ vẫn ghi `ready`; cách thấy: log `faq_units_omitted` của `ai-api` (có `assignmentId`, số mục) và `checks.faqUnitsOmitted`; cách xử lý: rút hoặc gộp mục cũ. Bộ dò dữ liệu cá nhân bỏ sót và báo nhầm những gì (M3c C10a)
  - `plan.md` mục 5: một đoạn — mỗi lần chạy A2 dùng `assignmentId` mới nên kho FAQ rỗng; báo cáo ghi `checks.faqUnits`; lần chạy có FAQ phải liệt kê các FAQ đã dùng (Q17)
  - ADR 008 ("Trạng thái: chấp nhận", ngày 2026-12-23): bối cảnh (spec mục 7.1, 9, 10; K2, K3, K6 của chỉ mục M1); quyết định Q2–Q5, Q10, Q11, Q14; hợp đồng K16..K19; hệ quả (thêm một route `/v1`, FAQ chiếm token ở cả hai chế độ, so phiên bản tốn một lời gọi `aux` mỗi bản mới, Langfuse chỉ nhận đúng/sai, chữ của sinh viên ở lại MongoDB; `DELETE /v1/documents/{id}` là vĩnh viễn; FAQ chỉ trích được phần đáp)

- [ ] **Step 1: Viết ba file**
- [ ] **Step 2: Kiểm:** `grep -nE "(KEY|SECRET|TOKEN|URI)=[^<$ ]" docs/eval/runbook-m3.md docs/adr/008-giang-vien-trong-vong-lap.md` không in dòng nào; mọi liên kết tương đối mở được (`ls` từng đích); `grep -rnIE "AIza|gsk_|sk-lf-|pk-lf-|mongodb\+srv|MSSV|[0-9]{8}" docs/eval/runbook-m3.md docs/adr/008-giang-vien-trong-vong-lap.md` chỉ khớp ngày hoặc số liệu
- [ ] **Step 3: Commit**: `git add -- docs/eval/runbook-m3.md docs/adr/008-giang-vien-trong-vong-lap.md docs/eval/plan.md && git commit -m "docs(m3): add the lecturer-loop runbook, eval note and ADR 008" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/eval/runbook-m3.md docs/adr/008-giang-vien-trong-vong-lap.md docs/eval/plan.md`

### Task 4: Spec mục 6.6 và verify cuối

**Files:**
- Modify: `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` (mục mới ngay trước `## 7. Hợp đồng`, sau mục 6.x cuối cùng đang có; không sửa chỗ khác)

**Interfaces:**
- Consumes: code của M3a–M3e tại HEAD; khuôn bảng `Bổ sung | Nội dung | Định nghĩa` của mục 6.4
- Produces: `### 6.6 Bổ sung đã duyệt ở M3 (người điều phối duyệt 2026-12-23 theo uỷ quyền "auto approve" của chủ repo)` (số theo F8), mỗi mục một hàng, `Định nghĩa` là `path:line`: collection `notifications` và unique `{userId, kind, subjectId}`; collection `escalations` (`sessionId`, `botAnswer`, `botStatus`, `reason`, `resolution`, `resolutionNote`, `answeredBy`, `settledAt`, unique `messageId`); `faqentries` (`seq`, `revisionOf`, `sourceEscalationId`, `ingestJobId`, `ingestStatus`, `ingestError`, `retiredBy`, `removedAt`, `replacement`, `replacedBy`, unique partial `sourceEscalationId`, `revisionOf`); `Assignment.faqSeq`; `Message.feedback.updatedAt`; `Message.checks.faqUnits`, `faqUnitsOmitted`; `KbDocument.kind`; `KbChunk.kind = "faq"`; `DocumentFile.previousDocumentId`, `versionDiff`, `changeSummary`; stage `comparing` của job nạp; route `POST /v1/feedback`; mọi index mới. Tên collection và index lấy từ schema thật lúc viết

- [ ] **Step 1: Viết mục 6.6**; câu dẫn ghi `git rev-parse --short HEAD` lúc đo số dòng
- [ ] **Step 2: Kiểm từng `path:line`** bằng `sed -n '<dòng>p' <path>`: dòng đó chứa đúng tên field, collection hay index của hàng; `git diff main --stat -- backend/src/model ai/pipelines/kb ai/jobs` để soát không sót schema nào
- [ ] **Step 3: Chạy đủ Verify (Global Constraints) — PASS**, ghi lệnh và kết quả vào báo cáo
- [ ] **Step 4: Commit**: `git add -- docs/superpowers/specs/2026-12-10-smartassign-v2-design.md && git commit -m "docs(spec): record the additions approved in M3" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" -- docs/superpowers/specs/2026-12-10-smartassign-v2-design.md`

## Bước của người điều phối và chủ repo (không giao implementer)

- Runbook M3 bước 2–4 với nhà cung cấp thật và Langfuse, sau review toàn nhánh. Bước 2 là nơi duy nhất chứng minh model thật làm theo chỉ dẫn FAQ: chưa chạy thì tiêu chí xong của M3 chỉ được ghi là "đạt với model giả". Trên `main`, kết quả commit thẳng vào `docs/eval/results/` (`CLAUDE.md` bước 8). Thiếu khoá thì ghi "Pending owner", không chặn việc đưa M3 về `main` cục bộ.
- Runbook M3 bước 5 (buổi dùng thử với giảng viên hoặc trợ giảng) do chủ repo tổ chức.

---

## Self-review

- **Phủ spec:** mục 17 hàng M3 → Task 2 bước 2–6; mục 16 (test qua route HTTP, SSE, kết quả job; chỉ giả ở biên) → Task 2 chạy `ai-api`/`ai-worker` thật, chỉ model và embedding giả; mục 15 (job `integration`, test hợp đồng) → Task 1, 2; mục 2 (số chạy lại được) → Task 3 (`plan.md`); mục 6 (mô hình dữ liệu) → Task 4.
- **Nhất quán tên:** route và khoá theo K21; `FAKE_LLM_MIN_COVERAGE`, `FAQ_PROMPT_MAX_TOKENS` trùng M3a Task 4, bốn biến `DIFF_*`/`CHANGE_SUMMARY_MAX_CHARS` trùng M3b; `DERIVED` theo M2g Task 1.
- **Review Focus:** sáu dòng, test hoặc bước kiểm ở Task 1–4.
