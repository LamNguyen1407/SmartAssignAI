# M6 — phụ thuộc giữa các sub-plan, review log

> Phần của [chỉ mục M6](2026-12-11-m6-index.md). Tên cần từ M1–M5 và lệnh kiểm nằm ở [Step 0](2026-12-11-m6-step0.md).

## Ai chờ ai

Thứ tự chạy thật là thứ tự ở [Step 0](2026-12-11-m6-step0.md) mục D: lần lượt, một implementer một lúc. Cột "Chờ trong M6" là phụ thuộc về code; thứ tự chạy thoả mọi dòng.

| Sub-plan | Chờ trong M6 | Dòng Step 0 |
|---|---|---|
| M6f Task 1 | Step 0 A | — |
| m6k | M6f Task 1 | N9, N14–N16, N31, N33–N35 |
| M6a | m6k | N5, N9, N10, N14, N15, N35 |
| M6b | M6a | N2 |
| m6h | M6b | N1, N9, N10, N25, N26, N35, N36 |
| M6c | Step 0 | N6, N7, N13, N22, N32 |
| M6d | M6c | N7, N13, N18, N20, N21 |
| m6i | M6d | N6, N7, N21, N27–N29, N32 |
| M6e | Step 0 | N3, N23 |
| m6j | M6e | N3, N28, N30, N36 |
| M6g Task 1 | m6j (cả ba lane xong) | N1, N8, N12, N17 |
| M6f Task 2–5 | M6g Task 1 | N4, N8, N24 |
| M6g Task 2–4 | M6f Task 5 | N4, N8, N12, N17 |
| M6f Task 6, 7 | M6g Task 4 | N4, N5 |
| M6g Task 5–7 | M6f Task 7; M6a, m6k | N10, N18 |

M6d gọi C18 (m6h T2) và m6i gọi C19 (m6h T4) qua `startFakeAiServer` trong test; hai đầu thật gặp nhau ở M6f Task 5 và M6g Task 2 (bước 8).

Bên dùng đứng trước bên làm ở đúng một chỗ, có chủ ý: backend trả field và mã lỗi mới (M6c–m6i) trước khi frontend đọc chúng (M6e, m6j). Mọi field đều tuỳ chọn và frontend cũ bỏ qua, nên chỉ có test fixture `test_browser_contract_copies_match` đỏ từ M6c T2 tới hết M6e T1.

## File có hai sub-plan (hoặc hai task) cùng sửa

Mọi task chạy nối tiếp nên không tranh nhau; người sau đọc lại file trước khi sửa, vì số dòng trong plan là số ở `7d93633`. Cột "Chủ" là người gỡ khi lệch.

| File | Thứ tự sửa | Chủ |
|---|---|---|
| `backend/test/helpers/fake-model.ts` | chỉ m6i T3, nếu còn thiếu phép nào (M3–M5 đã gộp và đã có `updateMany`, `$unset`, `$set` có dấu chấm) | `backend` |
| `backend/src/app.module.ts` | M6d T1 → m6i T1 (`ThrottlerModule` một lần, J10) → m6i T2 thêm throttler vào đúng chỗ đó | `backend` |
| `backend/src/modules/submission/submission.service.ts`, `backend/src/modules/assessment/` | M6c, M6d chỉ đọc → m6i T10 → T11 | `backend` |
| `backend/test/helpers/m6-fixtures.ts` | M6c T2, T3 → M6d T2 | `backend` |
| `backend/test/helpers/lecturer-loop-app.ts`, `backend/src/modules/report/report.mongo.spec.ts` | M6c T2 → M6d T2 (file đầu) → m6i T11 (file spec) | `backend` |
| `backend/src/modules/report/report.module.ts` | M6c T2, T3 → M6d T2 | `backend` |
| `backend/src/modules/report/report-math.ts` | M6c T1, T3 → M6d T2 | `backend` |
| `backend/src/modules/report/question-report.ts` | M6c T3 (`export compareKeys`) → m6i T11 (nhãn `đoạn n`) | `backend` |
| `backend/src/common/api-error.ts`, `api-error.spec.ts` | M6d T2, T4 → m6i T1, T2 | `backend` |
| `backend/.env.example` | M6d T1, T2 → m6i T1, T2; M6f T2, T3 chỉ đọc | `backend` |
| `backend/src/modules/ai/ai-client.service.ts`, `ai-contract.ts` | M6d T2, T3 → m6i T10 → m6i T12 | `backend` |
| `backend/src/modules/me/me.module.ts` | M6d T3 → T4 | `backend` |
| `backend/src/model/schemas/assignment.schema.ts` | m6i T3 → T11 | `backend` |
| `backend/src/modules/assignment/` (`assignment.controller.ts`, `spec-version.service.ts`) | m6i T3 → T4 → T12 | `backend` |
| `backend/src/modules/faq/faq.service.ts` | m6i T6 → T8 → T9 | `backend` |
| `frontend/src/components/Header.tsx` | M6e T4 (mục xoá dữ liệu) → m6j T2 (bỏ mục hồ sơ, menu giả) | `frontend` |
| `frontend/src/services/` | M6e T1 → m6j T1 (commit cả thư mục) | `frontend` |
| `ai/app/contracts.py`, `ai/tests/contract/test_contracts.py`; `ai/app/schemas.py` | M6b T1 → m6h T4, T5; m6h T4 → T5 | `ai` |
| `ai/pipelines/answer/code_guard.py` | M6b chỉ gọi `guard_texts` → m6h T1 làm nó chặt hơn; test của M6b phải vẫn xanh sau đó | `ai` |
| `ai/README.md` | m6h T1 → T4 → T6 → T11 | `ai` |
| `ai/tests/assessment_fakes.py` | m6k T2 tạo → M6a T6 dùng | `ai` |
| `ai/jobs/queue.py`, `ai/app/deps.py` | m6h T2 → T3 → T8 | `ai` |
| `ai/pipelines/kb/store.py` | m6h T3 → T4 → T8 | `ai` |
| `ai/evaluation/m4_bench.py` | M6a, m6k chỉ đọc → m6h T10 | `ai` |
| `ai/pyproject.toml` và `.github/workflows/ci.yml` | M6a T1 và M6g T4: phải lên `main` cùng lúc, thiếu một bên thì job `ai` hỏng | tích hợp kiểm |
| `.github/workflows/ci.yml` | M6g T4 | tích hợp |
| `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` | Step 0 A4 viết 6.9 → M6g T7 sửa thành thứ đã xây | điều phối, rồi tích hợp |
| `deploy/compose.dev.yml`, `deploy/.env.example` | M6f T1 → T2 | tích hợp |
| `deploy/scripts/check-compose.sh` | M6f T2 → T3 | tích hợp |
| `ai/tests/scripts/test_docs_commands.py` | M6g T5 → T6 | tích hợp |
| `e2e/.gitignore` | M6g T2 | tích hợp |

