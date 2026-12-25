# M6 — hợp đồng giữa các lane

> Phần của [chỉ mục M6](2026-12-11-m6-index.md). Fixture nguyên văn ở [2026-12-11-m6-fixtures.md](2026-12-11-m6-fixtures.md). Người điều phối sở hữu file này; lane không sửa. Đổi giữa chừng: sửa ở đây trước, commit riêng, báo các lane.

JSON camelCase. Tỉ lệ và mức đạt trong [0, 1], làm tròn 6 chữ số khi trả ra; không có dữ liệu thì `null`, không bao giờ `NaN` hay `0` giả. Lỗi nghiệp vụ của NestJS là `{statusCode, code, message}` (`apiError`, `backend/src/common/api-error.ts`). Mọi thay đổi `/v1` chỉ thêm: không đổi tên, không bỏ, không đổi kiểu. `K1`–`K10` là hợp đồng M1 ([chỉ mục M1](2026-12-11-m1-index.md)); `H1`–`H7` là hợp đồng M5 ([hợp đồng M5](2026-12-11-m5-contracts.md)).

## Hợp đồng tính năng (C1–C10)

**Quyền chung của C1–C3:** như `/reports/questions` của M3: chưa đăng nhập → 401; sinh viên → 403 (`RolesGuard`); `AssignmentAccess.findManageable(user, id)` cho phần còn lại: id sai dạng, không có, hoặc bài người gọi không thấy → 404; thấy mà không phụ trách → 403; admin → 200. Các lỗi này giữ thân mặc định của Nest, không có `code`.

**C1. `GET /assignments/:id/reports/outcomes[?include=draft]`** → 200 `OutcomeReportView` (F-M6-3); `include` khác `draft` → 400 (P31).
- Tập bài: mỗi `(source, studentRef)` lấy bài `mode = "assessment"` mới nhất (`createdAt`, hoà thì `_id` lớn hơn; M5 D24), không lùi về bài cũ; `self_check` không bao giờ tính. Bài đó được tính khi `Assessment.status ∈ basis.statuses`, ngược lại (chưa có `Assessment` hoặc trạng thái khác) vào `pendingCount`; `studentCount` = số bài được tính.
- Tiêu chí: điểm hiệu lực qua `effectiveScore`, đạt qua `passedOf(score, threshold)` (P6) với `threshold` **lưu trong `Assessment.criteria[]`** lúc chấm, không phải ngưỡng hiện tại của tiêu chí; `passRate` của chuẩn đầu ra đếm cờ `Assessment.outcomes[].met` đã lưu, không so lại `attainment` với ngưỡng: `outcomeThreshold` trong response là ngưỡng **hiện tại**, còn `met` theo ngưỡng lúc chấm; `outcomes[]`, `courseOutcomes[]` lấy trung bình mức đạt đã lưu (`level` `assignment`/`course`).
- `distribution` luôn 5 phần tử: [0;0,2), [0,2;0,4), [0,4;0,6), [0,6;0,8), [0,8;1].
- `topIssues` ≤ 3, sắp `count` giảm rồi `code` tăng; `test_group:<groupId>` (ref `test_group` có `passed < total`, nhãn `Nhóm test: <name>`) và `static_rule:<rule>` (ref `ok === false`, nhãn `Luật: <rule>`), từ `evidenceRefs` của tiêu chí không đạt (M5 H2).
- Không trả `studentLabel`, `studentRef`, id bài nộp hay chữ nhận xét.

**C2. `GET /assignments/:id/reports/bridge[?include=draft]`** → 200 `BridgeReportView` (F-M6-4). Cùng quyền, cùng tập bài với C1.
- Số câu hỏi từ `buildQuestionReport` (M3d) trên danh sách tin đã qua `rollUpCitations`: trích dẫn `spec` có khoá số (`sectionKeyOf`) được đặt `sectionNo` = khoá cuộn lên độ sâu 2; khoá `label:` hoặc `null` bị bỏ; trích dẫn `faq` giữ. Tin trích cả `3.2` và `3.2.1` chỉ tính một lần ở `3.2`.
- Ánh xạ từ `QuestionReport` (M3): `sections[].key` → `section`; `questions` → `questionCount`; `escalations` → `escalationCount`; `wrongRate` → `wrongFeedbackRate`; `unsectioned.{questions, escalations}` → `unmapped`; `totals.declinedCode` → `codeRequestCount: number | null`: `null` khi có từ 1 đến 4 sinh viên đã xin code (spec mục 12.4, P51); không ai xin thì 0.
- `rows` sắp theo số mục, so từng phần số (`3.9` trước `3.10`); mục chỉ có câu hỏi hoặc chỉ có tiêu chí vẫn có hàng; tiêu chí nối qua `Criterion.specSections` cuộn lên độ sâu 2, mỗi tiêu chí một lần mỗi hàng; `title` từ dàn ý đề hiện hành, không có thì `null`.

