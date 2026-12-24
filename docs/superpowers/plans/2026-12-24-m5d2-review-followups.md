# M5d2 — Việc nối sau review lane `ai` của M5 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer for the whole sub-plan.

**Goal:** đóng các điểm mà review của m5c, m5d và m5k để lại cho người điều phối quyết, trước khi tích hợp (m5j). Sub-plan này đi qua cả ba thư mục vì mỗi điểm là một chỗ nối giữa `ai-worker`, NestJS và giao diện.

**Nguồn:** `.superpowers/sdd/m5/m5c-review.md` (M5c-F2, M5c-F4), `m5d-review.md` (M5d-F1), `m5k-review.md` (M5k-R2-N2), `m5f3-report.md` (mục "Fix round 1": ngưỡng `outcomeThreshold`). Đọc từng phát hiện trước khi viết test.

**Spec:** `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` mục 11.2. **Hợp đồng:** `docs/superpowers/plans/2026-12-11-m5-contracts.md`, mục H2 và mục "Bổ sung sau review 2026-12-24" (các dòng H2 ở cuối mục đó là nguồn cho sub-plan này). **Fixture:** `docs/superpowers/plans/2026-12-11-m5-fixtures.md` (hai khối `review` đã có `linesSent`, `linesTotal`).

## Global Constraints

- Phạm vi: `ai/`, `backend/`, `frontend/`. Không sửa `deploy/`, `e2e/`, `docs/`, `.github/` (m5j làm).
- Hợp đồng chỉ thêm: field mới có mặc định `null`, giá trị `reason` mới thêm vào cuối danh sách; `python -m app.contracts --check` sạch, file sinh ra được commit; các bản sao fixture ở ba lane giống nhau từng byte (`ai/contracts/v1/examples/`, `backend/test/fixtures/`, `frontend/src/test/fixtures/`).
- Chỉ model giả; không gọi nhà cung cấp thật.
- Giao diện không hiện `message` tự do của server; câu tiếng Việt lấy từ bảng ánh xạ theo mã.
- Không tên, mã số sinh viên hay bài làm thật trong test.
- Lệnh kiểm tra: ai `ruff check .`, `ruff format --check .`, `python -m app.contracts --check`, `pytest` với MongoDB (bốn test biến compose trong `tests/contract/test_compose_env.py` và `test_runner_compose_env.py` còn đỏ cho tới m5j Task 1: ghi lại, không sửa `deploy/`); backend `npx eslint "{src,apps,libs,test}/**/*.ts"`, `npm test` với MongoDB, `npm run build`; frontend `npx tsc --noEmit`, `npm test`, `npm run build`.

## Task 1 — Code bị cắt khi đưa vào prompt phải được nói ra (M5d-F1)

**Files:** `ai/` theo bản vá đã chuẩn bị `.superpowers/sdd/m5/m5d-f1-contract-proposal.patch` (`git apply --check` đạt trên `7418297`; đọc lại, áp dụng, chạy test của nó; các test trong bản vá được viết cùng code nên phải thấy từng test đỏ bằng cách bỏ tạm phần code tương ứng); `backend/src/modules/ai/ai-contract.ts` và hai bản sao fixture; `frontend/src/interface/assessment.interface.ts`, bản sao fixture, `frontend/src/lib/assessment.ts`, `frontend/src/components/dashboard/assessment/ReviewNotices.tsx`.

- [ ] ai: `review.linesSent` và `review.linesTotal` (số dòng code đã gửi và tổng số dòng có thể trích) có mặt ở mọi kết quả mà S5 đã dựng prompt, kể cả `invalid_output`; `null` khi S5 không chạy. Khi không còn dòng code nào vừa prompt: `status: "skipped"`, `reason: "no_room_for_code"`.
- [ ] backend: kiểu `ReviewOutcome` nhận hai field và giá trị `reason` mới; `review` đi nguyên vẹn tới `AssessmentView` (test).
- [ ] frontend: trang duyệt của giảng viên hiện cảnh báo khi `linesSent < linesTotal`: "AI chỉ đọc {linesSent}/{linesTotal} dòng code vì bài dài hơn giới hạn; mức AI đề xuất có thể thiếu căn cứ." và câu riêng cho `no_room_for_code`: "AI không đọc code: phần mô tả tiêu chí đã chiếm hết giới hạn của prompt." Sinh viên không thấy hai câu này trước khi công bố; trong báo cáo đã công bố, nhận xét của AI đi kèm câu cảnh báo nếu code bị cắt.
- [ ] Dòng bị cắt ở 300 ký tự vẫn tính là đã gửi: ghi vào báo cáo như một giới hạn đã biết.

