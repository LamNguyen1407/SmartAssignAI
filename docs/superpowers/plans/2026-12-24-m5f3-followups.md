# M5f3 — Việc nối sau review các lane backend và frontend của M5 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, with superpowers:test-driven-development inside each task. One implementer for the whole sub-plan.

**Goal:** đóng các điểm mà review của m5f, m5f2, m5g và m5i để lại cho người điều phối quyết, trước khi tích hợp (m5j).

**Nguồn:** `.superpowers/sdd/m5/m5f-review.md`, `m5f2-review.md`, `m5g-review.md`, `m5i-review.md` và các dòng "Ruling" trong `.superpowers/sdd/m5/progress.md`. Mỗi task ghi mã phát hiện gốc; đọc phát hiện đó trong file review trước khi viết test.

**Spec:** `docs/superpowers/specs/2026-12-10-smartassign-v2-design.md` mục 12.2 (dữ liệu cá nhân trước khi gọi LLM), hàng M5 của mục 17. **Hợp đồng:** `docs/superpowers/plans/2026-12-11-m5-contracts.md` (H4, H6 và mục "Bổ sung sau review 2026-12-24" ở cuối file). Quyết định D17, D53, D54 trong `docs/superpowers/plans/2026-12-11-m5-index.md`.

## Global Constraints

- Phạm vi: `backend/` và `frontend/`. Không sửa `ai/`, `deploy/`, `e2e/`, `docs/`.
- Hợp đồng chỉ thêm: route mới, field mới, mã lỗi mới đặt cuối khối của M5; không đổi tên, không bỏ, không đổi kiểu.
- Trước khi công bố sinh viên chỉ thấy "đã nhận" (D54); id không dò được (404 đồng nhất, D53); tên thư mục của bài cả lớp không vào thông báo lỗi và không vào log.
- Giao diện không hiện `message` tự do của server, chỉ hiện câu ánh xạ từ mã.
- Test trên MongoDB thật cho mọi thứ review đã thử trên MongoDB; mỗi test thấy đỏ trước khi sửa.
- Không tên, mã số sinh viên hay bài làm thật trong test; dùng tên mẫu như `Nguyễn Văn Mẫu`, `0000001`.
- Lệnh kiểm tra: backend `npx eslint "{src,apps,libs,test}/**/*.ts"`, `MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?directConnection=true' REQUIRE_MONGO_TESTS=1 npm test`, `npm run build`; frontend `npx tsc --noEmit`, `npm test`, `npm run build`.

## Task 1 — Sinh viên mở được báo cáo đã công bố của bài tập đã lưu trữ (M5i-F1)

**Files:** `backend/src/modules/submission/` (controller, service, DTO, spec), `frontend/src/services/submission*.ts`, `frontend/src/app/(user)/self-check/` hoặc trang sinh viên phù hợp nhất theo cấu trúc hiện có, test tương ứng.

- [ ] Backend, route chỉ thêm: liệt kê bài nộp đánh giá của CHÍNH người gọi trên mọi bài tập (`source: "student"`, `mode: "assessment"`), mới nhất trước, tối đa 50. Mỗi mục có đúng hình của mục trong danh sách hiện có cho sinh viên (che theo D54 trước khi công bố) cộng `assignmentId` và `assignmentTitle`. Bài tập ở trạng thái nào cũng được liệt kê nếu người gọi có bài nộp ở đó. Đặt đường dẫn theo cách các route hiện có đặt, không để trùng `GET /submissions/:id`.
- [ ] Test trên MongoDB: bài tập `open` rồi chuyển lưu trữ, báo cáo công bố sau khi lưu trữ → mục vẫn có trong danh sách và `GET /submissions/:id` trả báo cáo; người khác không thấy mục của nhau; bài nộp `source: "bulk"` không bao giờ xuất hiện; trước khi công bố mục không mang điểm, trạng thái lỗi hay thời điểm chấm xong.
- [ ] Frontend: một danh sách "Bài đã nộp để đánh giá" ở trang sinh viên, mỗi mục ghi tên bài tập và trạng thái theo D54; mục đã công bố dẫn tới `/submission/<id>`. Trang `/assignment/<id>/assessment` hiện danh sách này khi `check-config` trả 404. Khoá cache theo người dùng, như các khoá hiện có.
- [ ] Ghi vào báo cáo câu hợp đồng chính xác (đường dẫn, tham số, hình trả về) để người điều phối chép vào H4.

## Task 2 — Dữ liệu cá nhân trước khi gọi LLM (M5g-R1-N2, M5g-R2-N1, M5g-R2-N2, M5f-F2)

**Files:** `backend/src/modules/assessment/pii-lines.ts`, `pii-lines.spec.ts`.