**C3. Nháp gợi ý cải tiến** (cắt số 1). Cùng quyền với C1.
- `POST /assignments/:id/reports/improvement-drafts` (body `{}`) → 201 `ImprovementDraftView` (F-M6-5). Người gọi chưa đồng ý phiên bản hiện hành (`LlmConsentGuard`, kiểm trước quyền trên bài) → 409 `llm_consent_required`; `GET`, `PATCH` không cần. Kiểm theo thứ tự: quyền → dưới 5 bài được tính (`basis` mặc định, không nhận `include=draft`) → 409 `class_too_small`; bảng nối không hàng và `unmapped` bằng 0 → 409 `bridge_empty`; cả hai không gọi `ai-api`. Trước khi gửi, số của nhóm 1–4 sinh viên thành `null`: `questionCount`, `escalationCount` theo số người, `wrongFeedbackRate` khi dưới 5 người đánh giá, tiêu chí khi `assessedCount < 5`, chuẩn đầu ra khi `submissionCount < 5`; số 0 giữ là 0 (P51). `AiServiceUnavailableError` → 503 `ai_unavailable`; `AiServiceRejectedError` → 502 `upstream_rejected`.
- `GET /assignments/:id/reports/improvement-drafts` → `ImprovementDraftView[]`, mới nhất trước, tối đa 20.
- `PATCH /assignments/:id/reports/improvement-drafts/:draftId` body `{ "editedText": "…" }` (1–20.000 ký tự sau `trim`, sai → 400 mặc định) → 200; nháp không thuộc bài hoặc id sai dạng → 404 mặc định. `aiText` không bao giờ bị ghi đè.
- `ImprovementDraftView = { id, assignmentId, aiGenerated: true, status: "ai_draft" | "edited", aiText, editedText: string | null, model, promptVersion, traceId: string | null, createdAt, updatedAt }`.

**C4. (bỏ)** Số job cho trang quản trị (spec mục 14) là `GET /v1/job-stats` → `GET /admin/jobs/stats` → thẻ dashboard của M4 (D14, m4b Task 4, m4d, m4f); M6 không thêm route, schema hay thẻ.

**C5. Health.** NestJS `GET /health` (không guard) → 200 `{"status":"ok"}` khi `connection.readyState === 1`, ngược lại 503 `{"status":"unavailable"}`. Next.js `GET /health` → 200 `{"status":"ok"}`. Qua Caddy: `/api/health` và `/health`. `ai-api` giữ `/health` của K1.

**C6. `POST /v1/reports/improvement-draft`** (NestJS → `ai-api`, theo K1: `Authorization: Bearer`, `X-Request-Id`). Đồng bộ, không ghi Mongo (ADR 002). Request F-M6-1, `extra="forbid"`: `rows` ≤ 200, `criteria` mỗi hàng ≤ 50, `outcomes` ≤ 50, `section` khớp `^\d+(\.\d+)*$`, tiêu đề ≤ 200 ký tự, mô tả ≤ 1000 (bằng giới hạn M5, `ai/runner/models.py`), `questionCount` và `escalationCount` (cả trong `unmapped`) nhận `null` = "dưới 5 sinh viên", `userRef` theo P37, `policy` là `AnswerPolicy` của K5. Không hàng và cả hai số của `unmapped` bằng 0 (`null` khác 0) → 422 `empty_table`. Mọi chữ tự do (tiêu đề, mô tả, tên bài) được gộp khoảng trắng, thoát `|`, bỏ `<`, `>` trước khi vào prompt. Response 200 F-M6-2. Lỗi: 401 `unauthorized`, 400 `missing_request_id`, 422 `invalid_request`/`empty_table`, 503 `provider_unavailable` (`LlmUnavailable`, `StreamInterrupted`), 504 `deadline_exceeded` (`DeadlineExceeded`). NestJS phân loại theo K1 (400/422, và 413 từ m6i T10 → từ chối; còn lại → không dùng được).

**C7. (bỏ)** Không có `GET /v1/jobs/stats`; `GET /v1/job-stats` của M4 là route duy nhất.

