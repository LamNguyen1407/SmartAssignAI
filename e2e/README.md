# E2E (Playwright)

Kiểm các luồng chính trên stack thật với model giả (`LLM_PROVIDER=fake`, không cần key):

- `tests/lecturer-spec.spec.ts` — giảng viên tạo bài, tải `spec.md`, xem trước, xác nhận, mở cho sinh viên; tệp sai định dạng bị từ chối; xoá một phiên bản không phải bản hiện hành (bản ghi `kbpages`, `kbchunks` và file GridFS đều mất); PDF không có lớp chữ báo lỗi `no_text_layer`, không có nút "Thử lại".
- `tests/student-chat.spec.ts` — sinh viên đồng ý gửi dữ liệu cho LLM (backend ghi nhận đúng `LLM_CONSENT_VI.version` của frontend), hỏi một câu, thấy chữ chạy trước rồi mới thấy trích dẫn, tải lại trang vẫn thấy câu hỏi, câu trả lời và trích dẫn; hỏi tiếp câu thứ hai trong cùng phiên: câu trả lời chạy dần, `final` không gợi ý tiêu đề (lịch sử đã tới `ai-api`), tiêu đề phiên giữ nguyên, mọi trích dẫn đọc lại qua `GET /chat/get-messages/:id` có `sectionNo`; bài đã lưu trữ thì phiên chỉ xem và route stream trả 409 `assignment_unavailable`.
- `tests/student-quota.spec.ts` — sinh viên đã hỏi hết lượt trong ngày (bộ đếm `chatquotas` được chèn sẵn bằng driver) thấy câu báo hết lượt kèm giờ hỏi lại theo giờ Việt Nam, không có nút "Thử lại", và câu hỏi không được lưu.
- `tests/self-check.spec.ts` — sinh viên tự kiểm tra bài trong sandbox thật: test công khai không đạt hiện chỗ khác đầu tiên và mang câu hỏi sang chatbot (chưa gửi gì); lời giải đúng đạt mọi test, nộp lại thì dùng lại kết quả, không trừ lượt; lỗi liên kết nêu tên hàm còn thiếu; tệp ngoài danh sách bị chặn trước khi gửi. Giảng viên khai báo lệnh biên dịch, bộ khởi đầu và nhóm test trong dashboard, kể cả khi zip bị từ chối.
- `tests/assessment-flow.spec.ts` — tiêu chí xong của M5: đề đã nạp cho gợi ý chuẩn đầu ra (đọc qua API); sinh viên đồng ý, nộp lời giải mẫu để đánh giá; sandbox thật chạy cả nhóm test ẩn và cppcheck, model giả đọc code; trước khi công bố sinh viên chỉ thấy "Đã nhận" (thân API không đổi dù đã chấm xong); giảng viên sửa mức, duyệt, công bố; báo cáo của sinh viên đủ chuẩn đầu ra, không lộ tên nhóm hay case ẩn, không có điểm tổng; giảng viên rút lại, sửa rồi công bố lần hai.
- `tests/legacy-session.spec.ts` — phiên trước v2 (chỉ có `courseId`) chỉ xem, route stream trả 409 `session_read_only`.
- `tests/m3-faq-loop.spec.ts` — tiêu chí xong của M3, chỉ gọi API: sinh viên hỏi câu đề không quy định (`not_in_spec`), chuyển cho giảng viên; giảng viên trả lời thành mục FAQ; sinh viên nhận thông báo, hỏi lại và được trả lời kèm trích dẫn FAQ, chấm "đúng"; thống kê của bài đếm đúng và không chứa câu hỏi; sinh viên khác hỏi ở phiên mới cũng được trả lời bằng mục đó, và sau khi giảng viên rút mục thì phiên mới nhận lại `not_in_spec`, không trích dẫn.
- `tests/m3-retrieval.spec.ts` — đề dài hơn `FULL_CONTEXT_TOKEN_BUDGET` nên câu hỏi trên trình duyệt đi qua chế độ `retrieval`; câu đáp FAQ là một đoạn C++ ngắn, model giả chép lại, nên stream có bước `review_code`.
- `tests/clear-database.spec.ts` — bước dọn database từ chối database không phải E2E. Bản thân test không chạm MongoDB hay backend (URI trỏ cổng 1), nhưng `npx playwright test` luôn khởi động (hoặc dùng lại) backend và frontend (`webServer`) rồi chạy `global-setup.ts` (dọn database E2E, tạo tài khoản qua backend) trước mọi spec, nên chạy riêng spec này vẫn cần đủ stack như các test khác.