- [ ] M5g-R1-N2: tên trong thư mục có dấu ngăn (`0000001 - Nguyễn Văn Mẫu`) cũng ẩn dòng viết liền (`namespace NguyenVanMau {}`): term nhiều từ khớp cả khi các từ đứng liền nhau, không dấu, không phân biệt hoa thường.
- [ ] M5g-R2-N1: áp dụng hai cách sửa reviewer đã thử (từ ≥ 5 chữ có hai cụm nguyên âm là term; bỏ điều kiện độ dài cho từ có chữ hoa bên trong). Giữ nguyên số dòng bị ẩn trên 34 file C++ mẫu, trừ các dòng mang tên.
- [ ] M5g-R2-N2: test cho hai luật đang không có test (`pii-lines.ts:81` số dính liền tên; ngưỡng 8 chữ).
- [ ] M5f-F2: mã số dính chữ (`// SV0000001`) bị ẩn: term toàn chữ số khớp theo biên chữ số, không theo biên từ.
- [ ] Giới hạn còn lại sau task này ghi vào đầu file `pii-lines.ts` và vào báo cáo (cho runbook của m5j).

## Task 3 — Bản ghi đánh giá và duyệt (M5f2-F1, F2 phần còn lại, F4, F5, F6, F7)

**Files:** `backend/src/modules/assessment/`, `backend/src/modules/submission/submission.service.ts`, `backend/src/app.setup.ts` nếu cần, spec tương ứng.

- [ ] M5f2-F1: mỗi lần sửa ghi `lastEditedBy` và `lastEditedAt` (field thêm); mỗi mục `releases[]` giữ `reviewedBy` của lần duyệt đã được công bố. Người quản lý bài tập thấy hai field này; sinh viên không thấy.
- [ ] M5f2-F2 (phần còn lại): kết quả job thiếu `outcomeDefs`, có `outcomes: [null]` hoặc `level` lạ được ghi log kèm id bài nộp và bỏ qua; danh sách không trả 500.
- [ ] M5f2-F5: `PATCH` chỉ có `revision`, không đổi gì → trả bản ghi như đang có, không tăng `revision`, không đưa bản đã duyệt về nháp.
- [ ] M5f2-F6: `PATCH` hợp lệ theo giới hạn của H4 không bị 413: giới hạn body của route này đủ cho mức tối đa H4 cho phép (tính từ các hằng giới hạn, không viết số tay).
- [ ] M5f2-F7: hai lệnh duyệt hoặc công bố cùng lúc: lệnh thua đọc lại, nếu bản ghi đã ở đúng trạng thái được yêu cầu với đúng `revision` thì trả 200 kèm bản ghi (H4: gọi lặp trả bản ghi như đang có); khác thì vẫn 409 `assessment_conflict`.
- [ ] M5f2-F4: test cho kiểm tra `revision` sớm trong `patch` và cho điều kiện trạng thái trong các bộ lọc duyệt, công bố, rút.
- [ ] M5f2-F3: danh sách tự kiểm tra của sinh viên lại sắp xếp bằng index (thêm index khớp thứ tự sắp xếp mới, hoặc đưa `_id` vào index hiện có); kiểm bằng `explain` trong test.

## Task 4 — Nộp bài đánh giá và bài cả lớp (M5f-F1, M5f-F3, M5g-R1-N3, M5g-R3-N1)

**Files:** `backend/src/modules/assessment/assessment-submission.service.ts`, `backend/src/modules/bulk/`, spec tương ứng.

- [ ] M5f-F1: kiểm tra giới hạn số lần nộp TRƯỚC kiểm tra "đang chấm", để ở lần nộp cuối sinh viên không dùng `assessment_in_progress` làm đồng hồ đo thời gian chạy test ẩn.
- [ ] M5f-F3: test cho hai chốt chưa có test (id lấy từ bản ghi chứ không từ URL; thử lại khi bài nộp thắng đã thất bại).
- [ ] M5g-R1-N3: thư mục rỗng không chiếm một trong 200 chỗ của lớp.
- [ ] M5g-R3-N1: đọc phát hiện trong `m5g-review.md` và sửa nếu nằm trong `backend/`; nếu cần quyết định thì ghi vào báo cáo.

## Không làm trong sub-plan này

- M5g-F4 (thông báo lỗi zip không chỉ được mục sai; gợi ý khi cả lớp nằm dưới một thư mục gốc): M6; m5j ghi cách đóng gói zip vào hướng dẫn giảng viên.
- M5f-F4 (job đánh giá bị mất) và việc tải lại hạn mức sau khi lượt tự kiểm tra thất bại: làm khi gộp nhánh M4, vì luật gốc nằm trong đợt sửa cuối của M4.
- M5f2-F3 nếu cần đổi index đã dùng ở môi trường thật: báo lại, không tự xoá index.
