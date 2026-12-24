# M6 — việc các mốc trước dời sang

> Phần của [chỉ mục M6](2026-12-11-m6-index.md); khi chép vào repo đổi tên thành `2026-12-11-m6-parked-items.md`. Nguồn nằm trong thư mục `.superpowers/` của từng worktree (git bỏ qua): chép dòng cần giữ trước khi xoá worktree.

Tổng 89 việc: **65 có task trong M6**, **21 không làm ở M6**, 3 đã xong từ trước.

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
| M4b-F6 | `m4-self-check/.superpowers/sdd/m4/m4b-review.md` | Output 1 MiB dòng trống tốn khoảng 5 giây mỗi case | không ở M6 | Nằm trong phần đọc output mà m5k đang viết lại. Giá: job chậm, vẫn có trần thời gian |
| M4b-R1-N1 | `m4-self-check/.superpowers/sdd/m4/m4b-review.md` | Yêu cầu log bỏ header riêng của client Docker | không ở M6 | Chỉ ảnh hưởng Docker context có `HttpHeaders`; Colima và VM không dùng. Giá: không |
| M4b-log-flood | `m4-self-check/.superpowers/sdd/m4/progress.md` | In quá trần rồi mất phần cuối → `wrong_output` thay vì `output_limit` | không ở M6 | m5k lo bằng chứng cuối lượt chạy (M5 D55). Giá: nhãn kém chính xác, vẫn không đạt |
| M4b-end-marker | `m4-self-check/.superpowers/sdd/m4/progress.md` | Dấu kết thúc output có thể mất trong daemon | không ở M6 | Cùng lý do, cùng m5k; Step 0 S6 xem lại |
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

## backend

