# M6 — việc các mốc trước dời sang

> Phần của [chỉ mục M6](2026-12-11-m6-index.md). Nguồn nằm trong thư mục `.superpowers/` của từng worktree (git bỏ qua): chép dòng cần giữ trước khi xoá worktree.

Tổng 173 dòng: **92 có task trong M6**, **64 không làm ở M6**, 17 đã xong từ trước. Vài dòng gộp nhiều việc nhỏ cùng chỗ.

## ai

| Mã | Nguồn | Việc | Task M6 | Lý do và giá phải trả, hoặc ghi chú |
|---|---|---|---|---|
| M2-FR-8 | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | `run.json` của A2 không ghi model phụ, mức suy nghĩ, tham số truy hồi | m6h T6 |  |
| M2-FR-12 | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | Chunk nhúng bằng công thức cũ vẫn qua phép kiểm model | m6h T3, T4 |  |
| M2-inline-span | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | Span trong câu văn và ô bảng không vào tổng dòng code; review ghi "đóng trước tiên" | m6h T1 |  |
| M2-FR-16 | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | Ba dạng còn lọt sau lời từ chối: câu lệnh kèm chữ, `<code>` từng dòng, đuôi ≤ 3 dòng | m6h T1 |  |
| M2-FR-17 | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | Danh sách tiếng Việt kết thúc `;` bị coi là C++ | m6h T1 |  |
| M2-FR-18 | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | Chưa có số: tỉ lệ câu trả lời bị giữ, lời xét hỏng | m6h T7 (công cụ); số thật ở runbook |  |
| M2a-F4 | `m0-foundation/.superpowers/sdd/m2/progress.md` | Index tìm kiếm lệch định nghĩa mà không có tín hiệu | m6h T3 |  |
| M2d-F16 | `m0-foundation/.superpowers/sdd/m2/progress.md` | `run.json` không ghi hash chữ của đề | m6h T6 |  |
| M2d-F13 | `m0-foundation/.superpowers/sdd/m2/progress.md` | Khoá tập dữ liệu và câu guard cần người quyết | không ở M6 | Việc của chủ repo (danh sách B của file câu hỏi). Giá: số A2 chỉ là sơ bộ |
| M1-data-ops-6 | `m0-foundation/.superpowers/roadmap.md` | Run nạp dở nằm lại trong `kbpages`, `kbchunks` | m6h T8 |  |
| M1-cancel-index | `m0-foundation/.superpowers/roadmap.md` | `cancel_for_document` quét cả `jobs` | m6h T8 |  |
| M1-acceptance-7 | `m0-foundation/.superpowers/roadmap.md` | Kiểm import `cn` phía frontend khi nghiệm thu M1 | không ở M6 | Không đổi hành vi; build và `tsc` đã phủ. Giá: không |
| OLD-6 | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | Test giới hạn bộ nhớ DOCX fail trên Linux arm64 | không ở M6 | Chỉ gặp khi máy triển khai là arm64; VM đề xuất là amd64 (Q9). Giá: chọn arm64 thì phải sửa trước |
| M2-inject-fence | `m0-foundation/.superpowers/sdd/m2/progress.md` | Bộ injection thiếu ca nhãn khối viết hoa lẫn thường | không ở M6 | Thêm câu vào tập đã khoá làm số cũ hết so được. Giá: một dạng không được đo |
| M4a-F12 | `m4-self-check/.superpowers/sdd/m4/m4a-review.md` | Workspace không có trần tổng | m6h T9 |  |
| M4a-R2-N1 | `m4-self-check/.superpowers/sdd/m4/m4a-review.md` | Chữ `12:3:4: runtime error:` bị nhận là báo cáo UBSan | m6h T9 |  |
| M4b-F6 | `m4-self-check/.superpowers/sdd/m4/m4b-review.md` | Output 1 MiB dòng trống tốn khoảng 5 giây mỗi case | không ở M6 | Đã giới hạn: output qua tmpfs rồi `head -c`, chờ log 10 giây, cả lượt 30 giây (`ai/runner/docker_sandbox.py`). Giá: tối đa khoảng 5 giây mỗi case |
| M4b-R1-N1 | `m4-self-check/.superpowers/sdd/m4/m4b-review.md` | Yêu cầu log bỏ header riêng của client Docker | không ở M6 | Chỉ ảnh hưởng Docker context có `HttpHeaders`; Colima và VM không dùng. Giá: không |
| M4b-log-flood | `m4-self-check/.superpowers/sdd/m4/progress.md` | In quá trần rồi mất phần cuối → `wrong_output` thay vì `output_limit` | không ở M6 | M5 giữ bằng chứng thoát bình thường trong file riêng, nên chế độ chấm không bị lừa. Giá: nhãn kém chính xác, vẫn không đạt |
| M4b-end-marker | `m4-self-check/.superpowers/sdd/m4/progress.md` | Dấu kết thúc output có thể mất trong daemon | không ở M6 | Cùng lý do. Giá: một ca hiếm phải chạy lại |
| M4h-R2-N1 | `m4-self-check/.superpowers/sdd/m4/m4h-review.md` | Docker mất giữa chừng để lại báo cáo cũ | m6h T10 |  |
| M4h-R2-N2 | `m4-self-check/.superpowers/sdd/m4/m4h-review.md` | Nhãn sai bị che khi có phần không đo được | m6h T10 |  |
| M4h-R2-N3 | `m4-self-check/.superpowers/sdd/m4/m4h-review.md` | Chữ của mã thoát 3 dễ hiểu là khoá vẫn giữ | m6h T10 |  |
| M4h-R2-N4 | `m4-self-check/.superpowers/sdd/m4/m4h-review.md` | Bốn mã giới hạn không được coi là không đo được | m6h T10 |  |
| M4h-F8 | `m4-self-check/.superpowers/sdd/m4/m4h-review.md` | Trùng lặp nhỏ trong code test | không ở M6 | Không đổi hành vi. Giá: không |
| M3a-faq-payload | `m3-lecturer-loop/.superpowers/sdd/m3/m3a-review.md` | Gỡ mục FAQ nhưng câu hỏi, câu trả lời còn trong `jobs.payload` | m6h T2 | Không được cắt (P47) |
| M3-diff-truncated | `m3-lecturer-loop/.superpowers/sdd/m3/progress.md` | Một mục bị cắt làm cả diff không gom được mục chỉ đổi số | m6h T5, m6i T12, m6j T1 | C20, P54 |
| M3b-R1-N2 | `m3-lecturer-loop/.superpowers/sdd/m3/m3b-review.md` | Ba dạng thay đổi vẫn bị báo là không đổi: giá trị chuyển sang ô trống bên cạnh (a), khác định dạng (b), DOCX đánh số lại (c) | m6h T5 (phần a) | b, c do chọn: hai định dạng khác nhau không so được dấu đầu dòng. Giá: giảng viên phải đọc lại đề khi đổi định dạng file |
| M3b-R1-N3 | `m3-lecturer-loop/.superpowers/sdd/m3/m3b-review.md` | Mục chỉ đổi số chiếm chỗ trong tóm tắt 120 từ của model | không ở M6 | Cần xem với model thật trước (runbook M3); giảng viên duyệt tóm tắt trước khi gửi. Giá: tóm tắt nháp kém, phải sửa tay |
| M3b-R1-N4 | `m3-lecturer-loop/.superpowers/sdd/m3/m3b-review.md` | Mười mutant của so phiên bản còn sống | không ở M6 | Hành vi đúng trong các phép thử của người review, chỉ thiếu test canh. Giá: hồi quy về sau có thể lọt |
| M4-timing-amd64 | `m4-self-check/.superpowers/sdd/m4/progress.md` | Chưa có số thời gian trên amd64 và GitHub runner | M6g T4 (CI), M6f T5 (laptop) | Lấy từ log CI sau khi chủ repo đẩy |
| M5-FR-S2 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-sandbox.md` | `#include "/dev/zero"` giữ cppcheck tới hết hạn giờ | m6h T9 |  |
| M5-FR-A6 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-ai.md` | `"level": true` của model thành mức 1 | m6h T11 |  |
| M5-FR-A8 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-ai.md` | Cả một hàm lọt qua `guard_texts` khi nằm trong code cùng dòng | m6h T1 | Cùng chỗ với M2-inline-span |
| M5-RR5 | `m5-assessment/.superpowers/sdd/m5/m5-final-rereview.md` | `"suggestions": null` hoặc `"citations": null` làm mất cả nhận xét | m6h T11 |  |
| M5d2-F2 | `m5-assessment/.superpowers/sdd/m5/m5d2-review.md` | Số dòng AI đọc không tính tệp quá lớn | m6h T11 | Nửa về dòng bị che đã xong ở M5 (`156c3d4`) |
| M5d2-F5 | `m5-assessment/.superpowers/sdd/m5/m5d2-review.md` | Tệp đã lưu bị mất thì mất cả kết quả S1–S4 | m6h T11 |  |
| M5-low-read | `m5-assessment/.superpowers/sdd/m5/progress.md:100` | AI đọc được rất ít code mà vẫn cho mức | m6h T11 | H8: đọc trọn dưới nửa số dòng thì không ghi mức AI. Chờ người điều phối phán quyết |
| M5c-R1-N1 | `m5-assessment/.superpowers/sdd/m5/m5c-review.md` | Hai điều kiện của `finalize.py` không có test | m6h T11 | Test đặc tả, có bước mutation |
| M5-mutants-run | `m5-assessment/.superpowers/sdd/m5/progress.md:141` | Hai mutant của `run.py` còn sống | m6h T11 | Như trên |
| M3-chat-spans | `m5-assessment/.superpowers/sdd/m5/progress.md:134` | Trace của câu trả lời chat ghi chữ của ngoại lệ, có thể kèm chữ của sinh viên | m6h T11 | **Không được cắt** |
| M4-FR-A8 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | Hai mã thoát bằng nhau vẫn tính là đã kiểm bộ nhớ | đã xong ở M5 | Chế độ đánh giá đòi dòng xác nhận của ASan (m5k). Tự kiểm tra còn hở nhưng không có điểm |
| M4-FR-A9 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | Spec 6.6 thiếu một trường hợp xoá tệp | đã xong ở M4 |  |
| M4-FR-A10 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | Tài liệu đã xoá bị đếm là nạp hỏng | đã xong ở M5 | `0dad038` |
| M4-FR-A11 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | Test ví dụ hợp đồng bớt chặt sau khi gộp | đã xong ở M5 | `1ed03ea` |
| M4-FR-A12 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | Test của runner phụ thuộc thời gian 0,3 giây | đã xong ở M5 | `3c3c8b7` |
| M4-FR-A13 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | Số dòng dẫn trong spec 6.6, 6.7 lệch | đã xong ở M5 | m5j đo lại |
| M5-FR-A3 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-ai.md` | Python và TypeScript lệch bit cuối khi tính mức đạt | không ở M6 | Đo 40.000 ca ngẫu nhiên: lệch nhiều nhất 4,4e-16, một ca khác "đạt" với trọng số cỡ 1e-9. Giá: không, với trọng số thật |
| M4-RR-S1 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-sandbox.md` | Chương trình tự chặn `timeout` được gắn nhãn `runtime_error` thay vì `time_limit` | không ở M6 | Ca đó vẫn không đạt. Giá: nhãn sai, và chờ tới trần cứng của container |
| M4-FR-S7 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-sandbox.md` | Ký tự điều khiển và ký tự đảo chiều trong output đi thẳng vào báo cáo (M4-FR-C11) | không ở M6 | Đạt hay không do so byte ở `ai/runner/compare.py`, không do người nhìn; React không chạy được HTML trong đó. Giá: phần chữ khác nhau có thể hiển thị lừa mắt |
| M4-FR-A3 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | Bộ bài lỗi không thấy phần lớn lỗi của S1 | không ở M6 | Runbook đã nêu. Giá: số P, R đẹp hơn thật; ghi thành giới hạn khi báo cáo |
| M4-FR-A4 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | Hai bản TypeScript và Python của luật C6, C7 không có bộ ví dụ chung | không ở M6 | Chỗ lệch thật đã sửa (`b344476`). Giá: sửa một bên quên bên kia thì E2E mới thấy |
| M4-FR-A5 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | E2E không gửi nhóm `driver`, vi phạm quy định, lỗi bộ nhớ qua cả stack | không ở M6 | Seed demo (M6g T1) đưa bài vi phạm quy định và rò bộ nhớ qua cả stack, nhưng không khẳng định gì về chúng. Giá: nhóm `driver` chỉ có test từng lớp |
| M4-FR-A6 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | Không test nào đỏ khi thôi gia hạn lease giữa hai lần đọc | không ở M6 | Giá: hồi quy về sau có thể lọt |
| M4-C8-macro | `m4-self-check/.superpowers/sdd/m4/progress.md:92` | `#include` viết qua macro luôn bị báo là thư viện cấm | không ở M6 | Muốn sửa phải khai triển macro. Giá: một báo nhầm hiếm, sinh viên thấy tên macro trong lời báo |
| M4-FR-A7 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-ai.md` | Hai dòng chỉ khác nhau ở byte hỏng hiện giống nhau | không ở M6 | Giá: người đọc phải tự đoán; kết quả vẫn đúng |
| M4g-F8 | `m4-self-check/.superpowers/sdd/m4/m4g-review.md` | Không có E2E cho một bài bị chặn | không ở M6 | `evaluation.m4_bench attacks` chạy đủ bộ tấn công. Giá: không |
| M5k-R1-N2 | `m5-assessment/.superpowers/sdd/m5/m5k-review.md` | Bài tự thử hàm bắt tín hiệu của mình bị báo lỗi bộ nhớ | không ở M6 | Giảng viên thấy phát hiện và sửa được mức. Giá: một báo động nhầm hiếm |
| M5k-R2-N1 | `m5-assessment/.superpowers/sdd/m5/m5k-review.md` | Còn tên gọi khác tắt được công cụ kiểm bộ nhớ | không ở M6 | Spec 6.8 đã nêu "sạch" có thể là giả. Giá: người cố ý lách vẫn lách được |
| M5b-F3 | `m5-assessment/.superpowers/sdd/m5/m5b-review.md` | Vài hàm vắng trong danh sách độ phức tạp (kèm M5b-R1-N1: điều kiện khiến cppcheck bỏ qua code) | không ở M6 | README nêu giới hạn. Giá: thiếu cảnh báo, không thêm điểm oan |
| M5b-F5 | `m5-assessment/.superpowers/sdd/m5/m5b-review.md` | Vài dòng lặp trong phần phân tích tĩnh | không ở M6 | Không đổi hành vi. Giá: không |
| M5d-F4 | `m5-assessment/.superpowers/sdd/m5/m5d-review.md` | Câu trả lời thiếu tiêu chí của model trông như đủ (kèm M5d-F5, M5d-R1-N1, -N2, -N3) | không ở M6 | Người điều phối đã quyết: chỉ sửa sau khi chạy nhà cung cấp thật (chủ repo). Giá: chưa biết tần suất |
| M3-FR-A1 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-ai.md` | FAQ chỉ dùng được khi nhà cung cấp nhúng trả lời (kèm M3-FR-B2) | không ở M6 | Trang FAQ đã nêu lý do và cách nạp lại; runbook M3, spec 6.6 cũng nêu. Giá: nhà cung cấp hỏng đúng lúc đó thì mục FAQ ở trạng thái hỏng cho tới khi giảng viên sửa và lưu lại |
| M3-FR-A3 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-ai.md` | Bộ lọc giấu code mà giảng viên viết trong FAQ | không ở M6 | Đúng ý của bộ lọc: không trả code. Giá: giảng viên phải viết bằng lời |
| M3-FR-A4 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-ai.md` | Bước so phiên bản nằm ngoài phép kiểm lease (kèm M3-FR-A5: tiêu đề dài vượt phần dành cho prompt) | không ở M6 | Mặc định 30 giây so với lease 300 giây, một worker, nên hôm nay không xảy ra. Giá: ai nâng `SUMMARY_DEADLINE_S` gần lease và chạy hai worker thì có thể mất bản đề vừa nạp; đề có tiêu đề rất dài thì thiếu tóm tắt nháp khi Gemini hỏng |