Mỗi test tự tạo dữ liệu của mình (môn, bài, sinh viên mới) nên chạy lặp (`--repeat-each`) được. `global-setup.ts` xoá dữ liệu của database E2E bằng `deleteMany` (không drop: backend và `ai-api` đã tạo index trong đó) rồi tạo một `admin` và một `lecture` dùng chung, lưu cookie vào `.auth/` (git bỏ qua). Tên database phải bắt đầu bằng `smartassign_e2e`, không thì bước dọn dừng với lỗi nêu tên database và không xoá gì.

## Stack

Máy dev chạy Docker qua Colima (`deploy/README.md`). Mọi lệnh chạy từ gốc repo trừ khi ghi khác.

1. Sinh secret thử nghiệm trong **một** terminal, không in ra:

   ```bash
   export AI_SERVICE_TOKEN="$(openssl rand -hex 32)" USER_REF_SECRET="$(openssl rand -hex 32)" JWT_SECRET="$(openssl rand -hex 32)" STUDENT_REF_SECRET="$(openssl rand -hex 32)"
   export MONGODB_DB=smartassign_e2e LLM_PROVIDER=fake
   export FAKE_LLM_MIN_COVERAGE=0.6 FULL_CONTEXT_TOKEN_BUDGET=10000
   ```

   `FAKE_LLM_MIN_COVERAGE=0.6` cho model giả trả `not_in_spec` khi đoạn khớp nhất phủ dưới 60% số từ của câu hỏi; không đặt thì nó luôn trích một đoạn và `m3-faq-loop.spec.ts` fail ngay lượt hỏi đầu. `FULL_CONTEXT_TOKEN_BUDGET=10000` nằm giữa đề mẫu (khoảng 7.600 token ước lượng, vẫn chạy `full_context`) và đề dài của `m3-retrieval.spec.ts` (chạy `retrieval`).

2. Kéo image của sandbox một lần (lệnh `docker pull` ở `deploy/README.md`, mục "Chạy `runner`"), build image cppcheck của bước S4 (thiếu nó thì `assessment-flow.spec.ts` fail ở `cppcheck.status`), rồi dựng `mongo`, `ai-api`, `ai-worker`, `runner` (biến shell thắng `deploy/.env`):

   ```bash
   docker build -t smartassign-runner-static:m5 -f ai/runner/static.Dockerfile ai/runner
   docker compose -f deploy/compose.dev.yml --profile runner up -d --build --wait
   ```

3. Biến của backend (chỉ tên và dạng; cùng terminal):

   - `MONGODB_URI=mongodb://127.0.0.1:27017/smartassign_e2e?directConnection=true` — cùng database với `MONGODB_DB` ở bước 1
   - `AI_SERVICE_URL=http://127.0.0.1:8100`
   - `AI_SERVICE_TOKEN`, `USER_REF_SECRET`, `STUDENT_REF_SECRET`, `JWT_SECRET` — đã đặt ở bước 1 (backend dừng lúc khởi động nếu ba biến đầu ngắn hơn 32 ký tự)
   - `FRONTEND_URL=http://localhost:3000`, `PORT=3001`
   - còn lại (`AI_REQUEST_TIMEOUT_MS`, `AI_STREAM_IDLE_TIMEOUT_MS`, `SPEC_MAX_BYTES`, `CHAT_MAX_CODE_LINES`, `CHAT_HISTORY_MAX_MESSAGES`, `CHAT_DAILY_QUOTA`, `CHAT_IP_LIMIT_PER_MINUTE`, `CHAT_USER_LIMIT_PER_MINUTE`, `AUTH_IP_LIMIT_PER_MINUTE`, `AUTH_ACCOUNT_LIMIT_PER_MINUTE`, `SIGNUP_IP_LIMIT_PER_HOUR`, `TRUST_PROXY_HOPS`, `SELF_CHECK_DAILY_QUOTA`, `SUBMIT_FILE_MAX_BYTES`, `TEST_ZIP_*`) không đặt hoặc để trống thì dùng mặc định; `student-quota.spec.ts` cần `CHAT_DAILY_QUOTA` ở mặc định 30, `self-check.spec.ts` cần `SELF_CHECK_DAILY_QUOTA` ở mặc định 10; các biến M5 (`ASSESSMENT_MAX_SUBMISSIONS`, `SUBMISSION_VIEW_MAX_BYTES`, `BULK_*` của backend, `REVIEW_*`, `STATIC_IMAGE`, `CPPCHECK_*`… của `ai/`) cũng để mặc định
   - `CHAT_QUOTA_EXEMPT_ROLES` — **không đặt** thì dùng mặc định `lecture,admin`; đặt chuỗi rỗng nghĩa là không vai trò nào được miễn

   Nếu có `backend/.env`, biến đặt trong shell thắng giá trị trong file.