## Biến môi trường: thứ tự thêm

`ai/tests/contract/test_compose_env.py` và `test_runner_compose_env.py` đòi mọi biến của `ai/.env.example`, `ai/runner/.env.example` có trong compose và `deploy/.env.example`. Vì vậy: M6f T1 thêm tên vào `deploy/` → M6b, m6h thêm vào file mẫu của `ai/`. Biến backend không có test này; M6f T2 lấy đủ tên từ `backend/.env.example` sau khi m6i xong, nên tên giới hạn mới không cần thêm sớm. Ở prod, `test_prod_env_split.py` (M6f T3) tính tập tên của từng file env từ chính các file mẫu này.

## Review log

- **Lượt 1, 2 (2026-12-11):** review chéo 18 mục và căn theo chỉ mục M1; kết quả đã nằm trong plan.
- **Lượt 3 (2026-12-24), căn theo code M2 trên `main`, M3 `50e5249`, M4 `754cdfe`, M5 đang viết `63a823c`:**
  - quyền báo cáo theo `findManageable` thật (admin 200, không có mã riêng) thay cho `findTeaching`/`not_assignment_lecturer` không tồn tại;
  - trang `/reports` đã có: M6e sửa thành tab; `report.keys.ts`, `format-rate.ts` đúng tên thật;
  - bỏ sandbox giả ở mức tiến trình (M5 D30): E2E, CI, demo dùng Docker thật; test dùng `FakeSandbox`;
  - lệnh chấm thư mục là việc của M6 (M5 D49): thêm m6k, đứng đầu lane `ai`;
  - kết quả tấn công có ba trạng thái; lượt LLM lỗi không vào kappa;
  - `DELETE /me/data` tìm bài theo `uploadedBy` (bắt buộc), thêm `selfcheckquotas`, xoá cả cache phía trình duyệt;
  - stack sau Caddy: `TRUST_PROXY_HOPS=1`, cú pháp `-` cho `CHAT_QUOTA_EXEMPT_ROLES`;
  - spec và kế hoạch đánh giá dẫn bằng số mục; hợp đồng tách sang [hợp đồng M6](2026-12-11-m6-contracts.md);
  - thêm m6h, m6i, m6j cho [việc dời sang M6](2026-12-11-m6-parked-items.md).
- **Lượt 4 (2026-12-24), hai bản review trước khi chạy** (`review-feasibility.md` 45 điểm, `review-safety-spec.md` 30 điểm) cùng tám phán quyết của người điều phối (P47–P54): từng điểm ở `review-response.md`. Thay đổi lớn: xoá job chấm khi xoá dữ liệu (C18), thứ tự nghiên cứu có mốc commit, giới hạn đăng nhập và cổng kiểm trước khi mở VM, database demo riêng, luật lớp dưới 5 bài, lệnh nhúng lại đề (C19), cờ cắt theo mục (C20), mỗi service một file env, CD chờ CI và quay lại được; tách task quá lớn (44 → 63 task).
- **Lượt 5 (2026-12-24), căn theo code M3–M5 đã lên `main` `7d93633`** (Step 0 mục B, C, A7): bỏ hai task đã xong ở M3 (m6i T5, T7), thêm m6h T11, m6j T4; việc dời 89 → 173 dòng; `ThrottlerModule` đăng ký một lần; `guard_texts` thay `guard_text`; `check-compose.sh` lọc qua `jq`; bulk upload của seed gửi `llmReviewAllowed`; hai image sandbox được kéo khi bật `runner` trên VM.