## backend

| Mã | Nguồn | Việc | Task M6 | Lý do và giá phải trả, hoặc ghi chú |
|---|---|---|---|---|
| M2-ip-nat | `m0-foundation/.superpowers/sdd/m2/progress.md` | 60 request mỗi phút theo IP khoá cả phòng lab | m6i T1 |  |
| M2e-F3 | `m0-foundation/.superpowers/sdd/m2/progress.md` | Lỗi trả lượt không có `requestId` | m6i T1 |  |
| M2e-F4 | `m0-foundation/.superpowers/sdd/m2/m2e-review.md` | Không chỗ nào nói để `TRUST_PROXY_HOPS` bằng 0 sau proxy thì mọi người chung một địa chỉ | m6i T1 | Chú thích trong `backend/.env.example`; prod đặt hằng (M6f T3) |
| M2e-F5 | `m0-foundation/.superpowers/sdd/m2/m2e-review.md` | Hàm đọc số nguyên dương từ biến môi trường bị chép ba nơi | m6i T1 | Chỗ thứ tư là m6i T2 nên gom |
| M2e-F6 | `m0-foundation/.superpowers/sdd/m2/m2e-review.md` | Thiếu test: `assignment_unavailable` không trừ lượt | m6i T1 | Test đặc tả, có bước mutation |
| M1-data-ops-7 | `m0-foundation/.superpowers/roadmap.md` | Xoá phiên bản đề đúng lúc đang xác nhận nó | không ở M6 | Cần transaction hoặc dấu khoá cho một khe vài mili giây; đã có kiểm hai chiều. Giá: đề hiện hành trỏ vào bản đã xoá, giảng viên xác nhận lại bản khác |
| M3c-F1 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | Người hỏi có thể nhận chữ FAQ đã rút | đã xong ở M3 | `fc88724`; m6i Task 5 bỏ |
| M3c-F2 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | `ai-api` treo làm mỗi lượt đọc chờ 3–4 lần timeout | m6i T6 |  |
| M3c-F3 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | Dạng số điện thoại thường gặp không bị phát hiện | đã xong ở M3 | `488fcf0`; m6i Task 7 bỏ, hai ca còn thiếu test vào m6i T8 |
| M3c-F4 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | Mục đã rút hiện `queued` mãi | m6i T6 |  |
| M3c-F5 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | Lời xác nhận dữ liệu cá nhân là một cờ trống | m6i T8, m6j T1 |  |
| M3c-F6 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | Một mục không gỡ được chặn mọi bản sửa của bài | m6i T6 |  |
| M3c-F7 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | Vài hàm nhỏ bị chép | không ở M6 | Bản thứ hai của vài dòng, dưới ngưỡng ba lần của repo. Giá: không |
| M3c-F8 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | Khoảng trống test của FAQ | m6i T6 (phần a) | Phần b, c đi chung đường code đã được test |
| M3c-F9 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | Quyền đọc từ JWT tới khi hết hạn | không ở M6 | Có từ trước, cả backend; sửa là đọc DB mỗi request. Giá: người bị hạ quyền giữ quyền tối đa 1 giờ |
| M3c-F10 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | `feedback` không giới hạn và chờ `ai-api` | không ở M6 | Người dùng phải đăng nhập, dữ liệu đã lưu trước khi chờ. Giá: nút phản hồi chậm khi `ai-api` treo |
| M3c-F11 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | `POST /faq` gửi lại tạo bản thứ hai | m6i T9, m6j T1 |  |
| M3d-F10 | `m3-lecturer-loop/.superpowers/sdd/m3/m3d-review.md` | Đề không có đầu mục sinh nhãn `đoạn n` trong báo cáo | m6i T11 |  |
| M3d-R1-N1 | `m3-lecturer-loop/.superpowers/sdd/m3/m3d-review.md` | Mở lại bài không báo đề mới | m6i T3 |  |
| M3d-R1-N2 | `m3-lecturer-loop/.superpowers/sdd/m3/m3d-review.md` | Đổi đề rồi đổi lại lúc bài ẩn vẫn bị báo | m6i T3 |  |
| M3d-R1-N3 | `m3-lecturer-loop/.superpowers/sdd/m3/m3d-review.md` | Test báo cáo vẫn xanh khi `select` thiếu `sectionNo` | m6i T11 |  |
| M3e-F9 | `m3-lecturer-loop/.superpowers/sdd/m3/progress.md` | Không rút được tóm tắt đã xác nhận | m6i T4, m6j T1 |  |
| M4d-F2 | `m4-self-check/.superpowers/sdd/m4/m4d-review.md` | Hai request giống hệt nhau tranh nhau có thể nhận 429 | không ở M6 | Không mất bài, không trừ lượt hai lần. Giá: bấm lại một lần |
| M4d-F3 | `m4-self-check/.superpowers/sdd/m4/m4d-review.md` | Job mất ở `ai/` thì bài kẹt | đã xong ở M4, M5 | `8cd04e0`, `failLost`; phần còn hở là M5-FR-B7 |
| M4d-F5 | `m4-self-check/.superpowers/sdd/m4/m4d-review.md` | Danh sách bài nộp chờ cộng dồn khi gửi lại | đã xong ở M4, M5 | `8cd04e0`; mỗi lượt đọc gửi lại tối đa 5 bài tự kiểm tra, 50 bài đánh giá |
| M4d-R1-N1 | `m4-self-check/.superpowers/sdd/m4/m4d-review.md` | Thiếu test Mongo cho bài chưa gửi trong danh sách | m6i T10 |  |
| M4d-R1-N2 | `m4-self-check/.superpowers/sdd/m4/m4d-review.md` | Thiếu test khi hỏi job bị 4xx | m6i T10 |  |
| M4f-concurrent-put | `m4-self-check/.superpowers/sdd/m4/progress.md` | Hai người lưu cấu hình chấm đè nhau | m6i T11, m6j T3 |  |
| M4-backslash | `m4-self-check/.superpowers/sdd/m4/progress.md` | Dấu `\` trong nháy đơn của file `args` | đã xong ở M4 | `splitArgs` từ chối mọi `\` (`backend/src/modules/check-config/compile-command.ts:36`), m4d-review xác nhận có test |
| M5e-F6 | `m5-assessment/.superpowers/sdd/m5/m5e-review.md` | Giảng viên ngoài lớp phân biệt được mã tiêu chí có thật (403) và không có (404) | không ở M6 | Bỏ qua đã được chấp nhận trong M5 (theo plan). Giá: lộ một id có tồn tại, không lộ nội dung |
| M5i-F1 | `m5-assessment/.superpowers/sdd/m5/m5i-review.md` | Báo cáo công bố sau khi bài tập đã lưu trữ thì sinh viên không mở được từ giao diện | đã xong ở M5 | `GET /me/assessment-submissions` (m5f3); sinh viên mở được báo cáo của bài đã lưu trữ |
| M5-RR1-413 | `m5-assessment/.superpowers/sdd/m5/progress.md:137` | `ai-api` trả 413 bị coi là "không dùng được" nên bài được gửi lại mãi | m6i T10 | J5 |
| M5-FR-B4 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-backend.md` | Một bài `ai-api` không nhận được chặn việc gửi lại các bài sau | m6i T10 |  |
| M5-FR-B6 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-backend.md` | Rút lại công bố hai lần thì lần sau 409 | m6i T11 | Cùng luật với duyệt, công bố |
| M5-FR-B7 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-backend.md` | Job mất sau khi đã có bản đánh giá làm bài thành hỏng | m6i T10 |  |
| M5-FR-B8 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-backend.md` | Mỗi lần đọc danh sách tải `snapshot` của tối đa 500 bài | m6i T10 |  |
| M4-FF-B1 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-backend.md` | Không test nào canh dòng log `self_check_lost` | m6i T10 | Test đặc tả |
| M4-FF-B3 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-backend.md` | `{"jobs":[null]}` làm route trả 500 | m6i T10 |  |
| M4-FR-B8 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-backend.md` | Không test nào canh điều kiện trạng thái khi ghi `jobId` | m6i T10 | Test đặc tả |
| M3-FR-B4 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-backend.md` | Xoá người dùng để lại thông báo của họ | M6d T4 | Cùng đường với `DELETE /me/data` |
| M3-FF-N1 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-backend.md` | Ba mutant của bộ tìm số điện thoại, và "MSSV của em là …" chưa bị bắt | m6i T8 |  |
| M4-FR-B7 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-backend.md` | Danh sách bài của giảng viên dừng ở 50, sắp xếp ngoài index | đã xong ở M5 | 500 bài, index mới |
| M4-FR-B5 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-backend.md` | Không ai xoá gì theo thời gian | không ở M6 | Q8 chờ chủ repo. M6 có `DELETE /me/data` và bước theo dõi dung lượng ở M6f T7. Giá: Atlas Free 512 MB có thể đầy sau vài lớp |
| M5-FR-B5 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-backend.md` | `releases[]` giữ bản chụp mọi lần công bố, không giới hạn | không ở M6 | Cần khoảng 30 lần công bố ở cỡ lớn nhất mới tới 16 MB, chỉ giảng viên làm được. Giá: bài đó không công bố lại được |
| M5-FR-B9 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-backend.md` | Hạn 5 bài và số lượt AI tính theo tài khoản, mà tài khoản tạo tự do | không ở M6 | m6i T2 giới hạn số lần đăng ký theo IP. Giá: ai có nhiều tài khoản vẫn làm đầy hàng đợi; chặn hẳn cần danh sách lớp |
| M5-patch-body | `m5-assessment/.superpowers/sdd/m5/progress.md:67` | Giới hạn thân 0,64 MB của `PATCH /assessments` áp trước khi xác thực | không ở M6 | Người chưa đăng nhập gửi được 0,64 MB thay vì 0,1 MB mỗi request; `express` đọc thân trước mọi guard, muốn đổi phải kiểm JWT trong middleware. Giá: tốn thêm RAM khi bị dội. Chờ người điều phối phán quyết |
| M4-FF-B2 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-backend.md` | Trạng thái job lạ ghi một dòng log mỗi lần đọc | không ở M6 | Chỉ xảy ra khi `ai-api` mới hơn NestJS. Giá: log dài trong lúc đó |
| M4-FR-B6 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-backend.md` | Tên tệp zip lưu không giới hạn độ dài | không ở M6 | Chỉ giảng viên tải lên. Giá: một tên rất dài làm xấu trang của chính họ |
| M4-FR-B9 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-backend.md` | Lỗi của multer không có `code` (kèm M4-FR-C13: trang ghi cứng "256 KB") | không ở M6 | Giao diện đã có câu cho 413. Giá: đổi `SUBMIT_FILE_MAX_BYTES` thì câu trên trang sai số |
| M3-FR-B3 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-backend.md` | Danh sách câu chuyển không có trang hai | không ở M6 | Hiện 200 câu mới nhất. Giá: hơn 200 câu đang chờ thì câu cũ chỉ hiện ra khi đã xử lý bớt |
| M3-FR-B5 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-backend.md` | Chuyển câu, đánh giá câu trả lời không xét trạng thái đề | không ở M6 | Giảng viên vẫn đóng được câu đó. Giá: hàng đợi có câu của đề đã lưu trữ |
| M3-FF-notice | `m3-lecturer-loop/.superpowers/sdd/m3/progress.md` | Thông báo sửa lại giữ ngày cũ; hai tab đánh dấu đã đọc tranh nhau; FAQ đổi trước M3 không được sửa thông báo | không ở M6 | Chưa có dữ liệu thật trước M3. Giá: thông báo sửa lại không nổi lên đầu |
| M3-FF-N2N3 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-backend.md` | Thứ tự ghi khi rút FAQ; ba báo nhầm và một bỏ sót của bộ tìm số điện thoại | không ở M6 | Người review khuyên giữ thứ tự; các chuỗi còn lại là dựng ra. Giá: giảng viên bấm xác nhận thêm một lần |