4. Build hai phần (Playwright chỉ khởi động bản đã build: backend `npm run start:prod`, frontend `next start` ở cổng 3000):

   ```bash
   (cd backend && npm run build)
   (cd frontend && NEXT_PUBLIC_API_BASE_URL=http://localhost:3001 npm run build)
   ```

## Chạy

Lần đầu (cần mạng): `cd e2e && npm ci && npx playwright install chromium`.

```bash
cd e2e && npx playwright test                    # một lần
cd e2e && npx playwright test --repeat-each 3    # kiểm chập chờn
```

`E2E_MONGODB_URI` đổi database mà test đọc và seed (mặc định `mongodb://127.0.0.1:27017/smartassign_e2e?directConnection=true`); phải trùng `MONGODB_URI` của backend và `MONGODB_DB` của compose. Tên database trong URI phải bắt đầu bằng `smartassign_e2e` (ví dụ `smartassign_e2e_2`): `global-setup.ts` xoá sạch mọi collection của database đó, nên nó từ chối chạy với database khác, kể cả URI không ghi database (driver dùng `test`). Không trỏ `E2E_MONGODB_URI` vào database dev (`smartassign`) để dùng lại backend dev đang chạy: đổi backend sang database E2E rồi mới chạy test. Ngoài CI, Playwright dùng lại backend/frontend đang nghe ở cổng 3001/3000 nếu có (`reuseExistingServer`): khi đó chính các tiến trình đó phải chạy với biến ở trên. Mỗi lần chạy ghi báo cáo HTML vào `playwright-report/` (`reporter` trong `playwright.config.ts`, không tự mở); test fail thì xem `npx playwright show-report` và trace trong `test-results/`.

## Kịch bản demo

`demo/demo.spec.ts` chạy tám bước của [`docs/demo/script.md`](../docs/demo/script.md) và không nằm trong `npx playwright test`. Nó không tự khởi động gì, không dọn database: cần stack sau Caddy và dữ liệu demo đã nạp theo [`docs/deploy/laptop.md`](../docs/deploy/laptop.md), cùng `DEMO_PASSWORD` trong terminal. `DEMO_BASE_URL` đổi địa chỉ (mặc định `http://127.0.0.1:8080`).

```bash
cd e2e && npx playwright test --config playwright.demo.config.ts
```

## Dọn

```bash
docker ps -aq --filter label=io.smartassign.runner=compose          # rỗng: runner đã xoá container của mình
docker volume ls -q --filter label=io.smartassign.runner=compose     # rỗng
docker compose -f deploy/compose.dev.yml --profile runner stop runner ai-api ai-worker
cd ai && .venv/bin/python -c "from pymongo import MongoClient; MongoClient('mongodb://127.0.0.1:27017/?directConnection=true').drop_database('smartassign_e2e')"
unset AI_SERVICE_TOKEN USER_REF_SECRET STUDENT_REF_SECRET JWT_SECRET MONGODB_DB LLM_PROVIDER FAKE_LLM_MIN_COVERAGE FULL_CONTEXT_TOKEN_BUDGET
```

Không dùng `docker compose … down -v` (xoá volume dữ liệu).