**C8. `DELETE /me/data`** (spec mục 7.2, 12.2). Chỉ vai trò `user`; `admin`, `lecture` → 403 `role_not_supported`. 200 `{ "deleted": { "chatSessions": n, "messages": n, "escalations": n, "notifications": n, "quotas": n, "tokens": n, "submissions": n, "assessments": n, "files": n, "account": 1 }, "gradingJobs": "erased" | "pending" }` kèm `clearCookie('accessToken')`, `clearCookie('refreshToken')` như `AuthController.logout`. Gọi lại → 401 (`User` không còn; `erase` kiểm đầu tiên, vì `JwtStrategy.validate` không đọc `User`).
- Bài của sinh viên: `source = "student"` và `uploadedBy = userId` (`uploadedBy` bắt buộc trong `submission.schema.ts`).
- Câu chuyển: `Escalation.sessionId ∈ {phiên của user}` (M3c không lưu `userId` trên `Escalation`). `quotas` = bản ghi `chatquotas` (M2) + `selfcheckquotas` (M4); `tokens` = `refreshtokens` + `resettokens` (field `userId` ở `refreshToken.schema.ts`, `resetToken.schema.ts`).
- Job chấm ở `ai-api` (code, log biên dịch, kết quả, nhận xét AI) xoá qua C18 từ dấu `pendingerasures {submissionId}`; `ai-api` tắt thì `gradingJobs: "pending"`, dấu được thử lại lúc khởi động, mỗi 10 phút và ở lần xoá sau.
- **Còn giữ, và hộp thoại phải nói đủ:** bài `source = "bulk"` giảng viên tải lên (không nối được với tài khoản, M5 D9); `FaqEntry` (có thể chứa câu chữ của sinh viên); nháp cải tiến (số tổng hợp, nhóm dưới 5 đã che); trace Langfuse; bản sao lưu đã xuất trước lúc xoá; chữ đã gửi nhà cung cấp LLM. Chưa có thời hạn lưu cho phần này (P26). **Câu chữ chờ chủ repo duyệt** (O8).
- Trace Langfuse: theo code, trace chỉ có mã giả danh, `requestId`, tên bước, model, số token, không có chữ câu hỏi (`ai/app/tracing.py:3-4`). Langfuse có API xoá trace (`DELETE /api/public/traces/{traceId}`, https://langfuse.com/docs/administration/data-deletion); M6 chọn giữ và nói rõ, vì sau khi xoá tin nhắn không còn `traceId` để xoá tay.

**C9. Tên biến mới** (file mẫu chỉ có tên): backend `AI_DRAFT_TIMEOUT_MS` (75000), `COOKIE_SECURE` (`true|false`, vắng hoặc rỗng → `NODE_ENV === 'production'`); ai `IMPROVEMENT_DRAFT_DEADLINE_S` (60), `IMPROVEMENT_DRAFT_MAX_TOKENS` (2048); frontend build arg `NEXT_PUBLIC_API_BASE_URL` (`/api` sau Caddy); deploy `SITE_ADDRESS`, `ACME_EMAIL`, `ACME_CA`, `IMAGE_REGISTRY`, `IMAGE_TAG`, `STACK_HTTP_PORT`, `MONGODB_EXPORT_URI`, `DEPLOY_WAIT_S`, `RUNNER_ON_VM`; database demo tên `smartassign_demo`; demo `DEMO_PASSWORD`; kiểm SSE và cổng công khai `SMOKE_IDENTIFIER`, `SMOKE_PASSWORD`. Gia cố: backend `CHAT_USER_LIMIT_PER_MINUTE` (20), `AUTH_IP_LIMIT_PER_MINUTE` (120), `AUTH_ACCOUNT_LIMIT_PER_MINUTE` (10), `SIGNUP_IP_LIMIT_PER_HOUR` (200); runner `SANDBOX_STAGED_MAX_BYTES` (67108864). Dùng lại, không đặt tên mới: `TRUST_PROXY_HOPS`, `CHAT_IP_LIMIT_PER_MINUTE`, `CHAT_QUOTA_EXEMPT_ROLES` (M2), `SANDBOX_IMAGE` (M4), `STATIC_IMAGE` (M5), `AI_SERVICE_URL`, `AI_SERVICE_TOKEN`, `USER_REF_SECRET` (M1), `MONGODB_DB` (M1i J3), `STUDENT_REF_SECRET` (M4), `FAKE_LLM_CHUNK_DELAY_MS` (M1c).

**C10. Kết quả giai đoạn 2** (M6a đọc/ghi, runbook M6g): `docs/eval/results/<YYYY-MM-DD>-phase2/` gồm `<tập>/items.json` (`prepare`), `<tập>/run-<n>/results.jsonl` + `run.json` (lệnh m6k; `<tập>` ∈ `seeded`, `agreement`, `injection`), `attacks/results.jsonl` + `attacks/summary.md` (`m4_bench attacks`), `submissions.sha256`, `grader-a.csv`, `grader-b.csv`, `faults.csv` (hoặc chỉ `sheets.sha256`), `comments.csv` (có `refs`, `label`, `ref_label`), `rubric.md`, `summary.md`, `README.md` (commit, model, image sandbox, máy). Ngưỡng ở `ai/evaluation/thresholds/phase2.json`, commit trước khi có số nào trên tập đo. Mỗi dòng `results.jsonl` có `status: "succeeded" | "failed"`. Mã nguồn bài ở `ai/data/private/phase2/` (không commit). Khảo sát: `docs/eval/results/<YYYY-MM-DD>-survey/summary.md` (chỉ số tổng hợp).

## Hợp đồng gia cố (C11–C20)

Mọi field request dưới đây tuỳ chọn; vắng thì xử lý như trước M6.

**C11. Rút tóm tắt đã xác nhận.** Route xác nhận phiên bản đề của M3, body thêm `withdrawChangeSummary?: boolean`. Đi cùng `changeSummary` → 400. `true` đi nhánh riêng: `protectedIdentifiers` không bắt buộc; tóm tắt đang `confirmed` trở về `draft` (giữ chữ), bỏ người và lúc xác nhận; mọi thông báo `spec_updated` của phiên bản đó có `payload.changeSummary = null`; **không** đổi `currentSpecId`, `protectedIdentifiers`, `noticeDueSince`, không gửi thông báo. Không có tóm tắt đã xác nhận → 200. Tóm tắt xác nhận **lại** sau đó không vào thông báo đã gửi (thông báo ghi bằng `$setOnInsert`); trang phiên bản đề vẫn hiện nó.

**C12. Báo đề mới khi mở lại.** `PATCH /assignments/:id` với `status: "open"` gửi thông báo còn nợ (`DocumentFile.noticeDueSince`) của đề hiện hành. `Assignment.lastOpenSpecId?` ghi đề hiện hành lúc bài rời `open`; mở lại trên đúng đề đó → xoá dấu, không gửi; vắng → gửi. Lúc rời `open` mà thông báo của đề hiện hành còn nợ thì không ghi `lastOpenSpecId`, để lần mở sau vẫn gửi (sửa sau review m6i). Hình response không đổi.

**C13. Giới hạn yêu cầu.** Hai bộ số có tên (P49):

| Giới hạn | Áp cho | Biến | Laptop/lab (mặc định code) | VM công khai (hằng `compose.prod.yml`) | Mã 429 |
|---|---|---|---|---|---|
| hỏi đáp theo IP, trước xác thực | chat | `CHAT_IP_LIMIT_PER_MINUTE` | 600 (cũ 60) | 600 | `ip_rate_limited` |
| hỏi đáp theo tài khoản, sau xác thực | chat, mọi vai trò | `CHAT_USER_LIMIT_PER_MINUTE` | 20 | 20 | `user_rate_limited` |
| đăng nhập, quên, đặt lại mật khẩu theo IP | `login`, `forgot-password`, `reset-password` | `AUTH_IP_LIMIT_PER_MINUTE` | 120 | 120 (cũ 30: chặn một lớp chung địa chỉ mạng) | `auth_rate_limited` |
| đăng nhập theo định danh | `login` | `AUTH_ACCOUNT_LIMIT_PER_MINUTE` | 10 | 10 | `auth_rate_limited` |
| quên mật khẩu theo email | `forgot-password` | hằng 5 mỗi giờ | 5 | 5 | `auth_rate_limited` |
| đăng ký theo IP | `signup` | `SIGNUP_IP_LIMIT_PER_HOUR` | 200 | 200 (cũ 30: chặn một lớp chung địa chỉ mạng) | `auth_rate_limited` |

Mọi 429 có `Retry-After`. Giới hạn đăng nhập và đăng ký theo IP là cửa sổ trượt, không khoá thêm một chu kỳ. Cả app chỉ đăng ký `ThrottlerModule` một lần, ở `AppModule`, chứa mọi throttler có tên: đăng ký lần hai ở module khác làm hai bộ số đổi chỗ cho nhau (m6i J10). Trên VM, `NODE_ENV: production`, `COOKIE_SECURE: "true"`, `TRUST_PROXY_HOPS: "1"`, `CHAT_QUOTA_EXEMPT_ROLES: lecture,admin` cũng là hằng. Sau Caddy trên laptop phải có `TRUST_PROXY_HOPS=1`. VM chỉ mở cho mọi người khi `public_gate.py` thoát 0 (m6f T4, T7).

Thân `PATCH /assessments` tối đa khoảng 0,64 MB được đọc trước khi xác thực (có từ M5); M6 không đổi.

**C14. Xác nhận dữ liệu cá nhân theo loại.** Mọi body có `acknowledgePersonalData` nhận thêm `acknowledgedKinds?: ("email"|"phone"|"student_id")[]`; loại tìm thấy không nằm trong đó → 400 `personal_data_found` với `kinds` đầy đủ.

**C15. Sửa cấu hình chấm đồng thời.** `CheckConfigView` thêm `revision: number`; `PUT` cấu hình nhận `revision?`; lệch → 409 `edit_conflict` (mã của M5). Bản ghi cũ tính là 0.

**C16. Tạo FAQ lặp lại.** `POST /faq` nhận `clientKey?` (UUID); cùng bài, cùng khoá → 201 với mục đã tạo.

**C17. Báo cáo câu hỏi của đề không có đầu mục.** Nhãn `đoạn <n>` không có số mục tính vào `unsectioned`; hình `QuestionReport` không đổi.

**C18. `DELETE /v1/assessments/{submissionId}`** (NestJS → `ai-api`, theo K1). 204 không thân, idempotent, kể cả khi không có job hay id sai dạng; xoá mọi job đánh giá của bài ở mọi trạng thái, cùng payload, log và kết quả; job đang chạy mất bản ghi nên kết quả tới muộn bị bỏ. `DELETE /v1/documents/{documentId}` thêm: xoá `payload.faq` khỏi job của tài liệu; `ai-api` dọn một lần lúc khởi động cho các mục gỡ trước M6. Giới hạn đã biết: `GET` danh sách bài chạy đúng lúc xoá có thể gửi lại một bài trong khe rất nhỏ; dấu `pendingerasures` xoá sau `Submission` nên khe đó chỉ là một yêu cầu đang bay.

**C19. Nhúng lại đề.** `POST /v1/documents/{documentId}/reembed` body `{ "dryRun": boolean, "limit"?: 1..200 }` → 200 `{ "chunks": n, "stale": n, "updated": n, "remaining": n }`; 404 `document_not_found`; 503 `provider_unavailable`. NestJS: `POST /assignments/:id/spec-versions/:documentId/reembed` body `{ "dryRun"?: boolean }` (mặc định `true`), quyền `findManageable`, đề không `ready` → 409 `spec_not_ready`. Máy chủ: `python -m app.reembed [--dry-run] [--document ID]`. Không đổi chữ, `ref`, xác nhận hay thông báo. FAQ không cần (nạp nguyên, không qua tìm vector). Không có nút trên giao diện.

**C20. Cờ cắt theo mục.** `VersionDiffSection` (K18) thêm `truncated?: boolean | null`: chính mục đó mất chữ. Vắng hoặc `null` (job cũ) → dùng cờ chung của cả diff. Cờ chung giữ nguyên nghĩa.

**Hành vi đổi mà hình không đổi** (bên đọc phải biết): `aiLevel` của tiêu chí `review` có thể là `null` khi `review.status = "done"`, vì AI đọc trọn chưa tới nửa số dòng (m6h H8) hoặc model trả mức sai; `review.status = "failed"` với `reason = "internal_error"` gồm cả ca tệp đã lưu bị mất (m6h H9); rút lại công bố lần hai với `revision` cũ một bậc → 200 như duyệt và công bố (m6i T11).

## Mã lỗi mới của M6

| Mã | HTTP | Nơi trả | Task |
|---|---|---|---|
| `bridge_empty` | 409 | C3 | M6d T2 |
| `class_too_small` | 409 | C3 | M6d T2 |
| `role_not_supported` | 403 | C8 | M6d T4 |
| `user_rate_limited` | 429 | C13 | m6i T1 |
| `auth_rate_limited` | 429 | C13 | m6i T2 |
| `document_not_found` (phía `ai-api`) | 404 | C19 | m6h T4 |
| `account_gone` | 401 | C8 và mọi route ghi, khi tài khoản đã xoá | sửa sau review m6j |