## Task 2 — Lỗi bất ngờ ở S5 không làm mất kết quả S1–S4 (M5c-F2)

**Files:** `ai/jobs/assessment_ai.py`, `ai/runner/models.py`, schema sinh ra, test; backend và frontend: kiểu và câu ánh xạ.

- [ ] Một ngoại lệ không phải `LlmUnavailable` ở lần thử cuối, hoặc tiến trình chết ở lần thử cuối sau các lỗi nhà cung cấp: job kết thúc `succeeded` với kết quả S1–S4 và S6 đầy đủ, `review: {status: "failed", reason: "internal_error"}`; log một dòng `error` có id job và kiểu ngoại lệ, không có nội dung bài. Các lần thử trước lần cuối vẫn thử lại như hiện nay.
- [ ] frontend: câu cho `internal_error`: "AI gặp lỗi khi đọc code; các phần chấm tự động khác vẫn đầy đủ."

## Task 3 — Hai câu `detail` nói điều không đúng (M5c-F4, M5k-R2-N2)

**Files:** `ai/pipelines/assessment/scoring.py:96-99`, test; `frontend/src/components/dashboard/assessment/EvidenceList.tsx:74`, test.

- [ ] Bài dừng ở S1 (thiếu file, phân tích quá giờ) chưa từng được biên dịch: `detail` của `sanitizer_clean` nói đúng lý do dừng, không nói "không biên dịch được".
- [ ] `evidence_untrusted`: câu trung tính, không kết tội. Trong `scoring.py`: "chưa xác nhận được kết quả kiểm bộ nhớ vì chương trình tạo tiến trình con hoặc dùng lệnh có thể ảnh hưởng tới công cụ kiểm, cần giảng viên xem". Trong `EvidenceList.tsx`: "Chưa xác nhận được kết quả kiểm bộ nhớ: bài tạo tiến trình con hoặc dùng lệnh có thể ảnh hưởng tới công cụ kiểm. Cần xem code." Câu này cũng đi vào prompt của S5: test rằng dòng bằng chứng tương ứng không chứa chữ "can thiệp".
- [ ] `ai/jobs/assessment_ai.py` trả `no_targets` khi mọi file đều quá cỡ: đổi thành `no_room_for_code` nếu đúng là không có code nào đọc được (sửa test m5c khẳng định hành vi cũ, nêu rõ trong báo cáo).

## Task 4 — `outcomeThreshold` luôn là số ở chế độ đánh giá

**Files:** `ai/jobs/assessment_ai.py` hoặc nơi dựng kết quả cuối, test.

- [ ] Hợp đồng cho `outcomeThreshold: number | null` (mặc định `null`, `ai/runner/models.py:513`), còn NestJS bỏ qua kết quả đánh giá có ngưỡng không phải số (`backend/src/modules/submission/submission.service.ts`, `isOutcomeResult`) và để bài nộp ở trạng thái chờ. Test rằng mọi kết quả `mode: "assessment"` mà `ai-worker` ghi đều có ngưỡng là số (lấy từ request, mặc định `DEFAULT_OUTCOME_THRESHOLD`), kể cả các nhánh thất bại có ghi kết quả. Nếu một nhánh để `null`, sửa nhánh đó.

## Không làm trong sub-plan này

- M5d-F4 (câu trả lời thiếu một tiêu chí), M5d-F5 (giới hạn đầu ra và dạng thử lại), giới hạn prompt riêng cho Gemini: quyết sau lượt đo với nhà cung cấp thật (m5j Task 5, chờ chủ repo).
- Không giữ lại mức AI khi code đọc được quá ít: chỉ cảnh báo; ngưỡng giữ lại là quyết định của M6.
- Biến môi trường trong `deploy/`: m5j Task 1.