| Mã | Nguồn | Việc | Task M6 | Lý do và giá phải trả, hoặc ghi chú |
|---|---|---|---|---|
| M2-ip-nat | `m0-foundation/.superpowers/sdd/m2/progress.md` | 60 request mỗi phút theo IP khoá cả phòng lab | m6i T1 |  |
| M2e-F3 | `m0-foundation/.superpowers/sdd/m2/progress.md` | Lỗi trả lượt không có `requestId` | m6i T1 |  |
| M2e-F4 | `m0-foundation/.superpowers/sdd/m2/m2e-review.md` | Không chỗ nào nói để `TRUST_PROXY_HOPS` bằng 0 sau proxy thì mọi người chung một địa chỉ | m6i T1 | Chú thích trong `backend/.env.example`; prod đặt hằng (M6f T3) |
| M2e-F5 | `m0-foundation/.superpowers/sdd/m2/m2e-review.md` | Hàm đọc số nguyên dương từ biến môi trường bị chép ba nơi | m6i T1 | Chỗ thứ tư là m6i T2 nên gom |
| M2e-F6 | `m0-foundation/.superpowers/sdd/m2/m2e-review.md` | Thiếu test: `assignment_unavailable` không trừ lượt | m6i T1 | Test đặc tả, có bước mutation |
| M1-data-ops-7 | `m0-foundation/.superpowers/roadmap.md` | Xoá phiên bản đề đúng lúc đang xác nhận nó | không ở M6 | Cần transaction hoặc dấu khoá cho một khe vài mili giây; đã có kiểm hai chiều. Giá: đề hiện hành trỏ vào bản đã xoá, giảng viên xác nhận lại bản khác |
| M3c-F1 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | Người hỏi có thể nhận chữ FAQ đã rút | m6i T5 |  |
| M3c-F2 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | `ai-api` treo làm mỗi lượt đọc chờ 3–4 lần timeout | m6i T6 |  |
| M3c-F3 | `m3-lecturer-loop/.superpowers/sdd/m3/m3c-review.md` | Dạng số điện thoại thường gặp không bị phát hiện | m6i T7 |  |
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
| M4d-F3 | `m4-self-check/.superpowers/sdd/m4/m4d-review.md` | Job mất ở `ai/` thì bài kẹt | m6i T10 |  |
| M4d-F5 | `m4-self-check/.superpowers/sdd/m4/m4d-review.md` | Danh sách bài nộp chờ cộng dồn khi gửi lại | m6i T10 |  |
| M4d-R1-N1 | `m4-self-check/.superpowers/sdd/m4/m4d-review.md` | Thiếu test Mongo cho bài chưa gửi trong danh sách | m6i T10 |  |
| M4d-R1-N2 | `m4-self-check/.superpowers/sdd/m4/m4d-review.md` | Thiếu test khi hỏi job bị 4xx | m6i T10 |  |
| M4f-concurrent-put | `m4-self-check/.superpowers/sdd/m4/progress.md` | Hai người lưu cấu hình chấm đè nhau | m6i T11, m6j T3 |  |
| M4-backslash | `m4-self-check/.superpowers/sdd/m4/progress.md` | Dấu `\` trong nháy đơn của file `args` | đã xong ở M4 | `splitArgs` từ chối mọi `\` (`backend/src/modules/check-config/compile-command.ts:36`), m4d-review xác nhận có test |
| M5e-F6 | `m5-assessment/.superpowers/sdd/m5/m5e-review.md` | Giảng viên ngoài lớp phân biệt được mã tiêu chí có thật (403) và không có (404) | không ở M6 | Bỏ qua đã được chấp nhận trong M5 (theo plan). Giá: lộ một id có tồn tại, không lộ nội dung |
| M5i-F1 | `m5-assessment/.superpowers/sdd/m5/m5i-review.md` | Báo cáo công bố sau khi bài tập đã lưu trữ thì sinh viên không mở được từ giao diện | không ở M6 | **Important, đang chờ quyết định trong M5**; M5 đóng mà chưa quyết thì thêm một task ở m6j trước khi phát lane |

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
| M3-tables-1280 | `m3-lecturer-loop/.superpowers/sdd/m3/progress.md` | Bảng câu chuyển và FAQ giấu nút thao tác ở 1280 px | m6j T2, nhìn thật ở M6g T3 |  |
| M4-highlight | `m3-lecturer-loop/.superpowers/sdd/m3/m3f-report.md` | Mục menu đang mở không sáng ở một số trang quản lý | m6j T2 | Cùng chỗ với M2g-cosmetic |
| M4f-R1-N1 | `m4-self-check/.superpowers/sdd/m4/m4f-review.md` | Lưu cấu hình của chính mình bị báo là người khác sửa | đã xong ở M4 | Lần review lại ghi đã xử lý; m6j T3 thay bằng `revision` thật (C15) |

## deploy, CI, tài liệu

| Mã | Nguồn | Việc | Task M6 | Lý do và giá phải trả, hoặc ghi chú |
|---|---|---|---|---|
| M2-empty-roles | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | `CHAT_QUOTA_EXEMPT_ROLES` rỗng qua compose làm giảng viên bị tính lượt | M6f T2, T3 |  |
| M2-FR-13 | `m0-foundation/.superpowers/sdd/m2/m2-final-review.md` | Chú thích `ci.yml` ghi sai số luồng | đã xong ở M3 | `m3-lecturer-loop` `.github/workflows/ci.yml:78` |
| CI-reporter | `m0-foundation/.superpowers/sdd/m2/progress.md` | Cờ `--reporter` trong CI trùng với config | M6g T4 |  |
| CI-node20 | `m0-foundation/.superpowers/roadmap.md` | Action chạy Node 20 bị GitHub báo sắp bỏ | M6g T4 | Chỉ nâng phiên bản khi có bản mới; chưa kiểm chứng phiên bản hiện tại |
| M3-dashboard-look | `m3-lecturer-loop/.superpowers/sdd/m3/progress.md` | Trang quản lý chưa ai nhìn ở 375, 768, 1280 px | M6g T3 | Ảnh chụp ba cỡ trong báo cáo |

## Không nằm trong bảng vì đã có nơi khác nhận

- m3f (M3) nhận: M3e-F6, M3e-R1-N1, M3e-R1-N2, M3d-F7, gợi ý khi xác nhận lúc bài ẩn, M2-FR-11, M2-FR-14.
- M5 nhận: M2c-R1-N1, M2c-R2-N2, M2c-R2-N3.
- Việc chỉ chủ repo làm được (khoá tập dữ liệu, câu guard GUARD-008, -030, -031, -033, chạy nhà cung cấp thật, index Atlas, xem CI trên Python 3.12): phần B của [câu hỏi mở](2026-12-11-m6-open-questions.md).

Ledger ba worktree được đọc lại ngày 2026-12-24 (M3 `fc9cb08`, M4 `e6e6342`, M5 `8b0d252`). M5 còn đang chạy: Step 0 A7 đọc lại phần dời của `m3f` và của mọi review M5 sau mốc đó.