## frontend

| Mã | Nguồn | Việc | Task M6 | Lý do và giá phải trả, hoặc ghi chú |
|---|---|---|---|---|
| OLD-2 | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | Menu "Hồ sơ" dẫn tới trang không có | m6j T2 |  |
| OLD-3 | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | Menu di động có ba mục giả | m6j T2 |  |
| M1-chatsidebar-css | `m0-foundation/.superpowers/roadmap.md` | Luật CSS không còn dùng trong `ChatSidebar.tsx` | m6j T2 |  |
| M2g-cosmetic | `m0-foundation/.superpowers/sdd/m2/progress.md` | Mục đang mở không nổi, cột STT xuống dòng | m6j T2 |  |
| M1-tag-input | `m0-foundation/.superpowers/roadmap.md` | Ô nhập tên bảo vệ không kiểm trước khi gửi | không ở M6 | Server đã kiểm và trả câu rõ. Giá: biết sai sau khi bấm lưu |
| M3e-F12 | `m3-lecturer-loop/.superpowers/sdd/m3/m3e-review.md` | Hàm trùng; `remark-parse`, `unified` không khai báo | m6j (chỉ khi chạm file) | Hai gói đến theo `react-markdown`; khai báo khi nâng gói đó. Giá: nâng gói có thể gãy build, CI thấy ngay |
| M3e-R1-N3 | `m3-lecturer-loop/.superpowers/sdd/m3/m3e-review.md` | Chỉ đổi phiên bản áp dụng thì mất mà không cảnh báo | m6j T1 |  |
| M3e-R1-N4 | `m3-lecturer-loop/.superpowers/sdd/m3/m3e-review.md` | Sáu mutant còn sống | m6j T1, T2 |  |
| M3-label-not_in_spec | `m3-lecturer-loop/.superpowers/sdd/m3/progress.md` | Câu chữ của nhãn `not_in_spec` | không ở M6 | Chủ repo chọn chữ (Q11); đổi một chuỗi. Giá: không |
| M1-citation-focus | `m3-lecturer-loop/.superpowers/sdd/m3/m3e-review.md` | Đóng bảng trích dẫn thì mất vị trí bàn phím | không ở M6 | Cần đổi cách mở của component M1. Giá: người dùng bàn phím phải Tab lại từ đầu |
| M3-375px | `m3-lecturer-loop/.superpowers/sdd/m3/progress.md` | Sidebar che ngăn kéo, trang tràn ngang ở 375 px | m6j T2, nhìn thật ở M6g T3 |  |
| M3-hint-limits | `m3-lecturer-loop/.superpowers/sdd/m3/progress.md` | Gợi ý "chưa được báo" mất khi tải lại, có lúc hiện sai | m6i T3, m6j T1 | Mở lại tự gửi nên gợi ý chỉ còn để biết trước |
| M4e-F9 | `m4-self-check/.superpowers/sdd/m4/m4e-review.md` | `SelfCheckResult.tsx` dài 331 dòng | m6j T3 |  |
| M4e-R1-N1 | `m4-self-check/.superpowers/sdd/m4/m4e-review.md` | Dòng trích code có `error:` thành nguyên nhân | m6j T3 |  |
| M4e-R1-N2 | `m4-self-check/.superpowers/sdd/m4/m4e-review.md` | "Thử lại" như không phản ứng | m6j T3 |  |
| M4e-R1-N3 | `m4-self-check/.superpowers/sdd/m4/m4e-review.md` | Ngoại lệ 429 không có test | m6j T3 |  |
| M4f-R2-N1 | `m4-self-check/.superpowers/sdd/m4/m4f-review.md` | Chỉ dẫn lệnh biên dịch thiếu `-D`, `-l` | m6j T3 |  |
| M4f-F5-spec | `m4-self-check/.superpowers/sdd/m4/m4f-review.md` | `SpecUpload.tsx` hiện cả lỗi lẫn thành công | m6j T1 |  |
| M4-violations-100 | `m4-self-check/.superpowers/sdd/m4/progress.md` | Vi phạm bị cắt ở 100 mà không nói | m6j T3 |  |
| M3-tables-1280 | `m3-lecturer-loop/.superpowers/sdd/m3/progress.md` | Bảng câu chuyển và FAQ giấu nút thao tác ở 1280 px | đã xong ở M3 | `a8ccfca`; nhìn lại ở M6g T3 |
| M4-highlight | `m3-lecturer-loop/.superpowers/sdd/m3/m3f-report.md` | Mục menu đang mở không sáng ở một số trang quản lý | m6j T2 | Cùng chỗ với M2g-cosmetic |
| M4f-R1-N1 | `m4-self-check/.superpowers/sdd/m4/m4f-review.md` | Lưu cấu hình của chính mình bị báo là người khác sửa | đã xong ở M4 | Lần review lại ghi đã xử lý; m6j T3 thay bằng `revision` thật (C15) |
| M5-FR-A7 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-ai.md` | Bài bị che hết dòng có hai thông báo, một câu là "Không rõ lý do" | m6j T4 |  |
| M5-FR-C3 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-frontend.md` | Nhận xét bị bỏ khi có xung đột không chép lại được (kèm M5h-F6, M5-RR6) | m6j T4 |  |
| M5-FR-C5 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-frontend.md` | Lưu, duyệt, công bố xong thì mất tiêu điểm, không báo gì | m6j T4 |  |
| M5h-F9 | `m5-assessment/.superpowers/sdd/m5/m5h-review.md` | Rời trang duyệt làm mất phần chưa lưu mà không hỏi | m6j T4 | Chỉ khi đóng hoặc tải lại trang |
| M5d2-F6 | `m5-assessment/.superpowers/sdd/m5/m5d2-review.md` | "Chưa xác nhận được" hiện cạnh một phát hiện đã xác nhận | m6j T4 |  |
| M5g-F4 | `m5-assessment/.superpowers/sdd/m5/m5g-review.md` | Tệp zip lớp bị từ chối vì một tên lạ mà không nêu mục nào | m6j T4 | Câu hướng dẫn cạnh ô tải lên; luật không nêu tên thư mục trong lỗi giữ nguyên |
| M5-mutant-unsaved | `m5-assessment/.superpowers/sdd/m5/progress.md:141` | Một mutant của `unsavedAfterReload` còn sống | m6j T4 | Test đặc tả |
| M3-FR-C13 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-frontend.md` | 403, 404 chỉ hiện sau ba lần thử lại, khoảng 7 giây (trùng M4-FR-C9) | m6j T2 |  |
| M3-FF-C-N1N2 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-frontend.md` | Bảng, khối code, chữ dài trong câu trả lời và thông báo tràn ngang | m6j T2 |  |
| M3-FF-C-N4 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-frontend.md` | Câu trả lời đã rút vẫn mang tiêu đề "Giảng viên đã trả lời" | m6j T2 |  |
| M4-FF-C-N1 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-frontend.md` | Bài hỏng được trả lượt mà trang không đọc lại hạn mức | đã xong ở M5 | `4bdb41b` |
| M5-FR-C10 | `m5-assessment/.superpowers/sdd/m5/m5-final-review-frontend.md` | Độ tương phản của nhãn xanh, cam | không ở M6 | Chữ trong nhãn vẫn đọc được, màu không phải thông tin duy nhất. Giá: dưới mức AA ở vài nhãn |
| M5-report-gaps | `m5-assessment/.superpowers/sdd/m5/m5-final-review-frontend.md` | Báo cáo của sinh viên chưa giải thích vài điểm, cần đổi H4 (phần còn lại của M5-FR-C7) | không ở M6 | Đổi hợp đồng đã đóng ở hai codebase. Giá: sinh viên hỏi lại giảng viên |
| M5h-F8 | `m5-assessment/.superpowers/sdd/m5/m5h-review.md` | Phép kiểm "vừa mở" dựa vào `staleTime` mặc định bằng 0 | không ở M6 | Đúng với cấu hình hôm nay; m6j T2 không đổi `staleTime`. Giá: ai đặt `staleTime` chung thì phải xem lại |
| M5h-R1-N1 | `m5-assessment/.superpowers/sdd/m5/m5h-review.md` | Câu báo "phần sửa chưa được công bố" mất khi bấm nút khác | không ở M6 | m6j T4 có vùng trạng thái riêng. Giá: câu đó biến mất sớm |
| M5i-F4 | `m5-assessment/.superpowers/sdd/m5/m5i-review.md` | Hai form nộp bài có phần giống nhau | không ở M6 | Mới hai bản, dưới ngưỡng ba lần. Giá: sửa hai chỗ |
| M3-FR-C9 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-frontend.md` | Đóng hộp thoại thì mất tiêu điểm | không ở M6 | Cùng nhóm M1-citation-focus. Giá: người dùng bàn phím phải Tab lại |
| M3-FR-C10 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-frontend.md` | Tab thứ hai không biết tài khoản đã đổi | không ở M6 | Server vẫn kiểm quyền. Giá: thấy "Không tìm thấy" cho tới khi tải lại |
| M3-FR-C11 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-frontend.md` | Mất mạng thì form chờ im lặng | không ở M6 | Chữ đã gõ còn nguyên, có mạng lại là gửi. Giá: người dùng tưởng treo |
| M3-FR-C12 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-frontend.md` | Bấm "Đã xem" thì hiện thông báo đề cũ hơn | không ở M6 | Chủ repo quyết có muốn vậy không. Giá: bấm thêm vài lần |
| M3-FR-C14 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-frontend.md` | Bốn phép canh không có test (kèm N3, N5) | không ở M6 | Giá: hồi quy về sau có thể lọt |
| M3-FR-C15 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-frontend.md` | Không có test trình duyệt cho màn hình M3 (kèm M3f-F2, F5, F6) | M6g T2 (một phần) | Bước 3 của kịch bản demo đi qua hàng đợi câu chuyển và câu trả lời bằng trình duyệt; phần còn lại chỉ có Vitest |
| M3-FR-C16 | `m3-lecturer-loop/.superpowers/sdd/m3/m3-final-review-frontend.md` | Hộp chọn FAQ liệt kê cả mục nạp hỏng (kèm M3-FR-C17: việc nhỏ) | không ở M6 | Sinh viên vẫn nhận chữ trả lời. Giá: bot chưa dùng được mục đó |
| M4-FR-C10 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-frontend.md` | Báo cáo tự kiểm tra là một trang mở hết | không ở M6 | Giá: trang rất dài khi có nhiều ca hỏng |
| M4-FR-C12 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-frontend.md` | Tải zip 10 MB không có tiến độ, không huỷ được | không ở M6 | Chỉ giảng viên, vài lần mỗi đề. Giá: chờ mà không biết |
| M4-FF-C-N2N3N4 | `m4-self-check/.superpowers/sdd/m4/m4-final-review-frontend.md` | Câu chờ bị che 29 px ở 320 px; ba mutant; tên của menu (kèm M4-FR-C14) | không ở M6 | Giá: không đáng kể |

## deploy, CI, tài liệu

| Mã | Nguồn | Việc | Task M6 | Lý do và giá phải trả, hoặc ghi chú |
|---|---|---|---|---|
| M2-empty-roles | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | `CHAT_QUOTA_EXEMPT_ROLES` rỗng qua compose làm giảng viên bị tính lượt | M6f T2, T3 |  |
| M2-FR-13 | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | Chú thích `ci.yml` ghi sai số luồng | đã xong ở M3 | `m3-lecturer-loop` `.github/workflows/ci.yml:78` |
| CI-reporter | `m0-foundation/.superpowers/sdd/m2/progress.md` | Cờ `--reporter` trong CI trùng với config | M6g T4 |  |
| CI-node20 | `m0-foundation/.superpowers/roadmap.md` | Action chạy Node 20 bị GitHub báo sắp bỏ | M6g T4 | Chỉ nâng phiên bản khi có bản mới; chưa kiểm chứng phiên bản hiện tại |
| M3-dashboard-look | `m3-lecturer-loop/.superpowers/sdd/m3/progress.md` | Trang quản lý chưa ai nhìn ở 375, 768, 1280 px | M6g T3 | Ảnh chụp ba cỡ trong báo cáo |
| M4g-F7 | `m4-self-check/.superpowers/sdd/m4/m4g-review.md` | Container `runner` không có `pids_limit` | không ở M6 | Người review chấp nhận: một số đoán sai làm dừng job, và giới hạn này không chặn đường tới socket Docker. Mặc định của M6 là không chạy `runner` trên VM (F12). Giá: `runner` bị chiếm thì đầy tiến trình trong VM Colima |
| M5-spec-head | `m5-assessment/.superpowers/sdd/m5/progress.md:134` | Đầu mục 6.8 của spec còn ghi commit `62674c0` | M6g T7 | Cùng lần sửa mục 6.9 |

## Không nằm trong bảng vì đã có nơi khác nhận

- m3f (M3) nhận: M3e-F6, M3e-R1-N1, M3e-R1-N2, M3d-F7, gợi ý khi xác nhận lúc bài ẩn, M2-FR-11, M2-FR-14.
- M5 nhận: M2c-R1-N1, M2c-R2-N2, M2c-R2-N3; M5-FR-A1, A2, A4, A5, A9–A11, B1–B3, C1, C2, C4, C6–C9, S1, RR1–RR4; M5d2-F1, F3.
- Việc chỉ chủ repo làm được (khoá tập dữ liệu, câu guard GUARD-008, -030, -031, -033, chạy nhà cung cấp thật, index Atlas, xem CI trên Python 3.12): phần B của [câu hỏi mở](2026-12-11-m6-open-questions.md).

Ledger và mọi file review của M3, M4, M5 được đọc lại ngày 2026-12-24 sau khi M5 lên `main` (`7d93633`); mỗi việc có task đã được kiểm là còn tồn tại trong code đó.
